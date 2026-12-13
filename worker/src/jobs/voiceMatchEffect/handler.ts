/**
 * Match one speaker's effect to the speaker's original takes (`voice-match-effect`).
 *
 * voice-fx does the work (about half a minute per speaker on a video card, a few
 * fits at once, the rest wait in its queue); this job sends the takes and follows
 * the fit. The fit has no room on the card beside Fish Speech, so the job sits on
 * the `fit` queue and asks for the `voice-fit` service: the fleet brings it up
 * when the card is free. `done`/`total` are the fit's iterations.
 */
import { log } from '../../../../src/logger';
import { isDependencyUnavailableError } from '../../../../src/pipeline/errors';
import type { MatchEffectOptions } from '../../../../src/voice/designed/matchEffectClient';
import { matchSpeakerEffect } from '../../../../src/voice/designed/matchSpeakerEffect';
import type { MatchedEffect } from '../../../../src/voice/designed/designStore';
import { runTrackedJob } from '../../runTrackedJob';
import type { JobHandler } from '../../types';

export type VoiceMatchEffectJobParams = {
  game: string;
  targetLang: string;
  speakerKey: string;
  options?: MatchEffectOptions;
  /** Make the chain the speaker's effect; default true. */
  switchOn?: boolean;
};

type Result = { matched: MatchedEffect; switchedOn: boolean };

type Snapshot = {
  jobId: number;
  modId: number;
  speakerKey: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  done: number;
  total: number;
  /** What the service is doing: `queued`, `pitch`, `target`, `search`. */
  stage: string | null;
  error: string | null;
  result: Result | null;
};

type Event =
  | { type: 'progress'; done: number; total: number; stage: string | null }
  | { type: 'done'; done: number; total: number; result: Result }
  | { type: 'cancelled'; done: number; total: number }
  | { type: 'error'; error: string };

export const voiceMatchEffectHandler: JobHandler = async (db, ctx) => {
  const params = ctx.data.params as VoiceMatchEffectJobParams;
  const modId = ctx.data.modId!;
  const tag = `[Voice effect match mod #${modId} ${params.speakerKey}] job #${ctx.jobId}`;
  return runTrackedJob<Event, Snapshot>(ctx, async (onEvent) => {
    const snapshot: Snapshot = {
      jobId: ctx.jobId,
      modId,
      speakerKey: params.speakerKey,
      status: 'running',
      done: 0,
      total: 0,
      stage: null,
      error: null,
      result: null,
    };
    // The periodic snapshot writes only what the handler merged: without this the
    // running job loses its speaker, and the panel cannot find it after a reload.
    ctx.mergeSnapshot({ speakerKey: params.speakerKey, stage: null });
    try {
      const { matched, switchedOn } = await matchSpeakerEffect(db, modId, {
        speakerKey: params.speakerKey,
        tgtLang: params.targetLang,
        options: params.options,
        switchOn: params.switchOn,
        signal: ctx.signal,
        onProgress: (progress) => {
          const stage = progress.status === 'queued' ? 'queued' : (progress.stage ?? null);
          const done = progress.iteration ?? snapshot.done;
          const total = progress.iterations ?? snapshot.total;
          if (stage === snapshot.stage && done === snapshot.done) return;
          Object.assign(snapshot, { stage, done, total });
          ctx.mergeSnapshot({ stage });
          onEvent({ type: 'progress', done, total, stage });
        },
      });
      const result = { matched, switchedOn };
      log.info(`${tag} completed`, {
        chain: matched.chain.map((step) => step.type),
        before: matched.distanceBefore,
        after: matched.distanceAfter,
        seconds: matched.seconds,
        switchedOn,
      });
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
