from seed_vc_server.batching import Slot, pad_overhead, pick_batch

PICK = {"max_batch": 4, "prompt_frames": 861, "max_pad_overhead": 0.3}


def test_empty_queue_gives_no_batch():
    assert pick_batch([], **PICK) == []


def test_oldest_job_always_leads_and_only_its_voice_joins():
    waiting = [Slot("a", 300), Slot("b", 300), Slot("a", 310), Slot("b", 290)]
    assert pick_batch(waiting, **PICK) == [0, 2]


def test_batch_is_capped():
    waiting = [Slot("a", 300)] * 9
    assert pick_batch(waiting, **PICK) == [0, 1, 2, 3]


def test_nearest_lengths_are_preferred():
    waiting = [Slot("a", 300), Slot("a", 900), Slot("a", 320), Slot("a", 280), Slot("a", 305)]
    assert pick_batch(waiting, **{**PICK, "max_batch": 3}) == [0, 4, 2]


def test_a_row_that_would_cost_too_much_padding_is_left_waiting():
    # 40 frames next to 1700: the short row would be padded to more than twice its own work.
    waiting = [Slot("a", 40), Slot("a", 1700)]
    assert pick_batch(waiting, **PICK) == [0]
    assert pad_overhead([40, 1700], 861) > 0.3


def test_long_source_runs_alone():
    waiting = [Slot("a", 5000, batchable=False), Slot("a", 300)]
    assert pick_batch(waiting, **PICK) == [0]


def test_long_source_never_joins_a_batch():
    waiting = [Slot("a", 300), Slot("a", 5000, batchable=False), Slot("a", 310)]
    assert pick_batch(waiting, **PICK) == [0, 2]


def test_batch_of_one_when_batching_is_off():
    assert pick_batch([Slot("a", 300), Slot("a", 300)], **{**PICK, "max_batch": 1}) == [0]


def test_equal_lengths_cost_no_padding():
    assert pad_overhead([300, 300, 300], 861) == 0.0
