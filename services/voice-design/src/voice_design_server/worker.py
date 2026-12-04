"""The one thread that owns the GPU: takes waiting jobs of one kind in batches."""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import Future
from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np

from .settings import Settings

log = logging.getLogger(__name__)

DESIGN = "design"
EMBED = "embed"


class QueueFull(RuntimeError):
    """More jobs are waiting than the service is set to hold."""


class EngineLike(Protocol):
    def design(
        self, texts: list[str], instructs: list[str], languages: list[str]
    ) -> tuple[list[np.ndarray], int]: ...
    def embed(self, waves: list[np.ndarray]) -> list[np.ndarray]: ...
    def pitch(self, wave: np.ndarray) -> tuple[float | None, float]: ...


@dataclass
class Job:
    kind: str
    #: design: (text, instruct, language); embed: the 16 kHz wave.
    payload: Any
    future: Future = field(default_factory=Future)


@dataclass(frozen=True)
class Result:
    value: Any
    batch_size: int


def _log_failure(kind: str, exc: Exception) -> None:
    """A ValueError is the caller's input (answered with 400); anything else is ours."""
    if isinstance(exc, ValueError):
        log.info("%s refused: %s", kind, exc)
    else:
        log.error("%s failed", kind, exc_info=exc)


class BatchWorker(threading.Thread):
    """Jobs wait in arrival order; the oldest one takes the waiting jobs of its kind with it."""

    def __init__(self, engine: EngineLike, settings: Settings) -> None:
        super().__init__(name="voice-design-worker", daemon=True)
        self.engine = engine
        self.settings = settings
        self._waiting: list[Job] = []
        self._wake = threading.Condition()
        self._stopping = False
        self._limits = {DESIGN: settings.design_batch, EMBED: settings.embed_batch}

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

    def _pick(self) -> list[int]:
        kind = self._waiting[0].kind
        same = [i for i, job in enumerate(self._waiting) if job.kind == kind]
        return same[: self._limits[kind]]

    def _take(self) -> list[Job]:
        """Block until there is work; give a lone job a moment to find company."""
        with self._wake:
            while not self._waiting and not self._stopping:
                self._wake.wait()
            if self._stopping:
                return []
            deadline = time.monotonic() + self.settings.batch_wait_ms / 1000
            while True:
                picked = self._pick()
                remaining = deadline - time.monotonic()
                if len(picked) >= self._limits[self._waiting[0].kind] or remaining <= 0:
                    break
                self._wake.wait(timeout=remaining)
                if self._stopping:
                    return []
            jobs = [self._waiting[i] for i in picked]
            for i in sorted(picked, reverse=True):
                del self._waiting[i]
            return jobs

    def _run_batch(self, jobs: list[Job]) -> None:
        if jobs[0].kind == DESIGN:
            texts, instructs, languages = (list(column) for column in zip(*(j.payload for j in jobs)))
            waves, sample_rate = self.engine.design(texts, instructs, languages)
            values = [(wave, sample_rate) for wave in waves]
        else:
            values = self.engine.embed([j.payload for j in jobs])
        if len(values) != len(jobs):
            raise RuntimeError(f"engine answered {len(values)} rows for a batch of {len(jobs)}")
        for job, value in zip(jobs, values):
            job.future.set_result(Result(value, len(jobs)))

    def run(self) -> None:
        while True:
            jobs = self._take()
            if not jobs:
                return
            kind = jobs[0].kind
            try:
                self._run_batch(jobs)
            except Exception as exc:  # noqa: BLE001 - every job must get an answer
                pending = [j for j in jobs if not j.future.done()]
                if len(jobs) == 1:
                    _log_failure(kind, exc)
                    pending[0].future.set_exception(exc)
                    continue
                # A batch can fail for a reason one row does not have (memory, one bad
                # input): give each row its own run.
                log.warning("%s batch of %d failed (%s); retrying rows alone", kind, len(jobs), exc)
                for job in pending:
                    try:
                        self._run_batch([job])
                    except Exception as row_exc:  # noqa: BLE001
                        _log_failure(kind, row_exc)
                        if not job.future.done():
                            job.future.set_exception(row_exc)
