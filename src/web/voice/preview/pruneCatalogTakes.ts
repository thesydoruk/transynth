/**
 * Remove the synthesized takes a rule picks out of a mod's voice catalog.
 *
 * The walk and the removal are the same whatever the rule is — lines TTS no
 * longer speaks (`pruneSkippedTakes.ts`), lines the TTS server now reads
 * differently (`pruneListedTakes.ts`): every dubbed line is shown to the rule,
 * and a line it names loses its take by the same removal the editor's Clear
 * uses, so nothing outside the mod's own localize tree can be touched. The
 * translation text stays.
 */
import { CONFIG } from '../../../config';
import type { Tx } from '../../../db';
import type { GameVoiceAdapter } from '../../../games/contract';
import type { VoiceFileEntry } from '../../../voice/discoverVoiceFiles';
import type { VoiceLineCatalog } from '../../../voice/lineCatalog';
import { buildVoiceLinePreview } from './buildVoiceLinePreview';
import { loadModVoiceMeta } from './previewWav';
import { removeTakeOfVoiceEntry } from './removeVoiceTranslation';
import type { VoiceLinePreview } from './types';
import { getVoiceListContext, invalidateVoiceListContext } from './voiceListContext';

type TakeVoice = Pick<GameVoiceAdapter, 'localizedTakeRelPath' | 'takes'>;

/** Why this dubbed line's take goes, or null to keep it. */
export type TakeRule<R extends string> = (
  line: VoiceLinePreview,
  entry: VoiceFileEntry,
) => R | null;

export type PrunedTakes<R extends string> = {
  /** Dubbed lines the rule named. */
  lines: number;
  byReason: Partial<Record<R, number>>;
  /** Take files removed; 0 on a dry run. A dub that sits in another language's tree removes none. */
  takesRemoved: number;
  stampsRemoved: number;
  /** A few of the lines, for the log: `speaker FORMID_n "source" → "translation"`. */
  samples: string[];
};

export type PruneTakesResult<R extends string> =
  | { ok: false; reason: string; message: string }
  | ({ ok: true } & PrunedTakes<R>);

const SAMPLE_LIMIT = 8;

/** Over a catalog already built; `apply` false only counts. */
export const pruneTakesOfCatalog = async <R extends string>(
  db: Tx,
  catalog: VoiceLineCatalog,
  voice: TakeVoice,
  targetLang: string,
  rule: TakeRule<R>,
  options: { apply?: boolean } = {},
): Promise<PrunedTakes<R>> => {
  const result: PrunedTakes<R> = {
    lines: 0,
    byReason: {},
    takesRemoved: 0,
    stampsRemoved: 0,
    samples: [],
  };
  for (const entry of catalog.voiceFiles) {
    if (!catalog.hasLocalizedTake(entry)) continue;
    const speakerKey = catalog.speakerKeyOf(entry);
    const line = buildVoiceLinePreview(catalog, entry, speakerKey);
    const reason = rule(line, entry);
    if (!reason) continue;

    result.lines += 1;
    result.byReason[reason] = (result.byReason[reason] ?? 0) + 1;
    if (result.samples.length < SAMPLE_LIMIT) {
      result.samples.push(
        `${speakerKey} ${entry.lineKey}_${entry.variant} "${line.source ?? ''}" → "${line.translation ?? ''}"`,
      );
    }
    if (!options.apply) continue;

    const removed = await removeTakeOfVoiceEntry(db, {
      modId: catalog.modId,
      voice,
      ctx: catalog.ctx,
      targetLang,
      entry,
      speakerKey,
      originPlugin: entry.originPlugin,
    });
    result.takesRemoved += removed.takesRemoved;
    result.stampsRemoved += removed.stampsRemoved;
  }
  return result;
};

/** The same for a mod by id: builds its catalog, makes the rule for it, drops the catalog after. */
export const pruneTakesOfMod = async <R extends string>(
  db: Tx,
  modId: number,
  srcLang: string,
  targetLang: string,
  ruleFor: (catalog: VoiceLineCatalog, voice: TakeVoice, targetLang: string) => TakeRule<R>,
  options: { apply?: boolean } = {},
): Promise<PruneTakesResult<R>> => {
  const lang = targetLang.trim() || CONFIG.defaultTgtLang;
  const meta = await loadModVoiceMeta(db, modId);
  if (!meta.ok) return meta;
  const catalog = await getVoiceListContext(db, modId, srcLang, lang);
  if (!catalog.ok) return catalog;
  try {
    const rule = ruleFor(catalog, meta.voice, lang);
    return {
      ok: true,
      ...(await pruneTakesOfCatalog(db, catalog, meta.voice, lang, rule, options)),
    };
  } finally {
    // The catalog of a base game is large, and after an apply it is stale as well.
    invalidateVoiceListContext(modId);
  }
};
