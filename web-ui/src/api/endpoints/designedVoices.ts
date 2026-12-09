import { getSrcLang, getTgtLang } from '../../langDefaults';
import { BASE, req } from '../client';
import type {
  DesignedVoice,
  DesignedVoiceJobStatus,
  DesignedVoiceSex,
  DesignedVoicesState,
} from '../types';

const base = (modId: number): string => `/api/mods/${modId}/designed-voices`;

const post = <T>(path: string, body?: unknown): Promise<T> =>
  req<T>(path, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });

export const designedVoicesEndpoints = {
  state: (modId: number) => req<DesignedVoicesState>(base(modId)),

  /** Queue a job that makes a voice from `instruct` (English) and gives it to the speaker. */
  design: (
    modId: number,
    input: { speakerKey: string; instruct: string; sex: DesignedVoiceSex | null; label?: string },
    targetLang = getTgtLang(),
  ) => post<{ jobId: number }>(`${base(modId)}/design`, { ...input, targetLang }),

  /** A person's own recording becomes the speaker's voice at once. */
  upload: async (modId: number, speakerKey: string, file: File): Promise<DesignedVoice> => {
    const form = new FormData();
    form.append('file', file);
    const params = new URLSearchParams({ speakerKey, label: file.name });
    // Not `req`: it would label the multipart body as JSON.
    const res = await fetch(`${BASE}${base(modId)}/upload?${params}`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as { design?: DesignedVoice; error?: string };
    if (!res.ok || !body.design) throw new Error(body.error ?? `HTTP ${res.status}`);
    return body.design;
  },

  /** Give the speaker a voice of the game, or none with `designId: null`. */
  assign: (modId: number, speakerKey: string, designId: number | null) =>
    req<{ ok: true }>(`${base(modId)}/assignment`, {
      method: 'PUT',
      body: JSON.stringify({ speakerKey, designId }),
    }),

  /**
   * Put an effect over the speaker's takes, or none with `effect: null`; with
   * `forgetMatched` the chain matched to the originals is deleted as well.
   */
  setEffect: (modId: number, speakerKey: string, effect: string | null, forgetMatched = false) =>
    req<{ ok: true }>(`${base(modId)}/effect`, {
      method: 'PUT',
      body: JSON.stringify({ speakerKey, effect, ...(forgetMatched ? { forgetMatched } : {}) }),
    }),

  /** Have voice-fx match the speaker's effect to the originals (job); it becomes the effect. */
  matchEffect: (
    modId: number,
    input: { speakerKey: string; blocks?: string[]; pitchRange?: number },
    targetLang = getTgtLang(),
  ) => post<{ jobId: number }>(`${base(modId)}/match-effect`, { ...input, targetLang }),

  remove: (modId: number, designId: number) =>
    req<{ ok: true }>(`${base(modId)}/${designId}`, { method: 'DELETE' }),

  /** Convert the mod's original takes (or one speaker's) into the designed voices. */
  convert: (
    modId: number,
    input: { speakerKey?: string; thenGenerate: boolean },
    srcLang = getSrcLang(),
    targetLang = getTgtLang(),
  ) => post<{ jobId: number }>(`${base(modId)}/convert`, { ...input, srcLang, targetLang }),

  stopConvert: (modId: number) => post<{ ok: true }>(`${base(modId)}/convert/stop`),

  job: (jobId: number) => req<DesignedVoiceJobStatus>(`/api/designed-voice-jobs/${jobId}`),
};
