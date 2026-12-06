/**
 * Whose voice a line is, when its file holds more than one.
 *
 * A Fallout 4 take can carry two people (Nate with the baby crying beside him).
 * The line's speaker is the one whose words match the line's text; between two
 * that match about as well, or when none does, the one who speaks longer, and
 * the choice is flagged for a person to check.
 */
import type { VoiceStemFlags, VoiceStemSpeaker } from './manifest';

/** A runner-up this close to the best match makes the choice uncertain. */
const CLOSE_MATCH = 0.8;

const LETTERS = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;

export const lineWords = (text: string): string[] =>
  (text.toLowerCase().replace(/’/g, "'").match(LETTERS) ?? []).filter((word) => word.length > 0);

/** F1 of the words a speaker said against the line's words (0 when either has none). */
export const lineMatchScore = (lineText: string, heard: string): number => {
  const want = lineWords(lineText);
  const got = lineWords(heard);
  if (want.length === 0 || got.length === 0) return 0;
  const pool = new Map<string, number>();
  for (const word of want) pool.set(word, (pool.get(word) ?? 0) + 1);
  let common = 0;
  for (const word of got) {
    const left = pool.get(word) ?? 0;
    if (left > 0) {
      common += 1;
      pool.set(word, left - 1);
    }
  }
  if (common === 0) return 0;
  const precision = common / got.length;
  const recall = common / want.length;
  return (2 * precision * recall) / (precision + recall);
};

export type MainSpeakerChoice = {
  /** Null when no speaker was found. */
  mainSpeaker: string | null;
  flags: VoiceStemFlags;
};

export const pickMainSpeaker = (
  speakers: readonly VoiceStemSpeaker[],
  lineText: string,
): MainSpeakerChoice => {
  if (speakers.length === 0) {
    return {
      mainSpeaker: null,
      flags: { mainUncertain: false, otherSpeaks: false, noSpeaker: true },
    };
  }
  const ranked = speakers
    .map((speaker) => ({ speaker, score: lineMatchScore(lineText, speaker.text) }))
    .sort((a, b) => b.score - a.score || b.speaker.speechSec - a.speaker.speechSec);
  const [best, second] = ranked;
  let main = best.speaker;
  let uncertain = false;
  if (speakers.length > 1) {
    if (best.score === 0) {
      main = [...speakers].sort((a, b) => b.speechSec - a.speechSec)[0];
      uncertain = true;
    } else if (second && second.score >= best.score * CLOSE_MATCH) {
      uncertain = true;
    }
  }
  const otherSpeaks = speakers.some(
    (speaker) => speaker.id !== main.id && lineWords(speaker.text).length > 0,
  );
  return {
    mainSpeaker: main.id,
    flags: { mainUncertain: uncertain, otherSpeaks, noSpeaker: false },
  };
};
