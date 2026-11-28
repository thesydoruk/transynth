/**
 * A delivery marker the writers left in a line's own text: `Stay. (whispered)`,
 * `Attack! (shouting)`.
 *
 * It says how the line is spoken, so it is not something to speak. The marker
 * decides the line's effort tag (`vocalEffort/decide.ts`) and leaves the text
 * TTS is given, together with whatever stands for it in the translation.
 *
 * Counted on every voiced line of production (2026-11-28): only Fallout 4
 * writes them, in the player's commands to the dog and to companions —
 * `(whispered)` on 162 lines, `(shouting)` / `(shouted)` on 70. The Ukrainian
 * side keeps a parenthesis for 64 of the 74 distinct whispered pairs
 * («(шепіт)», «(шепотом)»), always the first or the last thing in the line.
 */
export type DeliveryMarker = 'whisper' | 'shout';

const MARKERS: ReadonlyArray<readonly [DeliveryMarker, RegExp]> = [
  ['whisper', /\(\s*whisper(?:ed|ing|s)?\s*\)/i],
  ['shout', /\(\s*shout(?:ed|ing|s)?\s*\)/i],
];
const ANY_MARKER_RE = /\(\s*(?:whisper|shout)(?:ed|ing|s)?\s*\)/gi;

/** A parenthesis that opens or closes the line; punctuation may follow the closing one. */
const LEADING_PARENTHESIS_RE = /^\s*\([^()]*\)\s*/;
const TRAILING_PARENTHESIS_RE = /\s*\([^()]*\)([.!?…]*)\s*$/;

/**
 * @example deliveryMarkerOf('Stay. (whispered)') // 'whisper'
 * @example deliveryMarkerOf('Attack! (shouting)') // 'shout'
 * @example deliveryMarkerOf('He whispered something.') // null
 */
export const deliveryMarkerOf = (text: string | null | undefined): DeliveryMarker | null => {
  if (!text) return null;
  return MARKERS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
};

/** @example stripDeliveryMarker('Stay. (whispered)') // 'Stay.' */
export const stripDeliveryMarker = (text: string): string =>
  text.replace(ANY_MARKER_RE, ' ').replace(/\s+/g, ' ').trim();

/**
 * The translation of a marked line without its own marker.
 *
 * The translated marker is in the target language, so it is found by where it
 * stands, not by its words: a parenthesis that opens or closes the line. A
 * line whose source carries no marker comes back untouched.
 *
 * @example translationWithoutDeliveryMarker('Stay. (whispered)', 'Залишайся. (шепіт)') // 'Залишайся.'
 * @example translationWithoutDeliveryMarker('Here, boy! (shouting)', '(Крик) Сюди, хлопче!') // 'Сюди, хлопче!'
 * @example translationWithoutDeliveryMarker('Wait (for me).', 'Чекай (на мене).') // 'Чекай (на мене).'
 */
export const translationWithoutDeliveryMarker = (
  lineSource: string | null | undefined,
  translation: string,
): string => {
  if (!deliveryMarkerOf(lineSource)) return translation;
  return translation
    .replace(LEADING_PARENTHESIS_RE, '')
    .replace(TRAILING_PARENTHESIS_RE, '$1')
    .trim();
};
