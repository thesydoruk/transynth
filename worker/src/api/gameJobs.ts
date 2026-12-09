/**
 * Every job of a set of mods, whatever its kind and state — the game page's Jobs tab.
 *
 * Lists BullMQ entries of all queues (BullMQ keeps finished ones a day) merged with the
 * Redis snapshots (which outlive a queued job removed on Stop). A job a deploy killed
 * shows as failed and interrupted, and its snapshot is rewritten to say so, since
 * nothing else ever will: the worker runs with `maxStalledCount: 0`.
 */
import type { Job } from 'bullmq';
import { fromBullJobId, getQueueJob, listQueueJobsWithState, requestJobStop } from '../core/queue';
import { publishJobControl } from '../core/controlChannel';
import {
  isJobMarkedCancelled,
  listJobSnapshots,
  markJobCancelled,
  readJobSnapshot,
  writeJobSnapshot,
} from '../core/snapshots';
import type { JobData, JobKind, JobSnapshot } from '../types';
import { deriveJobState, type GameJobStatus } from './gameJobState';

export type { GameJobStatus } from './gameJobState';

export type GameJob = {
  jobId: number;
  kind: JobKind;
  modId: number | null;
  speakerKey: string | null;
  status: GameJobStatus;
  /** The worker died under it (a deploy, a crash): its snapshot was left at running. */
  interrupted: boolean;
  done: number;
  total: number;
  error: string | null;
  /** Epoch ms; null for a job known only from its snapshot. */
  queuedAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
};

/** Whether a job belongs to the caller's scope (a game's mods, or the game itself). */
export type JobOwnerFilter = (owner: {
  modId: number | null;
  params: Record<string, unknown>;
}) => boolean;

const speakerOf = (params: Record<string, unknown>): string | null =>
  typeof params.speakerKey === 'string' && params.speakerKey.trim()
    ? params.speakerKey.trim()
    : null;

const RANK: Record<GameJobStatus, number> = {
  running: 0,
  stopping: 0,
  queued: 1,
  failed: 2,
  cancelled: 2,
  completed: 2,
};

const failSnapshot = async (snapshot: JobSnapshot, error: string | null): Promise<void> => {
  await writeJobSnapshot({ ...snapshot, status: 'failed', error });
};

export const listJobsFor = async (belongs: JobOwnerFilter, limit = 500): Promise<GameJob[]> => {
  const [listed, snapshots] = await Promise.all([listQueueJobsWithState(), listJobSnapshots()]);
  const snapshotById = new Map(snapshots.map((s) => [s.jobId, s]));
  const jobs: GameJob[] = [];
  const seen = new Set<number>();

  const fromQueue = async (job: Job<JobData>, state: string): Promise<void> => {
    const jobId = fromBullJobId(job.id);
    if (jobId == null || seen.has(jobId)) return;
    seen.add(jobId);
    const params = job.data.params ?? {};
    if (!belongs({ modId: job.data.modId, params })) return;
    const snapshot = snapshotById.get(jobId) ?? null;
    const derived = deriveJobState({
      queueState: state,
      snapshotStatus: snapshot?.status ?? null,
      snapshotError: snapshot?.error ?? null,
      cancelledFlag: await isJobMarkedCancelled(jobId),
      failedReason: job.failedReason || null,
    });
    if (!derived) return;
    // Only a snapshot still saying running is rewritten; one already failed stays as is.
    if (derived.interrupted && snapshot?.status === 'running') {
      await failSnapshot(snapshot, derived.error);
    }
    jobs.push({
      jobId,
      kind: job.data.kind,
      modId: job.data.modId,
      speakerKey: speakerOf(params),
      ...derived,
      done: snapshot?.done ?? 0,
      total: snapshot?.total ?? 0,
      queuedAt: job.timestamp || null,
      startedAt: job.processedOn ?? null,
      finishedAt: job.finishedOn ?? null,
    });
  };

  await Promise.all(listed.map(({ job, state }) => fromQueue(job, state)));

  for (const snapshot of snapshots) {
    if (seen.has(snapshot.jobId)) continue;
    // Its snapshot data is all we know of its params.
    if (!belongs({ modId: snapshot.modId, params: snapshot.data ?? {} })) continue;
    if (snapshot.status === 'running') {
      // Enqueued after the queue listing was read: its entry is there now.
      const late = await getQueueJob(snapshot.jobId);
      if (late) {
        await fromQueue(late, await late.getState());
        continue;
      }
    }
    const derived = deriveJobState({
      queueState: null,
      snapshotStatus: snapshot.status,
      snapshotError: snapshot.error,
      cancelledFlag: false,
      failedReason: null,
    });
    if (!derived) continue;
    jobs.push({
      jobId: snapshot.jobId,
      kind: snapshot.kind,
      modId: snapshot.modId,
      speakerKey: speakerOf(snapshot.data ?? {}),
      ...derived,
      done: snapshot.done,
      total: snapshot.total,
      queuedAt: null,
      startedAt: null,
      finishedAt: null,
    });
  }

  return jobs.sort((a, b) => RANK[a.status] - RANK[b.status] || b.jobId - a.jobId).slice(0, limit);
};

export type StopOneJobResult = 'stopped' | 'finished' | 'not-found';

/**
 * Stop this one job, unlike the per-kind routes, which also stop the mod's other jobs
 * of the kind. A job whose entry is gone but whose snapshot still runs is told to stop
 * over the control channel and marked cancelled.
 */
export const stopOneJob = async (
  jobId: number,
  belongs: JobOwnerFilter,
): Promise<StopOneJobResult> => {
  const [job, snapshot] = await Promise.all([getQueueJob(jobId), readJobSnapshot(jobId)]);
  if (job) {
    if (!belongs({ modId: job.data.modId, params: job.data.params ?? {} })) return 'not-found';
    const state = await job.getState();
    if (state === 'completed' || state === 'failed') return 'finished';
    await requestJobStop(jobId);
    return 'stopped';
  }
  if (!snapshot || !belongs({ modId: snapshot.modId, params: snapshot.data ?? {} })) {
    return 'not-found';
  }
  if (snapshot.status !== 'running') return 'finished';
  await publishJobControl(jobId, 'cancel');
  await markJobCancelled(jobId);
  await writeJobSnapshot({ ...snapshot, status: 'cancelled', error: null });
  return 'stopped';
};
