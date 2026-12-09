/**
 * Remove the synthesized takes of lines the TTS server now reads differently.
 *
 * The lines come as a list of spoken texts (`spokenTextList.ts`) and a moment:
 * the release of the TTS server that changed the reading. A dubbed line loses
 * its take when its text is in the list and the take was made before that
 * moment. A take made after it already has the new reading and stays, so the
 * run can be repeated while the lines are being synthesized again. The
 * translation text stays; the next voice job fills the gap.
 */
import fs from 'node:fs';
import type { Tx } from '../../../db';
import type { GameVoiceAdapter } from '../../../games/contract';
import { toDiskPath } from '../../../modImport';
import type { VoiceLineCatalog } from '../../../voice/lineCatalog';
import { lineIsListed, type SpokenTextList } from '../../../voice/spokenTextList';
import {
  pruneTakesOfCatalog,
  pruneTakesOfMod,
  type PrunedTakes,
  type PruneTakesResult,
  type TakeRule,
} from './pruneCatalogTakes';
import { voiceLocalizeDirsFor } from './removeVoiceTranslation';
import { findLocalizedVoiceForEntry } from './translationAudioIndex';

type TakeVoice = Pick<GameVoiceAdapter, 'localizedTakeRelPath' | 'takes'>;

export type PrunedListedTakes = PrunedTakes<'listed'>;
export type PruneListedTakesResult = PruneTakesResult<'listed'>;

/**
 * When the line's take in the mod's own trees was written: the newest of the
 * files the removal would delete, or null when the mod's trees hold none.
 */
const takeWrittenAt = (
  localizeDirs: readonly string[],
  takeRelPath: string,
  entry: { relPath: string },
): number | null => {
  let newest: number | null = null;
  for (const dir of localizeDirs) {
    for (const file of [toDiskPath(dir, takeRelPath), findLocalizedVoiceForEntry(dir, entry)]) {
      const stat = file ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;
      if (stat?.isFile() && (newest == null || stat.mtimeMs > newest)) newest = stat.mtimeMs;
    }
  }
  return newest;
};

/** The rule for one mod's catalog: text in the list, take older than the moment. */
export const listedTakeRule = (
  catalog: VoiceLineCatalog,
  voice: TakeVoice,
  targetLang: string,
  list: SpokenTextList,
): TakeRule<'listed'> => {
  const localizeDirs = voiceLocalizeDirsFor(catalog.ctx, targetLang);
  const madeBefore = list.madeBefore.getTime();
  return (line, entry) => {
    if (line.ttsSkipReason) return null;
    if (!lineIsListed(list.texts, line.source, line.translation, catalog.markupStyle)) return null;
    const writtenAt = takeWrittenAt(localizeDirs, voice.localizedTakeRelPath(entry), entry);
    return writtenAt != null && writtenAt < madeBefore ? 'listed' : null;
  };
};

/** Over a catalog already built; `apply` false only counts. */
export const pruneListedTakesOfCatalog = (
  db: Tx,
  catalog: VoiceLineCatalog,
  voice: TakeVoice,
  targetLang: string,
  list: SpokenTextList,
  options: { apply?: boolean } = {},
): Promise<PrunedListedTakes> =>
  pruneTakesOfCatalog(
    db,
    catalog,
    voice,
    targetLang,
    listedTakeRule(catalog, voice, targetLang, list),
    options,
  );

export const pruneListedVoiceTakes = (
  db: Tx,
  modId: number,
  srcLang: string,
  targetLang: string,
  list: SpokenTextList,
  options: { apply?: boolean } = {},
): Promise<PruneListedTakesResult> =>
  pruneTakesOfMod(
    db,
    modId,
    srcLang,
    targetLang,
    (catalog, voice, lang) => listedTakeRule(catalog, voice, lang, list),
    options,
  );
