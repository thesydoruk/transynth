import { isAbortError } from '../llm/retry';
import { writeSystemLog } from '../web/services/systemLog';
import { DependencyUnavailableError, type DependencyService } from './errors';
import { getJobRuntime, type JobRuntime } from './jobRuntime';
import { formatDependencyWaitFailed, formatDependencyWaitRecovered } from './messages';
import { probeDependencyHealth, type HealthProbeResult } from './probes';
import { signalServiceWant } from '../fleet/want';
import { log } from '../logger';
import { isServiceConnectionError } from '../services/pool';
import { getSharedRedis } from '../../worker/src/core/connection';

export type WaitForHealthyDeps = {
  probe?: (service: DependencyService) => Promise<HealthProbeResult>;
  /** Tells the fleet controller a job needs the service; defaults to the Redis want key. */
  want?: (service: DependencyService) => Promise<void>;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  writeLog?: typeof writeSystemLog;
  /**
   * Give up after this long with {@link DependencyUnavailableError}: only for a caller
   * that has something else to do without the service. Without it the wait has no end.
   */
  maxWaitMs?: number;
};

const sleepWithSignal = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

/** System-log source for a wait: the two dedicated sources, `job` for everything else. */
const logSourceFor = (service: DependencyService): 'llm' | 'tts' | 'job' => {
  if (service === 'llm' || service === 'embed') return 'llm';
  if (service === 'tts') return 'tts';
  return 'job';
};

/**
 * The fleet controller reads the want key as demand. Redis being away must neither fail
 * nor stall the job, so the write gets a second and is otherwise forgotten.
 */
const signalWant = async (service: DependencyService): Promise<void> => {
  try {
    await Promise.race([
      signalServiceWant(getSharedRedis(), service),
      new Promise<void>((resolve) => setTimeout(resolve, 1000).unref()),
    ]);
  } catch (err) {
    log.warn('fleet: could not signal service want', {
      service,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

/** While a service stays down, the system log hears about it this often, not at every probe. */
const WAIT_LOG_EVERY_MS = 10 * 60_000;

const logWait = async (
  runtime: JobRuntime,
  writeLog: typeof writeSystemLog,
  level: 'error' | 'info',
  message: string,
  details: Record<string, unknown>,
): Promise<void> => {
  await writeLog(runtime.db, {
    level,
    source: logSourceFor(details.service as DependencyService),
    message,
    jobId: runtime.jobId,
    jobKind: runtime.kind,
    modId: runtime.modId,
    details,
  });
};

const abortError = (): Error => Object.assign(new Error('Aborted'), { name: 'AbortError' });

/**
 * Probes until the service answers. There is no deadline: a GPU host that lost power
 * comes back hours later, and a job that failed meanwhile (and every job queued behind
 * it) would have to be started again by hand. Cancelling the job ends the wait, and so
 * does `maxWaitMs` for a caller that set one.
 */
const waitUntilHealthy = async (
  service: DependencyService,
  runtime: JobRuntime,
  deps: WaitForHealthyDeps = {},
): Promise<void> => {
  const probe = deps.probe ?? probeDependencyHealth;
  const want = deps.want ?? signalWant;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? sleepWithSignal;
  const writeLog = deps.writeLog ?? writeSystemLog;
  const intervalMs = Math.max(1, runtime.healthIntervalMs);
  const deadline = deps.maxWaitMs == null ? null : now() + deps.maxWaitMs;
  let spentAttempts = 0;
  let loggedAt: number | null = null;

  while (true) {
    if (runtime.signal.aborted) throw abortError();

    spentAttempts += 1;
    // Before every probe, so the controller sees the need even when the first probe
    // fails, and the want stays alive for as long as the job keeps waiting.
    await want(service);
    const result = await probe(service);
    if (result.ok) {
      if (spentAttempts > 1) {
        const message = formatDependencyWaitRecovered({
          service,
          spentAttempts: spentAttempts - 1,
        });
        await logWait(runtime, writeLog, 'info', message, {
          service,
          spentAttempts: spentAttempts - 1,
        });
        runtime.mergeSnapshot({ waitingFor: null, waitAttempt: null });
      }
      return;
    }

    if (loggedAt == null || now() - loggedAt >= WAIT_LOG_EVERY_MS) {
      loggedAt = now();
      await logWait(
        runtime,
        writeLog,
        'error',
        formatDependencyWaitFailed({ service, spentAttempts, error: result.error }),
        {
          service,
          spentAttempts,
          error: result.error,
          intervalSec: Math.round(intervalMs / 1000),
        },
      );
    }
    runtime.mergeSnapshot({ waitingFor: service, waitAttempt: spentAttempts });
    runtime.emit({
      type: 'dependency-wait',
      jobId: runtime.jobId,
      service,
      error: result.error,
      spentAttempts,
    });
    if (deadline != null && now() >= deadline) {
      runtime.mergeSnapshot({ waitingFor: null, waitAttempt: null });
      throw new DependencyUnavailableError(service, spentAttempts, result.error);
    }
    await sleep(
      deadline == null ? intervalMs : Math.min(intervalMs, deadline - now()),
      runtime.signal,
    );
  }
};

/**
 * Before a request to a service: probe health and wait (with pauses) until it is
 * ready or the job is cancelled. No-op outside a job runtime.
 */
export const ensureDependencyHealthy = async (
  service: DependencyService,
  deps: WaitForHealthyDeps = {},
): Promise<void> => {
  const runtime = getJobRuntime();
  if (!runtime) return;

  const existing = runtime.inflightWaits.get(service);
  if (existing) return existing;

  const promise = waitUntilHealthy(service, runtime, deps).finally(() => {
    runtime.inflightWaits.delete(service);
  });
  runtime.inflightWaits.set(service, promise);
  await promise;
};

/**
 * A request that never reached the service (refused, reset, `fetch failed`) is run again
 * this many times in a row even when the probe afterwards finds the service up: it may
 * have come back between the failure and the probe. Past that the failure is thrown.
 */
const TRANSPORT_RETRIES_WHILE_UP = 3;

/**
 * One request to a service, waiting for it first and again whenever the request fails
 * because the service went away mid-way (the host lost power, the fleet stopped it):
 * a failure while the service still answers its health probe is the request's own and
 * is thrown, unless it was a transport failure (see {@link TRANSPORT_RETRIES_WHILE_UP}).
 * Outside a job runtime the request runs once, as before.
 */
export const withHealthyDependency = async <T>(
  service: DependencyService,
  request: () => Promise<T>,
  deps: WaitForHealthyDeps = {},
): Promise<T> => {
  const runtime = getJobRuntime();
  const probe = deps.probe ?? probeDependencyHealth;
  let transportRetries = 0;
  while (true) {
    await ensureDependencyHealthy(service, deps);
    try {
      return await request();
    } catch (err) {
      if (!runtime || isAbortError(err) || runtime.signal.aborted) throw err;
      if ((await probe(service)).ok) {
        if (!isServiceConnectionError(err) || transportRetries >= TRANSPORT_RETRIES_WHILE_UP) {
          throw err;
        }
        transportRetries += 1;
      } else {
        transportRetries = 0;
      }
      log.warn('service went away during a request; waiting for it to return', {
        service,
        jobId: runtime.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
