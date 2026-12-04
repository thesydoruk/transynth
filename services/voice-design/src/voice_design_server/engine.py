"""The models: Qwen3-TTS VoiceDesign makes a voice from a description, ECAPA measures one."""

from __future__ import annotations

import logging
import os

import numpy as np
import torch

from .audio import ANALYSIS_RATE
from .settings import Settings

log = logging.getLogger(__name__)

#: Pitch is reported in semitones above this frequency (A1), as the picking rules use it.
PITCH_REFERENCE_HZ = 55.0
PITCH_HOP = 160


class Engine:
    def __init__(self, settings: Settings) -> None:
        from qwen_tts import Qwen3TTSModel
        from speechbrain.inference.speaker import EncoderClassifier

        self.settings = settings
        on_gpu = torch.cuda.is_available()
        self.device = "cuda:0" if on_gpu else "cpu"
        dtype = torch.bfloat16 if on_gpu and settings.bf16 else torch.float32
        self.model = Qwen3TTSModel.from_pretrained(
            settings.model, device_map=self.device, dtype=dtype
        )
        self.speaker = EncoderClassifier.from_hparams(
            source=settings.speaker_model,
            savedir=os.path.join(settings.models_dir, "speechbrain", settings.speaker_model.split("/")[-1]),
            run_opts={"device": self.device},
        )
        self.languages = sorted(str(name) for name in (self.model.get_supported_languages() or []))
        log.info("voice-design engine loaded on %s (%s)", self.device, dtype)

    def design(self, texts: list[str], instructs: list[str], languages: list[str]) -> tuple[list[np.ndarray], int]:
        """One voice per row; rows are independent samples of the model."""
        waves, sample_rate = self.model.generate_voice_design(
            text=texts, language=languages, instruct=instructs
        )
        return [np.asarray(w, dtype=np.float32).reshape(-1) for w in waves], int(sample_rate)

    @torch.inference_mode()
    def embed(self, waves: list[np.ndarray]) -> list[np.ndarray]:
        """Unit-length speaker embeddings of 16 kHz mono clips, one model call per clip.

        Clips are not padded into one batch: the model normalises over the padded length,
        and an embedding must not depend on what else was waiting.
        """
        out = []
        for wave in waves:
            tensor = torch.from_numpy(wave).unsqueeze(0).to(self.device)
            vector = self.speaker.encode_batch(tensor).squeeze().float()
            out.append((vector / vector.norm()).cpu().numpy())
        return out

    def pitch(self, wave: np.ndarray) -> tuple[float | None, float]:
        """Median pitch of the voiced frames (semitones re 55 Hz) and the voiced seconds."""
        import librosa

        f0, voiced, _ = librosa.pyin(
            wave,
            fmin=self.settings.pitch_fmin,
            fmax=self.settings.pitch_fmax,
            sr=ANALYSIS_RATE,
            hop_length=PITCH_HOP,
        )
        values = f0[voiced]
        values = values[np.isfinite(values)]
        if values.size == 0:
            return None, 0.0
        semitones = 12 * np.log2(np.median(values) / PITCH_REFERENCE_HZ)
        return float(semitones), float(values.size * PITCH_HOP / ANALYSIS_RATE)

    def info(self) -> dict:
        body = {
            "device": self.device,
            "models": {"design": self.settings.model, "speaker": self.settings.speaker_model},
            "languages": self.languages,
        }
        if self.device != "cpu":
            body["vram_allocated_mb"] = round(torch.cuda.memory_allocated() / 2**20)
            body["vram_peak_mb"] = round(torch.cuda.max_memory_allocated() / 2**20)
        return body
