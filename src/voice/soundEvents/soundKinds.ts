/**
 * The vocal sounds worth knowing about in an original take, out of the 447
 * AudioSet classes audio-intel's sound-event model reports, and whether the
 * line already says the sound is there.
 *
 * A laugh the line's text or actor note mentions ("(laughs)", "chuckling") is
 * expected; one nobody wrote down is what a person reviewing the dub looks for.
 */

export const SOUND_KINDS = ['laugh', 'cough', 'sigh', 'scream', 'shout'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

/** Model id the stored events are tagged with; a new model means a new analysis. */
export const SOUND_EVENT_MODEL = 'beats-strong-1';
/** The lowest frame probability counted as the sound (audio-intel's own default). */
export const SOUND_EVENT_MIN_SCORE = 0.3;

const KIND_BY_LABEL: Readonly<Record<string, SoundKind>> = {
  laughter: 'laugh',
  'belly laugh': 'laugh',
  giggle: 'laugh',
  'chuckle, chortle': 'laugh',
  snicker: 'laugh',
  'baby laughter': 'laugh',
  cough: 'cough',
  'throat clearing': 'cough',
  sigh: 'sigh',
  screaming: 'scream',
  shout: 'shout',
  yell: 'shout',
  'battle cry': 'shout',
  whoop: 'shout',
  'children shouting': 'shout',
};

/** The kind an AudioSet label belongs to; null for every other sound. */
export const soundKindOfLabel = (label: string): SoundKind | null =>
  KIND_BY_LABEL[label.trim().toLowerCase()] ?? null;

const REMARK_PATTERNS: Readonly<Record<SoundKind, RegExp>> = {
  laugh:
    /laugh|chuckl|giggl|snicker|chortl|cackl|guffaw|\bha(?:-?ha)+\b|\bhe(?:-?he)+\b|сміх|смієт|регоч|хихи|ха-ха/i,
  cough: /cough|throat|кашл|кахи/i,
  sigh: /sigh|exhal|зітх|видих/i,
  scream: /scream|shriek|screech|wail|howl|крич|верещ|вереск|зойк/i,
  shout: /shout|yell|bellow|holler|scream|roar|крик|крич|гукає|вигук/i,
};

/** True when any of the texts (the line, its actor note) mentions the sound. */
export const remarkMentions = (
  kind: SoundKind,
  texts: readonly (string | null | undefined)[],
): boolean => texts.some((text) => text != null && REMARK_PATTERNS[kind].test(text));

export type SoundEvent = {
  kind: SoundKind;
  /** The AudioSet label the model reported. */
  label: string;
  start: number;
  end: number;
  /** The highest frame probability inside the event. */
  score: number;
  /** The line's text or actor note mentions this kind of sound. */
  remarked: boolean;
};

type RawSound = {
  kind?: unknown;
  label?: unknown;
  start?: unknown;
  end?: unknown;
  score?: unknown;
};

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * The vocal sounds among a transcription response's segments. Events of one kind
 * that touch or overlap are joined: the model often reports "Laughter" and
 * "Giggle" over the same half second.
 */
export const soundEventsOfSegments = (
  segments: unknown,
  remarkTexts: readonly (string | null | undefined)[],
): SoundEvent[] => {
  if (!Array.isArray(segments)) return [];
  const found: SoundEvent[] = [];
  for (const raw of segments as RawSound[]) {
    if (raw?.kind !== 'sound' || typeof raw.label !== 'string') continue;
    const kind = soundKindOfLabel(raw.label);
    const start = finite(raw.start);
    const end = finite(raw.end);
    const score = finite(raw.score);
    if (!kind || start == null || end == null || score == null || end < start) continue;
    found.push({ kind, label: raw.label, start, end, score, remarked: false });
  }
  found.sort((a, b) => a.start - b.start);
  const joined: SoundEvent[] = [];
  for (const event of found) {
    const last = [...joined].reverse().find((other) => other.kind === event.kind);
    if (last && event.start <= last.end) {
      last.end = Math.max(last.end, event.end);
      if (event.score > last.score) {
        last.score = event.score;
        last.label = event.label;
      }
      continue;
    }
    joined.push({ ...event });
  }
  for (const event of joined) event.remarked = remarkMentions(event.kind, remarkTexts);
  return joined;
};
