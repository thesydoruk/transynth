/**
 * Remove the synthesized takes of lines TTS no longer speaks.
 *
 * The skip rules grow — a grunt spelled a new way, a sound label — and every
 * such change leaves behind the takes made before it. Export already keeps them
 * out, but they stay on disk, in the editor's dubbed counts and in the stamps.
 * This removes the take of every line the rules skip today (`pruneCatalogTakes.ts`
 * does the walk and the removal).
 */
import type { Tx } from '../../../db';
import type { GameVoiceAdapter } from '../../../games/contract';
import type { VoiceLineCatalog } from '../../../voice/lineCatalog';
import type { VoiceTtsSkipReason } from '../../../voice/prepareVoiceTtsText';
import {
  pruneTakesOfCatalog,
  pruneTakesOfMod,
  type PrunedTakes,
  type PruneTakesResult,
  type TakeRule,
} from './pruneCatalogTakes';

/** `lines`: lines the rules skip that the catalog shows as dubbed. */
export type PrunedSkippedTakes = PrunedTakes<VoiceTtsSkipReason>;
export type PruneSkippedTakesResult = PruneTakesResult<VoiceTtsSkipReason>;

const skippedLine: TakeRule<VoiceTtsSkipReason> = (line) => line.ttsSkipReason;

/** Over a catalog already built; `apply` false only counts. */
export const pruneSkippedTakesOfCatalog = (
  db: Tx,
  catalog: VoiceLineCatalog,
  voice: Pick<GameVoiceAdapter, 'localizedTakeRelPath' | 'takes'>,
  targetLang: string,
  options: { apply?: boolean } = {},
): Promise<PrunedSkippedTakes> =>
  pruneTakesOfCatalog(db, catalog, voice, targetLang, skippedLine, options);

export const pruneSkippedVoiceTakes = (
  db: Tx,
  modId: number,
  srcLang: string,
  targetLang: string,
  options: { apply?: boolean } = {},
): Promise<PruneSkippedTakesResult> =>
  pruneTakesOfMod(db, modId, srcLang, targetLang, () => skippedLine, options);
