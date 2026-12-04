/**
 * Mod-wide conversion of original takes into designed voices (`voice-convert`).
 *
 * A clip already stored is not made again, so a stopped job, or one a deploy
 * killed, carries on from where it was when it runs again (see `recoverVoiceJobs`).
 */
import type { Tx } from '../../../../src/db';
import { log } from '../../../../src/logger';
import { isDependencyUnavailableError } from '../../../../src/pipeline/errors';
import {
  convertModVoices,
  type ConvertModVoicesOptions,
  type ConvertModVoicesResult,
} from '../../../../src/voice/designed/convertModVoices';

export type VoiceConvertJobSnapshot = {
  jobId: number;
  modId: number;
  /** The one speaker the job converts; null for the whole mod. */
  speakerKey: string | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  /** Takes that have a clip, of the takes whose speaker has a voice. */
  done: number;
  total: number;
  error: string | null;
  result: ConvertModVoicesResult | null;
};

export type VoiceConvertProgressEvent =
  | { type: 'started'; jobId: number; total: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; done: number; total: number; result: ConvertModVoicesResult }
  | { type: 'cancelled'; done: number; total: number }
  | { type: 'error'; error: string };

/** A batch of clips lands several times a second; the browser needs a step a second at most. */
const PROGRESS_EVERY_MS = 1000;

type Convert = (
  db: Tx,
  modId: number,
  options: ConvertModVoicesOptions,
) => Promise<ConvertModVoicesResult>;

export const runVoiceConvertJob = async (
  db: Tx,
  opts: {
    jobId: number;
    modId: number;
    tgtLang: string;
    speakerKey?: string;
    isCancelled: () => boolean;
    signal?: AbortSignal;
  },
  onEvent: (event: VoiceConvertProgressEvent) => void,
  convert: Convert = convertModVoices,
  now: () => number = Date.now,
): Promise<VoiceConvertJobSnapshot> => {
  const { jobId, modId } = opts;
  const tag = `[Voice convert mod #${modId}] job #${jobId}`;
  const snapshot: VoiceConvertJobSnapshot = {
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
    const result = await convert(db, modId, {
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
    // The health wait reports its own failure to the job runner.
    if (isDependencyUnavailableError(err)) throw err;
    const message = err instanceof Error ? err.message : String(err);
    log.error(`${tag} failed: ${message}`);
    onEvent({ type: 'error', error: message });
    return { ...snapshot, status: 'failed', error: message };
  }
};
