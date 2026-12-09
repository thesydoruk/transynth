/**
 * HTTP calls to the voice services of this repository (see `services/`):
 *
 * - `voice-design`: `POST /v1/design` makes a voice sample from a description,
 *   `POST /v1/embed` measures a voice (speaker embedding, median pitch);
 * - `vc` (seed-vc): `POST /v1/convert` puts a recorded line into another voice;
 * - `voice-fx`: `POST /v1/apply-effect` puts an effect (a chain of steps) over a finished take,
 *   `POST /v1/measure-take` measures a take (pitch, brightness, voicing).
 *
 * All are stateless and go through the service pools, so the fleet may start
 * and stop them: a call inside a job waits for its service to be healthy first, and
 * again when the service goes away mid-call.
 */
import { withHealthyDependency } from '../../pipeline/waitForHealthy';
import type { ServiceKind } from '../../services/kinds';
import { servicePool } from '../../services/pools';
import type { VoiceEffectStep } from './voiceEffect';

export type VoiceMeasurement = {
  /** Unit-length speaker embedding; the cosine of two is the similarity of two voices. */
  embedding: number[];
  embeddingModel: string;
  /** Median pitch of the voiced frames in semitones above 55 Hz; null when nothing is voiced. */
  pitchSt: number | null;
  voicedSec: number;
  durationSec: number;
};

export type DesignedVoiceSample = { audio: Buffer; sampleRate: number; durationSec: number };

export type ConvertedVoice = { audio: Buffer; durationSec: number; steps: number; seed: number };

const failure = async (what: string, host: string, response: Response): Promise<Error> => {
  const detail = await response.text().catch(() => '');
  return Object.assign(
    new Error(
      `${what} failed (${response.status} ${host})${detail ? `: ${detail.slice(0, 300)}` : ''}`,
    ),
    { status: response.status },
  );
};

const call = async <T>(
  kind: Exclude<ServiceKind, 'llm'>,
  fn: (host: string) => Promise<T>,
): Promise<T> => withHealthyDependency(kind, () => servicePool(kind).run(fn));

const numberHeader = (response: Response, name: string): number =>
  Number(response.headers.get(name) ?? Number.NaN);

/** One sample of a voice that matches `instruct`. Every call gives a different voice. */
export const designVoice = async (input: {
  instruct: string;
  /** What the sample says; the service has a default of about 20 s. */
  text?: string;
  language?: string;
  signal?: AbortSignal;
}): Promise<DesignedVoiceSample> =>
  call('voice-design', async (host) => {
    const response = await fetch(`${host}/v1/design`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        instruct: input.instruct,
        ...(input.text ? { text: input.text } : {}),
        ...(input.language ? { language: input.language } : {}),
        format: 'flac',
      }),
      signal: input.signal,
    });
    if (!response.ok) throw await failure('voice design', host, response);
    return {
      audio: Buffer.from(await response.arrayBuffer()),
      sampleRate: numberHeader(response, 'x-sample-rate'),
      durationSec: numberHeader(response, 'x-duration-sec'),
    };
  });

/** Speaker embedding and pitch of a recording (any format libsndfile reads, 0.5–120 s). */
export const measureVoice = async (
  audio: Buffer,
  signal?: AbortSignal,
): Promise<VoiceMeasurement> =>
  call('voice-design', async (host) => {
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(audio)]), 'voice');
    const response = await fetch(`${host}/v1/embed`, { method: 'POST', body: form, signal });
    if (!response.ok) throw await failure('voice measurement', host, response);
    const body = (await response.json()) as Record<string, unknown>;
    const embedding = Array.isArray(body.embedding) ? body.embedding.map(Number) : [];
    if (embedding.length === 0 || embedding.some((x) => !Number.isFinite(x))) {
      throw new Error(`voice measurement returned no embedding (${host})`);
    }
    return {
      embedding,
      embeddingModel: String(body.model ?? ''),
      pitchSt: typeof body.pitch_st === 'number' ? body.pitch_st : null,
      voicedSec: Number(body.voiced_sec ?? 0),
      durationSec: Number(body.duration_sec ?? 0),
    };
  });

/** A take (WAV) with a voice effect over it; the answer is a WAV of the same rate and length. */
export const applyVoiceFx = async (input: {
  audio: Buffer;
  chain: readonly VoiceEffectStep[];
  signal?: AbortSignal;
}): Promise<Buffer> =>
  call('voice-fx', async (host) => {
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(input.audio)]), 'take.wav');
    form.append('chain', JSON.stringify(input.chain));
    form.append('format', 'wav');
    const response = await fetch(`${host}/v1/apply-effect`, {
      method: 'POST',
      body: form,
      signal: input.signal,
    });
    if (!response.ok) throw await failure('voice effect', host, response);
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) throw new Error(`voice effect returned no audio (${host})`);
    return audio;
  });

/** What voice-fx measured in one take. */
export type TakeAnalysis = {
  /** Names the set of measures; it changes when the meaning of a number does. */
  analyzer: string;
  durationSec: number;
  /** By the service's own names (`f0_median_hz`, …); null when the take has too little voice. */
  measures: Record<string, number | null> | null;
};

/** {@link analyzeTake} against one host, outside the service pools (scripts). */
export const requestTakeAnalysis = async (
  host: string,
  audio: Buffer,
  signal?: AbortSignal,
): Promise<TakeAnalysis> => {
  const form = new FormData();
  // Any format libsndfile reads (a stem is FLAC); the service decodes and resamples it.
  form.append('audio', new Blob([new Uint8Array(audio)]), 'take');
  const response = await fetch(`${host}/v1/measure-take`, { method: 'POST', body: form, signal });
  if (!response.ok) throw await failure('take analysis', host, response);
  const body = (await response.json()) as Record<string, unknown>;
  if (typeof body.analyzer !== 'string' || !body.analyzer) {
    throw new Error(`take analysis named no analyzer (${host})`);
  }
  return {
    analyzer: body.analyzer,
    durationSec: Number(body.duration_sec ?? 0),
    measures: (body.features ?? null) as TakeAnalysis['measures'],
  };
};

/** Acoustic measures of one take (any format libsndfile reads, up to 300 s). */
export const analyzeTake = async (audio: Buffer, signal?: AbortSignal): Promise<TakeAnalysis> =>
  call('voice-fx', (host) => requestTakeAnalysis(host, audio, signal));

/** The analyzer the running voice-fx measures with; null from a build that cannot measure. */
export const takeAnalyzerName = async (signal?: AbortSignal): Promise<string | null> =>
  call('voice-fx', async (host) => {
    const response = await fetch(`${host}/info`, { signal });
    if (!response.ok) throw await failure('voice-fx info', host, response);
    const body = (await response.json()) as Record<string, unknown>;
    return typeof body.analyzer === 'string' ? body.analyzer : null;
  });

/** `source` (the original line) spoken in the voice of `target`; the answer is FLAC. */
export const convertVoice = async (input: {
  source: Buffer;
  target: Buffer;
  /** Diffusion steps; the service default applies when omitted. */
  steps?: number;
  signal?: AbortSignal;
}): Promise<ConvertedVoice> =>
  call('vc', async (host) => {
    const form = new FormData();
    form.append('source', new Blob([new Uint8Array(input.source)]), 'source');
    form.append('target', new Blob([new Uint8Array(input.target)]), 'target');
    if (input.steps != null) form.append('steps', String(input.steps));
    form.append('format', 'flac');
    const response = await fetch(`${host}/v1/convert`, {
      method: 'POST',
      body: form,
      signal: input.signal,
    });
    if (!response.ok) throw await failure('voice conversion', host, response);
    return {
      audio: Buffer.from(await response.arrayBuffer()),
      durationSec: numberHeader(response, 'x-duration-sec'),
      steps: numberHeader(response, 'x-steps'),
      seed: numberHeader(response, 'x-seed'),
    };
  });
