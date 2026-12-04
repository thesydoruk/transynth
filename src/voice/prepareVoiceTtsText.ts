/**
 * Prepare INFO NAM1 text before XTTS / Fish Speech synthesis.
 *
 * Fallout dialogue strings mix speakable lines with stage directions and sound
 * effects. XTTS clones timbre from the reference `.fuz` but still tries to
 * speak the target text, so non-speech markers must be filtered out and
 * inline *...* / [...] blocks stripped from both payload fields:
 *
 *   text        — Ukrainian translation (POST /v1/synthesize "text")
 *   speakerText — English transcript of the reference clip ("speaker_text")
 *
 * Decision flow:
 *   1. Skip — companion interject stub (EDID), full-line sound marker, or
 *      nothing left after stripping asterisk blocks.
 *   2. Synthesize — strip every *...* block from translation and speaker
 *      source, then send the remainder to TTS and FaceFX LIP.
 *
 * Examples (Fallout 4):
 *
 *   Animal sound — (Whine) / *скавчить* → skip (non_speech_marker)
 *   Human SFX    — *Sigh* / *зітхає* → skip (non_speech_marker)
 *   Tone tag     — Sarcastic / [Сарказм] → skip (non_speech_marker)
 *   Interject stub — "Cait interjects", EDID CA_Interject_Stub_Cait → skip (interject_stub)
 *   Phonetic grunt — Agh! / Hmm… / Ha! → skip (phonetic_vocalization)
 *   Vowelless sound — Hurgh! / Хр-рх! → skip (phonetic_vocalization)
 *   Sound label  — <Howling> → skip (non_speech_marker)
 *   Prefix strip — "*chuckle* This troublemaker…" → synth (dialogue only)
 *   Prefix strip — "[Сарказм] Ну звісно…" → synth (dialogue only)
 *   Suffix strip — "…take your time *groan*" → synth (without *groan*)
 *   Multi-block  — "*Gasping* *Coughing*" → skip (empty_after_strip)
 *
 * A game whose `*...*` means italics rather than a stage direction (Disco
 * Elysium) supplies a markup style that unwraps them instead, so `*такі фрази*`
 * is spoken as `такі фрази` and an all-italic line is still synthesizable.
 *
 * Bracketed [...] blocks are tone tags and UI tokens ([Сарказм], [Click]).
 * They are never spoken, so they are stripped exactly like Fallout *...* blocks.
 *
 * Parentheses (...) count as non-speech only when the entire line matches.
 * Mid-line parens are left untouched. Vanilla FO4: animals use (Bark!), (Growl);
 * human grunts use *Sigh*, *gasp*.
 *
 * The one exception is a delivery marker — `Stay. (whispered)`,
 * `Attack! (shouting)`. It names how the line is said, so it goes from both
 * fields, and the parenthesis standing for it in the translation with it
 * (`deliveryMarker.ts`).
 */

import { stripDeliveryMarker, translationWithoutDeliveryMarker } from './deliveryMarker';
import { isPhoneticVocalizationLine, isWordlessSpokenLine } from './phoneticVocalization';
import { lineSoundTags, placeSoundTags } from './soundTags';
import type { EffortTag } from './vocalEffort/decide';

/**
 * How one game's text markup is handled before TTS.
 *
 * Games disagree on what `*…*` means: Bethesda writes stage directions there,
 * Disco Elysium writes italics that must be spoken. A game's voice adapter
 * supplies the rules; nothing here knows which game it is looking at.
 */
export type VoiceTtsMarkupStyle = {
  /** Remove or unwrap `*…*` in a line that also holds real speech. */
  stripEmphasis: (text: string) => string;
  /** Is a line that is nothing but `*…*` a stage direction rather than speech? */
  emphasisLineIsNonSpeech: boolean;
  /** Undo in-game censorship so TTS speaks the real word. Identity by default. */
  restoreCensoredSpeech: (text: string) => string;
};

/** Inline stage direction / sound-effect block: `*chuckle*`, `*groan*`, … */
const ASTERISK_BLOCK_RE = /\*[^*]+\*/g;

/** Inline tone tag / UI token: `[Сарказм]`, `[Click]`, … */
const BRACKET_BLOCK_RE = /\[[^[\]]*\]/g;

/** Whole line is one asterisk block, e.g. `*Sigh*`, `*heavy breathing*`. */
const FULL_ASTERISK_LINE_RE = /^\*[^*]+\*$/;

/** Whole line is one bracketed tag, e.g. `[Сарказм]`, `[Brotherhood]`. */
const FULL_BRACKET_LINE_RE = /^\[[^[\]]+\]$/;

/** Whole line is one parenthesized sound label, e.g. `(Whine)`, `(Bark!)`. */
const FULL_PAREN_LINE_RE = /^\([^)]+\)$/;

/** Whole line is one angle-bracket sound label, e.g. `<Howling>`, `<Grunt>`. */
const FULL_ANGLE_LINE_RE = /^<[^<>]+>$/;

/**
 * `<Howling>` and `<modem sounds>` label a sound; `<OPERATION LOG RECORDING>` is
 * a machine announcement that a voice reads out. The game's own writers tell
 * the two apart by case, and nothing else in the line does.
 */
const isAngleSoundLabel = (line: string): boolean =>
  FULL_ANGLE_LINE_RE.test(line) && line !== line.toUpperCase();

/** Companion auto-interject placeholders, e.g. `CA_Interject_Stub_Cait`. */
const INTERJECT_STUB_EDID_RE = /^CA_Interject_Stub_/i;

/** Why a voiced line was excluded from TTS synthesis. */
export type VoiceTtsSkipReason =
  | 'interject_stub'
  | 'non_speech_marker'
  | 'empty_after_strip'
  | 'phonetic_vocalization';

export type PrepareVoiceTtsTextResult =
  | { action: 'skip'; reason: VoiceTtsSkipReason }
  | {
      action: 'synthesize';
      /** The words to speak. Lip-sync and timing read this; it never carries a tag. */
      text: string;
      speakerText: string | undefined;
      /**
       * Vocal effort of the original take, sent to the TTS server as a tag in
       * front of `text` (`voiceTtsRequestText`) and part of the version stamp.
       */
      effortTag?: EffortTag;
      /**
       * `text` with an S2 sound tag where the line's sound marker stood —
       * `Так. [sigh] Іди.` for `Так. *зітхає* Іди.`. Present only when the game
       * has sound tags switched on and the line has such a marker; like the
       * effort tag it reaches the TTS server and the version stamp, nothing else.
       */
      taggedText?: string;
      /**
       * Whose voice the take is made in when it is not the original actor's
       * (`designedVoiceStamp`). Part of the version stamp only.
       */
      voice?: string;
    };

const normalizeLine = (text: string | null | undefined): string => text?.trim() ?? '';

/**
 * Bethesda markup: `*…*` is a stage direction, so the whole block goes; the
 * text carries no in-game censorship to undo.
 */
export const BETHESDA_VOICE_MARKUP: VoiceTtsMarkupStyle = {
  stripEmphasis: (text) => text.replace(ASTERISK_BLOCK_RE, ' '),
  emphasisLineIsNonSpeech: true,
  restoreCensoredSpeech: (text) => text,
};

/**
 * Remove Fallout `*...*` / `[...]` stage-direction blocks, or (Disco) unwrap
 * italic `*...*` to plain words and still drop `[...]` tags.
 *
 * @example stripVoiceNonSpeechBlocks('*ahem* Now, was there anything?')
 *          → 'Now, was there anything?'
 * @example stripVoiceNonSpeechBlocks('Yeah, just take your time... *groan*')
 *          → 'Yeah, just take your time...'
 * @example stripVoiceNonSpeechBlocks('[Сарказм] Ну звісно.') → 'Ну звісно.'
 * @example stripVoiceNonSpeechBlocks('*Gasping* *Coughing*') → ''
 * @example stripVoiceNonSpeechBlocks('Stay. (whispered)') → 'Stay.'
 */
export const stripVoiceNonSpeechBlocks = (
  text: string,
  markup: VoiceTtsMarkupStyle = BETHESDA_VOICE_MARKUP,
): string =>
  stripDeliveryMarker(
    markup.stripEmphasis(markup.restoreCensoredSpeech(text)).replace(BRACKET_BLOCK_RE, ' '),
  );

/**
 * The translation as the rules below read it: trimmed, and without the
 * parenthesis that stands for the source line's delivery marker.
 */
const spokenTarget = (lineSource: string | null | undefined, translation: string): string =>
  normalizeLine(translationWithoutDeliveryMarker(lineSource, normalizeLine(translation)));

/**
 * True when the INFO record is a companion interject engine stub.
 *
 * These lines are not player-facing dialogue; the game plays a separate voiced
 * interjection clip. Detection uses **EDID only** (not source text like
 * `"Cait interjects"`), because the same phrase pattern can appear in real
 * dialogue.
 *
 * @example isInterjectStubEdid('CA_Interject_Stub_Cait') → true
 * @example isInterjectStubEdid('CA_Interject_Stub_Piper') → true
 * @example isInterjectStubEdid('SomeQuestDialogue') → false
 */
export const isInterjectStubEdid = (edid?: string | null): boolean => {
  const editorId = edid?.trim();
  return !!editorId && INTERJECT_STUB_EDID_RE.test(editorId);
};

/**
 * True when the **entire** trimmed line is a single non-speech marker.
 *
 * Does **not** match dialogue that merely contains a marker:
 * `*chuckle* Hello` and `Hello *chuckle*` return false here (those go through
 * {@link stripVoiceNonSpeechBlocks} instead).
 *
 * @example isFullNonSpeechMarkerLine('*Sigh*') → true
 * @example isFullNonSpeechMarkerLine('(Whine)') → true
 * @example isFullNonSpeechMarkerLine('(Growl)') → true
 * @example isFullNonSpeechMarkerLine('[Сарказм]') → true
 * @example isFullNonSpeechMarkerLine('<Howling>') → true
 * @example isFullNonSpeechMarkerLine('<OPERATION LOG RECORDING>') → false
 * @example isFullNonSpeechMarkerLine('*chuckle* Hello there') → false
 */
export const isFullNonSpeechMarkerLine = (
  text: string,
  markup: VoiceTtsMarkupStyle = BETHESDA_VOICE_MARKUP,
): boolean => {
  const line = text.trim();
  if (!line) return false;
  if (markup.emphasisLineIsNonSpeech && FULL_ASTERISK_LINE_RE.test(line)) return true;
  return (
    FULL_PAREN_LINE_RE.test(line) || FULL_BRACKET_LINE_RE.test(line) || isAngleSoundLabel(line)
  );
};

/** Human-readable skip reason for logs and batch `skipped[]` messages. */
export const voiceTtsSkipMessage = (reason: VoiceTtsSkipReason): string => {
  switch (reason) {
    case 'interject_stub':
      return 'Companion interject stub — not synthesizable speech';
    case 'non_speech_marker':
      return 'Non-speech sound/stage-direction line';
    case 'empty_after_strip':
      return 'No speakable text after removing stage-direction markers';
    case 'phonetic_vocalization':
      return 'Vocalization / non-lexical sound — not synthesizable speech';
  }
};

/**
 * Returns a skip reason when the line must not be sent to TTS, or `null` when
 * synthesis may proceed (possibly after asterisk stripping).
 *
 * Skip if **any** of:
 * - `edid` matches `CA_Interject_Stub_*`
 * - entire `lineSource` is `*...*`, `(...)`, `[...]` or a `<sound label>`
 * - entire `translation` is `*...*`, `(...)`, `[...]` or a `<sound label>`
 * - `lineSource` is nothing but stage directions (`*Gasping* *Coughing*`)
 * - leftover source or translation after strip is a grunt / filler / laugh
 * - leftover translation is all sounds written without a vowel («Гх!», «М-м-м...»)
 *
 * @example detectVoiceTtsSkipReason('(Whine)', '*скавчить*') → 'non_speech_marker'
 * @example detectVoiceTtsSkipReason('Cait interjects', '*…*', 'CA_Interject_Stub_Cait')
 *          → 'interject_stub'
 * @example detectVoiceTtsSkipReason('Agh!', 'Агх!') → 'phonetic_vocalization'
 * @example detectVoiceTtsSkipReason('Hurgh!', 'Хр-рх!') → 'phonetic_vocalization'
 * @example detectVoiceTtsSkipReason('*ahem* Hello?', 'Привіт?') → null
 */
const detectVoiceTtsSkipReason = (
  lineSource: string | null | undefined,
  translation: string,
  edid?: string | null,
  markup: VoiceTtsMarkupStyle = BETHESDA_VOICE_MARKUP,
): VoiceTtsSkipReason | null => {
  if (isInterjectStubEdid(edid)) return 'interject_stub';

  const source = normalizeLine(lineSource);
  const target = spokenTarget(lineSource, translation);
  if (isFullNonSpeechMarkerLine(source, markup) || isFullNonSpeechMarkerLine(target, markup)) {
    return 'non_speech_marker';
  }
  const sourceSpeak = stripVoiceNonSpeechBlocks(source, markup);
  // Several directions in a row, or one inside other markup: `*Gasping* *Coughing*`.
  if (source && !sourceSpeak) return 'non_speech_marker';
  const targetSpeak = stripVoiceNonSpeechBlocks(target, markup);
  if (isPhoneticVocalizationLine(sourceSpeak) || isWordlessSpokenLine(targetSpeak)) {
    return 'phonetic_vocalization';
  }
  return null;
};

/**
 * Skip reason for editor UI. Same as {@link detectVoiceTtsSkipReason}, plus
 * `empty_after_strip` when a non-empty translation strips to nothing. An empty
 * translation is not a skip — the line just has nothing to synthesize yet.
 */
export const resolveVoiceLineSkipReason = (
  lineSource: string | null | undefined,
  translation: string,
  edid?: string | null,
  markup: VoiceTtsMarkupStyle = BETHESDA_VOICE_MARKUP,
): VoiceTtsSkipReason | null => {
  const detected = detectVoiceTtsSkipReason(lineSource, translation, edid, markup);
  if (detected) return detected;
  const target = spokenTarget(lineSource, translation);
  if (target && !stripVoiceNonSpeechBlocks(target, markup)) return 'empty_after_strip';
  return null;
};

/**
 * Whether the mod editor / batch job should offer TTS for this line.
 *
 * @example canSynthesizeVoiceLine('(Growl)', '(ричить)') → false
 * @example canSynthesizeVoiceLine('Cait interjects', '*…*', 'CA_Interject_Stub_Cait') → false
 * @example canSynthesizeVoiceLine('*ahem* Hello?', 'Привіт?') → true
 * @example canSynthesizeVoiceLine('Agh!', 'Агх!') → false
 */
export const canSynthesizeVoiceLine = (
  lineSource: string | null | undefined,
  translation: string,
  edid?: string | null,
  markup: VoiceTtsMarkupStyle = BETHESDA_VOICE_MARKUP,
): boolean =>
  !resolveVoiceLineSkipReason(lineSource, translation, edid, markup) &&
  stripVoiceNonSpeechBlocks(spokenTarget(lineSource, translation), markup).length > 0;

/**
 * The line's own original as it is spoken — its stage directions stripped — for
 * the TTS request's `source_text`. Not the reference transcript: in speaker mode
 * that belongs to another line. Undefined when nothing is left to send.
 *
 * @example spokenSourceText('*sigh* Robots about.') → 'Robots about.'
 */
export const spokenSourceText = (
  lineSource: string | null | undefined,
  markup: VoiceTtsMarkupStyle = BETHESDA_VOICE_MARKUP,
): string | undefined => stripVoiceNonSpeechBlocks(normalizeLine(lineSource), markup) || undefined;

/**
 * Build the TTS payload for one voiced line.
 *
 * @param input.lineSource — English INFO NAM1 of the line being synthesized
 *   (used for skip checks and as fallback speaker transcript).
 * @param input.translation — Ukrainian text → `text` field after stripping.
 * @param input.speakerSource — English transcript of the reference `.fuz`
 *   (line mode: same as `lineSource`; speaker mode: text of the picked ref
 *   line). Also stripped of `*...*` / `[...]` before `speaker_text` is sent.
 * @param input.edid — INFO record EDID from `records.edid` (needed for
 *   interject stub detection).
 *
 * @example
 * prepareVoiceTtsText({
 *   lineSource: '*chuckle* This troublemaker here…',
 *   translation: '*смішок* Цей негідник…',
 *   speakerSource: '*chuckle* This troublemaker here…',
 * })
 * // → { action: 'synthesize', text: 'Цей негідник…', speakerText: 'This troublemaker here…' }
 *
 * @example
 * prepareVoiceTtsText({
 *   lineSource: '(Whine)',
 *   translation: '*скавчить*',
 *   speakerSource: '(Whine)',
 * })
 * // → { action: 'skip', reason: 'non_speech_marker' }
 */
export const prepareVoiceTtsText = (input: {
  lineSource: string | null | undefined;
  translation: string;
  speakerSource: string | null | undefined;
  edid?: string | null;
  markup?: VoiceTtsMarkupStyle;
  /** Effort tag of the line's original take, when the game has tags switched on. */
  effortTag?: EffortTag | null;
  /** The game has sound tags switched on (`soundTags.ts`). */
  soundTags?: boolean;
  /** Stamp of the speaker's designed voice, when the game uses designed voices. */
  voice?: string | null;
}): PrepareVoiceTtsTextResult => {
  const markup = input.markup ?? BETHESDA_VOICE_MARKUP;
  const skipReason = detectVoiceTtsSkipReason(
    input.lineSource,
    input.translation,
    input.edid,
    markup,
  );
  if (skipReason) return { action: 'skip', reason: skipReason };

  const target = spokenTarget(input.lineSource, input.translation);
  const text = stripVoiceNonSpeechBlocks(target, markup);
  if (!text) return { action: 'skip', reason: 'empty_after_strip' };

  const speakerRaw = normalizeLine(input.speakerSource) || normalizeLine(input.lineSource);
  const speakerText = speakerRaw ? stripVoiceNonSpeechBlocks(speakerRaw, markup) : '';

  // Only where `*…*` is a stage direction: Disco's italics name no sound.
  const soundTags =
    input.soundTags && markup.emphasisLineIsNonSpeech
      ? lineSoundTags(input.lineSource, target)
      : null;
  const taggedText = soundTags
    ? placeSoundTags(target, soundTags, (segment) => stripVoiceNonSpeechBlocks(segment, markup))
    : null;

  return {
    action: 'synthesize',
    text,
    speakerText: speakerText || undefined,
    ...(input.effortTag ? { effortTag: input.effortTag } : {}),
    ...(taggedText ? { taggedText } : {}),
    ...(input.voice ? { voice: input.voice } : {}),
  };
};
