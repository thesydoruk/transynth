# seed-vc-server

An HTTP service that converts a recorded line into another voice with the
[Seed-VC](https://github.com/Plachtaa/seed-vc) F0 model (44.1 kHz). The model stays in
memory, the target voice is prepared once and cached, and lines of one voice share a
diffusion batch.

It exists for dubbing: the original performance keeps its timing and intonation, the
timbre becomes that of a voice nobody owns, and the converted line is then the reference
for a TTS model.

## API

`POST /v1/convert` — multipart form:

| Field      |                 |                                                                     |
| ---------- | --------------- | ------------------------------------------------------------------- |
| `source`   | file            | the line to convert, any format libsndfile reads, 0.15–180 s        |
| `target`   | file            | the voice to convert it into, at least 1 s; the first 10 s are used |
| `steps`    | int, optional   | diffusion steps, default 30                                         |
| `cfg_rate` | float, optional | classifier-free guidance, default 0.7                               |
| `seed`     | int, optional   | noise seed; by default derived from the source bytes                |
| `format`   | `flac` or `wav` | default `flac`                                                      |

The answer is the audio (44.1 kHz mono, 16 bit) with `X-Seed`, `X-Steps`,
`X-Duration-Sec`, `X-Batch-Size` and `X-Target-Sha1` headers. The service keeps nothing:
both files travel with every request. The same source, target and settings give the same
result when the call runs alone; in a batch the result differs slightly with the batch
width (half-precision rounding), never with what the other rows hold.

`GET /health` answers 503 while the models load, 200 after. `GET /info` lists the
defaults and what the engine holds.

## What was measured (RTX 5090)

- Models load in about 7 s and take about 2 GB of VRAM; each batch row adds about 0.3 GB.
- One row already keeps the GPU 92–97% busy. A batch of four adds 5–15% throughput; the
  vocoder is slower batched, so it runs row by row.
- With a 10 s prompt, 10 steps convert about 6 clips of 3.8 s per second, 30 steps about 2.7.
- 10 and 30 steps score the same on speaker similarity to the target (ECAPA 0.69 / 0.68)
  and on F0 correlation with the source (0.96 / 0.97). A 6 s prompt and no guidance are worse.
- A row of a batch is bit-identical whatever the other rows hold. A batch differs from a
  solo run only by rounding: waveform correlation 0.89 at worst in half precision, 0.99 in
  full precision, which is twice slower (`SEED_VC_FP16=0`).
- Over HTTP, 80 concurrent requests at 10 steps: 6.4 clips/s in batches of four; a 48 s
  line converts in 1.6 s through the chunked path.

## Run

```sh
docker compose up -d --build
curl -sf http://127.0.0.1:8096/health
curl -s -o out.flac -F source=@line.wav -F target=@voice.wav http://127.0.0.1:8096/v1/convert
```

Settings are environment variables, see `.env.example`. Tests need no GPU:
`pip install -e ".[test]" && pytest`. `scripts/gpu_check.py` checks a running server end
to end on a GPU host.

## Licence

This folder is a separate program under its own licence, not part of Transynth's MIT code:
Transynth only calls it over HTTP.

GPL-3.0-or-later, as Seed-VC itself: `src/seed_vc_server/engine.py` is adapted from its
`inference.py`. The image clones Seed-VC at a pinned commit and downloads its weights
(GPL-3.0) and those of CAM++ (Apache-2.0), RMVPE (MIT), BigVGAN (MIT) and Whisper
(Apache-2.0) on first start.
