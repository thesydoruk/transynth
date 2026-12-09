import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Job } from 'bullmq';
import type { JobData, JobSnapshot } from '../../types';

type Listed = { job: Job<JobData>; state: string };

const listQueueJobsWithState = jest.fn<() => Promise<Listed[]>>();
const getQueueJob = jest.fn<(jobId: number) => Promise<Job<JobData> | undefined>>();
const requestJobStop = jest.fn<(jobId: number) => Promise<boolean>>();
const listJobSnapshots = jest.fn<() => Promise<JobSnapshot[]>>();
const readJobSnapshot = jest.fn<(jobId: number) => Promise<JobSnapshot | null>>();
const isJobMarkedCancelled = jest.fn<(jobId: number) => Promise<boolean>>();
const markJobCancelled = jest.fn<(jobId: number) => Promise<void>>();
const writeJobSnapshot = jest.fn<(snapshot: JobSnapshot) => Promise<void>>();
const publishJobControl = jest.fn<(jobId: number, action: string) => Promise<void>>();

jest.unstable_mockModule('../../core/queue', () => ({
  fromBullJobId: (id: string | undefined) => {
    const m = /^job-(\d+)$/.exec(id ?? '');
    return m ? Number(m[1]) : null;
  },
  getQueueJob,
  listQueueJobsWithState,
  requestJobStop,
}));
jest.unstable_mockModule('../../core/snapshots', () => ({
  isJobMarkedCancelled,
  listJobSnapshots,
  markJobCancelled,
  readJobSnapshot,
  writeJobSnapshot,
}));
jest.unstable_mockModule('../../core/controlChannel', () => ({ publishJobControl }));

const { listJobsFor, stopOneJob } = await import('../gameJobs');

const job = (
  id: number,
  modId: number | null,
  extra: Partial<Job<JobData>> & { params?: Record<string, unknown>; state?: string } = {},
): Job<JobData> =>
  ({
    id: `job-${id}`,
    data: { kind: 'voice-design', modId, params: extra.params ?? {} },
    timestamp: 1000,
    processedOn: 2000,
    finishedOn: extra.finishedOn,
    failedReason: extra.failedReason,
    getState: jest.fn(async () => extra.state ?? 'active'),
  }) as unknown as Job<JobData>;

const snap = (jobId: number, modId: number | null, status: JobSnapshot['status']): JobSnapshot => ({
  jobId,
  kind: 'voice-design',
  modId,
  status,
  done: 3,
  total: 10,
  error: null,
  data: {},
});

const ofMod7 = ({ modId }: { modId: number | null }) => modId === 7;

beforeEach(() => {
  jest.clearAllMocks();
  isJobMarkedCancelled.mockResolvedValue(false);
  listJobSnapshots.mockResolvedValue([]);
  getQueueJob.mockResolvedValue(undefined);
});

describe('listJobsFor', () => {
  it("lists only the scope's jobs, live first, with speaker and counters", async () => {
    listQueueJobsWithState.mockResolvedValue([
      { job: job(1, 7, { finishedOn: 3000 }), state: 'completed' },
      { job: job(2, 7, { params: { speakerKey: ' Piper ' } }), state: 'active' },
      { job: job(3, 8), state: 'active' },
    ]);
    listJobSnapshots.mockResolvedValue([snap(2, 7, 'running')]);

    const jobs = await listJobsFor(ofMod7);

    expect(jobs.map((j) => [j.jobId, j.status])).toEqual([
      [2, 'running'],
      [1, 'completed'],
    ]);
    expect(jobs[0]).toMatchObject({ speakerKey: 'Piper', done: 3, total: 10, startedAt: 2000 });
  });

  it('rewrites the snapshot of a job a deploy killed', async () => {
    listQueueJobsWithState.mockResolvedValue([
      {
        job: job(4, 7, { failedReason: 'job stalled more than allowable limit' }),
        state: 'failed',
      },
    ]);
    listJobSnapshots.mockResolvedValue([snap(4, 7, 'running')]);

    const [listed] = await listJobsFor(ofMod7);

    expect(listed).toMatchObject({ status: 'failed', interrupted: true });
    expect(writeJobSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 4,
        status: 'failed',
        error: expect.stringMatching(/stalled/),
      }),
    );
  });

  it('does not rewrite a stalled job whose snapshot already says failed', async () => {
    const stall = 'job stalled more than allowable limit';
    listQueueJobsWithState.mockResolvedValue([
      { job: job(4, 7, { failedReason: stall }), state: 'failed' },
    ]);
    listJobSnapshots.mockResolvedValue([{ ...snap(4, 7, 'failed'), error: stall }]);

    const [listed] = await listJobsFor(ofMod7);

    expect(listed).toMatchObject({ status: 'failed', interrupted: true });
    expect(writeJobSnapshot).not.toHaveBeenCalled();
  });

  it('keeps a queued job removed on Stop from its snapshot', async () => {
    listQueueJobsWithState.mockResolvedValue([]);
    listJobSnapshots.mockResolvedValue([snap(5, 7, 'cancelled'), snap(6, 8, 'cancelled')]);

    const jobs = await listJobsFor(ofMod7);

    expect(jobs).toEqual([
      expect.objectContaining({ jobId: 5, status: 'cancelled', queuedAt: null }),
    ]);
    expect(writeJobSnapshot).not.toHaveBeenCalled();
  });

  it('reads a job enqueued after the listing from its queue entry', async () => {
    listQueueJobsWithState.mockResolvedValue([]);
    listJobSnapshots.mockResolvedValue([snap(9, 7, 'running')]);
    getQueueJob.mockResolvedValue(job(9, 7, { state: 'waiting' }));

    const [listed] = await listJobsFor(ofMod7);

    expect(listed).toMatchObject({ jobId: 9, status: 'queued', interrupted: false });
  });
});

describe('stopOneJob', () => {
  it('stops a job of the scope and nothing else', async () => {
    getQueueJob.mockResolvedValue(job(2, 7));
    readJobSnapshot.mockResolvedValue(snap(2, 7, 'running'));

    expect(await stopOneJob(2, ofMod7)).toBe('stopped');
    expect(requestJobStop).toHaveBeenCalledTimes(1);
    expect(requestJobStop).toHaveBeenCalledWith(2);
  });

  it("refuses another game's job and a finished one", async () => {
    getQueueJob.mockResolvedValue(job(3, 8));
    expect(await stopOneJob(3, ofMod7)).toBe('not-found');

    getQueueJob.mockResolvedValue(job(1, 7, { state: 'completed' }));
    expect(await stopOneJob(1, ofMod7)).toBe('finished');
    expect(requestJobStop).not.toHaveBeenCalled();
  });

  it('cancels a running snapshot whose queue entry is gone', async () => {
    readJobSnapshot.mockResolvedValue(snap(5, 7, 'running'));

    expect(await stopOneJob(5, ofMod7)).toBe('stopped');
    expect(publishJobControl).toHaveBeenCalledWith(5, 'cancel');
    expect(markJobCancelled).toHaveBeenCalledWith(5);
    expect(writeJobSnapshot).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
  });
});
