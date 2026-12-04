import io

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from fakes import RATE, FakeEngine, tone
from voice_design_server.app import create_app
from voice_design_server.settings import DEFAULT_TEXT, Settings


def wav_bytes(wave, rate=16000):
    buffer = io.BytesIO()
    sf.write(buffer, wave, rate, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


@pytest.fixture()
def engine():
    return FakeEngine()


@pytest.fixture()
def client(engine):
    app = create_app(Settings(batch_wait_ms=0), lambda s: engine, background_load=False)
    with TestClient(app) as test_client:
        yield test_client


def test_health_and_info(client):
    assert client.get("/health").json() == {"status": "ok", "queue": 0}
    info = client.get("/info").json()
    assert info["defaults"]["text"] == DEFAULT_TEXT and info["engine"]["device"] == "fake"


def test_health_reports_a_failed_load():
    def broken(_settings):
        raise RuntimeError("no GPU")

    with TestClient(create_app(Settings(), broken, background_load=False)) as c:
        assert c.get("/health").status_code == 500
        assert c.post("/v1/design", json={"instruct": "a voice"}).status_code == 500


def test_design_returns_the_voice_as_flac(client, engine):
    response = client.post("/v1/design", json={"instruct": "0123456789"})
    assert response.status_code == 200 and response.headers["content-type"] == "audio/flac"
    wave, rate = sf.read(io.BytesIO(response.content))
    assert rate == RATE == int(response.headers["x-sample-rate"])
    assert len(wave) == RATE and response.headers["x-duration-sec"] == "1.000"
    assert engine.calls == [("design", 1, ("0123456789",))]


def test_design_refuses_bad_input(client):
    assert client.post("/v1/design", json={"instruct": "   "}).status_code == 400
    assert client.post("/v1/design", json={}).status_code == 422
    assert client.post("/v1/design", json={"instruct": "x", "format": "mp3"}).status_code == 400
    assert client.post("/v1/design", json={"instruct": "x" * 1001}).status_code == 400
    refused = client.post("/v1/design", json={"instruct": "x", "language": "Klingon"})
    assert refused.status_code == 400 and "Klingon" in refused.json()["detail"]


def test_embed_measures_a_voice(client):
    response = client.post("/v1/embed", files={"audio": ("a.wav", wav_bytes(tone(2.0)), "audio/wav")})
    body = response.json()
    assert response.status_code == 200
    assert np.isclose(np.linalg.norm(body["embedding"]), 1.0, atol=1e-4)
    assert body["pitch_st"] == 12.0 and body["pitch_hz"] == 110.0
    assert body["duration_sec"] == 2.0 and body["voiced_sec"] == 2.0


def test_embed_reports_no_pitch_for_silence(client):
    silence = wav_bytes(np.zeros(16000, dtype=np.float32))
    body = client.post("/v1/embed", files={"audio": ("a.wav", silence, "audio/wav")}).json()
    assert body["pitch_st"] is None and body["pitch_hz"] is None and body["voiced_sec"] == 0.0


def test_embed_refuses_bad_audio(client):
    assert client.post("/v1/embed", files={"audio": ("a.wav", b"not audio", "audio/wav")}).status_code == 400
    short = wav_bytes(tone(0.1))
    assert client.post("/v1/embed", files={"audio": ("a.wav", short, "audio/wav")}).status_code == 400
