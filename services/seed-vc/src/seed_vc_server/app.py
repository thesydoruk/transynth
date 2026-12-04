"""HTTP API: ``GET /health``, ``GET /info``, ``POST /v1/convert``."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import threading
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Callable

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from . import __version__
from .audio import FORMATS, SAMPLE_RATE, AudioError, decode, encode, limit_peak
from .settings import Settings
from .worker import BatchWorker, EngineLike, Job, QueueFull

log = logging.getLogger(__name__)


def default_seed(source_bytes: bytes) -> int:
    """The same source always gets the same noise, so a repeated call repeats its result."""
    return int.from_bytes(hashlib.sha1(source_bytes).digest()[:4], "big")


class _Service:
    """Engine + worker, loaded in the background so the port answers while models load."""

    def __init__(self, settings: Settings, engine_factory: Callable[[Settings], EngineLike]) -> None:
        self.settings = settings
        self._factory = engine_factory
        self.engine: EngineLike | None = None
        self.worker: BatchWorker | None = None
        self.error: str | None = None
        self._targets: OrderedDict[str, np.ndarray] = OrderedDict()
        self._targets_lock = threading.Lock()

    def load(self) -> None:
        try:
            self.engine = self._factory(self.settings)
            self.worker = BatchWorker(self.engine, self.settings)
            self.worker.start()
        except Exception as exc:  # noqa: BLE001 - reported through /health
            log.exception("engine failed to load")
            self.error = f"{type(exc).__name__}: {exc}"

    def target_wave(self, data: bytes) -> tuple[str, np.ndarray]:
        """Decoded target by content hash; the same voice arrives with every request."""
        key = hashlib.sha1(data).hexdigest()
        with self._targets_lock:
            wave = self._targets.get(key)
            if wave is not None:
                self._targets.move_to_end(key)
                return key, wave
        wave = decode(data)
        with self._targets_lock:
            self._targets[key] = wave
            while len(self._targets) > self.settings.target_cache:
                self._targets.popitem(last=False)
        return key, wave


def _real_engine(settings: Settings) -> EngineLike:
    from .engine import Engine

    return Engine(settings)


def create_app(
    settings: Settings | None = None,
    engine_factory: Callable[[Settings], EngineLike] = _real_engine,
    *,
    background_load: bool = True,
) -> FastAPI:
    settings = settings or Settings.from_env()
    service = _Service(settings, engine_factory)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if background_load:
            threading.Thread(target=service.load, name="seed-vc-load", daemon=True).start()
        else:
            service.load()
        yield
        if service.worker is not None:
            service.worker.stop()

    app = FastAPI(title="seed-vc-server", version=__version__, lifespan=lifespan)

    @app.get("/health")
    def health() -> JSONResponse:
        if service.error:
            return JSONResponse({"status": "error", "error": service.error}, status_code=500)
        if service.worker is None:
            return JSONResponse({"status": "loading"}, status_code=503)
        return JSONResponse({"status": "ok", "queue": service.worker.queue_depth()})

    @app.get("/info")
    def info() -> dict:
        body = {
            "version": __version__,
            "defaults": {
                "steps": settings.steps,
                "cfg_rate": settings.cfg_rate,
                "prompt_sec": settings.prompt_sec,
                "max_batch": settings.max_batch,
            },
            "formats": sorted(FORMATS),
        }
        if service.engine is not None and hasattr(service.engine, "info"):
            body["engine"] = service.engine.info()
        return body

    @app.post("/v1/convert")
    async def convert(
        source: UploadFile = File(..., description="The line to convert (any libsndfile format)."),
        target: UploadFile = File(..., description="The voice to convert it into."),
        steps: int | None = Form(None, ge=1, le=100),
        cfg_rate: float | None = Form(None, ge=0.0, le=2.0),
        seed: int | None = Form(None, ge=0),
        format: str = Form("flac"),
    ) -> Response:
        if service.error:
            raise HTTPException(500, service.error)
        if service.worker is None:
            raise HTTPException(503, "engine is loading")
        if format not in FORMATS:
            raise HTTPException(400, f"format must be one of {sorted(FORMATS)}")
        source_bytes, target_bytes = await source.read(), await target.read()
        try:
            source_wave = await run_in_threadpool(decode, source_bytes)
            target_key, target_wave = await run_in_threadpool(service.target_wave, target_bytes)
        except AudioError as exc:
            raise HTTPException(400, str(exc)) from exc
        source_sec = len(source_wave) / SAMPLE_RATE
        if not settings.min_source_sec <= source_sec <= settings.max_source_sec:
            raise HTTPException(
                400,
                f"source is {source_sec:.2f} s; allowed {settings.min_source_sec}-{settings.max_source_sec} s",
            )
        if len(target_wave) / SAMPLE_RATE < settings.min_target_sec:
            raise HTTPException(400, f"target must be at least {settings.min_target_sec} s")
        job = Job(
            source=source_wave,
            target_key=target_key,
            target_wave=target_wave,
            seed=default_seed(source_bytes) if seed is None else seed,
            steps=settings.steps if steps is None else steps,
            cfg=settings.cfg_rate if cfg_rate is None else cfg_rate,
        )
        try:
            future = service.worker.submit(job)
        except QueueFull as exc:
            raise HTTPException(429, str(exc)) from exc
        try:
            result = await asyncio.wrap_future(future)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(500, f"conversion failed: {exc}") from exc
        body, media_type = await run_in_threadpool(encode, limit_peak(result.wave), format)
        return Response(
            body,
            media_type=media_type,
            headers={
                "X-Seed": str(job.seed),
                "X-Steps": str(job.steps),
                "X-Sample-Rate": str(SAMPLE_RATE),
                "X-Duration-Sec": f"{len(result.wave) / SAMPLE_RATE:.3f}",
                "X-Batch-Size": str(result.batch_size),
                "X-Target-Sha1": target_key,
            },
        )

    return app


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    settings = Settings.from_env()
    uvicorn.run(create_app(settings), host="0.0.0.0", port=settings.port, log_level="info")


if __name__ == "__main__":
    main()
