import { BASE, req } from '../client';
import type {
  VideoAsset,
  VideoAudioKind,
  VideoJobStatus,
  VideoListResponse,
  VideoPhraseInfo,
  VideoSegment,
} from '../types/video';

const base = (modId: number) => `/api/mods/${modId}/video`;

const langQuery = (tgtLang?: string) => (tgtLang ? `?tgtLang=${encodeURIComponent(tgtLang)}` : '');

/** A mod's cutscene videos: the media tab of the voice editor and the phrase players. */
export const videoEndpoints = {
  list: (modId: number, tgtLang?: string) =>
    req<VideoListResponse>(`${base(modId)}${langQuery(tgtLang)}`),
  get: (modId: number, id: number) => req<{ asset: VideoAsset }>(`${base(modId)}/${id}`),
  segments: (modId: number, id: number, tgtLang?: string) =>
    req<{ segments: VideoSegment[] }>(`${base(modId)}/${id}/segments${langQuery(tgtLang)}`),
  phrase: (modId: number, stringId: number) =>
    req<VideoPhraseInfo>(`${base(modId)}/phrase/${stringId}`),
  /** `keepPhrases`: new speech and background tracks, the phrases and takes untouched. */
  separate: (modId: number, id: number, keepPhrases = false) =>
    req<{ ok: true; jobId: number; videoId: number }>(`${base(modId)}/${id}/separate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepPhrases }),
    }),
  separateStatus: (jobId: number) => req<VideoJobStatus>(`/api/video-separate/${jobId}`),
  stopSeparate: (jobId: number) =>
    req<{ ok: true }>(`/api/video-separate/${jobId}/stop`, { method: 'POST' }),
  /** `scope`: `all`, `changed` (default) or `segment:<idx>`. */
  dub: (modId: number, id: number, scope = 'changed') =>
    req<{ ok: true; jobId: number; videoId: number }>(`${base(modId)}/${id}/dub`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope }),
    }),
  dubStatus: (jobId: number) => req<VideoJobStatus>(`/api/video-dub/${jobId}`),
  stopDub: (jobId: number) => req<{ ok: true }>(`/api/video-dub/${jobId}/stop`, { method: 'POST' }),
  /** Write the finished dub into the video again (a dub does this by itself when it ends). */
  pack: (modId: number, id: number) =>
    req<{ ok: true; jobId: number; videoId: number }>(`${base(modId)}/${id}/pack`, {
      method: 'POST',
    }),
  packStatus: (jobId: number) => req<VideoJobStatus>(`/api/video-pack/${jobId}`),
  /** The browser preview: `ready`, or the `jobId` of the conversion making it. */
  preview: (modId: number, id: number) =>
    req<{ ready: true } | { ready: false; jobId: number }>(`${base(modId)}/${id}/preview`, {
      method: 'POST',
    }),
  previewStatus: (jobId: number) => req<VideoJobStatus>(`/api/video-preview/${jobId}`),
  /** The preview's MP4; `version` (the dub's) keeps the browser off an older sound's file. */
  previewUrl: (modId: number, id: number, version?: string | null) =>
    `${BASE}${base(modId)}/${id}/preview.mp4${version ? `?v=${encodeURIComponent(version)}` : ''}`,
  /**
   * The URL of one phrase's synthesized take on its own, without the background.
   * `version` (the take's) keeps the browser from replaying a take a redub replaced.
   */
  takeUrl: (modId: number, id: number, idx: number, version?: string | null) =>
    `${BASE}${base(modId)}/${id}/takes/${idx}${version ? `?v=${encodeURIComponent(version)}` : ''}`,
  /** The URL the player streams one audio kind of a video from, or a slice of it. */
  audioUrl: (
    modId: number,
    id: number,
    kind: VideoAudioKind,
    range?: { from: number; to: number },
  ) =>
    `${BASE}${base(modId)}/${id}/audio/${kind}${
      range ? `?from=${range.from.toFixed(3)}&to=${range.to.toFixed(3)}` : ''
    }`,
};
