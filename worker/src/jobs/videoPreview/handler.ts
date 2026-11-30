/**
 * Make one cutscene video's browser preview (`video-preview`): bethesda-tools
 * decodes the Bink 2 picture and encodes H.264 with the dub (or the original
 * narration). Runs on the `cpu` queue and waits for a healthy `tools` host.
 */
import { makeVideoPreview } from '../../../../src/video/preview';
import { runTrackedJob } from '../../runTrackedJob';
import type { JobEvent, JobHandler } from '../../types';

export type VideoPreviewJobParams = { videoId: number };

export const videoPreviewHandler: JobHandler = (db, ctx) => {
  const params = ctx.data.params as VideoPreviewJobParams;
  return runTrackedJob(ctx, async (onEvent: (event: JobEvent) => void) => {
    onEvent({ type: 'started', videoId: params.videoId });
    ctx.mergeSnapshot({ stage: 'converting' });
    try {
      const outcome = await makeVideoPreview(db, { videoId: params.videoId });
      onEvent({ type: 'done', videoId: params.videoId, ...outcome });
      return { status: 'completed', done: 1, total: 1, error: null, ...outcome };
    } catch (err) {
      if (ctx.isCancelled()) {
        onEvent({ type: 'cancelled', videoId: params.videoId });
        return { status: 'cancelled', done: 0, total: 1, error: null };
      }
      const error = err instanceof Error ? err.message : String(err);
      onEvent({ type: 'error', videoId: params.videoId, error });
      return { status: 'failed', done: 0, total: 1, error };
    }
  });
};
