/**
 * Listen to a mod's original takes for laughs, coughs, sighs, screams and
 * shouts (`voice-sound-events`). Every take goes through audio-intel, so the
 * job runs on its queue (`asr`).
 */
import { runTrackedJob } from '../../runTrackedJob';
import type { JobHandler } from '../../types';
import { runVoiceSoundEventsJob } from './runJob';

export type VoiceSoundEventsJobParams = {
  game: string;
  modName?: string | null;
  /** Listen to one speaker's takes only. */
  speakerKey?: string | null;
  workers?: number;
};

export const voiceSoundEventsHandler: JobHandler = async (db, ctx) => {
  const params = ctx.data.params as VoiceSoundEventsJobParams;
  return runTrackedJob(ctx, (onEvent) =>
    runVoiceSoundEventsJob(
      db,
      {
        jobId: ctx.jobId,
        modId: ctx.data.modId!,
        speakerKey: params.speakerKey ?? null,
        workers: params.workers,
        isCancelled: ctx.isCancelled,
      },
      onEvent,
    ),
  );
};
