import { req } from '../client';
import type { VoiceSoundEventsJobStatus } from '../types';

const base = (modId: number): string => `/api/mods/${modId}/voice/sound-events`;

/** Listening to the mod's original takes for laughs, coughs, sighs, screams and shouts. */
export const voiceSoundEventsEndpoints = {
  start: (modId: number, speakerKey?: string) =>
    req<{ jobId: number }>(base(modId), {
      method: 'POST',
      body: JSON.stringify(speakerKey ? { speakerKey } : {}),
    }),
  running: (modId: number) => req<{ jobId: number | null }>(base(modId)),
  stop: (modId: number) => req<{ ok: true }>(`${base(modId)}/stop`, { method: 'POST' }),
  job: (jobId: number) => req<VoiceSoundEventsJobStatus>(`/api/voice-sound-events-jobs/${jobId}`),
};
