"""Service settings, read from the environment once at start."""

from __future__ import annotations

import os
from dataclasses import dataclass

#: What a designed voice says when the caller sends no text: about 20 s of ordinary
#: speech, long enough for a 10 s voice-conversion prompt with room to choose from.
DEFAULT_TEXT = (
    "Listen, I've been walking these roads since before the bombs fell, and I can tell you one "
    "thing for certain: nobody out here gives anything away for free. You want clean water? You "
    "trade for it. You want a safe place to sleep? You fight for it. So, are you going to stand "
    "there all day, or are you going to help me carry these crates?"
)


def _env(name: str, default: str) -> str:
    value = os.environ.get(name, "").strip()
    return value or default


@dataclass(frozen=True)
class Settings:
    port: int = 8097
    model: str = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
    speaker_model: str = "speechbrain/spkrec-ecapa-voxceleb"
    models_dir: str = "/models"
    #: Voices generated in one model call; the library batches a list natively.
    design_batch: int = 8
    #: Clips embedded in one call. The speaker model is small, so this is about latency.
    embed_batch: int = 16
    #: How long the first job of a batch waits for company of its kind.
    batch_wait_ms: int = 50
    max_queue: int = 256
    max_text_chars: int = 1200
    max_instruct_chars: int = 1000
    min_audio_sec: float = 0.5
    max_audio_sec: float = 120.0
    #: Pitch is searched in this range (Hz); it covers adult speech with margin.
    pitch_fmin: float = 60.0
    pitch_fmax: float = 600.0
    #: Processes that measure pitch; a batch of 24 samples is measured 24 at once at most.
    pitch_workers: int = 12
    bf16: bool = True

    @staticmethod
    def from_env() -> "Settings":
        d = Settings()
        return Settings(
            port=int(_env("VOICE_DESIGN_PORT", str(d.port))),
            model=_env("VOICE_DESIGN_MODEL", d.model),
            speaker_model=_env("VOICE_DESIGN_SPEAKER_MODEL", d.speaker_model),
            models_dir=_env("VOICE_DESIGN_MODELS_DIR", d.models_dir),
            design_batch=int(_env("VOICE_DESIGN_BATCH", str(d.design_batch))),
            embed_batch=int(_env("VOICE_DESIGN_EMBED_BATCH", str(d.embed_batch))),
            batch_wait_ms=int(_env("VOICE_DESIGN_BATCH_WAIT_MS", str(d.batch_wait_ms))),
            max_queue=int(_env("VOICE_DESIGN_MAX_QUEUE", str(d.max_queue))),
            pitch_workers=max(1, int(_env("VOICE_DESIGN_PITCH_WORKERS", str(d.pitch_workers)))),
            bf16=_env("VOICE_DESIGN_BF16", "1") not in ("0", "false", "no"),
        )
