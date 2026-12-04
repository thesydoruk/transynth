"""Which waiting jobs go into the next diffusion batch. No torch here, so it is unit-tested.

Rows of one batch share the target voice and the sampler settings (their ``key``): the
prompt is then identical for every row and only the sources differ. Rows are padded to
the longest one, and padding is paid in full by the transformer, so a batch is filled
with the jobs closest in length to its first one and only while the padding stays cheap.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Hashable, Sequence


@dataclass(frozen=True)
class Slot:
    """What the picker needs to know about a waiting job."""

    key: Hashable
    frames: int
    #: False for a source too long for one diffusion window: it runs alone, in chunks.
    batchable: bool = True


def pad_overhead(frames: Sequence[int], prompt_frames: int) -> float:
    """Extra frames a padded batch computes over its rows run alone, as a share."""
    alone = sum(prompt_frames + f for f in frames)
    padded = len(frames) * (prompt_frames + max(frames))
    return padded / alone - 1.0


def pick_batch(
    waiting: Sequence[Slot],
    *,
    max_batch: int,
    prompt_frames: int,
    max_pad_overhead: float,
) -> list[int]:
    """Indexes into ``waiting`` for the next batch; the oldest job always goes first.

    >>> pick_batch([Slot("a", 100), Slot("b", 100), Slot("a", 110)], max_batch=4,
    ...            prompt_frames=800, max_pad_overhead=0.3)
    [0, 2]
    """
    if not waiting:
        return []
    head = waiting[0]
    if not head.batchable or max_batch <= 1:
        return [0]
    mates = sorted(
        (i for i in range(1, len(waiting)) if waiting[i].key == head.key and waiting[i].batchable),
        key=lambda i: (abs(waiting[i].frames - head.frames), i),
    )
    chosen = [0]
    for i in mates:
        if len(chosen) >= max_batch:
            break
        frames = [waiting[j].frames for j in chosen] + [waiting[i].frames]
        if pad_overhead(frames, prompt_frames) <= max_pad_overhead:
            chosen.append(i)
    return chosen
