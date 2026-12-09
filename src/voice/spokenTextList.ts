/**
 * A list of spoken texts whose takes are to be made again.
 *
 * A take's stamp covers what Transynth sends to the TTS server. How the server
 * then reads that text — where it puts the stress, how it spells a number out —
 * is the server's own business, and a release that changes it leaves every
 * stamp current: nothing here knows the old takes are read the old way. Which
 * texts a release reads differently is measured outside, by running both
 * versions over the corpus; the result comes here as a file of those texts.
 */
import fs from 'node:fs';
import { prepareVoiceTtsText, type VoiceTtsMarkupStyle } from './prepareVoiceTtsText';

export type SpokenTextList = {
  /** Texts as they are sent to the TTS server, without an effort tag. */
  texts: ReadonlySet<string>;
  /** Only takes made before this moment count: later ones already have the new reading. */
  madeBefore: Date;
};

/**
 * Read the file: one JSON string per line, each a text as it is sent to the TTS
 * server (sound tags in place, no effort tag).
 */
export const readSpokenTexts = (file: string): Set<string> => {
  const texts = new Set<string>();
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const value: unknown = JSON.parse(line);
    if (typeof value !== 'string') {
      throw new Error(`${file}:${index + 1}: expected a JSON string`);
    }
    if (value.trim()) texts.add(value.trim());
  });
  return texts;
};

/**
 * The texts a take of this line may have been made from: the plain one, and
 * the one with sound tags when the line has a sound marker (a game switches
 * those tags on and off, so a take may come from either). None for a line TTS
 * does not speak.
 */
export const spokenTextsOfLine = (
  source: string | null | undefined,
  translation: string | null | undefined,
  markup?: VoiceTtsMarkupStyle,
): string[] => {
  if (!translation?.trim()) return [];
  const prepared = prepareVoiceTtsText({
    lineSource: source,
    translation,
    speakerSource: source,
    markup,
    soundTags: true,
  });
  if (prepared.action !== 'synthesize') return [];
  return prepared.taggedText ? [prepared.text, prepared.taggedText] : [prepared.text];
};

export const lineIsListed = (
  texts: ReadonlySet<string>,
  source: string | null | undefined,
  translation: string | null | undefined,
  markup?: VoiceTtsMarkupStyle,
): boolean => spokenTextsOfLine(source, translation, markup).some((text) => texts.has(text.trim()));
