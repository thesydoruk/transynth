import { deliveryMarkerOf, type DeliveryMarker } from '../deliveryMarker';
import type { EffortZScores } from './baseline';

/**
 * Decide whether a line was shouted in the original, and which Fish Speech S2
 * tag says so.
 *
 * The rule is two gates, set on 160 hand-labelled Fallout 4 lines (shout /
 * raised voice / calm, five voice types):
 *
 *   1. The clip must sound pushed — pitch and brightness both above the
 *      speaker's calm lines. The weaker of the two is the strength: either one
 *      alone is common in calm speech (a short "Here." rides high in pitch).
 *   2. For `shouting` the line must also say so — a `!` in the text or a
 *      shout in the actor note. Of 25 labelled lines passing both gates, 15
 *      were shouts, 10 a raised voice and none calm; without the second gate
 *      a fifth of the lines at that strength were calm.
 *
 * The second gate is what keeps calm lines out, so the first can sit low: a
 * strength of 2 passed 14 shouts and 4 raised voices, 1.5 one shout and six
 * raised voices more, still no calm line. A raised voice tagged `shouting` is
 * the better mistake — rated blind, an untagged raised-voice line came out
 * calm in 27 takes of 30, a tagged one in 4.
 *
 * A pushed clip with no such cue is `loud`, from a much higher strength (5 of
 * 6 labelled were a raised voice; from 2 a quarter would be calm). A combat
 * topic and the facial emotion decide nothing here: labelled combat lines
 * without `!` were as often calm as shouted, and angry or frightened faces
 * mostly spoke in a raised voice.
 *
 * Without a clip there is no tag: the text alone marked 17 shouts, 26 raised
 * voices and 4 calm lines.
 *
 * A whisper is the other end and is decided the other way round — by the text
 * alone. On 159 lines labelled by ear (13 whispers, 49 voices) no measure told
 * a whisper from a quiet or hoarse voice: every whisper had few voiced frames,
 * and so had 65 lines that were not one. An actor note saying "whisper" was a
 * whisper to the ear in 7 lines of 54. What held was the marker in the line
 * itself, `Stay. (whispered)` — 4 of 4. So that marker is the only thing that
 * sets `whisper`; every other whispered line is tagged by hand.
 *
 * Its counterpart `Attack! (shouting)` sets `shouting` the same way, clip or no
 * clip: of the 70 takes so marked in Fallout 4 the two gates above had already
 * tagged 68, and the other two fell just short of the strength (1.41, 1.43).
 *
 * The tag is worth sending: rated blind on 9 whispered lines, a take came out
 * whispered 4 times in 27 with no tag (the whispered reference alone does not
 * carry it), 13 with `[whispering]` and 19 with `[whisper]`.
 */

/** Inline S2 control tags: a raised voice, a shout, a whisper. */
export type EffortTag = 'loud' | 'shouting' | 'whisper';

export type EffortSignals = {
  /** Clip against its speaker's calm baseline; omit when the clip could not be analyzed. */
  acoustic?: EffortZScores | null;
  /** Source-language line, stage directions already stripped. */
  sourceText?: string | null;
  /** Voice-actor direction from the dialogue record (Bethesda `NAM2`), if any. */
  scriptNote?: string | null;
};

export type EffortDecision = {
  /** The weaker of the pitch and brightness z-scores; null without a clip. */
  strength: number | null;
  /** The text or the actor note says the line is shouted. */
  cued: boolean;
  tag: EffortTag | null;
};

/** Strength a cued line needs to be tagged `shouting`. */
const SHOUT_STRENGTH = 1.5;
/** Strength an uncued line needs to be tagged `loud`. */
const LOUD_STRENGTH = 2.5;

const NOTE_SHOUT_RE = /\b(shout\w*|yell\w*|scream\w*|holler\w*|bellow\w*|roar\w*)\b/i;

/**
 * Does the line itself say it is shouted — a `!` in its text or a shout in the
 * actor note? Also what keeps a line out of a speaker's calm baseline: a
 * raider's scene line "Everybody up! We got trouble!" is a calm topic and not
 * a calm clip.
 */
export const hasEffortCue = (signals: Pick<EffortSignals, 'sourceText' | 'scriptNote'>): boolean =>
  (signals.sourceText ?? '').includes('!') || NOTE_SHOUT_RE.test(signals.scriptNote ?? '');

/** The tag a delivery marker in the line's own text sets, whatever the clip sounds like. */
const MARKER_TAG: Record<DeliveryMarker, EffortTag> = { whisper: 'whisper', shout: 'shouting' };

/**
 * The tag the line's text states outright — `(whispered)`, `(shouting)` — or
 * null. Such a line needs no clip and no baseline to be tagged.
 *
 * @example markedEffortTag('Stay. (whispered)') // 'whisper'
 * @example markedEffortTag('Attack! (shouting)') // 'shouting'
 */
export const markedEffortTag = (sourceText: string | null | undefined): EffortTag | null => {
  const marker = deliveryMarkerOf(sourceText);
  return marker ? MARKER_TAG[marker] : null;
};

/**
 * @example
 * decideVocalEffort({ acoustic: { f0Median: 3, brightness: 2.4 }, sourceText: 'Get down!' }).tag;
 * // 'shouting'
 * decideVocalEffort({ sourceText: 'Get down!' }).tag; // null — no clip to hear
 * decideVocalEffort({ sourceText: 'Fetch! (whispered)' }).tag; // 'whisper' — the text says so
 */
export const decideVocalEffort = (signals: EffortSignals): EffortDecision => {
  const cued = hasEffortCue(signals);
  const { acoustic } = signals;
  const strength = acoustic ? Math.min(acoustic.f0Median, acoustic.brightness) : null;

  // A whispered "Fetch!" is bright and carries a `!`: without this it reads as a shout.
  const marked = markedEffortTag(signals.sourceText);
  if (marked) return { strength, cued, tag: marked };
  if (strength == null) return { strength, cued, tag: null };

  let tag: EffortTag | null = null;
  if (cued && strength >= SHOUT_STRENGTH) tag = 'shouting';
  else if (strength >= LOUD_STRENGTH) tag = 'loud';

  return { strength, cued, tag };
};

/**
 * Prefix TTS text with the tag. Call this after the game's own `[...]` blocks
 * are stripped — `stripVoiceNonSpeechBlocks` would remove the tag otherwise.
 *
 * @example applyEffortTag('Лягай!', 'shouting') // '[shouting] Лягай!'
 */
export const applyEffortTag = (text: string, tag: EffortTag | null): string =>
  tag ? `[${tag}] ${text.trim()}` : text;
