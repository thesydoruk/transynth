import fs from 'node:fs';
import { log } from '../logger';
import { withHealthyDependency } from '../pipeline/waitForHealthy';
import { ttsPool } from './ttsRequestPool';
import { collectTakes, pickBestTake, type TtsTake } from './ttsRetry';
import {
  appendTtsSynthesisFormFields,
  resolveTtsSynthesisParams,
  type TtsSynthesisParams,
} from './ttsSynthesisParams';

export { checkTtsHealth } from './ttsHealth';
export type { TtsSynthesisParams } from './ttsSynthesisParams';

/** Fish Speech sets this when the WAV is still silence or a cutoff after retries. */
export const TTS_SYNTH_WARNING_HEADER = 'x-synth-warning';
/** Fish Speech ECAPA cosine of the raw take vs the clone prompt. */
export const TTS_VOICE_SIMILARITY_HEADER = 'x-voice-similarity';

const TTS_WARNING_TEXT_LIMIT = 160;

export const readSynthWarning = (headers: Headers): string =>
  headers.get(TTS_SYNTH_WARNING_HEADER)?.trim() ?? '';

export const readVoiceSimilarity = (headers: Headers): number | null => {
  const raw = headers.get(TTS_VOICE_SIMILARITY_HEADER)?.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

export type TtsSynthesizeResult = {
  wav: Buffer;
  voiceSimilarity: number | null;
  /** How many takes were generated for this line (1 = the first was good enough). */
  takes: number;
};

const previewText = (text: string): string => {
  const clipped = text.trim().replace(/\s+/g, ' ');
  return clipped.length > TTS_WARNING_TEXT_LIMIT
    ? `${clipped.slice(0, TTS_WARNING_TEXT_LIMIT)}…`
    : clipped;
};

const logSynthWarning = (warning: string, text: string): void => {
  log.warn('TTS suspicious take kept', { warning, text: previewText(text) });
};

export type TtsReferenceInput = {
  wavPath: string;
  speakerText?: string | null;
};

export type TtsSynthesizeOptions = {
  baseUrl?: string;
  language?: string;
  /** English transcript of a single `speaker_wav` (Fish Speech `speaker_text`). */
  speakerText?: string;
  /**
   * The line being spoken in the language it was translated from (Fish Speech
   * `source_text`). It is not spoken: the server reads it to choose the stress
   * of a word that can be read two ways (`ро́боти` for "robots", `робо́ти` for "work").
   */
  sourceText?: string | null;
  timeoutMs?: number;
  synthesis?: Partial<TtsSynthesisParams>;
  /** Abort an in-flight Fish Speech request (job Stop). */
  signal?: AbortSignal;
};

export type TtsFormReference = {
  wav: Buffer;
  speakerText?: string | null;
};

const toFormReferences = (
  reference: Buffer | TtsFormReference[],
  speakerText?: string,
): TtsFormReference[] => {
  if (Buffer.isBuffer(reference)) return [{ wav: reference, speakerText }];
  if (reference.length === 0) throw new Error('Reference audio is empty');
  return reference;
};

/**
 * The clips worth sending together. Fish pairs every clip of a multi-clip request
 * with its own transcript, and a clip labelled with words it does not say derails
 * the take (2026-12-06: a 14 s voice sample sent with a short line's text came back
 * as gibberish). So a clip without a transcript is dropped when another has one;
 * when none has, only the first goes, alone and without a transcript.
 */
const pairedClips = (clips: TtsFormReference[]): TtsFormReference[] => {
  if (clips.length <= 1) return clips;
  const withText = clips.filter((clip) => clip.speakerText?.trim());
  if (withText.length === clips.length) return clips;
  log.warn('TTS reference clips without a transcript dropped', {
    clips: clips.length,
    kept: withText.length || 1,
  });
  return withText.length > 0 ? withText : [clips[0]!];
};

/** Build multipart body for Fish Speech (`POST /v1/synthesize`). */
export const buildSynthesisForm = (
  text: string,
  reference: Buffer | TtsFormReference[],
  options: TtsSynthesizeOptions = {},
): FormData => {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('TTS text is empty');
  const clips = pairedClips(toFormReferences(reference, options.speakerText));
  const form = new FormData();
  form.append('text', trimmed);
  form.append('backend', 'fish-speech');
  if (options.language) form.append('language', options.language);
  const sourceText = options.sourceText?.trim();
  if (sourceText) form.append('source_text', sourceText);
  const texts = clips.map((clip) => clip.speakerText?.trim() || undefined);
  clips.forEach((clip, index) => {
    if (clip.wav.length === 0) throw new Error('Reference audio is empty');
    form.append('speaker_wav', new Blob([clip.wav], { type: 'audio/wav' }), `speaker-${index}.wav`);
  });
  if (clips.length <= 1) {
    const clipText = texts[0];
    if (clipText) form.append('speaker_text', clipText);
  } else {
    for (const clipText of texts) {
      form.append('speaker_texts', clipText ?? '');
    }
  }
  appendTtsSynthesisFormFields(form, resolveTtsSynthesisParams(options.synthesis));
  return form;
};

const readReferenceClips = (
  reference: string | TtsReferenceInput[],
  speakerText?: string,
): TtsFormReference[] => {
  const inputs = typeof reference === 'string' ? [{ wavPath: reference, speakerText }] : reference;
  if (inputs.length === 0) throw new Error('Reference audio is empty');
  return inputs.map((clip) => {
    const wav = fs.readFileSync(clip.wavPath);
    if (wav.length === 0) throw new Error(`Reference audio is empty: ${clip.wavPath}`);
    return { wav, speakerText: clip.speakerText };
  });
};

/** One POST /v1/synthesize: one take, with what the server saw about it. */
const requestTake = async (
  text: string,
  clips: TtsFormReference[],
  baseUrl: string,
  options: TtsSynthesizeOptions,
): Promise<TtsTake> => {
  const form = buildSynthesisForm(text, clips, options);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 300_000);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const response = await fetch(`${baseUrl}/v1/synthesize`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`TTS HTTP ${response.status}: ${detail || response.statusText}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return {
      wav: Buffer.from(arrayBuffer),
      voiceSimilarity: readVoiceSimilarity(response.headers),
      warning: readSynthWarning(response.headers),
    };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    clearTimeout(timeout);
  }
};

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new DOMException('Voice generation cancelled', 'AbortError');
};

/**
 * Synthesize one line, retrying on the client when the first take is not good enough.
 *
 * Each take is its own pooled request. A take the server flagged (silence,
 * cutoff) or whose voice scored below `retryBelow` triggers another take, up
 * to `retries` of them, stopping at the first that passes; the best of all of
 * them is kept (see `ttsRetry`).
 */
export const synthesizeWav = async (
  text: string,
  reference: string | TtsReferenceInput[],
  options: TtsSynthesizeOptions = {},
): Promise<TtsSynthesizeResult> => {
  throwIfAborted(options.signal);
  const clips = readReferenceClips(reference, options.speakerText);
  const explicitBaseUrl = options.baseUrl?.replace(/\/$/, '');
  const { retryBelow, retries } = resolveTtsSynthesisParams(options.synthesis);
  // The pool picks the least-loaded healthy TTS host unless the caller pinned one. Inside
  // a job each take waits for TTS first, and again when the host goes away mid-take.
  const nextTake = () =>
    withHealthyDependency('tts', () =>
      ttsPool.run((poolBaseUrl) => {
        throwIfAborted(options.signal);
        return requestTake(text, clips, explicitBaseUrl ?? poolBaseUrl, options);
      }),
    );

  const takes = await collectTakes(nextTake, { retryBelow, retries });
  const best = pickBestTake(takes);
  if (takes.length > 1) {
    log.info('TTS retried a take', {
      takes: takes.length,
      kept: best.voiceSimilarity,
      first: takes[0].voiceSimilarity,
      text: previewText(text),
    });
  }
  if (best.warning) logSynthWarning(best.warning, text);
  return { wav: best.wav, voiceSimilarity: best.voiceSimilarity, takes: takes.length };
};
