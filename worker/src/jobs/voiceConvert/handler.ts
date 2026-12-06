/**
 * Convert a mod's original takes into the designed voices of their speakers
 * (`voice-convert`).
 *
 * It runs on a queue of its own, which is how the fleet learns that Seed-VC is
 * wanted. Seed-VC and Fish Speech do not fit on the card together, so synthesis
 * is a separate job: with `thenGenerate` this one queues it once every clip is
 * made, and the fleet swaps the services between the two.
 */
import { logJobs } from '../../../../src/logging/loggers';
import { startBackgroundJob } from '../../api/startBackgroundJob';
import { runTrackedJob } from '../../runTrackedJob';
import type { JobHandler } from '../../types';
import type { VoiceGenerateJobParams } from '../voice/handler';
import { runVoiceConvertJob } from './runJob';

export type VoiceConvertJobParams = {
  game: string;
  targetLang: string;
  modName?: string | null;
  /** Only this speaker's takes. */
  speakerKey?: string;
  /** Params of the `voice-generate` job to queue when the conversion completes. */
  thenGenerate?: VoiceGenerateJobParams;
};

export const voiceConvertHandler: JobHandler = async (db, ctx) => {
  const params = ctx.data.params as VoiceConvertJobParams;
  const modId = ctx.data.modId!;
  // The periodic snapshot writes only what the handler merged: keep the speaker in it.
  ctx.mergeSnapshot({ speakerKey: params.speakerKey ?? null });
  const result = await runTrackedJob(ctx, (onEvent) =>
    runVoiceConvertJob(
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
  if (result.status === 'completed' && params.thenGenerate) {
    const next = await startBackgroundJob(
      { kind: 'voice-generate', modId, params: params.thenGenerate },
      { written: 0, skipped: 0, warningCount: 0 },
    );
    logJobs.info('voice-convert queued synthesis', { jobId: ctx.jobId, modId, next });
    ctx.mergeSnapshot({ generateJobId: next });
  }
  return result;
};
