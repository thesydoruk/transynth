/**
 * Mod-wide separation of original takes (`voice-separate`).
 *
 * A file already separated is not sent again, so a stopped job, or one a deploy
 * or a power cut of the GPU host killed, carries on from where it was when it
 * runs again (see `recoverVoiceJobs`).
 */
import type { Tx } from '../../../../src/db';
import { log } from '../../../../src/logger';
import { isDependencyUnavailableError } from '../../../../src/pipeline/errors';
import {
  separateModVoices,
  type SeparateModVoicesOptions,
  type SeparateModVoicesResult,
} from '../../../../src/voice/stems/separateModVoices';

export type VoiceSeparateJobSnapshot = {
  jobId: number;
  modId: number;
  speakerKey: string | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  /** Files that have a separation, of the files with words in them. */
  done: number;
  total: number;
  error: string | null;
  result: SeparateModVoicesResult | null;
};

export type VoiceSeparateProgressEvent =
  | { type: 'started'; jobId: number; total: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; done: number; total: number; result: SeparateModVoicesResult }
  | { type: 'cancelled'; done: number; total: number }
  | { type: 'error'; error: string };

const PROGRESS_EVERY_MS = 1000;

type Separate = (
  db: Tx,
  modId: number,
  options: SeparateModVoicesOptions,
) => Promise<SeparateModVoicesResult>;

export const runVoiceSeparateJob = async (
  db: Tx,
  opts: {
    jobId: number;
    modId: number;
    tgtLang: string;
    speakerKey?: string;
    isCancelled: () => boolean;
    signal?: AbortSignal;
  },
  onEvent: (event: VoiceSeparateProgressEvent) => void,
  separate: Separate = separateModVoices,
  now: () => number = Date.now,
): Promise<VoiceSeparateJobSnapshot> => {
  const { jobId, modId } = opts;
  const tag = `[Voice separate mod #${modId}] job #${jobId}`;
  const snapshot: VoiceSeparateJobSnapshot = {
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

  try {
    const result = await separate(db, modId, {
      tgtLang: opts.tgtLang,
      speakerKey: opts.speakerKey,
      shouldCancel: opts.isCancelled,
      signal: opts.signal,
      onProgress: (done, total) => {
        snapshot.done = done;
        snapshot.total = total;
        if (!started) {
          started = true;
          onEvent({ type: 'started', jobId, total });
        } else if (now() - lastSent < PROGRESS_EVERY_MS && done < total) return;
        lastSent = now();
        onEvent({ type: 'progress', done, total });
      },
    });
    snapshot.result = result;
    for (const warning of result.warnings) log.warn(`${tag} ${warning}`);
    if (result.cancelled || opts.isCancelled()) {
      log.info(`${tag} cancelled`, { done: snapshot.done, total: snapshot.total });
      onEvent({ type: 'cancelled', done: snapshot.done, total: snapshot.total });
      return { ...snapshot, status: 'cancelled' };
    }
    log.info(`${tag} completed`, { ...result, warnings: result.warnings.length });
    onEvent({ type: 'done', done: snapshot.done, total: snapshot.total, result });
    return { ...snapshot, status: 'completed' };
  } catch (err) {
    if (isDependencyUnavailableError(err)) throw err;
    const message = err instanceof Error ? err.message : String(err);
    log.error(`${tag} failed: ${message}`);
    onEvent({ type: 'error', error: message });
    return { ...snapshot, status: 'failed', error: message };
  }
};
