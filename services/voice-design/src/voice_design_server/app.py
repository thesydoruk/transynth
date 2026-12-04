"""HTTP API: ``GET /health``, ``GET /info``, ``POST /v1/design``, ``POST /v1/embed``."""

from __future__ import annotations

import asyncio
import logging
import threading
from contextlib import asynccontextmanager
from typing import Callable

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import __version__
from .audio import ANALYSIS_RATE, FORMATS, AudioError, decode, encode, limit_peak
from .settings import DEFAULT_TEXT, Settings
from .worker import DESIGN, EMBED, BatchWorker, EngineLike, Job, QueueFull

log = logging.getLogger(__name__)


class DesignRequest(BaseModel):
    #: The voice in words: who speaks, age, pitch, timbre, pace, manner.
    instruct: str = Field(min_length=1)
    #: What the voice says; the default is about 20 s of ordinary speech.
    text: str | None = None
    language: str = "English"
    format: str = "flac"


class _Service:
    """Engine + worker, loaded in the background so the port answers while models load."""

    def __init__(self, settings: Settings, engine_factory: Callable[[Settings], EngineLike]) -> None:
        self.settings = settings
        self._factory = engine_factory
        self.engine: EngineLike | None = None
        self.worker: BatchWorker | None = None
        self.error: str | None = None

    def load(self) -> None:
        try:
            self.engine = self._factory(self.settings)
            self.worker = BatchWorker(self.engine, self.settings)
            self.worker.start()
        except Exception as exc:  # noqa: BLE001 - reported through /health
            log.exception("engine failed to load")
            self.error = f"{type(exc).__name__}: {exc}"

    def ready(self) -> BatchWorker:
        if self.error:
            raise HTTPException(500, self.error)
        if self.worker is None:
            raise HTTPException(503, "engine is loading")
        return self.worker


def _real_engine(settings: Settings) -> EngineLike:
    from .engine import Engine

    return Engine(settings)


async def _run(worker: BatchWorker, job: Job, what: str):
    try:
        future = worker.submit(job)
    except QueueFull as exc:
        raise HTTPException(429, str(exc)) from exc
    try:
        return await asyncio.wrap_future(future)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"{what} failed: {exc}") from exc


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
            threading.Thread(target=service.load, name="voice-design-load", daemon=True).start()
        else:
            service.load()
        yield
        if service.worker is not None:
            service.worker.stop()

    app = FastAPI(title="voice-design-server", version=__version__, lifespan=lifespan)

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
                "text": DEFAULT_TEXT,
                "language": "English",
                "design_batch": settings.design_batch,
                "embed_batch": settings.embed_batch,
            },
            "formats": sorted(FORMATS),
        }
        if service.engine is not None and hasattr(service.engine, "info"):
            body["engine"] = service.engine.info()
        return body

    @app.post("/v1/design")
    async def design(request: DesignRequest) -> Response:
        worker = service.ready()
        if request.format not in FORMATS:
            raise HTTPException(400, f"format must be one of {sorted(FORMATS)}")
        instruct = request.instruct.strip()
        text = (request.text or "").strip() or DEFAULT_TEXT
        if not instruct:
            raise HTTPException(400, "instruct is empty")
        if len(instruct) > settings.max_instruct_chars or len(text) > settings.max_text_chars:
            raise HTTPException(
                400,
                f"instruct is limited to {settings.max_instruct_chars} characters, "
                f"text to {settings.max_text_chars}",
            )
        result = await _run(worker, Job(DESIGN, (text, instruct, request.language)), "design")
        wave, sample_rate = result.value
        if len(wave) == 0:
            raise HTTPException(500, "design failed: the model produced no audio")
        body, media_type = await run_in_threadpool(encode, limit_peak(wave), sample_rate, request.format)
        return Response(
            body,
            media_type=media_type,
            headers={
                "X-Sample-Rate": str(sample_rate),
                "X-Duration-Sec": f"{len(wave) / sample_rate:.3f}",
                "X-Batch-Size": str(result.batch_size),
            },
        )

    @app.post("/v1/embed")
    async def embed(
        audio: UploadFile = File(..., description="The voice to measure (any libsndfile format)."),
    ) -> dict:
        worker = service.ready()
        try:
            wave = await run_in_threadpool(decode, await audio.read())
        except AudioError as exc:
            raise HTTPException(400, str(exc)) from exc
        seconds = len(wave) / ANALYSIS_RATE
        if not settings.min_audio_sec <= seconds <= settings.max_audio_sec:
            raise HTTPException(
                400, f"audio is {seconds:.2f} s; allowed {settings.min_audio_sec}-{settings.max_audio_sec} s"
            )
        # The pitch tracker is CPU work: it runs beside the GPU job, not behind it.
        pitch_task = asyncio.ensure_future(run_in_threadpool(service.engine.pitch, wave))
        try:
            result = await _run(worker, Job(EMBED, wave), "embed")
        except HTTPException:
            pitch_task.cancel()
            raise
        pitch_st, voiced_sec = await pitch_task
        return {
            "embedding": [round(float(x), 6) for x in result.value],
            "model": settings.speaker_model,
            "pitch_st": None if pitch_st is None else round(pitch_st, 2),
            "pitch_hz": None if pitch_st is None else round(55.0 * 2 ** (pitch_st / 12), 1),
            "voiced_sec": round(voiced_sec, 2),
            "duration_sec": round(seconds, 3),
        }

    return app


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    settings = Settings.from_env()
    uvicorn.run(create_app(settings), host="0.0.0.0", port=settings.port, log_level="info")


if __name__ == "__main__":
    main()
