"""Median pitch of a clip, measured in worker processes.

pYIN is CPU work of about 1.5 s per 20 s clip, and mostly Python: in threads, the
interpreter lock let a batch of 24 clips take half a minute on one core while the
GPU thread starved beside them (2026-12-09). Worker processes measure them in
parallel. This module imports nothing heavy, so a worker starts in a moment.

pYIN's inner loops are numba functions cached on disk. Workers that start with no
cache compile them at the same time and crash (segfault, 2026-12-09), so the pool
is only made after one measurement in the parent has written the cache.
"""

from __future__ import annotations

import logging
import multiprocessing
import threading
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool

import numpy as np

from .audio import ANALYSIS_RATE

log = logging.getLogger(__name__)

#: Pitch is reported in semitones above this frequency (A1), as the picking rules use it.
PITCH_REFERENCE_HZ = 55.0
PITCH_HOP = 160


def measure_pitch(wave: np.ndarray, fmin: float, fmax: float) -> tuple[float | None, float]:
    """Median pitch of the voiced frames (semitones re 55 Hz) and the voiced seconds."""
    import librosa

    f0, voiced, _ = librosa.pyin(wave, fmin=fmin, fmax=fmax, sr=ANALYSIS_RATE, hop_length=PITCH_HOP)
    values = f0[voiced]
    values = values[np.isfinite(values)]
    if values.size == 0:
        return None, 0.0
    semitones = 12 * np.log2(np.median(values) / PITCH_REFERENCE_HZ)
    return float(semitones), float(values.size * PITCH_HOP / ANALYSIS_RATE)


def pitch_pool(workers: int) -> ProcessPoolExecutor:
    """Processes for :func:`measure_pitch`. Spawned, not forked: the parent holds CUDA."""
    return ProcessPoolExecutor(max_workers=workers, mp_context=multiprocessing.get_context("spawn"))


def _warm_up(fmin: float, fmax: float) -> None:
    """Compile and cache the numba code once, here, before any worker needs it."""
    t = np.arange(ANALYSIS_RATE) / ANALYSIS_RATE
    measure_pitch((0.3 * np.sin(2 * np.pi * 220.0 * t)).astype(np.float32), fmin, fmax)


class PitchMeter:
    """:func:`measure_pitch` in a warmed-up process pool that is made again if it breaks."""

    def __init__(self, workers: int, fmin: float, fmax: float) -> None:
        self.workers, self.fmin, self.fmax = workers, fmin, fmax
        _warm_up(fmin, fmax)
        self._lock = threading.Lock()
        self._pool = pitch_pool(workers)

    def __call__(self, wave: np.ndarray) -> tuple[float | None, float]:
        pool = self._pool
        try:
            return pool.submit(measure_pitch, wave, self.fmin, self.fmax).result()
        except BrokenProcessPool:
            log.warning("pitch pool broke; starting a new one")
            with self._lock:
                if self._pool is pool:
                    self._pool = pitch_pool(self.workers)
            return self._pool.submit(measure_pitch, wave, self.fmin, self.fmax).result()
