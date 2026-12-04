import threading

import pytest

from fakes import RATE, FakeEngine, tone
from voice_design_server.settings import Settings
from voice_design_server.worker import DESIGN, EMBED, BatchWorker, Job, QueueFull


def design(instruct):
    return Job(DESIGN, ("text", instruct, "English"))


def start(engine, **overrides):
    worker = BatchWorker(engine, Settings(**{"batch_wait_ms": 0, **overrides}))
    worker.start()
    return worker


def test_waiting_jobs_of_one_kind_share_a_batch_and_keep_their_rows():
    hold = threading.Event()
    engine = FakeEngine(hold=hold)
    worker = start(engine, design_batch=3)
    first = worker.submit(design("a"))  # taken alone, blocks the engine
    while worker.queue_depth():
        pass
    rest = [worker.submit(job) for job in (design("bb"), Job(EMBED, tone(1.0)), design("ccc"), design("dddd"))]
    hold.set()
    assert first.result(5).batch_size == 1
    results = [f.result(5) for f in rest]
    # the three designs went together, past the embed job that sat between them
    assert [r.batch_size for r in results] == [3, 1, 3, 3]
    assert [len(results[i].value[0]) for i in (0, 2, 3)] == [2 * RATE // 10, 3 * RATE // 10, 4 * RATE // 10]
    assert engine.calls == [("design", 1, ("a",)), ("design", 3, ("bb", "ccc", "dddd")), ("embed", 1)]
    worker.stop()


def test_a_failed_batch_is_retried_row_by_row():
    hold = threading.Event()
    engine = FakeEngine(fail_batches=True, hold=hold)
    worker = start(engine)
    first = worker.submit(design("a"))
    while worker.queue_depth():
        pass
    pair = [worker.submit(design("bb")), worker.submit(design("ccc"))]
    hold.set()
    first.result(5)
    assert [f.result(5).batch_size for f in pair] == [1, 1]
    worker.stop()


def test_a_refused_row_gets_its_error():
    worker = start(FakeEngine())
    future = worker.submit(Job(DESIGN, ("text", "voice", "Klingon")))
    with pytest.raises(ValueError):
        future.result(5)
    worker.stop()


def test_a_full_queue_refuses_new_jobs():
    hold = threading.Event()
    worker = start(FakeEngine(hold=hold), max_queue=1)
    worker.submit(design("a"))
    while worker.queue_depth():
        pass
    worker.submit(design("b"))
    with pytest.raises(QueueFull):
        worker.submit(design("c"))
    hold.set()
    worker.stop()
