# voice-design-server

An HTTP service that makes a voice nobody owns from a description, with
[Qwen3-TTS VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign), and
measures a voice: an ECAPA speaker embedding and the median pitch. Transynth uses the
measurements to pick, among several samples, a voice far enough from the original actor
and from the other designed voices.

The service keeps nothing. A designed voice is a sample of the model, not a function of
the request: the caller stores the audio it likes and uses that file from then on.

## API

`POST /v1/design` — JSON:

| Field      |                  |                                                            |
| ---------- | ---------------- | ---------------------------------------------------------- |
| `instruct` | string           | the voice in words: who speaks, age, pitch, timbre, pace   |
| `text`     | string, optional | what the voice says; by default about 20 s of plain speech |
| `language` | string           | default `English`; `GET /info` lists the supported ones    |
| `format`   | `flac` or `wav`  | default `flac`                                             |

The answer is the audio (mono, 16 bit) with `X-Sample-Rate`, `X-Duration-Sec` and
`X-Batch-Size` headers. Requests that wait together are generated in one model call.

`POST /v1/embed` — multipart form with one file, `audio` (0.5–120 s). The answer:

```json
{
  "embedding": [0.01, "… 192 numbers, unit length"],
  "model": "speechbrain/spkrec-ecapa-voxceleb",
  "pitch_st": 17.3,
  "pitch_hz": 149.4,
  "voiced_sec": 12.4,
  "duration_sec": 19.84
}
```

The cosine of two embeddings is the similarity of two voices. `pitch_st` is the median of
the voiced frames in semitones above 55 Hz, `null` when nothing is voiced. An embedding
does not depend on what else was waiting: clips are encoded one by one.

`GET /health` answers 503 while the models load, 200 after. `GET /info` lists the
defaults, the languages and the memory the engine holds.

## Run

```sh
docker compose up -d --build
curl -sf http://127.0.0.1:8097/health
curl -s -o voice.flac -H 'content-type: application/json' \
  -d '{"instruct": "An old rancher with a low gravelly voice, calm and slow."}' \
  http://127.0.0.1:8097/v1/design
curl -s -F audio=@voice.flac http://127.0.0.1:8097/v1/embed
```

Settings are environment variables, see `.env.example`. Tests need no GPU:
`pip install -e ".[test]" && pytest`. `scripts/gpu_check.py` checks a running server end
to end on a GPU host.

## Models

Qwen3-TTS (Apache-2.0) and SpeechBrain's ECAPA-TDNN trained on VoxCeleb (Apache-2.0) are
downloaded on first start into `./models`.
