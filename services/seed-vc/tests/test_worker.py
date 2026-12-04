import threading

import numpy as np
import pytest

from fakes import FakeEngine, tone
from seed_vc_server.settings import Settings
from seed_vc_server.worker import BatchWorker, Job, QueueFull

SETTINGS = Settings(batch_wait_ms=200, max_batch=4)


def job(seconds=2.0, voice="v1", seed=1, steps=30, level=0.1):
    return Job(source=tone(seconds, level), target_key=voice, target_wave=tone(3), seed=seed, steps=steps, cfg=0.7)


def start(engine, settings=SETTINGS):
    worker = BatchWorker(engine, settings)
    worker.start()
    return worker


def test_jobs_of_one_voice_share_a_batch_and_keep_their_own_result():
    hold = threading.Event()
    engine = FakeEngine(hold=hold)
    worker = start(engine)
    first = worker.submit(job(seed=100))  # taken alone or with company, held in the engine
    jobs = [job(seconds=2.0 + i * 0.1, seed=i, level=0.1 + i * 0.05) for i in range(1, 4)]
    futures = [worker.submit(j) for j in jobs]
    hold.set()
    results = [f.result(timeout=5) for f in [first, *futures]]
    worker.stop()
    for j, r in zip(jobs, results[1:]):
        np.testing.assert_allclose(r.wave, j.source * 0.5 + (j.seed % 7) * 0.01)
    assert sum(c[2] for c in engine.calls) == 4
    assert max(c[2] for c in engine.calls) > 1


def test_voices_and_settings_never_mix_in_a_batch():
    hold = threading.Event()
    engine = FakeEngine(hold=hold)
    worker = start(engine)
    futures = [
        worker.submit(job(voice="v1")),
        worker.submit(job(voice="v2")),
        worker.submit(job(voice="v1", steps=10)),
        worker.submit(job(voice="v1")),
    ]
    hold.set()
    for f in futures:
        f.result(timeout=5)
    worker.stop()
    assert all(len({c[1], c[4]}) == 2 for c in engine.calls)
    assert sorted((c[1], c[4], c[2]) for c in engine.calls) == [("v1", 10, 1), ("v1", 30, 2), ("v2", 30, 1)]


def test_long_source_goes_through_the_chunked_path():
    engine = FakeEngine()
    worker = start(engine)
    result = worker.submit(job(seconds=40)).result(timeout=5)
    worker.stop()
    assert engine.calls[0][0] == "long"
    assert result.batch_size == 1


def test_failed_batch_is_retried_row_by_row():
    hold = threading.Event()
    engine = FakeEngine(fail_batches=True, hold=hold)
    worker = start(engine)
    futures = [worker.submit(job(seed=i)) for i in range(3)]
    hold.set()
    results = [f.result(timeout=5) for f in futures]
    worker.stop()
    assert all(r.batch_size == 1 for r in results)


def test_error_of_a_single_job_reaches_its_caller():
    worker = start(FakeEngine())
    bad = Job(source=tone(2), target_key="v", target_wave=np.zeros(0, np.float32), seed=1, steps=30, cfg=0.7)
    with pytest.raises(ValueError, match="no voiced speech"):
        worker.submit(bad).result(timeout=5)
    assert worker.submit(job()).result(timeout=5).batch_size == 1
    worker.stop()


def test_full_queue_refuses_new_jobs():
    hold = threading.Event()
    worker = start(FakeEngine(hold=hold), Settings(max_queue=2, batch_wait_ms=0, max_batch=1))
    worker.submit(job())
    # the first job may already be inside the engine; fill what is left of the queue
    with pytest.raises(QueueFull):
        for _ in range(4):
            worker.submit(job())
    hold.set()
    worker.stop()
