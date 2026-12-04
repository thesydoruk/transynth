import io

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from fakes import FakeEngine, tone
from seed_vc_server.app import create_app, default_seed
from seed_vc_server.audio import decode, encode, limit_peak
from seed_vc_server.settings import Settings


def wav_bytes(wave, rate=44100):
    buffer = io.BytesIO()
    sf.write(buffer, wave, rate, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


@pytest.fixture()
def client():
    app = create_app(Settings(batch_wait_ms=0), lambda s: FakeEngine(s), background_load=False)
    with TestClient(app) as test_client:
        yield test_client


def post(client, source, target, **data):
    return client.post(
        "/v1/convert",
        files={"source": ("s.wav", source, "audio/wav"), "target": ("t.wav", target, "audio/wav")},
        data=data,
    )


def test_health_and_info(client):
    assert client.get("/health").json() == {"status": "ok", "queue": 0}
    info = client.get("/info").json()
    assert info["defaults"]["steps"] == 30 and info["formats"] == ["flac", "wav"]


def test_health_reports_a_failed_load():
    def broken(_settings):
        raise RuntimeError("no GPU")

    with TestClient(create_app(Settings(), broken, background_load=False)) as c:
        response = c.get("/health")
        assert response.status_code == 500 and "no GPU" in response.json()["error"]
        assert post(c, wav_bytes(tone(2)), wav_bytes(tone(3))).status_code == 500


def test_convert_returns_flac_of_the_source_length(client):
    source = wav_bytes(tone(2.0))
    response = post(client, source, wav_bytes(tone(3.0)))
    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/flac"
    assert response.headers["x-seed"] == str(default_seed(source))
    assert response.headers["x-steps"] == "30"
    wave = decode(response.content)
    assert abs(len(wave) - 2 * 44100) <= 1


def test_same_source_gets_the_same_seed_and_explicit_seed_wins(client):
    source, target = wav_bytes(tone(1.0)), wav_bytes(tone(3.0))
    a, b = post(client, source, target), post(client, source, target)
    assert a.headers["x-seed"] == b.headers["x-seed"] and a.content == b.content
    assert post(client, source, target, seed="5", steps="10", format="wav").headers["x-seed"] == "5"


def test_source_at_another_rate_is_resampled(client):
    response = post(client, wav_bytes(tone(1.0, rate=22050), rate=22050), wav_bytes(tone(3.0)))
    assert response.status_code == 200
    assert abs(len(decode(response.content)) - 44100) <= 2


@pytest.mark.parametrize(
    "source, target, data, code",
    [
        (b"not audio", None, {}, 400),
        (None, b"", {}, 400),
        (wav_bytes(tone(0.05)), None, {}, 400),
        (None, wav_bytes(tone(0.5)), {}, 400),
        (None, None, {"format": "mp3"}, 400),
        (None, None, {"steps": "0"}, 422),
        (None, None, {"cfg_rate": "9"}, 422),
    ],
)
def test_bad_requests_are_refused(client, source, target, data, code):
    response = post(client, source or wav_bytes(tone(2)), wav_bytes(tone(3)) if target is None else target, **data)
    assert response.status_code == code


def test_encode_clips_and_round_trips():
    body, media_type = encode(np.array([0.0, 2.0, -2.0, 0.5], dtype=np.float32), "wav")
    assert media_type == "audio/wav"
    np.testing.assert_allclose(decode(body), [0.0, 1.0, -1.0, 0.5], atol=1e-3)


def test_overshoot_is_scaled_down_and_a_wave_in_range_is_untouched():
    hot = np.array([0.5, -1.4, 0.7], dtype=np.float32)
    np.testing.assert_allclose(limit_peak(hot), hot * (0.99 / 1.4), rtol=1e-6)
    quiet = np.array([0.1, -0.2], dtype=np.float32)
    assert limit_peak(quiet) is quiet
    assert limit_peak(np.zeros(0, dtype=np.float32)).size == 0
