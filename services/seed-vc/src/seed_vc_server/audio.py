"""Decode request audio to mono float32 at the model rate; encode the result."""

from __future__ import annotations

import io

import numpy as np
import soundfile as sf

SAMPLE_RATE = 44100
FORMATS = {"flac": ("FLAC", "audio/flac"), "wav": ("WAV", "audio/wav")}


class AudioError(ValueError):
    """The bytes are not audio this service can read."""


def decode(data: bytes, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """Mono float32 at ``sample_rate``. Channels are averaged."""
    if not data:
        raise AudioError("empty audio")
    try:
        with sf.SoundFile(io.BytesIO(data)) as handle:
            source_rate = handle.samplerate
            wave = handle.read(dtype="float32", always_2d=True).mean(axis=1)
    except Exception as exc:  # soundfile raises its own LibsndfileError
        raise AudioError(f"cannot decode audio: {exc}") from exc
    if wave.size == 0:
        raise AudioError("audio has no samples")
    if source_rate != sample_rate:
        import soxr

        wave = soxr.resample(wave, source_rate, sample_rate, quality="HQ")
    return np.ascontiguousarray(wave, dtype=np.float32)


def limit_peak(wave: np.ndarray, ceiling: float = 0.99) -> np.ndarray:
    """Scale a wave down when the vocoder overshot full scale; never up.

    Clipping would flatten the loudest peaks of a shouted line. A wave within range is
    returned untouched, so its level still follows the source.
    """
    peak = float(np.abs(wave).max()) if wave.size else 0.0
    return wave if peak <= ceiling else wave * (ceiling / peak)


def encode(wave: np.ndarray, fmt: str = "flac", sample_rate: int = SAMPLE_RATE) -> tuple[bytes, str]:
    """16-bit FLAC or WAV bytes and the media type."""
    container, media_type = FORMATS[fmt]
    buffer = io.BytesIO()
    sf.write(buffer, np.clip(wave, -1.0, 1.0), sample_rate, format=container, subtype="PCM_16")
    return buffer.getvalue(), media_type
