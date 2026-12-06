/**
 * Separate a mod's original takes into their speakers, the bed and a transcript
 * (`voice-separate`).
 *
 * It runs on the `separate` queue, which is how the fleet learns audio-intel is
 * wanted. audio-intel and Fish Speech do not fit on the card together, so what
 * comes after (a conversion into designed voices, or synthesis) is a separate
 * job: with `then` this one queues it once every file is separated.
 */
import { logJobs } from '../../../../src/logging/loggers';
import { startBackgroundJob } from '../../api/startBackgroundJob';
import { runTrackedJob } from '../../runTrackedJob';
import type { JobHandler, JobKind } from '../../types';
import { runVoiceSeparateJob } from './runJob';

export type VoiceSeparateJobParams = {
  game: string;
  targetLang: string;
  modName?: string | null;
  /** Only this speaker's takes. */
  speakerKey?: string;
  /** The job to queue when the separation completes, with its params. */
  then?: {
    kind: Extract<JobKind, 'voice-convert' | 'voice-generate'>;
    params: Record<string, unknown>;
  };
};

export const voiceSeparateHandler: JobHandler = async (db, ctx) => {
  const params = ctx.data.params as VoiceSeparateJobParams;
  const modId = ctx.data.modId!;
  ctx.mergeSnapshot({ speakerKey: params.speakerKey ?? null });
  const result = await runTrackedJob(ctx, (onEvent) =>
    runVoiceSeparateJob(
      db,
      {
        jobId: ctx.jobId,
        modId,
        tgtLang: params.targetLang,
        speakerKey: params.speakerKey,
        isCancelled: ctx.isCancelled,
        signal: ctx.signal,
      },
      onEvent,
    ),
  );
  if (result.status === 'completed' && params.then) {
    const next = await startBackgroundJob(
      { kind: params.then.kind, modId, params: params.then.params },
      params.then.kind === 'voice-generate'
        ? { written: 0, skipped: 0, warningCount: 0 }
        : { speakerKey: params.speakerKey ?? null, result: null },
    );
    logJobs.info('voice-separate queued the next job', {
      jobId: ctx.jobId,
      modId,
      kind: params.then.kind,
      next,
    });
    ctx.mergeSnapshot({ nextJobId: next });
  }
  return result;
};
