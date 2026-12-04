"""End-to-end check of a running server on a GPU host.

  python scripts/gpu_check.py <base-url> <workdir>

<workdir> holds lines.tsv, picks.json, lines/<id>_orig.wav, design/<ref>.wav and, when
present, q/p10_s10_c0.7/<id>.flac from the prototype (seed 7, 10 steps) to compare with.
"""
import io
import json
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import numpy as np
import soundfile as sf

base, work = sys.argv[1].rstrip("/"), Path(sys.argv[2])
client = httpx.Client(timeout=300)


def wait_ready(seconds=600):
    start = time.time()
    while time.time() - start < seconds:
        try:
            r = client.get(f"{base}/health")
            if r.status_code == 200:
                return time.time() - start
            if r.status_code == 500:
                raise SystemExit(f"load failed: {r.text}")
        except httpx.TransportError:
            pass
        time.sleep(2)
    raise SystemExit("server did not become ready")


def convert(source: bytes, target: bytes, **data):
    r = client.post(f"{base}/v1/convert", files={"source": ("s.wav", source), "target": ("t.wav", target)},
                    data={k: str(v) for k, v in data.items()})
    return r


def wave_of(body: bytes):
    return sf.read(io.BytesIO(body), dtype="float32")[0]


def corr(a, b):
    n = min(len(a), len(b))
    return float(np.corrcoef(a[:n], b[:n])[0, 1])


def spec_l1(a, b, n_fft=2048, hop=512):
    """Mean log-magnitude spectrogram distance: what the ear gets, unlike a waveform diff."""
    def spec(w):
        frames = 1 + (len(w) - n_fft) // hop
        idx = np.arange(n_fft)[None, :] + hop * np.arange(frames)[:, None]
        return np.log(np.abs(np.fft.rfft(w[idx] * np.hanning(n_fft), axis=1)) + 1e-3)
    n = min(len(a), len(b))
    if n < n_fft * 2:
        return 0.0
    return float(np.abs(spec(a[:n]) - spec(b[:n])).mean())


print(f"ready after {wait_ready():.0f}s; info: {client.get(f'{base}/info').json()}")
rows = [ln.split("\t") for ln in (work / "lines.tsv").read_text(encoding="utf-8").splitlines()][1:]
picks = json.loads((work / "picks.json").read_text())
lines = [{"id": r[0], "spk": r[1], "src": (work / "lines" / f"{r[0]}_orig.wav").read_bytes(),
          "tgt": (work / "design" / picks[r[1]]["ref"]).read_bytes()} for r in rows]

# 1. the engine port gives what the prototype gave (same seed, steps)
solo, worst = {}, 1.0
for ln in lines:
    r = convert(ln["src"], ln["tgt"], seed=7, steps=10)
    assert r.status_code == 200, r.text
    solo[ln["id"]] = wave_of(r.content)
    ref = work / "q" / "p10_s10_c0.7" / f"{ln['id']}.flac"
    if ref.exists():
        worst = min(worst, corr(solo[ln["id"]], sf.read(ref, dtype="float32")[0]))
print(f"CHECK prototype match: worst waveform corr {worst:.4f} over {len(lines)} lines; "
      f"solo peaks max {max(float(np.abs(w).max()) for w in solo.values()):.2f}")
other_seed = {ln["id"]: wave_of(convert(ln["src"], ln["tgt"], seed=8, steps=10).content) for ln in lines}
seed_dist = float(np.median([spec_l1(solo[i], other_seed[i]) for i in solo]))
print(f"CHECK baseline: spectral distance between two seeds, median {seed_dist:.3f}")

# 2. under concurrency rows batch, and every caller still gets its own line
def one(ln):
    r = convert(ln["src"], ln["tgt"], seed=7, steps=10)
    return ln["id"], r.status_code, int(r.headers.get("x-batch-size", 0)), wave_of(r.content) if r.status_code == 200 else None

jobs = lines * 4
t0 = time.time()
with ThreadPoolExecutor(16) as pool:
    results = list(pool.map(one, jobs))
dt = time.time() - t0
sizes = Counter(b for _, _, b, _ in results)
worst_c = min(corr(solo[i], w) for i, s, _, w in results if s == 200)
dists = sorted(((spec_l1(solo[i], w), i, b) for i, s, b, w in results if s == 200), reverse=True)
print(f"CHECK batch vs solo spectral distance: median {np.median([d[0] for d in dists]):.4f}, "
      f"worst {dists[0][0]:.4f} ({dists[0][1]}, batch {dists[0][2]}) vs {seed_dist:.3f} between seeds")
audio = sum(len(solo[i]) for i, s, _, _ in results) / 44100
print(f"CHECK concurrent: {len(jobs)} jobs in {dt:.1f}s = {len(jobs)/dt:.2f} clips/s, {audio/dt:.1f}x realtime; "
      f"statuses {Counter(s for _, s, _, _ in results)}; batch sizes {dict(sorted(sizes.items()))}; "
      f"worst corr vs solo {worst_c:.4f}")

# 3. the default seed repeats the result
a = convert(lines[1]["src"], lines[1]["tgt"], steps=10)
b = convert(lines[1]["src"], lines[1]["tgt"], steps=10)
print(f"CHECK repeat: same seed {a.headers['x-seed'] == b.headers['x-seed']}, corr {corr(wave_of(a.content), wave_of(b.content)):.4f}")

# 4. a source longer than one window goes through the chunked path: every copy of the
#    tiled line must come out as speech at the same level, and like its solo conversion
longest = max(lines, key=lambda ln: len(solo[ln["id"]]))
src_wave, rate = sf.read(io.BytesIO(longest["src"]), dtype="float32", always_2d=True)
copies = 7
tiled = np.tile(src_wave.mean(axis=1), copies)
buf = io.BytesIO(); sf.write(buf, tiled, rate, format="WAV", subtype="PCM_16")
t0 = time.time()
r = convert(buf.getvalue(), longest["tgt"], steps=10, seed=7)
out = wave_of(r.content) if r.status_code == 200 else np.zeros(copies)
seg = len(out) // copies
parts = [out[k * seg:(k + 1) * seg] for k in range(copies)]
rms = [float(np.sqrt(np.mean(p ** 2))) for p in parts]
ref = solo[longest["id"]]
print(f"CHECK long: status {r.status_code}, in {len(tiled)/rate:.1f}s -> out {len(out)/44100:.1f}s in {time.time()-t0:.1f}s, "
      f"finite {bool(np.isfinite(out).all())}, peak {float(np.abs(out).max()):.2f}; "
      f"copy rms {min(rms):.3f}-{max(rms):.3f} (solo {float(np.sqrt(np.mean(ref ** 2))):.3f}); "
      f"copy vs solo spectral distance {min(spec_l1(p, ref) for p in parts):.3f}-{max(spec_l1(p, ref) for p in parts):.3f}")

# 5. refusals
silence = io.BytesIO(); sf.write(silence, np.zeros(44100 * 3, dtype=np.float32), 44100, format="WAV", subtype="PCM_16")
print("CHECK silent target:", convert(lines[0]["src"], silence.getvalue()).status_code,
      "| garbage source:", convert(b"nope", lines[0]["tgt"]).status_code)
print("CHECK info after:", client.get(f"{base}/info").json().get("engine"))
