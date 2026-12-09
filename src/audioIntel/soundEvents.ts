import fs from 'node:fs';
import path from 'node:path';
import { withHealthyDependency } from '../pipeline/waitForHealthy';
import { servicePool } from '../services/pools';

export type ListenForSoundsOptions = {
  /** Lowest frame probability counted as a sound. */
  minScore: number;
  timeoutMs?: number;
};

/**
 * One WAV through audio-intel's transcription with its sound-event model on,
 * without separation: the timeline's segments as the service returned them,
 * speech and sounds (`kind: "sound"`, AudioSet `label`, `score`) together.
 */
export const listenForSounds = (
  wavPath: string,
  options: ListenForSoundsOptions,
): Promise<unknown[]> =>
  withHealthyDependency('asr', () =>
    servicePool('asr').run((host) => listenAt(host, wavPath, options)),
  );

const listenAt = async (
  baseUrl: string,
  wavPath: string,
  options: ListenForSoundsOptions,
): Promise<unknown[]> => {
  const root = baseUrl.replace(/\/$/, '');
  const form = new FormData();
  const bytes = await fs.promises.readFile(wavPath);
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), path.basename(wavPath));
  form.append('language', 'en');
  form.append('response_format', 'verbose_json');
  form.append('sound_events', 'true');
  form.append('aed_min_score', String(options.minScore));
  const response = await fetch(`${root}/v1/audio/transcriptions`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `audio-intel sound events failed (${response.status} ${root})${detail ? `: ${detail.slice(0, 200)}` : ''}`,
    );
  }
  const body = (await response.json()) as { segments?: unknown };
  return Array.isArray(body.segments) ? body.segments : [];
};
