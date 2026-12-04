import { deliveryMarkerOf, type DeliveryMarker } from '../deliveryMarker';
import type { EffortLift, EffortZScores } from './baseline';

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
 * A third gate needs neither a cue nor a z-score: a clip whose pitch sits 10
 * semitones or more above the speaker's calm median, and whose brightness is
 * at least 1 dB above, is `shouting`. Strength divides by the speaker's own
 * spread, and a voice whose calm lines range from a mutter to a yell (the
 * raiders: 5.3 to 5.7 semitones, against a median of 2.7 over 223 voices)
 * never scores high. RaiderMale02's "I'm coming in there, and I'm going to
 * skin every last one of you." is an even yell at 306 Hz, 10.9 semitones above
 * his calm median, with no `!` — strength 1.35. Of 55 uncued lines labelled by
 * ear this gate took all 5 shouts, 11 raised voices of 37 and none of the 13
 * calm lines; from 8 semitones it took a calm one, and a strength of 1.5
 * instead took 6. It cannot tell a shout from a raised voice — both reach 17
 * semitones — and as above the raised voice tagged `shouting` is the mistake
 * to prefer. On the cued lines it adds what the first gate loses to a wide
 * baseline: RaiderMale02's `shouting` lines go from 34 to 111 of 302.
 *
 * A voice that is bright already cannot get much brighter, and the first gate
 * asks it to. A super mutant's ordinary lines are as bright as a human shout
 * (calm median −5.4 dB for Strong, −5.5 for CrSuperMutant; the 22 lines
 * labelled a shout by ear sit at −4.9 to −2.6 dB, calm ones at a median of
 * −7.3), so his `!` lines climb in pitch like anyone's — a median of +8.8
 * semitones for Strong — and gain half a decibel: 3 % of them passed the
 * brightness z-score, against 89 to 92 % of a raider's. So a cued line whose
 * pitch passes may meet the brightness gate in absolute terms instead: at
 * least −5.5 dB, and no duller than the speaker's calm median. Cued lines
 * tagged `shouting`, on 3,087 fetched takes of fourteen voices: Strong 17 →
 * 49 %, CrSuperMutant 14 → 42 %, CrSuperMutant03 76 → 83 %, RaiderMale02 26 →
 * 33 %, RaiderFemale01 77 → 87 %, the other human voices within a line. Over
 * the game it adds about 400 lines to 6,086, in 43 voices (counted on the
 * features stored before the pitch change). Of the 49 ear-labelled cued lines
 * it adds two raised voices and none of the six calm ones. The same allowance
 * on the third gate (no cue) had no labelled line to stand on, and what it
 * added for Strong were ordinary lines ("Strong like."), so it is not made.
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
  /** The same clip's plain distance above the calm median; comes with `acoustic`. */
  lift?: EffortLift | null;
  /** The clip's own brightness (`EffortFeatures.brightnessDb`); comes with `acoustic`. */
  brightnessDb?: number | null;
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
/** Pitch and brightness above the calm median from which a line is `shouting` whatever its text. */
const FAR_F0_ST = 10;
const FAR_BRIGHTNESS_DB = 1;

/** Brightness from which a voice is as bright as a shout, whoever speaks. */
const SHOUT_BRIGHTNESS_DB = -5.5;

/** As bright as a shout and no duller than the speaker's own calm lines. */
const isBrightAsShout = (signals: EffortSignals): boolean =>
  signals.brightnessDb != null &&
  signals.brightnessDb >= SHOUT_BRIGHTNESS_DB &&
  signals.lift != null &&
  signals.lift.brightnessDb >= 0;

const isFarAboveCalm = (lift: EffortLift | null | undefined): boolean =>
  lift != null && lift.f0St >= FAR_F0_ST && lift.brightnessDb >= FAR_BRIGHTNESS_DB;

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
 * decideVocalEffort({ acoustic: { f0Median: 2.1, brightness: 1.3 },
 *   lift: { f0St: 10.9, brightnessDb: 2.2 }, sourceText: 'I am coming in there.' }).tag;
 * // 'shouting' — that far above the calm voice needs no `!`
 * decideVocalEffort({ acoustic: { f0Median: 3.6, brightness: 0.3 }, brightnessDb: -4.9,
 *   lift: { f0St: 8.8, brightnessDb: 0.5 }, sourceText: 'Strong smash!' }).tag;
 * // 'shouting' — a voice that bright has no room to get brighter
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

  const cuedShout =
    cued &&
    (strength >= SHOUT_STRENGTH ||
      (acoustic != null && acoustic.f0Median >= SHOUT_STRENGTH && isBrightAsShout(signals)));

  let tag: EffortTag | null = null;
  if (cuedShout || isFarAboveCalm(signals.lift)) tag = 'shouting';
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
