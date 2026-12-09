/**
 * Import Disco Translator Final Cut `.po` language packs into records/strings.
 */
import { CONFIG } from '../../../config';
import { logImport } from '../../../logging/loggers';
import {
  bulkInsertModImportRows,
  bulkUpsertImportTranslations,
  trackModImportBulkResults,
  type ModImportBulkResult,
  type ModImportBulkRow,
} from '../../../import/bulk';
import {
  buildDiscoPoCsvRows,
  collectDiscoPoLocales,
  resolveDiscoExtractRoot,
  resolveDiscoPoSourceLocale,
} from './poLocales';
import { persistDiscoSpeakers } from './speakers';
import { persistDiscoVoiceClips } from '../voice/persistVoiceClips';
import { alignDiscoVoiceClips } from '../voice/reindexVoiceTakes';
import { getDiscoConversationNames } from '../voice/spokenPoLines';
import { isDiscoDialogueWavStem } from '../voice/voiceStem';
import { probeAudioIntelHealth } from '../../../audioIntel/health';
import { isAbortError } from '../../../llm/retry';
import { ensureDependencyHealthy } from '../../../pipeline/waitForHealthy';
import { commitExtrasStop, extrasStopRequested } from '../../../import/mod/run/extrasStop';
import type { ModImportRunContext } from '../../contract';

const trackImportBatch = (ctx: ModImportRunContext, results: ModImportBulkResult[]): void => {
  if (!ctx.pruneStaleImportData) return;
  trackModImportBulkResults(results, ctx.keptImportRecordKeys, ctx.keptImportStringIds);
};

/** Composite key without the `PO\\` prefix, used for translation overlays. */
const overlayKeyFromPath = (recordPath: string): string => recordPath.replace(/^PO\\/, '');

/**
 * Give text to the takes the count-zip could not pair.
 *
 * Transcribing a few thousand clips runs tens of minutes (the Final Cut pack
 * takes ~40), which is fine inside an import job and nowhere else. Never fatal:
 * a pack imports with unmatched clips today, and that is still the outcome when
 * audio-intel is down.
 */
const alignUnmatchedDiscoClips = async (
  ctx: ModImportRunContext,
  modId: number,
  extractRoot: string,
): Promise<void> => {
  // Audio-intel may be down until the fleet brings it up for this job; wait for it the
  // way voice jobs wait for TTS, but for ten minutes only: then the import goes on without it.
  await ensureDependencyHealthy('asr', { maxWaitMs: 600_000 }).catch((err: unknown) => {
    if (isAbortError(err)) throw err;
  });
  const health = await probeAudioIntelHealth().catch(() => ({ ok: false as const, error: '' }));
  if (!health.ok) {
    logImport.info(
      `[Mod Import #${ctx.job.id}] Disco voice alignment skipped: audio-intel unavailable`,
    );
    return;
  }
  try {
    const result = await alignDiscoVoiceClips(ctx.db, modId, extractRoot, {
      shouldAbort: () => ctx.state.cancel || ctx.state.pause,
      onProgress: (done, total) => {
        if (done % 500 === 0) {
          logImport.info(
            `[Mod Import #${ctx.job.id}] Disco voice alignment: transcribed ${done}/${total}`,
          );
        }
      },
    });
    logImport.info(
      `[Mod Import #${ctx.job.id}] Disco voice alignment: ${result.matched}/${result.unmatched} unmatched clip(s) matched across ${result.groups} conversation(s)`,
    );
  } catch (err) {
    logImport.warn(
      `[Mod Import #${ctx.job.id}] Disco voice alignment failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
};

export const importDiscoPoStringRows = async (ctx: ModImportRunContext): Promise<void> => {
  const importModId = ctx.importModId;
  if (importModId == null) throw new Error('Import mod id missing');

  const extractRoot =
    ctx.job.extract_dir && ctx.job.extract_dir.length > 0
      ? ctx.job.extract_dir
      : resolveDiscoExtractRoot(ctx.anchorPath);

  const locales = collectDiscoPoLocales(extractRoot);
  const sourceLocale = resolveDiscoPoSourceLocale(locales);
  if (!sourceLocale) {
    logImport.debug(`[Mod Import #${ctx.job.id}] No Disco Final Cut .po files found`);
    return;
  }

  const sourceBundle = locales.get(sourceLocale)!;
  logImport.info(
    `[Mod Import #${ctx.job.id}] Disco PO: ${locales.size} locale folder(s); using "${sourceLocale}" stored as lang="${ctx.pluginStringLang}"`,
  );

  const rows = buildDiscoPoCsvRows(sourceBundle.entries, sourceBundle.wavStems);
  const sourceStringIdByKey = new Map<string, number>();
  const importBatchSize = CONFIG.dbChunkSize;
  const bulkRows: ModImportBulkRow[] = rows.map((r) => ({
    csvRow: r,
    locale: ctx.pluginStringLang,
    context: null,
    sourceKind: 'po',
  }));

  for (let i = 0; i < bulkRows.length; i += importBatchSize) {
    if (extrasStopRequested(ctx)) {
      await commitExtrasStop(ctx);
      return;
    }
    const slice = bulkRows.slice(i, i + importBatchSize);
    try {
      await ctx.db.query('BEGIN');
      const results = await bulkInsertModImportRows(ctx.db, importModId, slice);
      trackImportBatch(ctx, results);
      for (const res of results) {
        sourceStringIdByKey.set(overlayKeyFromPath(res.row.csvRow.Path), res.stringId);
      }
      ctx.imported.value += results.length;
      await ctx.db.query(
        `UPDATE mod_imports SET imported_records = $1, status = 'in_progress', updated_at = NOW() WHERE id = $2`,
        [ctx.imported.value, ctx.job.id],
      );
      await ctx.db.query('COMMIT');
    } catch (err) {
      try {
        await ctx.db.query('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
    ctx.onProgress?.(ctx.imported.value, ctx.imported.value);
  }

  // Soundtrack and foley share Audio/ with the takes; `acele-mb25` is not a
  // character, and a speaker named after one would sit in the navigator forever.
  const conversations = getDiscoConversationNames(sourceBundle.folder.absPath);
  const dialogueStems = [...sourceBundle.wavStems].filter((stem) =>
    isDiscoDialogueWavStem(stem, conversations),
  );
  const speakerCount = await persistDiscoSpeakers(ctx.db, importModId, dialogueStems);
  logImport.info(
    `[Mod Import #${ctx.job.id}] Disco speakers: ${speakerCount} from ${dialogueStems.length} dialogue take(s)`,
  );
  const clipCount = await persistDiscoVoiceClips(ctx.db, importModId, extractRoot);
  logImport.info(`[Mod Import #${ctx.job.id}] Disco voice clips: ${clipCount} wav↔lockit rows`);

  for (const [locale, bundle] of locales) {
    if (extrasStopRequested(ctx)) {
      await commitExtrasStop(ctx);
      return;
    }
    if (locale === sourceLocale) continue;
    if (ctx.importSingleLocaleMode.value && locale !== ctx.selectedLocale.value) continue;

    const items: { srcStringId: number; text: string }[] = [];
    for (const [key, text] of bundle.entries) {
      const sourceStringId = sourceStringIdByKey.get(key);
      if (!sourceStringId) continue;
      items.push({ srcStringId: sourceStringId, text });
    }
    const localeCount = await bulkUpsertImportTranslations(ctx.db, items, locale, 'po');
    if (localeCount > 0) {
      logImport.info(
        `[Mod Import #${ctx.job.id}] Disco PO locale "${locale}": ${localeCount} translations`,
      );
    }
  }

  logImport.info(
    `[Mod Import #${ctx.job.id}] Disco PO source locale "${sourceLocale}": ${rows.length} strings`,
  );

  // Last: the catalogue is what the editor needs first, and this listens to a
  // few thousand clips.
  if (!extrasStopRequested(ctx)) {
    await alignUnmatchedDiscoClips(ctx, importModId, extractRoot);
  }
};
