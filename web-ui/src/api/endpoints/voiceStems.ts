import { getSrcLang, getTgtLang } from '../../langDefaults';
import { req } from '../client';
import type {
  VoiceLinePreview,
  VoiceSeparateJobStatus,
  VoiceSeparateThen,
  VoiceTakeStages,
} from '../types';
import { appendQuery } from '../voiceUrls';

const base = (modId: number): string => `/api/mods/${modId}/voice/separate`;

const post = <T>(path: string, body?: unknown): Promise<T> =>
  req<T>(path, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });

/** Separation of the mod's original takes, and the stages of one take. */
export const voiceStemsEndpoints = {
  separate: (
    modId: number,
    input: { speakerKey?: string; then?: VoiceSeparateThen },
    srcLang = getSrcLang(),
    targetLang = getTgtLang(),
  ) => post<{ jobId: number }>(base(modId), { ...input, srcLang, targetLang }),

  running: (modId: number) => req<{ jobId: number | null }>(base(modId)),

  stop: (modId: number) => post<{ ok: true }>(`${base(modId)}/stop`),

  job: (jobId: number) => req<VoiceSeparateJobStatus>(`/api/voice-separate-jobs/${jobId}`),

  stages: (modId: number, line: VoiceLinePreview, targetLang = getTgtLang()) =>
    req<VoiceTakeStages>(
      appendQuery(`/api/mods/${modId}/voice/stages/${line.lineKey}/${line.variant}`, {
        speakerKey: line.speakerKey,
        originPlugin: line.originPlugin ?? undefined,
        targetLang,
      }),
    ),
};
