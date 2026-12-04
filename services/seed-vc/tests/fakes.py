"""A stand-in engine: no torch, records what it was asked, answers with marked audio."""

from __future__ import annotations

import threading

import numpy as np

HOP = 512
WINDOW = 30 * 44100 // HOP


class FakeEngine:
    def __init__(self, settings=None, *, fail_batches: bool = False, hold: threading.Event | None = None):
        self.calls: list[tuple] = []
        self.fail_batches = fail_batches
        self.hold = hold
        self.prompt_frames = 861

    def target(self, key, wave):
        if len(wave) == 0:
            raise ValueError("the target voice has no voiced speech")
        return key

    def source_window(self, target):
        return WINDOW - self.prompt_frames

    def convert(self, target, waves, seeds, steps, cfg):
        if self.hold is not None:
            self.hold.wait(timeout=5)
        self.calls.append(("batch", target, len(waves), tuple(seeds), steps, cfg))
        if self.fail_batches and len(waves) > 1:
            raise RuntimeError("out of memory")
        # Each row answers with its own source scaled by its seed: a mix-up would show.
        return [w * 0.5 + (s % 7) * 0.01 for w, s in zip(waves, seeds)]

    def convert_long(self, target, wave, seed, steps, cfg):
        self.calls.append(("long", target, 1, (seed,), steps, cfg))
        return wave * 0.25

    def info(self):
        return {"device": "fake"}


def tone(seconds: float, level: float = 0.1, rate: int = 44100) -> np.ndarray:
    t = np.arange(int(seconds * rate)) / rate
    return (level * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
