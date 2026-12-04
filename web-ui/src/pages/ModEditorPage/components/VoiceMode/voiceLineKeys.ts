import type { VoiceLinePreview } from '../../../../api';

/** `designed`: the original take converted into the speaker's designed voice. */
export type PlayKind = 'source' | 'translation' | 'designed';

export const lineKey = (line: VoiceLinePreview): string =>
  `${line.originPlugin ?? ''}/${line.speakerKey}:${line.lineKey}:${line.variant}`;

export const playTrackKey = (kind: PlayKind, line: VoiceLinePreview): string =>
  `${kind}:${lineKey(line)}`;
