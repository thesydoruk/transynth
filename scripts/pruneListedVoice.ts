#!/usr/bin/env tsx
/**
 * Remove synthesized takes of the lines the TTS server now reads differently —
 * in the mods' own localize trees and in the reference voice store — so the
 * next voice job makes them again.
 *
 * A take's stamp covers the text Transynth sends, not how the TTS server reads
 * it: after a release that moves a stress or spells a number another way, every
 * old take still counts as current. Which texts are read differently is
 * measured outside (both versions of the server over the corpus) and comes here
 * as a file, one JSON string per line. `--before` is the moment the new server
 * went live: takes made after it stay, so the run can be repeated while the
 * lines are being synthesized again. Translations are not touched, and neither
 * are original takes or other languages.
 *
 * Without `--apply` nothing is deleted: the run only counts and shows samples.
 * Do not run it while a voice job is working on the same mod.
 *
 * Usage:
 *   npm run voice:prune-listed -- --list=texts.jsonl --before=2026-11-29T21:30:00Z
 *   npm run voice:prune-listed -- --list=… --before=… --mod=206      # one mod, the store left out
 *   npm run voice:prune-listed -- --list=… --before=… --only-reference
 *   npm run voice:prune-listed -- --list=… --before=… --apply        # delete
 *   npm run voice:prune-listed -- … --src=en --lang=uk               # languages, when not the defaults
 */
// Registers the game plugins; the registry lookups below depend on it.
import '../src/games';
import '../src/loadEnv';
import { CONFIG } from '../src/config';
import { closeDb, openDb } from '../src/db';
import { pruneListedReferenceVoiceTakes } from '../src/voice/pruneReferenceVoiceTakes';
import { readSpokenTexts, type SpokenTextList } from '../src/voice/spokenTextList';
import { pruneListedVoiceTakes } from '../src/web/voice/preview/pruneListedTakes';

const arg = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
};
const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);
const usage = (): never => {
  console.error(
    'Usage: npm run voice:prune-listed -- --list=FILE --before=ISO_TIME [--mod=ID] ' +
      '[--only-reference] [--no-reference] [--apply]',
  );
  process.exit(1);
};

const apply = hasFlag('apply');
const onlyModId = arg('mod') ? Number(arg('mod')) : null;
const listPath = arg('list') ?? usage();
const madeBefore = new Date(arg('before') ?? usage());
if (Number.isNaN(madeBefore.getTime())) usage();
if (onlyModId != null && (!Number.isInteger(onlyModId) || onlyModId <= 0)) usage();
const srcLang = arg('src')?.trim() || CONFIG.defaultSrcLang;
const tgtLang = arg('lang')?.trim() || CONFIG.defaultTgtLang;

const list: SpokenTextList = { texts: readSpokenTexts(listPath), madeBefore };

const db = openDb();
try {
  console.log(
    `Prune takes of ${list.texts.size} listed text(s) made before ${madeBefore.toISOString()} ` +
      `(${srcLang} → ${tgtLang}): ${apply ? 'APPLY' : 'dry run'}`,
  );

  if (!hasFlag('only-reference')) {
    const { rows } = await db.query<{ id: number; name: string }>(
      `SELECT id, name FROM mods
        WHERE abs_path IS NOT NULL AND ($1::int IS NULL OR id = $1)
        ORDER BY id`,
      [onlyModId],
    );
    let lines = 0;
    let takes = 0;
    let stamps = 0;
    for (const mod of rows) {
      let result;
      try {
        result = await pruneListedVoiceTakes(db, mod.id, srcLang, tgtLang, list, { apply });
      } catch (err) {
        console.log(
          `  #${mod.id} ${mod.name}: failed — ${err instanceof Error ? err.message : err}`,
        );
        continue;
      }
      if (!result.ok || result.lines === 0) continue;
      lines += result.lines;
      takes += result.takesRemoved;
      stamps += result.stampsRemoved;
      console.log(
        `  #${mod.id} ${mod.name}: ${result.lines} line(s)` +
          (apply
            ? `; removed ${result.takesRemoved} take(s), ${result.stampsRemoved} stamp(s)`
            : ''),
      );
      for (const sample of result.samples) console.log(`      ${sample}`);
    }
    console.log(
      `Mods: ${lines} dubbed line(s) on the list` +
        (apply ? `; removed ${takes} take(s), ${stamps} stamp(s)` : ''),
    );
  }

  if (onlyModId == null && !hasFlag('no-reference')) {
    const store = await pruneListedReferenceVoiceTakes(db, tgtLang, list, { apply });
    const games = Object.entries(store.byGame)
      .map(([game, count]) => `${game} ${count}`)
      .join(', ');
    console.log(
      `Reference store: ${store.rows} of ${store.judged} judged row(s), ` +
        `${(store.bytes / 1e6).toFixed(1)} MB [${games}]` +
        (apply ? `; removed ${store.rowsRemoved} row(s), ${store.filesRemoved} file(s)` : ''),
    );
    for (const sample of store.samples) console.log(`      ${sample}`);
  }
} finally {
  await closeDb();
}
