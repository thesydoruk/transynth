"""The Seed-VC F0 model held in memory, with batched conversion.

Adapted from ``inference.py`` of Seed-VC (https://github.com/Plachtaa/seed-vc, GPL-3.0):
the same models and the same maths, restructured so that the model loads once, the target
voice is prepared once and cached, and several sources of one voice share a diffusion
batch. Measured on an RTX 5090: a row of a batch comes out bit-identical whatever the
other rows hold, and a batch differs from a solo run only by padding numerics.
"""

from __future__ import annotations

import logging
import sys
from collections import OrderedDict
from dataclasses import dataclass

import numpy as np
import torch
import torchaudio

from .settings import Settings

log = logging.getLogger(__name__)

SR = 44100
HOP = 512
SR_16K = 16000
#: Frames one diffusion window holds (prompt + source), as upstream: 30 s.
MAX_CONTEXT = SR // HOP * 30
#: Frames two neighbouring chunks of a long source share, cross-faded in the waveform.
OVERLAP = 16
WHISPER_WINDOW = SR_16K * 30
WHISPER_OVERLAP_SEC = 5

DIT_REPO = "Plachta/Seed-VC"
DIT_CHECKPOINT = "DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema_v2.pth"
DIT_CONFIG = "config_dit_mel_seed_uvit_whisper_base_f0_44k.yml"


@dataclass
class Target:
    """A target voice prepared for prompting: everything that does not depend on the source."""

    mel: torch.Tensor
    style: torch.Tensor
    prompt: torch.Tensor
    log_f0_median: torch.Tensor

    @property
    def frames(self) -> int:
        return self.mel.size(2)


class Engine:
    """Loads the models and converts. Not thread-safe: one worker thread owns it."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self._targets: OrderedDict[str, Target] = OrderedDict()
        self._load()

    # ── loading ────────────────────────────────────────────────────────────────────────

    def _load(self) -> None:
        if self.settings.seed_vc_home not in sys.path:
            sys.path.insert(0, self.settings.seed_vc_home)
        import yaml
        from huggingface_hub import hf_hub_download
        from modules.audio import mel_spectrogram
        from modules.bigvgan import bigvgan
        from modules.campplus.DTDNN import CAMPPlus
        from modules.commons import build_model, load_checkpoint, recursive_munch
        from modules.rmvpe import RMVPE
        from transformers import AutoFeatureExtractor, WhisperModel

        checkpoint = hf_hub_download(DIT_REPO, DIT_CHECKPOINT)
        with open(hf_hub_download(DIT_REPO, DIT_CONFIG), encoding="utf-8") as handle:
            config = yaml.safe_load(handle)
        spect = config["preprocess_params"]["spect_params"]
        if config["preprocess_params"]["sr"] != SR or spect["hop_length"] != HOP:
            raise RuntimeError("the checkpoint is not the 44.1 kHz / hop 512 F0 model")

        params = recursive_munch(config["model_params"])
        params.dit_type = "DiT"
        model = build_model(params, stage="DiT")
        model, _, _, _ = load_checkpoint(
            model, None, checkpoint, load_only_params=True, ignore_modules=[], is_distributed=False
        )
        for key in model:
            model[key].eval()
            model[key].to(self.device)
        model.cfm.estimator.setup_caches(
            max_batch_size=2 * max(self.settings.max_batch, 1), max_seq_length=8192
        )
        self.model = model

        rmvpe = RMVPE(
            hf_hub_download("lj1995/VoiceConversionWebUI", "rmvpe.pt"), is_half=False, device=self.device
        )
        self._f0 = rmvpe.infer_from_audio

        campplus = CAMPPlus(feat_dim=80, embedding_size=192)
        campplus.load_state_dict(
            torch.load(hf_hub_download("funasr/campplus", "campplus_cn_common.bin"), map_location="cpu")
        )
        self._campplus = campplus.eval().to(self.device)

        vocoder = bigvgan.BigVGAN.from_pretrained(params.vocoder.name, use_cuda_kernel=False)
        vocoder.remove_weight_norm()
        self._vocoder = vocoder.eval().to(self.device)

        whisper_name = params.speech_tokenizer.name
        whisper = WhisperModel.from_pretrained(whisper_name, torch_dtype=torch.float16).to(self.device)
        del whisper.decoder
        self._whisper = whisper
        self._whisper_features = AutoFeatureExtractor.from_pretrained(whisper_name)

        fmax = spect.get("fmax", "None")
        mel_args = {
            "n_fft": spect["n_fft"],
            "win_size": spect["win_length"],
            "hop_size": spect["hop_length"],
            "num_mels": spect["n_mels"],
            "sampling_rate": SR,
            "fmin": spect.get("fmin", 0),
            "fmax": None if fmax == "None" else 8000,
            "center": False,
        }
        self._mel = lambda wave: mel_spectrogram(wave, **mel_args)
        self.models = {"dit": DIT_CHECKPOINT, "vocoder": params.vocoder.name, "content": whisper_name}
        log.info("seed-vc engine loaded on %s", self.device)

    # ── features ───────────────────────────────────────────────────────────────────────

    def _semantic(self, waves_16k: list[np.ndarray]) -> list[torch.Tensor]:
        """Whisper encoder features, one row per wave of at most 30 s."""
        inputs = self._whisper_features(
            waves_16k, return_tensors="pt", return_attention_mask=True, sampling_rate=SR_16K
        )
        features = self._whisper._mask_input_features(
            inputs.input_features, attention_mask=inputs.attention_mask
        ).to(self.device)
        hidden = self._whisper.encoder(
            features.to(self._whisper.encoder.dtype), return_dict=True
        ).last_hidden_state.float()
        return [hidden[i : i + 1, : len(wave) // 320 + 1] for i, wave in enumerate(waves_16k)]

    def _semantic_long(self, wave_16k: np.ndarray) -> torch.Tensor:
        """Features of a wave longer than Whisper's 30 s window: overlapping windows."""
        keep_from = 50 * WHISPER_OVERLAP_SEC
        tail = SR_16K * WHISPER_OVERLAP_SEC
        parts: list[torch.Tensor] = []
        chunk = wave_16k[:WHISPER_WINDOW]
        position = len(chunk)
        parts.append(self._semantic([chunk])[0])
        while position < len(wave_16k):
            fresh = wave_16k[position : position + WHISPER_WINDOW - tail]
            chunk = np.concatenate([chunk[-tail:], fresh])
            parts.append(self._semantic([chunk])[0][:, keep_from:])
            position += len(fresh)
        return torch.cat(parts, dim=1)

    def _f0_of(self, wave_16k: torch.Tensor) -> torch.Tensor:
        return torch.from_numpy(self._f0(wave_16k, thred=0.03)).to(self.device)[None]

    @torch.inference_mode()
    def target(self, key: str, wave: np.ndarray) -> Target:
        """The prepared target voice for ``key`` (a hash of its audio); cached."""
        cached = self._targets.get(key)
        if cached is not None:
            self._targets.move_to_end(key)
            return cached
        ref = torch.from_numpy(wave[: int(SR * self.settings.prompt_sec)])[None].float().to(self.device)
        ref_16k = torchaudio.functional.resample(ref, SR, SR_16K)
        semantic = self._semantic([ref_16k[0].cpu().numpy()])[0]
        mel = self._mel(ref)
        fbank = torchaudio.compliance.kaldi.fbank(
            ref_16k, num_mel_bins=80, dither=0, sample_frequency=SR_16K
        )
        style = self._campplus((fbank - fbank.mean(dim=0, keepdim=True)).unsqueeze(0))
        f0 = self._f0_of(ref_16k[0])
        voiced = f0[f0 > 1]
        if voiced.numel() == 0:
            raise ValueError("the target voice has no voiced speech")
        prompt = self.model.length_regulator(
            semantic, ylens=torch.LongTensor([mel.size(2)]).to(self.device), n_quantizers=3, f0=f0
        )[0]
        prepared = Target(mel, style, prompt, torch.median(torch.log(voiced + 1e-5)))
        self._targets[key] = prepared
        while len(self._targets) > self.settings.target_cache:
            self._targets.popitem(last=False)
        return prepared

    def _conditions(self, target: Target, waves: list[np.ndarray]) -> list[torch.Tensor]:
        """Content + pitch condition per source, its pitch level moved to the target's."""
        prepared = []
        for wave in waves:
            source = torch.from_numpy(wave)[None].float().to(self.device)
            prepared.append((torchaudio.functional.resample(source, SR, SR_16K), self._mel(source).size(2)))
        short = [i for i, (w16, _) in enumerate(prepared) if w16.size(-1) <= WHISPER_WINDOW]
        semantic: dict[int, torch.Tensor] = {}
        if short:
            rows = self._semantic([prepared[i][0][0].cpu().numpy() for i in short])
            semantic.update(zip(short, rows))
        for i, (w16, _) in enumerate(prepared):
            if i not in semantic:
                semantic[i] = self._semantic_long(w16[0].cpu().numpy())
        conditions = []
        for i, (w16, mel_frames) in enumerate(prepared):
            f0 = self._f0_of(w16[0])
            log_f0 = torch.log(f0 + 1e-5)
            voiced = f0 > 1
            shifted = log_f0.clone()
            if voiced.any():
                shifted[voiced] = log_f0[voiced] - torch.median(log_f0[voiced]) + target.log_f0_median
            conditions.append(
                self.model.length_regulator(
                    semantic[i],
                    ylens=torch.LongTensor([mel_frames]).to(self.device),
                    n_quantizers=3,
                    f0=torch.exp(shifted),
                )[0]
            )
        return conditions

    # ── diffusion ──────────────────────────────────────────────────────────────────────

    def _diffuse(
        self, target: Target, conditions: list[torch.Tensor], seeds: list[int], steps: int, cfg: float
    ) -> list[np.ndarray]:
        """One padded batch through the flow-matching sampler, then the vocoder row by row."""
        prompt_frames = target.frames
        lengths = [c.size(1) for c in conditions]
        if prompt_frames + max(lengths) > MAX_CONTEXT:
            raise ValueError("source does not fit one diffusion window")
        rows, width = len(conditions), prompt_frames + max(lengths)
        channels = self.model.cfm.in_channels
        mu = torch.zeros(rows, width, conditions[0].size(2), device=self.device)
        x = torch.zeros(rows, channels, width, device=self.device)
        for i, condition in enumerate(conditions):
            mu[i, :prompt_frames] = target.prompt[0]
            mu[i, prompt_frames : prompt_frames + lengths[i]] = condition[0]
            # Noise is drawn per row at the row's own length: a row's result then does
            # not depend on what it was batched with.
            generator = torch.Generator(device=self.device).manual_seed(int(seeds[i]))
            x[i, :, : prompt_frames + lengths[i]] = torch.randn(
                channels, prompt_frames + lengths[i], generator=generator, device=self.device
            )
        if self.model.cfm.zero_prompt_speech_token:
            mu[..., :prompt_frames] = 0
        x_lens = torch.LongTensor([prompt_frames + n for n in lengths]).to(self.device)
        prompt_x = torch.zeros_like(x)
        prompt_x[..., :prompt_frames] = target.mel[..., :prompt_frames]
        x[..., :prompt_frames] = 0
        style = target.style.expand(rows, -1)
        estimator = self.model.cfm.estimator
        t_span = torch.linspace(0, 1, steps + 1, device=self.device)
        t = t_span[0]
        if cfg > 0:
            both_prompt = torch.cat([prompt_x, torch.zeros_like(prompt_x)])
            both_style = torch.cat([style, torch.zeros_like(style)])
            both_mu = torch.cat([mu, torch.zeros_like(mu)])
            both_lens = torch.cat([x_lens, x_lens])
        dtype = torch.float16 if self.settings.fp16 else torch.float32
        with torch.autocast(device_type=self.device.type, dtype=dtype):
            for step in range(1, steps + 1):
                dt = t_span[step] - t_span[step - 1]
                if cfg > 0:
                    out = estimator(
                        torch.cat([x, x]), both_prompt, both_lens, t.expand(2 * rows), both_style, both_mu
                    )
                    cond, uncond = out.chunk(2, dim=0)
                    x = x + dt * ((1.0 + cfg) * cond - cfg * uncond)
                else:
                    x = x + dt * estimator(x, prompt_x, x_lens, t.expand(rows), style, mu)
                t = t + dt
                x[:, :, :prompt_frames] = 0
        mel = x[:, :, prompt_frames:].float()
        # The vocoder is slower batched than row by row, and a row alone needs no padding.
        return [
            self._vocoder(mel[i : i + 1, :, :n])[0, 0, : n * HOP].float().cpu().numpy()
            for i, n in enumerate(lengths)
        ]

    # ── public ─────────────────────────────────────────────────────────────────────────

    def source_window(self, target: Target) -> int:
        """Source frames one diffusion window holds next to this target's prompt."""
        return MAX_CONTEXT - target.frames

    @torch.inference_mode()
    def convert(
        self, target: Target, waves: list[np.ndarray], seeds: list[int], steps: int, cfg: float
    ) -> list[np.ndarray]:
        """Sources that each fit one window, converted in one batch."""
        return self._diffuse(target, self._conditions(target, waves), seeds, steps, cfg)

    @torch.inference_mode()
    def convert_long(self, target: Target, wave: np.ndarray, seed: int, steps: int, cfg: float) -> np.ndarray:
        """A source longer than one window: overlapping chunks, cross-faded."""
        condition = self._conditions(target, [wave])[0]
        window = self.source_window(target)
        overlap = OVERLAP * HOP
        pieces: list[np.ndarray] = []
        previous: np.ndarray | None = None
        done, index = 0, 0
        while done < condition.size(1):
            chunk = condition[:, done : done + window]
            last = done + window >= condition.size(1)
            wave_out = self._diffuse(target, [chunk], [seed + index], steps, cfg)[0]
            if previous is not None:
                n = min(overlap, len(wave_out))
                fade_in = np.cos(np.linspace(np.pi / 2, 0, overlap)) ** 2
                fade_out = np.cos(np.linspace(0, np.pi / 2, overlap)) ** 2
                wave_out[:n] = wave_out[:n] * fade_in[:n] + (previous * fade_out)[:n]
            if last:
                pieces.append(wave_out)
                break
            pieces.append(wave_out[:-overlap])
            previous = wave_out[-overlap:].copy()
            done += chunk.size(1) - OVERLAP
            index += 1
        return np.concatenate(pieces)

    def info(self) -> dict:
        memory = torch.cuda.memory_allocated() // 2**20 if self.device.type == "cuda" else 0
        return {
            "device": str(self.device),
            "models": self.models,
            "sample_rate": SR,
            "targets_cached": len(self._targets),
            "vram_allocated_mb": int(memory),
        }
