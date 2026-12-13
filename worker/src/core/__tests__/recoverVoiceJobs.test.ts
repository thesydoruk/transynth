import { describe, expect, it, jest } from '@jest/globals';
import type { Job } from 'bullmq';
import type { JobData, JobSnapshot } from '../../types';
import {
  isVoiceStallFailure,
  recoverOrphanedVoiceGenerateJobs,
  requeueStalledVoiceGenerate,
  type RecoverVoiceJobsDeps,
} from '../recoverVoiceJobs';

const voiceData = (modId = 33): JobData => ({
  kind: 'voice-generate',
  modId,
  params: { srcLang: 'en', targetLang: 'uk', scope: 'missing' },
});

const makeJob = (id: string, data: JobData): Job<JobData> =>
  ({
    id,
    data,
    moveToFailed: jest.fn(async () => undefined),
    remove: jest.fn(async () => undefined),
  }) as unknown as Job<JobData>;

const makeDeps = (overrides: Partial<RecoverVoiceJobsDeps> = {}): RecoverVoiceJobsDeps => ({
  allocateJobId: jest.fn(async () => 800),
  enqueueJob: jest.fn(async () => undefined),
  readSnapshot: jest.fn(async () => null),
  writeSnapshot: jest.fn(async () => undefined),
  findUnfinished: jest.fn(async () => null),
  log: { info: jest.fn(), warn: jest.fn() },
  ...overrides,
});

describe('recoverOrphanedVoiceGenerateJobs', () => {
  it('re-enqueues active voice-generate and fails the old running snapshot', async () => {
    const job = makeJob('job-723', voiceData());
    const oldSnap: JobSnapshot = {
      jobId: 723,
      kind: 'voice-generate',
      modId: 33,
      status: 'running',
      done: 40,
      total: 100,
      error: null,
      data: {},
    };
    const deps = makeDeps({
      getActiveJobs: async () => [job],
      readSnapshot: jest.fn(async () => oldSnap),
    });

    await expect(recoverOrphanedVoiceGenerateJobs(deps)).resolves.toBe(1);
    expect(job.moveToFailed).toHaveBeenCalled();
    expect(deps.writeSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 723, status: 'failed', error: 'worker restarted' }),
    );
    expect(deps.enqueueJob).toHaveBeenCalledWith(
      {
        ...voiceData(),
        params: { ...voiceData().params, scope: 'missing', resetVoice: false },
      },
      800,
    );
    expect(deps.writeSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 800, status: 'running', kind: 'voice-generate' }),
    );
  });

  it('resumes a regenerate-all job as missing without wiping again', async () => {
    const job = makeJob('job-723', {
      kind: 'voice-generate',
      modId: 33,
      params: { srcLang: 'en', targetLang: 'uk', scope: 'all', resetVoice: true },
    });
    const deps = makeDeps({ getActiveJobs: async () => [job] });

    await expect(recoverOrphanedVoiceGenerateJobs(deps)).resolves.toBe(1);
    expect(deps.enqueueJob).toHaveBeenCalledWith(
      {
        kind: 'voice-generate',
        modId: 33,
        params: { srcLang: 'en', targetLang: 'uk', scope: 'missing', resetVoice: false },
      },
      800,
    );
  });

  it('resumes a low-similarity job with its scope and dialog params, and the first job id as run id', async () => {
    const params = {
      srcLang: 'en',
      targetLang: 'uk',
      scope: 'low-similarity',
      similarityBelow: 0.4,
      targetSimilarity: 0.45,
      retries: 6,
      noWorse: true,
      speakerKey: 'PlayerVoiceFemale01',
    };
    const job = makeJob('job-723', { kind: 'voice-generate', modId: 33, params });
    const deps = makeDeps({ getActiveJobs: async () => [job] });

    await expect(recoverOrphanedVoiceGenerateJobs(deps)).resolves.toBe(1);
    expect(deps.enqueueJob).toHaveBeenCalledWith(
      { kind: 'voice-generate', modId: 33, params: { ...params, resetVoice: false, runId: 723 } },
      800,
    );
  });

  it('keeps the run id a low-similarity job already carries across a second restart', async () => {
    const params = { srcLang: 'en', targetLang: 'uk', scope: 'low-similarity', runId: 700 };
    const job = makeJob('job-723', { kind: 'voice-generate', modId: 33, params });
    const deps = makeDeps({ getActiveJobs: async () => [job] });

    await recoverOrphanedVoiceGenerateJobs(deps);
    expect(deps.enqueueJob).toHaveBeenCalledWith(
      { kind: 'voice-generate', modId: 33, params: { ...params, resetVoice: false } },
      800,
    );
  });

  it('starts a vocal effort analysis again as it was, which resumes it', async () => {
    const data: JobData = { kind: 'voice-effort', modId: 33, params: { game: 'fo4' } };
    const job = makeJob('job-723', data);
    const deps = makeDeps({ getActiveJobs: async () => [job] });

    await expect(recoverOrphanedVoiceGenerateJobs(deps)).resolves.toBe(1);
    expect(job.moveToFailed).toHaveBeenCalled();
    expect(deps.enqueueJob).toHaveBeenCalledWith(data, 800);
    expect(deps.writeSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 800,
        status: 'running',
        kind: 'voice-effort',
        data: { jobId: 800, modId: 33, result: null },
      }),
    );
  });

  it('leaves non-voice active jobs alone', async () => {
    const job = makeJob('job-10', { kind: 'llm-translate', modId: 1, params: {} });
    const deps = makeDeps({ getActiveJobs: async () => [job] });
    await expect(recoverOrphanedVoiceGenerateJobs(deps)).resolves.toBe(0);
    expect(job.moveToFailed).not.toHaveBeenCalled();
    expect(deps.enqueueJob).not.toHaveBeenCalled();
  });
});

describe('requeueStalledVoiceGenerate', () => {
  it('detects the BullMQ stall failure text', () => {
    expect(isVoiceStallFailure(new Error('job stalled more than allowable limit'))).toBe(true);
    expect(isVoiceStallFailure(new Error('cancelled by user'))).toBe(false);
  });

  it('re-enqueues a stalled voice job when none is already queued', async () => {
    const job = makeJob('job-724', voiceData());
    const deps = makeDeps();
    await expect(
      requeueStalledVoiceGenerate(job, new Error('job stalled more than allowable limit'), deps),
    ).resolves.toBe(800);
    expect(deps.enqueueJob).toHaveBeenCalledWith(
      {
        ...voiceData(),
        params: { ...voiceData().params, scope: 'missing', resetVoice: false },
      },
      800,
    );
  });

  it('gives a stalled low-similarity job its own id as run id', async () => {
    const params = { srcLang: 'en', targetLang: 'uk', scope: 'low-similarity', retries: 2 };
    const job = makeJob('job-724', { kind: 'voice-generate', modId: 33, params });
    const deps = makeDeps();
    await requeueStalledVoiceGenerate(
      job,
      new Error('job stalled more than allowable limit'),
      deps,
    );
    expect(deps.enqueueJob).toHaveBeenCalledWith(
      { kind: 'voice-generate', modId: 33, params: { ...params, resetVoice: false, runId: 724 } },
      800,
    );
  });

  it('looks for an unfinished job of the stalled kind only', async () => {
    const data: JobData = { kind: 'voice-effort', modId: 33, params: { game: 'fo4' } };
    const deps = makeDeps();
    await expect(
      requeueStalledVoiceGenerate(
        makeJob('job-724', data),
        new Error('job stalled more than allowable limit'),
        deps,
      ),
    ).resolves.toBe(800);
    expect(deps.findUnfinished).toHaveBeenCalledWith(['voice-effort'], 33);
    expect(deps.enqueueJob).toHaveBeenCalledWith(data, 800);
  });

  it('leaves a stalled job whose handler still runs in this worker', async () => {
    const data: JobData = {
      kind: 'voice-separate',
      modId: 206,
      params: { then: { kind: 'voice-convert', params: {} } },
    };
    const isRunningHere = jest.fn((jobId: number) => jobId === 6105);
    const deps = makeDeps({ isRunningHere });
    const stalled = new Error('job stalled more than allowable limit');

    await expect(
      requeueStalledVoiceGenerate(makeJob('job-6105', data), stalled, deps),
    ).resolves.toBeNull();
    expect(deps.enqueueJob).not.toHaveBeenCalled();
    expect(deps.findUnfinished).not.toHaveBeenCalled();
    expect(deps.log?.warn).toHaveBeenCalled();

    // The same failure for a job no handler runs here (its worker died) starts it again.
    await expect(
      requeueStalledVoiceGenerate(makeJob('job-6106', data), stalled, deps),
    ).resolves.toBe(800);
    expect(deps.enqueueJob).toHaveBeenCalledWith(data, 800);
  });

  it('does not enqueue a second voice job for the same mod', async () => {
    const job = makeJob('job-724', voiceData());
    const deps = makeDeps({
      findUnfinished: jest.fn(async () => makeJob('job-725', voiceData())),
    });
    await expect(
      requeueStalledVoiceGenerate(job, new Error('job stalled more than allowable limit'), deps),
    ).resolves.toBeNull();
    expect(deps.enqueueJob).not.toHaveBeenCalled();
  });
});
