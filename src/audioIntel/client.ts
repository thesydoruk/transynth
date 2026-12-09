import fs from 'node:fs';
import path from 'node:path';
import { withHealthyDependency } from '../pipeline/waitForHealthy';
import { servicePool } from '../services/pools';
import type { AudioIntelSpeechSegment, AudioIntelTranscript } from './types';

export type TranscribeWavOptions = {
  baseUrl?: string;
  language?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

type RawSegment = {
  kind?: string;
  start?: number;
  end?: number;
  text?: string;
  confidence?: number | null;
  speaker_id?: string | null;
  speaker?: string | null;
};

const asFinite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const parseSpeechSegments = (raw: unknown): AudioIntelSpeechSegment[] => {
  if (!Array.isArray(raw)) return [];
  const segments: AudioIntelSpeechSegment[] = [];
  for (const entry of raw as RawSegment[]) {
    if (entry?.kind && entry.kind !== 'speech') continue;
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (!text) continue;
    const speaker = entry.speaker_id ?? entry.speaker;
    segments.push({
      start: asFinite(entry.start) ?? 0,
      end: asFinite(entry.end) ?? 0,
      text,
      confidence: asFinite(entry.confidence),
      ...(typeof speaker === 'string' && speaker ? { speaker } : {}),
    });
  }
  return segments;
};

export const parseAudioIntelTranscript = (body: unknown): AudioIntelTranscript => {
  const row = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const segments = parseSpeechSegments(row.segments);
  const text =
    typeof row.text === 'string' && row.text.trim()
      ? row.text.trim()
      : segments
          .map((s) => s.text)
          .join(' ')
          .trim();
  return {
    text,
    confidence: asFinite(row.confidence),
    duration: asFinite(row.duration),
    language: typeof row.language === 'string' ? row.language : null,
    segments,
  };
};

/** One WAV → Whisper transcript (`POST /v1/audio/transcriptions`). */
export const transcribeWav = async (
  wavPath: string,
  options: TranscribeWavOptions = {},
): Promise<AudioIntelTranscript> => {
  // The `asr` pool picks the host and bounds concurrency; an explicit baseUrl bypasses it.
  if (options.baseUrl) return transcribeWavAt(options.baseUrl, wavPath, options);
  // Inside a job, wait for a healthy audio-intel like TTS and LLM calls do: the fleet
  // controller brings one up when a job signals the need, which can take minutes.
  return withHealthyDependency('asr', () =>
    servicePool('asr').run((host) => transcribeWavAt(host, wavPath, options)),
  );
};

const transcribeWavAt = async (
  baseUrl: string,
  wavPath: string,
  options: TranscribeWavOptions,
): Promise<AudioIntelTranscript> => {
  const root = baseUrl.replace(/\/$/, '');
  const bytes = fs.readFileSync(wavPath);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), path.basename(wavPath));
  form.append('language', options.language ?? 'en');
  form.append('response_format', 'verbose_json');

  const timeoutMs = options.timeoutMs ?? 120_000;
  const response = await fetch(`${root}/v1/audio/transcriptions`, {
    method: 'POST',
    body: form,
    signal: options.signal ?? AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `audio-intel transcribe failed (${response.status} ${root}/v1/audio/transcriptions)${detail ? `: ${detail.slice(0, 200)}` : ''}`,
    );
  }
  return parseAudioIntelTranscript(await response.json());
};
