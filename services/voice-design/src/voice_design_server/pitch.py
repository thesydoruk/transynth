"""Median pitch of a clip, measured in worker processes.

pYIN is CPU work of about 1.5 s per 20 s clip, and mostly Python: in threads, the
interpreter lock let a batch of 24 clips take half a minute on one core while the
GPU thread starved beside them (2026-12-09). Worker processes measure them in
parallel. This module imports nothing heavy, so a worker starts in a moment.
"""

from __future__ import annotations

import multiprocessing
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from .audio import ANALYSIS_RATE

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
