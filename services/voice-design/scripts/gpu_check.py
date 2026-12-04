"""End-to-end check of a running server on a GPU host.

  python scripts/gpu_check.py <base-url> [<pilot workdir>] [<out dir>]

The pilot workdir (optional) holds candidates.json, lines.tsv, lines/<id>_orig.wav and
design/<file>.wav from the 2026-12-02 pilot: the service must measure the same pitch and
the same similarity to the actor as the pilot scripts did.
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

base = sys.argv[1].rstrip("/")
work = Path(sys.argv[2]) if len(sys.argv) > 2 else None
out_dir = Path(sys.argv[3]) if len(sys.argv) > 3 else None
client = httpx.Client(timeout=600)

VOICES = [
    "A sturdy old rancher in his seventies with a low gravelly voice, calm and deliberate.",
    "A young woman in her early twenties, high bright voice, quick and chirpy.",
    "A disciplined officer in his thirties, clean bright tenor voice, crisp and formal.",
    "A tired nurse in her thirties, soft breathy mid voice, gentle and weary, slow.",
    "A burly dock worker in his forties with a very deep bass voice, heavy and chesty.",
    "A wry journalist in her thirties, cool dry low voice, clipped and ironic.",
    "A cheerful old grandfather in his late sixties, round warm voice, medium pace.",
    "A sharp-tongued trader in her thirties, nasal mid-high voice, fast and brash.",
]


def wait_ready(seconds=900):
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


def design(instruct, **extra):
    return client.post(f"{base}/v1/design", json={"instruct": instruct, **extra})


def embed(data: bytes):
    return client.post(f"{base}/v1/embed", files={"audio": ("a.wav", data)})


def cos(a, b):
    return float(np.dot(a, b))


print(f"ready after {wait_ready():.0f}s")
info = client.get(f"{base}/info").json()
print("info:", json.dumps({k: v for k, v in info["engine"].items() if k != "languages"}), "| languages:",
      ", ".join(info["engine"]["languages"]))

t0 = time.time()
solo = design(VOICES[0])
sec = float(solo.headers["x-duration-sec"])
print(f"CHECK solo: status {solo.status_code}, {sec:.1f}s of audio at {solo.headers['x-sample-rate']} Hz "
      f"in {time.time() - t0:.1f}s, {len(solo.content) / 1024:.0f} KiB, batch {solo.headers['x-batch-size']}")

t0 = time.time()
with ThreadPoolExecutor(16) as pool:
    answers = list(pool.map(design, VOICES * 2))
took = time.time() - t0
audio_sec = sum(float(r.headers["x-duration-sec"]) for r in answers if r.status_code == 200)
print(f"CHECK concurrent: {len(answers)} voices in {took:.1f}s = {audio_sec / took:.1f}x realtime; statuses "
      f"{Counter(r.status_code for r in answers)}; batch sizes "
      f"{dict(sorted(Counter(r.headers.get('x-batch-size') for r in answers).items()))}")
if out_dir:
    out_dir.mkdir(parents=True, exist_ok=True)
    for i, r in enumerate(answers[: len(VOICES)]):
        (out_dir / f"voice{i}.flac").write_bytes(r.content)

measured = [embed(r.content).json() for r in answers[: len(VOICES)]]
vectors = [np.array(m["embedding"]) for m in measured]
print("CHECK embed: dim", len(vectors[0]), "| norms", sorted({round(float(np.linalg.norm(v)), 3) for v in vectors}),
      "| pitch Hz", [m["pitch_hz"] for m in measured])
same = [cos(vectors[i], np.array(embed(answers[i + len(VOICES)].content).json()["embedding"])) for i in range(len(VOICES))]
other = [cos(vectors[i], vectors[j]) for i in range(len(VOICES)) for j in range(i)]
print(f"CHECK two samples of one description: cos median {np.median(same):.3f} (min {min(same):.3f}); "
      f"different descriptions: median {np.median(other):.3f} (max {max(other):.3f})")
again = np.array(embed(answers[0].content).json()["embedding"])
with ThreadPoolExecutor(8) as pool:
    crowd = list(pool.map(lambda r: embed(r.content).json(), answers[: len(VOICES)]))
drift = max(float(np.abs(np.array(c["embedding"]) - v).max()) for c, v in zip(crowd, vectors))
print(f"CHECK embed repeat: max diff {float(np.abs(again - vectors[0]).max()):.6f}; in a crowd: {drift:.6f}")

if work is not None:
    cands = json.loads((work / "candidates.json").read_text())
    rows = (work / "lines.tsv").read_text(encoding="utf-8").splitlines()
    head = rows[0].split("\t")
    lines = [dict(zip(head, r.split("\t"))) for r in rows[1:]]
    worst_pitch, worst_sim = 0.0, 0.0
    for role in ("MaleOld", "NPCFPiper"):
        actor = [np.array(embed((work / "lines" / f"{l['id']}_orig.wav").read_bytes()).json()["embedding"])
                 for l in lines if l["speaker"] == role]
        for cand in cands["cands"][role][:4]:
            got = embed((work / "design" / cand["file"]).read_bytes()).json()
            sim = sum(cos(np.array(got["embedding"]), a) for a in actor) / len(actor)
            worst_pitch = max(worst_pitch, abs(got["pitch_st"] - cand["pitch"]))
            worst_sim = max(worst_sim, abs(sim - cand["actor_sim"]))
    print(f"CHECK against the pilot (8 voices): pitch differs by at most {worst_pitch:.2f} st, "
          f"actor similarity by at most {worst_sim:.3f}")

silence = io.BytesIO()
sf.write(silence, np.zeros(32000, dtype=np.float32), 16000, format="WAV")
quiet = embed(silence.getvalue())
print("CHECK refusals: empty instruct", design("  ").status_code, "| unknown language",
      design("a voice", language="Klingon").status_code, "| garbage audio", embed(b"junk").status_code,
      "| silence pitch", quiet.json().get("pitch_st") if quiet.status_code == 200 else quiet.status_code)
print("CHECK info after:", json.dumps({k: v for k, v in client.get(f"{base}/info").json()["engine"].items()
                                       if k.startswith("vram")}))
