"""A stand-in engine: no torch, records what it was asked, answers with marked data."""

from __future__ import annotations

import threading

import numpy as np

RATE = 24000


class FakeEngine:
    def __init__(self, settings=None, *, fail_batches: bool = False, hold: threading.Event | None = None):
        self.calls: list[tuple] = []
        self.fail_batches = fail_batches
        self.hold = hold

    def design(self, texts, instructs, languages):
        if self.hold is not None:
            self.hold.wait(timeout=5)
        self.calls.append(("design", len(texts), tuple(instructs)))
        if self.fail_batches and len(texts) > 1:
            raise RuntimeError("out of memory")
        if any(language == "Klingon" for language in languages):
            raise ValueError("Unsupported language: Klingon")
        # Each row's length is its instruct's length in tenths of a second: a mix-up shows.
        return [np.full(len(i) * RATE // 10, 0.1, dtype=np.float32) for i in instructs], RATE

    def embed(self, waves):
        self.calls.append(("embed", len(waves)))
        return [np.array([len(w), 1.0, 0.0], dtype=np.float32) / np.hypot(len(w), 1.0) for w in waves]

    def pitch(self, wave):
        return (None, 0.0) if not np.any(wave) else (12.0, len(wave) / 16000)

    def info(self):
        return {"device": "fake", "languages": ["english"]}


def tone(seconds: float, level: float = 0.1, rate: int = 16000) -> np.ndarray:
    t = np.arange(int(seconds * rate)) / rate
    return (level * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
