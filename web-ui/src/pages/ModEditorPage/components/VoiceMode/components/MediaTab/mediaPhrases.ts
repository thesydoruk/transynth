import type { VideoSegment } from '../../../../../../api';

export type MediaPhraseFilter = 'all' | 'needsTranslation' | 'needsVoice' | 'overrun';

export const MEDIA_PHRASE_FILTERS: readonly MediaPhraseFilter[] = [
  'all',
  'needsTranslation',
  'needsVoice',
  'overrun',
];

/** The name a video or sound goes by in the tab: a sound's file without its `Sound/FX/…` folders. */
export const mediaLabel = (fileName: string): string =>
  fileName.slice(fileName.lastIndexOf('/') + 1);

export const isUntranslatedPhrase = (seg: VideoSegment): boolean => !seg.translation?.trim();

/** Translated, but the dub has no take for it yet. */
const needsVoice = (seg: VideoSegment): boolean =>
  !isUntranslatedPhrase(seg) && seg.take_rel_path == null;

const MATCHES: Record<MediaPhraseFilter, (seg: VideoSegment) => boolean> = {
  all: () => true,
  needsTranslation: isUntranslatedPhrase,
  needsVoice,
  overrun: (seg) => seg.overrun,
};

export type MediaPhraseCounts = Record<MediaPhraseFilter, number>;

export const mediaPhraseCounts = (segments: readonly VideoSegment[]): MediaPhraseCounts => ({
  all: segments.length,
  needsTranslation: segments.filter(MATCHES.needsTranslation).length,
  needsVoice: segments.filter(MATCHES.needsVoice).length,
  overrun: segments.filter(MATCHES.overrun).length,
});

export const selectVisiblePhrases = (
  segments: readonly VideoSegment[],
  filter: MediaPhraseFilter,
  find: string,
): VideoSegment[] => {
  const filtered = segments.filter(MATCHES[filter]);
  const query = find.trim().toLowerCase();
  if (!query) return filtered;
  return filtered.filter(
    (seg) =>
      seg.source_text.toLowerCase().includes(query) ||
      (seg.translation ?? '').toLowerCase().includes(query) ||
      (seg.speaker ?? '').toLowerCase().includes(query),
  );
};

export const formatDuration = (seconds: number | null): string => {
  if (seconds == null) return '—';
  const whole = Math.round(seconds);
  const min = Math.floor(whole / 60);
  const sec = whole % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
};

export const formatMiB = (bytes: number): string => `${Math.round(bytes / 1048576)} MiB`;
