"""The one thread that owns the GPU: takes waiting jobs in batches and runs the engine."""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import Future
from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np

from .batching import Slot, pick_batch
from .settings import Settings

log = logging.getLogger(__name__)

HOP = 512
SAMPLE_RATE = 44100


class QueueFull(RuntimeError):
    """More jobs are waiting than the service is set to hold."""


class EngineLike(Protocol):
    def target(self, key: str, wave: np.ndarray) -> Any: ...
    def source_window(self, target: Any) -> int: ...
    def convert(self, target: Any, waves: list, seeds: list, steps: int, cfg: float) -> list: ...
    def convert_long(self, target: Any, wave: np.ndarray, seed: int, steps: int, cfg: float) -> np.ndarray: ...


@dataclass
class Job:
    source: np.ndarray
    target_key: str
    target_wave: np.ndarray
    seed: int
    steps: int
    cfg: float
    future: Future = field(default_factory=Future)

    @property
    def frames(self) -> int:
        return len(self.source) // HOP

    @property
    def key(self) -> tuple:
        return (self.target_key, self.steps, self.cfg)


@dataclass(frozen=True)
class Result:
    wave: np.ndarray
    batch_size: int


def _log_failure(exc: Exception) -> None:
    """A ValueError is the caller's input (answered with 400); anything else is ours."""
    if isinstance(exc, ValueError):
        log.info("conversion refused: %s", exc)
    else:
        log.error("conversion failed", exc_info=exc)


class BatchWorker(threading.Thread):
    """Jobs wait in arrival order; the oldest one picks its batch (see ``batching``)."""

    def __init__(self, engine: EngineLike, settings: Settings) -> None:
        super().__init__(name="seed-vc-worker", daemon=True)
        self.engine = engine
        self.settings = settings
        self._waiting: list[Job] = []
        self._wake = threading.Condition()
        self._stopping = False
        self.prompt_frames = int(settings.prompt_sec * SAMPLE_RATE) // HOP

    def submit(self, job: Job) -> Future:
        with self._wake:
            if len(self._waiting) >= self.settings.max_queue:
                raise QueueFull(f"{len(self._waiting)} jobs are already waiting")
            self._waiting.append(job)
            self._wake.notify()
        return job.future

    def queue_depth(self) -> int:
        with self._wake:
            return len(self._waiting)

    def stop(self) -> None:
        with self._wake:
            self._stopping = True
            self._wake.notify()

    def _slots(self) -> list[Slot]:
        window = 30 * SAMPLE_RATE // HOP - self.prompt_frames
        return [Slot(job.key, job.frames, job.frames <= window) for job in self._waiting]

    def _take(self) -> list[Job]:
        """Block until there is work; give a lone job a moment to find company."""
        with self._wake:
            while not self._waiting and not self._stopping:
                self._wake.wait()
            if self._stopping:
                return []
            deadline = time.monotonic() + self.settings.batch_wait_ms / 1000
            while True:
                picked = pick_batch(
                    self._slots(),
                    max_batch=self.settings.max_batch,
                    prompt_frames=self.prompt_frames,
                    max_pad_overhead=self.settings.max_pad_overhead,
                )
                remaining = deadline - time.monotonic()
                head_alone = not self._slots()[0].batchable
                if len(picked) >= self.settings.max_batch or head_alone or remaining <= 0:
                    break
                self._wake.wait(timeout=remaining)
                if self._stopping:
                    return []
            jobs = [self._waiting[i] for i in picked]
            for i in sorted(picked, reverse=True):
                del self._waiting[i]
            return jobs

    def _run_batch(self, jobs: list[Job]) -> None:
        head = jobs[0]
        target = self.engine.target(head.target_key, head.target_wave)
        if len(jobs) == 1 and head.frames > self.engine.source_window(target):
            wave = self.engine.convert_long(target, head.source, head.seed, head.steps, head.cfg)
            head.future.set_result(Result(wave, 1))
            return
        waves = self.engine.convert(
            target, [j.source for j in jobs], [j.seed for j in jobs], head.steps, head.cfg
        )
        for job, wave in zip(jobs, waves):
            job.future.set_result(Result(wave, len(jobs)))

    def run(self) -> None:
        while True:
            jobs = self._take()
            if not jobs:
                return
            try:
                self._run_batch(jobs)
            except Exception as exc:  # noqa: BLE001 - every job must get an answer
                pending = [j for j in jobs if not j.future.done()]
                if len(jobs) == 1:
                    _log_failure(exc)
                    pending[0].future.set_exception(exc)
                    continue
                # A batch can fail for a reason one row does not have (memory next to
                # another service, one bad source): give each row its own run.
                log.warning("batch of %d failed (%s); retrying rows alone", len(jobs), exc)
                for job in pending:
                    try:
                        self._run_batch([job])
                    except Exception as row_exc:  # noqa: BLE001
                        _log_failure(row_exc)
                        if not job.future.done():
                            job.future.set_exception(row_exc)
