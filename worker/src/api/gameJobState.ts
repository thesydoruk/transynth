/**
 * One status for a job from the two places that know about it: its BullMQ entry and
 * its Redis snapshot. Neither alone is the truth:
 *
 *   • a deploy kills the worker; with `maxStalledCount: 0` BullMQ moves the job to
 *     `failed`, but nothing rewrites its snapshot, which says `running` until it expires;
 *   • a queued job removed on Stop leaves only its `cancelled` snapshot behind.
 *
 * `interrupted` marks a job whose snapshot still says running while its queue entry
 * has failed or is gone: the worker died under it.
 */
import type { JobSnapshotStatus } from '../types';

export type GameJobStatus =
  | 'queued'
  | 'running'
  | 'stopping'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type DerivedJobState = {
  status: GameJobStatus;
  interrupted: boolean;
  error: string | null;
};

const IDLE = new Set(['waiting', 'wait', 'delayed', 'prioritized', 'paused', 'waiting-children']);

/** What the list says when the queue entry vanished under a running snapshot. */
export const LOST_JOB_ERROR = 'The job left the queue while it was running';

export const deriveJobState = (opts: {
  /** BullMQ state the job was listed in; null when it is no longer in any queue. */
  queueState: string | null;
  snapshotStatus: JobSnapshotStatus | null;
  snapshotError: string | null;
  cancelledFlag: boolean;
  failedReason: string | null;
}): DerivedJobState | null => {
  const { queueState, snapshotStatus } = opts;
  const error = opts.snapshotError || opts.failedReason || null;
  const plain = (status: GameJobStatus): DerivedJobState => ({
    status,
    interrupted: false,
    error: status === 'failed' ? error : null,
  });

  if (opts.cancelledFlag || snapshotStatus === 'cancelled') {
    return plain(queueState === 'active' ? 'stopping' : 'cancelled');
  }
  if (queueState == null) {
    if (snapshotStatus == null) return null;
    if (snapshotStatus === 'running') {
      return { status: 'failed', interrupted: true, error: opts.snapshotError || LOST_JOB_ERROR };
    }
    return plain(snapshotStatus);
  }
  if (IDLE.has(queueState)) return plain('queued');
  if (queueState === 'failed') {
    return {
      status: 'failed',
      interrupted: snapshotStatus === 'running',
      // A stall carries BullMQ's reason; the snapshot of a dead job has none.
      error: snapshotStatus === 'running' ? opts.failedReason || null : error,
    };
  }
  if (queueState === 'completed')
    return plain(snapshotStatus === 'failed' ? 'failed' : 'completed');
  return plain('running');
};
