/**
 * Sound-event detection job body (`voice-sound-events`): listens to a mod's
 * original takes, or one speaker's, for laughs, coughs, sighs, screams and shouts.
 *
 * It saves as it goes, so a stopped job, or one a deploy killed, carries on
 * from where it was when it runs again (see `recoverVoiceJobs`).
 */
import type { Tx } from '../../../../src/db';
import { log } from '../../../../src/logger';
import {
  detectModSoundEvents,
  type DetectSoundEventsOptions,
  type DetectSoundEventsResult,
} from '../../../../src/voice/soundEvents/detectModSoundEvents';

export type VoiceSoundEventsJobSnapshot = {
  jobId: number;
  modId: number;
  speakerKey: string | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  done: number;
  total: number;
  error: string | null;
  result: DetectSoundEventsResult | null;
};

export type VoiceSoundEventsProgressEvent =
  | { type: 'started'; jobId: number; total: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; done: number; total: number; result: DetectSoundEventsResult }
  | { type: 'cancelled'; done: number; total: number }
  | { type: 'error'; error: string };

const PROGRESS_EVERY_MS = 1000;

type Detect = (
  db: Tx,
  modId: number,
  options: DetectSoundEventsOptions,
) => Promise<DetectSoundEventsResult>;

export const runVoiceSoundEventsJob = async (
  db: Tx,
  opts: {
    jobId: number;
    modId: number;
    speakerKey?: string | null;
    workers?: number;
    isCancelled: () => boolean;
  },
  onEvent: (event: VoiceSoundEventsProgressEvent) => void,
  detect: Detect = detectModSoundEvents,
  now: () => number = Date.now,
): Promise<VoiceSoundEventsJobSnapshot> => {
  const { jobId, modId } = opts;
  const tag = `[Sound events mod #${modId}] job #${jobId}`;
  const snapshot: VoiceSoundEventsJobSnapshot = {
    jobId,
    modId,
    speakerKey: opts.speakerKey ?? null,
    status: 'running',
    done: 0,
    total: 0,
    error: null,
    result: null,
  };
  let started = false;
  let lastSent = 0;
  const fail = (message: string): VoiceSoundEventsJobSnapshot => {
    log.error(`${tag} failed: ${message}`);
    onEvent({ type: 'error', error: message });
    return { ...snapshot, status: 'failed', error: message };
  };

  try {
    const result = await detect(db, modId, {
      speakerKey: opts.speakerKey ?? undefined,
      workers: opts.workers,
      shouldCancel: opts.isCancelled,
      log: (message) => log.warn(`${tag} ${message}`),
      onProgress: (done, total) => {
        snapshot.done = done;
        snapshot.total = total;
        if (!started) {
          started = true;
          lastSent = now();
          onEvent({ type: 'started', jobId, total });
          onEvent({ type: 'progress', done, total });
          return;
        }
        if (now() - lastSent < PROGRESS_EVERY_MS && done < total) return;
        lastSent = now();
        onEvent({ type: 'progress', done, total });
      },
    });
    snapshot.result = result;
    if (result.skipped) return fail(result.reason ?? 'nothing to listen to');
    if (result.cancelled || opts.isCancelled()) {
      onEvent({ type: 'cancelled', done: snapshot.done, total: snapshot.total });
      return { ...snapshot, status: 'cancelled' };
    }
    if (
      result.takes > 0 &&
      result.failed === result.listened + result.failed &&
      result.failed > 0
    ) {
      return fail(`every take failed (${result.failed}); is audio-intel up?`);
    }
    snapshot.done = result.takes;
    snapshot.total = result.takes;
    onEvent({ type: 'done', done: result.takes, total: result.takes, result });
    return { ...snapshot, status: 'completed' };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
};
