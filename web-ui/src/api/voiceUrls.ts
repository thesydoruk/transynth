import { BASE } from './client';

const appendQuery = (url: string, params: Record<string, string | undefined>): string => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    const trimmed = value?.trim();
    if (trimmed) search.set(name, trimmed);
  }
  const qs = search.toString();
  return qs ? `${url}?${qs}` : url;
};

export const voiceAudioUrl = (
  modId: number,
  lineKey: string,
  variant: number,
  speakerKey?: string,
  originPlugin?: string,
): string =>
  appendQuery(`${BASE}/api/mods/${modId}/voice/audio/${lineKey}/${variant}`, {
    speakerKey,
    originPlugin,
  });

/** Dubbed take. Always cache-busted — regenerate overwrites the same path. */
export const voiceTranslationAudioUrl = (
  modId: number,
  lineKey: string,
  variant: number,
  speakerKey?: string,
  originPlugin?: string,
): string =>
  appendQuery(`${BASE}/api/mods/${modId}/voice/translation-audio/${lineKey}/${variant}`, {
    speakerKey,
    originPlugin,
    t: String(Date.now()),
  });

/** The original take of a line converted into its speaker's designed voice (English). */
export const designedVoiceClipUrl = (
  modId: number,
  lineKey: string,
  variant: number,
  speakerKey?: string,
  originPlugin?: string,
): string =>
  appendQuery(`${BASE}/api/mods/${modId}/designed-voices/clip/${lineKey}/${variant}`, {
    speakerKey,
    originPlugin,
  });

/** The sample a designed voice is kept as. */
export const designedVoiceSampleUrl = (modId: number, designId: number): string =>
  `${BASE}/api/mods/${modId}/designed-voices/${designId}/audio`;

export const voiceRegeneratePreviewUrl = (
  modId: number,
  sessionId: string,
  previewId: string,
): string =>
  appendQuery(`${BASE}/api/mods/${modId}/voice/regenerate/${sessionId}/${previewId}.wav`, {
    t: String(Date.now()),
  });
