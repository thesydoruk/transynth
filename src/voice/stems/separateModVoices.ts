/**
 * Separate every original take of a mod that has words in it.
 *
 * One separation per original file: a file shared by several lines, voice
 * types or mods is separated for the first of them, and a file already
 * separated at the current version is skipped, so a stopped or killed run is
 * resumed by running it again. What is already separated comes from the
 * database and a listing of the store (`findSeparatedSources`), not from a read
 * per file: the total is reported first, and the lookup can be cancelled.
 * Requests go out in parallel; audio-intel's batch lane decides how many it
 * works on at once.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Tx } from '../../db';
import { gamePlugin } from '../../games/registry';
import { loadModImportPaths } from '../../import/mod/resolvePaths';
import { loadImportedMod } from '../../modImport';
import { isDependencyUnavailableError } from '../../pipeline/errors';
import { runPoolOverAsyncIterable } from '../../utils/concurrency';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import { spokenSourceText } from '../prepareVoiceTtsText';
import { resolveVoiceSourceFileHashes, voiceSourceHashMapKey } from '../voiceSourceFileHashes';
import { withHealthyDependency } from '../../pipeline/waitForHealthy';
import { findSeparatedSources } from './separatedSources';
import { separateVoiceFile } from './separateVoiceFile';
import { saveVoiceStemsRow } from './stemStore';

/** Files in flight; audio-intel queues what its batch lane cannot take yet. */
const SEPARATE_CONCURRENCY = 8;
const MAX_WARNINGS = 50;

export type SeparateModVoicesResult = {
  modId: number;
  /** Original files with words in them. */
  files: number;
  separated: number;
  /** Files whose separation was already there. */
  alreadySeparated: number;
  failed: number;
  /** Of the files separated in this run: those flagged for a person to check. */
  mainUncertain: number;
  otherSpeaks: number;
  cancelled: boolean;
  warnings: string[];
};

export type SeparateModVoicesOptions = {
  tgtLang: string;
  speakerKey?: string;
  shouldCancel?: () => boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
};

type Pending = { entry: VoiceFileEntry; sourceSha1: string; lineText: string };

export const separateModVoices = async (
  db: Tx,
  modId: number,
  options: SeparateModVoicesOptions,
  separate: typeof separateVoiceFile = separateVoiceFile,
): Promise<SeparateModVoicesResult> => {
  const mod = await loadImportedMod(db, modId);
  const voice = gamePlugin(mod.game).voice;
  if (!voice) throw new Error('This game has no voice');
  const paths = await loadModImportPaths(db, { modId });
  const takes = (
    await voice.listTakes(db, {
      modId,
      extractDir: paths.extractDir,
      pluginPath: paths.pluginPath,
      srcLang: mod.srcLang,
      targetLang: options.tgtLang.trim().toLowerCase(),
      speakerKey: options.speakerKey?.trim() || undefined,
    })
  ).filter((take) => spokenSourceText(take.speakerSource ?? take.source));

  const result: SeparateModVoicesResult = {
    modId,
    files: 0,
    separated: 0,
    alreadySeparated: 0,
    failed: 0,
    mainUncertain: 0,
    otherSpeaks: 0,
    cancelled: false,
    warnings: [],
  };
  const hashes = await resolveVoiceSourceFileHashes(
    db,
    takes.map((take) => ({
      modId,
      relPath: take.entry.relPath,
      absPath: take.entry.absolutePath,
    })),
    { trustStored: true },
  );
  const wanted = new Map<string, Pending>();
  for (const take of takes) {
    const sourceSha1 = hashes.get(voiceSourceHashMapKey(modId, take.entry.relPath));
    if (!sourceSha1 || wanted.has(sourceSha1)) continue;
    const lineText = spokenSourceText(take.speakerSource ?? take.source) ?? '';
    wanted.set(sourceSha1, { entry: take.entry, sourceSha1, lineText });
  }
  result.files = wanted.size;
  const report = (): void =>
    options.onProgress?.(result.alreadySeparated + result.separated + result.failed, result.files);
  // The total is known: show it before the stored separations are looked up.
  report();
  const found = await findSeparatedSources(db, [...wanted.keys()], {
    shouldCancel: options.shouldCancel,
    onChecked: (_checked, separated) => {
      result.alreadySeparated = separated;
      report();
    },
  });
  result.alreadySeparated = found.separated.size;
  if (found.cancelled) {
    result.cancelled = true;
    return result;
  }
  const pending = [...wanted.values()].filter(
    (item) => !found.separated.has(item.sourceSha1.toLowerCase()),
  );
  report();
  if (pending.length === 0) return result;

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-separate-'));
  const separateOne = async (item: Pending, index: number): Promise<void> => {
    const workDir = path.join(tempRoot, String(index));
    try {
      await fs.promises.mkdir(workDir, { recursive: true });
      // A host that goes down mid-file loses its job: wait for it and separate the file again.
      const manifest = await withHealthyDependency('separate', () =>
        separate({
          entry: item.entry,
          sourceSha1: item.sourceSha1,
          lineText: item.lineText,
          srcLang: mod.srcLang,
          workDir,
          signal: options.signal,
        }),
      );
      await saveVoiceStemsRow(db, manifest);
      result.separated += 1;
      if (manifest.flags.mainUncertain) result.mainUncertain += 1;
      if (manifest.flags.otherSpeaks) result.otherSpeaks += 1;
    } catch (err) {
      if (options.signal?.aborted) return;
      // The service is gone for longer than the job may wait: stop, a later run resumes.
      if (isDependencyUnavailableError(err)) throw err;
      result.failed += 1;
      if (result.warnings.length < MAX_WARNINGS) {
        const message = err instanceof Error ? err.message : String(err);
        result.warnings.push(`${item.entry.relPath}: ${message}`);
      }
    } finally {
      await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      report();
    }
  };

  try {
    let index = 0;
    await runPoolOverAsyncIterable(
      (async function* () {
        for (const item of pending) {
          if (options.shouldCancel?.()) return;
          yield item;
        }
      })(),
      SEPARATE_CONCURRENCY,
      (item) => separateOne(item, index++),
      { shouldAbort: options.shouldCancel },
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  result.cancelled = options.shouldCancel?.() ?? false;
  return result;
};
