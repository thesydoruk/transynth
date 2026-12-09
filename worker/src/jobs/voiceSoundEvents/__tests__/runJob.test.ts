import { describe, expect, it, jest } from '@jest/globals';
import type { Tx } from '../../../../../src/db';
import type { DetectSoundEventsResult } from '../../../../../src/voice/soundEvents/detectModSoundEvents';
import { runVoiceSoundEventsJob, type VoiceSoundEventsProgressEvent } from '../runJob';

const RESULT: DetectSoundEventsResult = {
  modId: 7,
  takes: 3,
  listened: 3,
  failed: 0,
  withSounds: 1,
  unremarked: 1,
  fromOriginal: 0,
  skipped: false,
};

const db = {} as Tx;

describe('runVoiceSoundEventsJob', () => {
  it('passes the speaker on and reports the result', async () => {
    const events: VoiceSoundEventsProgressEvent[] = [];
    const detect = jest.fn(
      async (
        _db: Tx,
        _modId: number,
        options: { speakerKey?: string; onProgress?: (d: number, t: number) => void },
      ) => {
        options.onProgress?.(0, 3);
        options.onProgress?.(3, 3);
        return RESULT;
      },
    );
    const snapshot = await runVoiceSoundEventsJob(
      db,
      { jobId: 5, modId: 7, speakerKey: 'RaiderMale01', isCancelled: () => false },
      (event) => events.push(event),
      detect,
    );
    expect(detect.mock.calls[0]?.[2]).toMatchObject({ speakerKey: 'RaiderMale01' });
    expect(snapshot).toMatchObject({ status: 'completed', done: 3, total: 3, result: RESULT });
    expect(events[0]).toEqual({ type: 'started', jobId: 5, total: 3 });
    expect(events.at(-1)).toEqual({ type: 'done', done: 3, total: 3, result: RESULT });
  });

  it('fails when every take failed, so a dead service is not reported as nothing heard', async () => {
    const snapshot = await runVoiceSoundEventsJob(
      db,
      { jobId: 5, modId: 7, isCancelled: () => false },
      () => {},
      async () => ({ ...RESULT, listened: 0, failed: 3 }),
    );
    expect(snapshot.status).toBe('failed');
  });

  it('fails a skipped mod with its reason', async () => {
    const snapshot = await runVoiceSoundEventsJob(
      db,
      { jobId: 5, modId: 7, isCancelled: () => false },
      () => {},
      async () => ({ ...RESULT, skipped: true, reason: 'the game has no voice support' }),
    );
    expect(snapshot).toMatchObject({ status: 'failed', error: 'the game has no voice support' });
  });
});
