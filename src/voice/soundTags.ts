/**
 * A sound the writers left inside a spoken line — `*sigh*`, `*chuckle*`,
 * `*ahem*`, `*gasp*`, `*laughs*`, `*coughing*` — and the Fish Speech S2 tag
 * that makes the dub produce it.
 *
 * The block itself is a stage direction and is never read aloud, so until now
 * the dub simply lost the sound the original take has. S2 takes free-form
 * inline tags at any word; the tag goes where the translation's own block
 * stands.
 *
 * Rated blind on Fallout 4 lines, 3 takes each way (2026-11-28). Of 63 takes
 * with the block dropped 2 had the sound; no take with a tag read it aloud, and
 * voice similarity did not move. A natural sound, by tag:
 *
 *   `[sigh]`             7 of 9
 *   `[chuckle]`          5 of 6    on `*chuckle*`; 6 of 18 on `*laughs*`, 2 more a wrong sound
 *   `[laughing]`         9 of 18   on `*laughs*` and `*giggles*`, none wrong
 *   `[clearing throat]`  9 of 9    on `*ahem*` and a single `*cough*`; 8 of 9 on `*coughing*`
 *   `[coughing]`         8 of 9    on `*coughing*`, and the take fills the original's length better
 *   `[inhale]`           9 of 9    on `*gasp*` and `*deep breath*`
 *
 * The start, the middle and the end of the line all work. Laughter is the weak
 * one — half the takes, and one line of six got none from either tag — but a
 * tag that does nothing costs nothing.
 */
export type SoundTag = 'sigh' | 'chuckle' | 'laughing' | 'clearing throat' | 'coughing' | 'inhale';

const BLOCK_RE = /\*([^*]+)\*/g;
const BLOCK_SPLIT_RE = /\*[^*]+\*/;

/** Marker words, matched against the lower-cased marker without its punctuation. */
const FAMILIES: ReadonlyArray<readonly [SoundTag, RegExp]> = [
  ['sigh', /\bsighs?\b/],
  ['chuckle', /\bchuckl(?:e|es|ing)\b/],
  ['laughing', /\blaugh(?:s|ing|ter)?\b|\bgiggl(?:e|es|ing)\b/],
  ['clearing throat', /\bahem\b|\bclear(?:s|ing)? (?:his |her |my |your )?throat\b/],
  ['inhale', /\bgasps?\b|\bdeep breathe?s?\b|\binhales?\b|\bintake of breath\b/],
];

/** One cough clears the throat; anything more — `*coughing*`, `*cough cough*` — is a fit of it. */
const SINGLE_COUGH_RE = /^(?:(?:nervous|short|small|light|little|quiet|polite) )?coughs?$/;

/** Someone else makes the sound (`*baby giggles*`, `*Debby laughs*`): nothing for the speaker to do. */
const OTHER_VOICE_RE = /^[a-z']+ (?:giggles|laughs)\b/;

/**
 * The tag one marker stands for, or null. A marker that names two different
 * sounds (`*chuckles, sighs*`) has no single tag and gets none.
 *
 * @example soundTagOf('Sigh') // 'sigh'
 * @example soundTagOf('sad chuckle') // 'chuckle'
 * @example soundTagOf('clears throat') // 'clearing throat'
 * @example soundTagOf('cough') // 'clearing throat'
 * @example soundTagOf('cough cough') // 'coughing'
 * @example soundTagOf('heavy gasp') // 'inhale'
 * @example soundTagOf('groan') // null
 */
export const soundTagOf = (marker: string): SoundTag | null => {
  const words = marker
    .toLowerCase()
    .replace(/[.,!?…]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (OTHER_VOICE_RE.test(words)) return null;
  const hits = new Set(FAMILIES.filter(([, pattern]) => pattern.test(words)).map(([tag]) => tag));
  if (/\bcough/.test(words)) hits.add(SINGLE_COUGH_RE.test(words) ? 'clearing throat' : 'coughing');
  return hits.size === 1 ? [...hits][0]! : null;
};

/**
 * The tags of a line's markers, in the order the markers stand, with null for a
 * marker that has none — or null when the line gets no tag at all.
 *
 * The translated marker is in the target language, so it is paired with the
 * source's by its place in the row of blocks, not by its words. A translation
 * with a different number of blocks cannot be paired and is left alone, and so
 * is a line with more than one sound to make: two tags in one line were never
 * rated.
 *
 * @example lineSoundTags('*sigh* Fine.', '*зітхає* Гаразд.') // ['sigh']
 * @example lineSoundTags('*groan* Fine.', '*стогне* Гаразд.') // null
 * @example lineSoundTags('*sigh* Fine.', 'Ех, гаразд.') // null
 */
export const lineSoundTags = (
  lineSource: string | null | undefined,
  translation: string,
): ReadonlyArray<SoundTag | null> | null => {
  const tags = [...(lineSource ?? '').matchAll(BLOCK_RE)].map((block) => soundTagOf(block[1]!));
  if (tags.filter(Boolean).length !== 1) return null;
  if ((translation.match(BLOCK_RE) ?? []).length !== tags.length) return null;
  return tags;
};

/**
 * The translation with each block replaced by its tag, or dropped when it has
 * none. `stripSegment` cleans the speech between the blocks the way the caller
 * cleans a whole line — it must not see the tags, which look like the `[...]`
 * tone tags it removes.
 *
 * Punctuation the translator put after the block closes the tag (`*сміється*.`
 * → `[laughing].`); a lone mark after a tag that opens the line closed nothing
 * but the block and goes with it (`*Кхм*. Так.` → `[clearing throat] Так.`).
 *
 * @example placeSoundTags('Так. *зітхає* Іди.', ['sigh'], (s) => s.trim()) // 'Так. [sigh] Іди.'
 */
export const placeSoundTags = (
  translation: string,
  tags: ReadonlyArray<SoundTag | null>,
  stripSegment: (segment: string) => string,
): string => {
  const segments = translation.split(BLOCK_SPLIT_RE);
  let text = stripSegment(segments[0] ?? '');
  tags.forEach((tag, index) => {
    text += `${tag ? ` [${tag}] ` : ' '}${stripSegment(segments[index + 1] ?? '')}`;
  });
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(\[[^\]]+\]) ?[.,!?:;](?![.,!?])\s*/, '$1 ')
    .replace(/\] ([.,!?…:;])/g, ']$1')
    .trim();
};
