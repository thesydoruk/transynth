/**
 * Worker-thread entry for {@link ./effortMeasurePool}: decodes and measures
 * each posted take off the main thread.
 */
import { parentPort } from 'node:worker_threads';
import { measureTakeEffort, type TakeToMeasure } from './measureTakeEffort';
import type { EffortFeatures } from './vocalEffort/features';

export type EffortMeasureJob = { id: number; take: TakeToMeasure; workDir: string };
export type EffortMeasureReply = { id: number; features?: EffortFeatures | null; error?: string };

const port = parentPort!;

port.on('message', (job: EffortMeasureJob) => {
  measureTakeEffort(job.take, job.workDir).then(
    (features) => port.postMessage({ id: job.id, features } satisfies EffortMeasureReply),
    (err: unknown) =>
      port.postMessage({
        id: job.id,
        error: err instanceof Error ? err.message : String(err),
      } satisfies EffortMeasureReply),
  );
});
port.postMessage({ ready: true });
