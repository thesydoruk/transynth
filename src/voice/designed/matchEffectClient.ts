/**
 * voice-fx `POST /v1/match-effect`: find the chain of effect steps that makes a
 * new, clean voice sound processed the way a speaker's original takes are (a
 * robot, a radio set, a helmet).
 *
 * A fit is a job on the service: the request answers 202 with an id at once,
 * the fit runs for about half a minute on a video card (five minutes on a
 * processor), a few at a time, and is read back with `GET /v1/match-effect/{id}`.
 * Jobs live in the service's memory, so the whole fit is followed on the one
 * host it was sent to, holding one of the pool's places for that host.
 *
 * Fits go to the `voice-fit` service kind, not to `voice-fx`: the same program,
 * started apart so that the fleet can give it the card when Fish Speech is not
 * on it. Effects and measurements stay with `voice-fx`, which never leaves.
 */
import { withHealthyDependency } from '../../pipeline/waitForHealthy';
import { servicePool } from '../../services/pools';
import type { VoiceEffectStep } from './voiceEffect';

export type MatchEffectOptions = {
  /** Effect blocks the search may use (`band`, `peak`, `reverb`, …); default all. */
  blocks?: readonly string[];
  /** Fix the pitch range (0 = monotone, 1 = as spoken): the style metric does not hear intonation. */
  pitchRange?: number;
  iterations?: number;
  population?: number;
};

export type MatchEffectProgress = {
  status: 'queued' | 'running';
  /** Place in the service's queue while waiting. */
  position?: number;
  stage?: string;
  iteration?: number;
  iterations?: number;
  /** Best style distance so far. */
  distance?: number;
};

export type MatchEffectResult = {
  chain: VoiceEffectStep[];
  blocks: Record<string, number>;
  distanceBefore: number;
  distanceAfter: number;
  model: string;
  fitter: string;
  options: Record<string, unknown>;
  seconds: number;
};

export type MatchEffectTake = { audio: Buffer; name: string };

const POLL_MS = 3000;

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

const errorText = async (what: string, host: string, response: Response): Promise<string> => {
  const detail = await response.text().catch(() => '');
  return `${what} failed (${response.status} ${host})${detail ? `: ${detail.slice(0, 300)}` : ''}`;
};

const num = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN);

/** The result of a finished fit, as the service reports it. */
export const readMatchResult = (raw: Record<string, unknown>): MatchEffectResult => {
  const distance = (raw.distance ?? {}) as Record<string, unknown>;
  const chain = raw.chain;
  if (!Array.isArray(chain) || chain.some((step) => typeof step?.type !== 'string')) {
    throw new Error('effect match returned no chain');
  }
  return {
    chain: chain as VoiceEffectStep[],
    blocks: (raw.blocks ?? {}) as Record<string, number>,
    distanceBefore: num(distance.before),
    distanceAfter: num(distance.after),
    model: String(raw.model ?? ''),
    fitter: String(raw.fitter ?? ''),
    options: (raw.options ?? {}) as Record<string, unknown>,
    seconds: num(raw.seconds),
  };
};

const matchOnHost = async (
  host: string,
  input: {
    originals: readonly MatchEffectTake[];
    synthesized: readonly MatchEffectTake[];
    options: MatchEffectOptions;
    signal?: AbortSignal;
    onProgress?: (progress: MatchEffectProgress) => void;
  },
): Promise<MatchEffectResult> => {
  const info = await fetch(`${host}/info`, { signal: input.signal });
  if (!info.ok) throw new Error(await errorText('voice-fx info', host, info));
  const available = ((await info.json()) as { match_effect?: { available?: boolean } }).match_effect
    ?.available;
  // An older build has no route, one without the model file answers 503: say which.
  if (available !== true) {
    throw new Error(`voice-fx at ${host} cannot match effects (needs v0.6.0 with its model)`);
  }

  const form = new FormData();
  for (const take of input.originals) {
    form.append('original', new Blob([new Uint8Array(take.audio)]), take.name);
  }
  for (const take of input.synthesized) {
    form.append('synthesized', new Blob([new Uint8Array(take.audio)]), take.name);
  }
  const { blocks, pitchRange, iterations, population } = input.options;
  if (blocks?.length) form.append('blocks', blocks.join(','));
  if (pitchRange != null) form.append('pitch_range', String(pitchRange));
  if (iterations != null) form.append('iterations', String(iterations));
  if (population != null) form.append('population', String(population));

  const started = await fetch(`${host}/v1/match-effect`, {
    method: 'POST',
    body: form,
    signal: input.signal,
  });
  if (!started.ok) throw new Error(await errorText('effect match', host, started));
  const id = String(((await started.json()) as { id?: unknown }).id ?? '');
  if (!id) throw new Error(`effect match returned no job id (${host})`);
  const jobUrl = `${host}/v1/match-effect/${encodeURIComponent(id)}`;

  try {
    for (;;) {
      if (input.signal?.aborted) throw new Error('effect match stopped');
      const response = await fetch(jobUrl, { signal: input.signal });
      // A restart of the service forgets its jobs.
      if (response.status === 404) throw new Error(`voice-fx forgot fit ${id} (restarted?)`);
      if (!response.ok) throw new Error(await errorText('effect match status', host, response));
      const job = (await response.json()) as Record<string, unknown>;
      const status = job.status;
      if (status === 'done') return readMatchResult((job.result ?? {}) as Record<string, unknown>);
      if (status === 'failed') throw new Error(`effect match failed: ${String(job.error ?? '')}`);
      if (status === 'cancelled') throw new Error('effect match was cancelled on the service');
      const progress = (job.progress ?? {}) as Record<string, unknown>;
      input.onProgress?.({
        status: status === 'queued' ? 'queued' : 'running',
        position: typeof job.position === 'number' ? job.position : undefined,
        stage: typeof progress.stage === 'string' ? progress.stage : undefined,
        iteration: typeof progress.iteration === 'number' ? progress.iteration : undefined,
        iterations: typeof progress.iterations === 'number' ? progress.iterations : undefined,
        distance: typeof progress.distance === 'number' ? progress.distance : undefined,
      });
      await sleep(POLL_MS, input.signal);
    }
  } finally {
    // Stopped or failed on this side: the service would go on fitting for nobody.
    if (input.signal?.aborted) {
      await fetch(jobUrl, { method: 'DELETE' }).catch(() => undefined);
    }
  }
};

/** Match an effect to a speaker's originals; resolves when the fit is done. */
export const matchVoiceFx = async (input: {
  originals: readonly MatchEffectTake[];
  synthesized: readonly MatchEffectTake[];
  options?: MatchEffectOptions;
  signal?: AbortSignal;
  onProgress?: (progress: MatchEffectProgress) => void;
}): Promise<MatchEffectResult> => {
  return withHealthyDependency('voice-fit', () =>
    servicePool('voice-fit').run((host) =>
      matchOnHost(host, { ...input, options: input.options ?? {} }),
    ),
  );
};
