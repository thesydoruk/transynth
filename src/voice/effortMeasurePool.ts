/**
 * Measure takes on worker threads.
 *
 * Decoding a take is an ffmpeg process, but measuring it — pitch by
 * autocorrelation over every frame — is plain arithmetic, and on the main
 * thread it runs one take at a time however many are decoded at once: a base
 * game's analysis sat on a single core. A pool of threads (`VOICE_EFFORT_WORKERS`)
 * decodes and measures the takes instead, {@link EFFORT_TAKES_PER_THREAD} to a thread.
 * In the production container, beside two running analyses: 15 takes a second on
 * the calling thread, 26 with one thread, 71 with four, no more with eight — the
 * numbers the same to the last digit.
 *
 * The pool belongs to the process, not to a job: two analyses running at once
 * share its threads. Where a worker cannot start (no TypeScript loader in the
 * process, as under Jest), takes are measured on the calling thread: slower,
 * same numbers.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { log } from '../logger';
import type { EffortMeasureJob, EffortMeasureReply } from './effortMeasureWorker';
import { measureTakeEffort, type TakeToMeasure } from './measureTakeEffort';
import type { EffortFeatures } from './vocalEffort/features';

type Pending = {
  resolve: (features: EffortFeatures | null) => void;
  reject: (err: Error) => void;
};

/**
 * Takes a thread holds at once. While ffmpeg decodes one take the thread is
 * free to measure another: on a 16-core host one thread did 14 takes a second
 * holding one take and 26 holding two (a third added little).
 */
export const EFFORT_TAKES_PER_THREAD = 2;

/** Thrown at the takes a pool held when its threads died; they are measured again here. */
class PoolFailed extends Error {}

class EffortMeasurePool {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly queue: Array<{ job: EffortMeasureJob; pending: Pending }> = [];
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  failed = false;

  constructor(readonly size: number) {
    for (let i = 0; i < size; i++) this.spawn();
  }

  private spawn(): void {
    // The entry is TypeScript. A worker inherits the process's `--import tsx`
    // but not its resolver for extensionless imports, so the bootstrap
    // registers tsx in the thread itself before loading the entry.
    const worker = new Worker(WORKER_BOOTSTRAP, {
      eval: true,
      workerData: { entry: WORKER_ENTRY },
    });
    worker.unref();
    worker.on('message', (message: EffortMeasureReply | { ready: true }) => {
      if ('ready' in message) {
        for (let slot = 0; slot < EFFORT_TAKES_PER_THREAD; slot++) this.release(worker);
        return;
      }
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      this.release(worker);
      if (!pending) return;
      if (message.error != null) pending.reject(new Error(message.error));
      else pending.resolve(message.features ?? null);
    });
    worker.on('error', (err) => this.fail(err));
    this.workers.push(worker);
  }

  private release(worker: Worker): void {
    const next = this.queue.shift();
    if (next) this.dispatch(worker, next.job, next.pending);
    else this.idle.push(worker);
  }

  private dispatch(worker: Worker, job: EffortMeasureJob, pending: Pending): void {
    this.pending.set(job.id, pending);
    worker.postMessage(job);
  }

  /** Threads that cannot start, or die, hand every take they held back to the caller. */
  private fail(err: Error): void {
    if (this.failed) return;
    this.failed = true;
    log.warn(`Vocal effort threads unavailable, measuring on the main thread: ${err.message}`);
    const waiting = [...this.queue.map((q) => q.pending), ...this.pending.values()];
    this.queue.length = 0;
    this.pending.clear();
    for (const pending of waiting) pending.reject(new PoolFailed(err.message));
    this.close();
  }

  close(): void {
    for (const worker of this.workers) void worker.terminate();
  }

  get busy(): boolean {
    return this.pending.size > 0 || this.queue.length > 0;
  }

  run(take: TakeToMeasure, workDir: string): Promise<EffortFeatures | null> {
    const job: EffortMeasureJob = {
      id: this.nextId++,
      // Only what decoding reads: the entry's other fields need not cross the thread.
      take: {
        absolutePath: take.absolutePath,
        ext: take.ext,
        lineKey: take.lineKey,
        variant: take.variant,
      },
      workDir,
    };
    return new Promise((resolve, reject) => {
      const pending = { resolve, reject };
      const worker = this.idle.pop();
      if (worker) this.dispatch(worker, job, pending);
      else this.queue.push({ job, pending });
    });
  }
}

const WORKER_ENTRY = new URL('./effortMeasureWorker.ts', import.meta.url).href;
const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
const WORKER_BOOTSTRAP = `
  const { workerData } = require('node:worker_threads');
  import(${JSON.stringify(TSX_API)})
    .then(({ register }) => { register(); return import(workerData.entry); });
`;

let pool: EffortMeasurePool | null = null;
/** Set once threads failed in this process: they are not tried again. */
let threadsUnavailable = false;

/**
 * Threads stop after this long without work. A worker keeps the process alive
 * even unref'd once tsx has registered in it, so the CLI would otherwise never
 * exit; an analysis hands over its takes far closer together than this.
 */
const IDLE_CLOSE_MS = 5000;
let idleTimer: NodeJS.Timeout | null = null;

const closeWhenIdle = (): void => {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pool && !pool.busy) closeEffortMeasurePool();
  }, IDLE_CLOSE_MS);
  idleTimer.unref();
};

/**
 * {@link measureTakeEffort} on one of `threads` worker threads, or on this
 * thread when workers cannot run. A pool already running keeps its size: an
 * analysis that starts beside another shares the threads that are there.
 */
export const measureTakeEffortOffThread = async (
  take: TakeToMeasure,
  workDir: string,
  threads: number,
): Promise<EffortFeatures | null> => {
  if (!threadsUnavailable) {
    pool ??= new EffortMeasurePool(Math.max(1, Math.floor(threads)));
    const current = pool;
    try {
      return await current.run(take, workDir);
    } catch (err) {
      // A take that cannot be decoded fails like it would here; only dead threads fall through.
      if (!(err instanceof PoolFailed)) throw err;
      threadsUnavailable = true;
      if (pool === current) pool = null;
    } finally {
      closeWhenIdle();
    }
  }
  return measureTakeEffort(take, workDir);
};

/** Stop the threads (tests, shutdown); the next take starts a new pool. */
export const closeEffortMeasurePool = (): void => {
  pool?.close();
  pool = null;
};
