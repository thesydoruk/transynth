import { describe, expect, it } from '@jest/globals';
import { LOST_JOB_ERROR, deriveJobState } from '../gameJobState';

const base = {
  queueState: 'active' as string | null,
  snapshotStatus: 'running' as const,
  snapshotError: null,
  cancelledFlag: false,
  failedReason: null,
};

describe('deriveJobState', () => {
  it('reads a live job as running and a waiting one as queued', () => {
    expect(deriveJobState(base)?.status).toBe('running');
    expect(deriveJobState({ ...base, queueState: 'waiting', snapshotStatus: null })?.status).toBe(
      'queued',
    );
  });

  it('marks a job a deploy killed as failed and interrupted, with the stall reason', () => {
    expect(
      deriveJobState({
        ...base,
        queueState: 'failed',
        failedReason: 'job stalled more than allowable limit',
      }),
    ).toEqual({
      status: 'failed',
      interrupted: true,
      error: 'job stalled more than allowable limit',
    });
  });

  it('still marks it interrupted after its snapshot was rewritten to failed', () => {
    const stall = 'job stalled more than allowable limit';
    expect(
      deriveJobState({
        ...base,
        queueState: 'failed',
        snapshotStatus: 'failed',
        snapshotError: stall,
        failedReason: stall,
      }),
    ).toEqual({ status: 'failed', interrupted: true, error: stall });
    expect(
      deriveJobState({
        ...base,
        queueState: null,
        snapshotStatus: 'failed',
        snapshotError: stall,
      }),
    ).toEqual({ status: 'failed', interrupted: true, error: stall });
  });

  it('keeps the handler error of an ordinary failure', () => {
    expect(
      deriveJobState({
        ...base,
        queueState: 'failed',
        snapshotStatus: 'failed',
        snapshotError: 'TTS down',
        failedReason: 'TTS down (bull)',
      }),
    ).toEqual({ status: 'failed', interrupted: false, error: 'TTS down' });
  });

  it('says stopping while a cancelled job still holds its slot, cancelled after', () => {
    expect(deriveJobState({ ...base, cancelledFlag: true })?.status).toBe('stopping');
    expect(
      deriveJobState({ ...base, queueState: 'completed', snapshotStatus: 'cancelled' })?.status,
    ).toBe('cancelled');
  });

  it('lists a job known only from its snapshot', () => {
    expect(deriveJobState({ ...base, queueState: null, snapshotStatus: 'cancelled' })?.status).toBe(
      'cancelled',
    );
    expect(deriveJobState({ ...base, queueState: null })).toEqual({
      status: 'failed',
      interrupted: true,
      error: LOST_JOB_ERROR,
    });
    expect(deriveJobState({ ...base, queueState: null, snapshotStatus: null })).toBeNull();
  });

  it('trusts a failed snapshot over a completed queue entry', () => {
    expect(
      deriveJobState({
        ...base,
        queueState: 'completed',
        snapshotStatus: 'failed',
        snapshotError: 'boom',
      }),
    ).toEqual({ status: 'failed', interrupted: false, error: 'boom' });
  });
});
