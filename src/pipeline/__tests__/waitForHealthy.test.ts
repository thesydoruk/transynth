import { describe, expect, it, jest } from '@jest/globals';

const noWant = async () => {};
import { DependencyUnavailableError } from '../errors';
import { runWithJobRuntime, type JobRuntime } from '../jobRuntime';
import { ensureDependencyHealthy, withHealthyDependency } from '../waitForHealthy';
import type { NewSystemLog } from '../../web/services/systemLog';

const loggedMessage = (writeLog: { mock: { calls: unknown[][] } }, index: number): string =>
  (writeLog.mock.calls[index]![1] as NewSystemLog).message;

const makeRuntime = (overrides: Partial<JobRuntime> = {}): JobRuntime => ({
  db: {} as JobRuntime['db'],
  jobId: 7,
  kind: 'llm-translate',
  modId: 3,
  emit: jest.fn(),
  mergeSnapshot: jest.fn(),
  signal: new AbortController().signal,
  healthIntervalMs: 10_000,
  inflightWaits: new Map(),
  ...overrides,
});

describe('ensureDependencyHealthy', () => {
  it('is a no-op outside a job runtime', async () => {
    const probe = jest.fn(async () => ({ ok: true as const }));
    await ensureDependencyHealthy('llm', { want: noWant, probe });
    expect(probe).not.toHaveBeenCalled();
  });

  it('sends the request path through when the first probe succeeds', async () => {
    const probe = jest.fn(async () => ({ ok: true as const }));
    const writeLog = jest.fn(async () => undefined);
    await runWithJobRuntime(makeRuntime(), () =>
      ensureDependencyHealthy('llm', { want: noWant, probe, writeLog }),
    );
    expect(probe).toHaveBeenCalledTimes(1);
    expect(writeLog).not.toHaveBeenCalled();
  });

  it('retries after the interval and logs the wait and the recovery', async () => {
    let now = 0;
    const probe = jest.fn(
      async (): Promise<{ ok: true } | { ok: false; error: string }> => ({
        ok: true,
      }),
    );
    probe.mockResolvedValueOnce({ ok: false, error: 'down' }).mockResolvedValueOnce({ ok: true });
    const writeLog = jest.fn(async () => undefined);
    const sleeps: number[] = [];
    const runtime = makeRuntime();

    await runWithJobRuntime(runtime, () =>
      ensureDependencyHealthy('llm', {
        want: noWant,
        probe,
        writeLog,
        now: () => now,
        sleep: async (ms) => {
          sleeps.push(ms);
          now += ms;
        },
      }),
    );

    expect(probe).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([10_000]);
    expect(writeLog).toHaveBeenCalledTimes(2);
    expect(loggedMessage(writeLog, 0)).toContain('attempt 1');
    expect(loggedMessage(writeLog, 1)).toContain('healthy again');
  });

  it('waits for as long as the service is down, logging every ten minutes', async () => {
    let now = 0;
    const probe = jest.fn(
      async (): Promise<{ ok: true } | { ok: false; error: string }> => ({
        ok: false,
        error: 'down',
      }),
    );
    // Eight hours of probes every ten seconds, then the host is back.
    for (let i = 0; i < 2_880; i += 1) probe.mockResolvedValueOnce({ ok: false, error: 'down' });
    probe.mockResolvedValueOnce({ ok: true });
    const writeLog = jest.fn(async () => undefined);

    await runWithJobRuntime(makeRuntime(), () =>
      ensureDependencyHealthy('voice-design', {
        want: noWant,
        probe,
        writeLog,
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
      }),
    );

    expect(probe).toHaveBeenCalledTimes(2_881);
    // 48 ten-minute marks plus the recovery, not one row per probe.
    expect(writeLog).toHaveBeenCalledTimes(49);
    expect(loggedMessage(writeLog, 0)).toContain('Voice design');
    expect(loggedMessage(writeLog, 48)).toContain('healthy again');
  });

  it('gives up after maxWaitMs for a caller that set one', async () => {
    let now = 0;
    const probe = jest.fn(async () => ({ ok: false as const, error: 'down' }));
    await expect(
      runWithJobRuntime(makeRuntime({ healthIntervalMs: 10_000 }), () =>
        ensureDependencyHealthy('asr', {
          want: noWant,
          probe,
          writeLog: async () => undefined,
          maxWaitMs: 20_000,
          now: () => now,
          sleep: async (ms) => {
            now += ms;
          },
        }),
      ),
    ).rejects.toBeInstanceOf(DependencyUnavailableError);
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it('stops waiting when the job is cancelled', async () => {
    const controller = new AbortController();
    const probe = jest.fn(async () => ({ ok: false as const, error: 'down' }));
    await expect(
      runWithJobRuntime(makeRuntime({ signal: controller.signal }), () =>
        ensureDependencyHealthy('tts', {
          want: noWant,
          probe,
          writeLog: async () => undefined,
          sleep: async () => {
            controller.abort();
          },
        }),
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('shares one wait across concurrent callers', async () => {
    let resolveProbe: ((value: { ok: true }) => void) | undefined;
    const probe = jest.fn(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveProbe = resolve;
        }),
    );
    const runtime = makeRuntime();

    const pending = runWithJobRuntime(runtime, () =>
      Promise.all([
        ensureDependencyHealthy('llm', { want: noWant, probe, writeLog: async () => undefined }),
        ensureDependencyHealthy('llm', { want: noWant, probe, writeLog: async () => undefined }),
      ]),
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(probe).toHaveBeenCalledTimes(1);
    resolveProbe?.({ ok: true });
    await pending;
  });
});

describe('ensureDependencyHealthy want signal', () => {
  it('signals the want before every probe while waiting', async () => {
    const probe = jest.fn(
      async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }),
    );
    probe.mockResolvedValueOnce({ ok: false, error: 'down' }).mockResolvedValueOnce({ ok: true });
    const want = jest.fn(async (_service: string) => {});
    await runWithJobRuntime(makeRuntime({ healthIntervalMs: 1 }), () =>
      ensureDependencyHealthy('asr', { probe, want, writeLog: async () => undefined }),
    );
    expect(want).toHaveBeenCalledTimes(2);
    expect(want).toHaveBeenCalledWith('asr');
  });
});

describe('withHealthyDependency', () => {
  const healthy = { ok: true as const };
  const down = { ok: false as const, error: 'down' };
  const deps = (probe: () => Promise<{ ok: true } | { ok: false; error: string }>) => ({
    want: noWant,
    probe,
    writeLog: async () => undefined,
    sleep: async () => undefined,
  });

  it('runs the request again once a service that went away mid-request is back', async () => {
    // Before the request, after its failure (down), while waiting (down), then back.
    const probe = jest
      .fn<() => Promise<{ ok: true } | { ok: false; error: string }>>()
      .mockResolvedValueOnce(healthy)
      .mockResolvedValueOnce(down)
      .mockResolvedValueOnce(down)
      .mockResolvedValue(healthy);
    const request = jest
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce('sample');
    const result = await runWithJobRuntime(makeRuntime(), () =>
      withHealthyDependency('voice-design', request, deps(probe)),
    );
    expect(result).toBe('sample');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('throws a failure of a service that still answers', async () => {
    const probe = jest.fn(async () => healthy);
    const request = jest.fn(async () => {
      throw new Error('voice design failed (422)');
    });
    await expect(
      runWithJobRuntime(makeRuntime(), () =>
        withHealthyDependency('voice-design', request, deps(probe)),
      ),
    ).rejects.toThrow('422');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('runs a transport failure again when the service is already back at the probe', async () => {
    const probe = jest.fn(async () => healthy);
    const request = jest
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce('sample');
    const result = await runWithJobRuntime(makeRuntime(), () =>
      withHealthyDependency('voice-design', request, deps(probe)),
    );
    expect(result).toBe('sample');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('throws a transport failure that keeps coming while the service answers', async () => {
    const probe = jest.fn(async () => healthy);
    const request = jest.fn(async (): Promise<string> => {
      throw new TypeError('fetch failed');
    });
    await expect(
      runWithJobRuntime(makeRuntime(), () =>
        withHealthyDependency('voice-design', request, deps(probe)),
      ),
    ).rejects.toThrow('fetch failed');
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('runs the request once outside a job', async () => {
    const probe = jest.fn(async () => down);
    const request = jest.fn(async () => {
      throw new Error('fetch failed');
    });
    await expect(withHealthyDependency('tts', request, deps(probe))).rejects.toThrow(
      'fetch failed',
    );
    expect(probe).not.toHaveBeenCalled();
  });
});
