/**
 * Make a voice for one speaker of a game and give it to them (`voice-design`).
 *
 * On a queue of its own: a waiting job is the demand that makes the fleet bring
 * the voice-design service up.
 */
import { log } from '../../../../src/logger';
import { isDependencyUnavailableError } from '../../../../src/pipeline/errors';
import {
  designSpeakerVoice,
  type DesignSpeakerVoiceResult,
  type DesignSpeakerVoiceSkip,
} from '../../../../src/voice/designed/designSpeakerVoice';
import type { VoiceSex } from '../../../../src/voice/designed/pickDesign';
import { runTrackedJob } from '../../runTrackedJob';
import type { JobHandler } from '../../types';

export type VoiceDesignJobParams = {
  game: string;
  targetLang: string;
  speakerKey: string;
  /** Description of the voice, in English. */
  instruct: string;
  sex?: VoiceSex | null;
  label?: string;
};

/** What the status route and the browser read: the voice without its embedding, or the skip. */
export type VoiceDesignJobResult =
  | (Omit<DesignSpeakerVoiceResult, 'design'> & { designId: number; pitchSt: number | null })
  | DesignSpeakerVoiceSkip;

type Snapshot = {
  jobId: number;
  modId: number;
  speakerKey: string;
  /** What the voice was asked to be: the browser offers it again when the job fails. */
  instruct: string;
  sex: 'male' | 'female' | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  done: number;
  total: number;
  error: string | null;
  result: VoiceDesignJobResult | null;
};

type Event =
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; done: number; total: number; result: VoiceDesignJobResult }
  | { type: 'cancelled'; done: number; total: number }
  | { type: 'error'; error: string };

export const voiceDesignHandler: JobHandler = async (db, ctx) => {
  const params = ctx.data.params as VoiceDesignJobParams;
  const modId = ctx.data.modId!;
  const tag = `[Voice design mod #${modId} ${params.speakerKey}] job #${ctx.jobId}`;
  return runTrackedJob<Event, Snapshot>(ctx, async (onEvent) => {
    const snapshot: Snapshot = {
      jobId: ctx.jobId,
      modId,
      speakerKey: params.speakerKey,
      instruct: params.instruct,
      sex: params.sex ?? null,
      status: 'running',
      done: 0,
      total: 0,
      error: null,
      result: null,
    };
    // The periodic snapshot writes only what the handler merged: keep the speaker and the ask in it.
    ctx.mergeSnapshot({
      speakerKey: params.speakerKey,
      instruct: params.instruct,
      sex: params.sex ?? null,
    });
    try {
      const made = await designSpeakerVoice(db, {
        modId,
        tgtLang: params.targetLang,
        speakerKey: params.speakerKey,
        instruct: params.instruct,
        sex: params.sex ?? undefined,
        label: params.label,
        shouldCancel: ctx.isCancelled,
        signal: ctx.signal,
        onProgress: (done, total) => {
          snapshot.done = done;
          snapshot.total = total;
          onEvent({ type: 'progress', done, total });
        },
      });
      let result: VoiceDesignJobResult;
      if ('skipped' in made) {
        result = made;
        log.warn(
          `${tag} skipped: ${made.separatedTakes} separated takes, at least ${made.needed} needed`,
        );
      } else {
        const { design, ...rest } = made;
        result = { ...rest, designId: design.id, pitchSt: design.pitchSt };
        log.info(`${tag} completed`, result);
      }
      onEvent({ type: 'done', done: snapshot.total, total: snapshot.total, result });
      return { ...snapshot, done: snapshot.total, status: 'completed', result };
    } catch (err) {
      if (ctx.isCancelled()) {
        onEvent({ type: 'cancelled', done: snapshot.done, total: snapshot.total });
        return { ...snapshot, status: 'cancelled' };
      }
      if (isDependencyUnavailableError(err)) throw err;
      const message = err instanceof Error ? err.message : String(err);
      log.error(`${tag} failed: ${message}`);
      onEvent({ type: 'error', error: message });
      return { ...snapshot, status: 'failed', error: message };
    }
  });
};
