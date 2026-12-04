"""Service settings, read from the environment once at start."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _env(name: str, default: str) -> str:
    value = os.environ.get(name, "").strip()
    return value or default


@dataclass(frozen=True)
class Settings:
    """Defaults a request may override per call (steps, cfg) and limits it may not."""

    seed_vc_home: str = "/opt/seed-vc"
    port: int = 8096
    #: Diffusion steps. 30 is what the pilot was judged on by ear; 10 measured equal on
    #: ECAPA and F0 correlation and is three times faster, so a caller may ask for it.
    steps: int = 30
    cfg_rate: float = 0.7
    #: Seconds of the target voice used as the prompt. 10 s scored better than 25 s and 6 s.
    prompt_sec: float = 10.0
    #: Rows of one diffusion batch. The GPU is ~95% busy at one row; four add 5-15%.
    max_batch: int = 4
    #: How long the first job of a batch waits for same-voice company.
    batch_wait_ms: int = 30
    #: Padding a batch may add over running its rows alone (0.3 = 30% more frames).
    max_pad_overhead: float = 0.3
    max_queue: int = 256
    target_cache: int = 64
    max_source_sec: float = 180.0
    min_source_sec: float = 0.15
    min_target_sec: float = 1.0
    fp16: bool = True

    @staticmethod
    def from_env() -> "Settings":
        d = Settings()
        return Settings(
            seed_vc_home=_env("SEED_VC_HOME", d.seed_vc_home),
            port=int(_env("SEED_VC_PORT", str(d.port))),
            steps=int(_env("SEED_VC_STEPS", str(d.steps))),
            cfg_rate=float(_env("SEED_VC_CFG_RATE", str(d.cfg_rate))),
            prompt_sec=float(_env("SEED_VC_PROMPT_SEC", str(d.prompt_sec))),
            max_batch=int(_env("SEED_VC_MAX_BATCH", str(d.max_batch))),
            batch_wait_ms=int(_env("SEED_VC_BATCH_WAIT_MS", str(d.batch_wait_ms))),
            max_pad_overhead=float(_env("SEED_VC_MAX_PAD_OVERHEAD", str(d.max_pad_overhead))),
            max_queue=int(_env("SEED_VC_MAX_QUEUE", str(d.max_queue))),
            target_cache=int(_env("SEED_VC_TARGET_CACHE", str(d.target_cache))),
            max_source_sec=float(_env("SEED_VC_MAX_SOURCE_SEC", str(d.max_source_sec))),
            fp16=_env("SEED_VC_FP16", "1") not in ("0", "false", "no"),
        )
