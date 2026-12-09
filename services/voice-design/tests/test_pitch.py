import numpy as np
import pytest

from voice_design_server.audio import ANALYSIS_RATE
from voice_design_server.pitch import measure_pitch, pitch_pool


def test_a_spawned_worker_measures_what_the_function_does():
    pytest.importorskip("librosa")
    t = np.arange(ANALYSIS_RATE * 2) / ANALYSIS_RATE
    tone = (0.3 * np.sin(2 * np.pi * 220.0 * t)).astype(np.float32)
    direct = measure_pitch(tone, 60.0, 600.0)
    with pitch_pool(2) as pool:
        pooled = pool.submit(measure_pitch, tone, 60.0, 600.0).result()
    assert pooled == direct
    # 220 Hz is two octaves above the 55 Hz reference.
    assert direct[0] == pytest.approx(24.0, abs=0.2)
    assert direct[1] > 1.5
