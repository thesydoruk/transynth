/**
 * Convert a mod's original takes into the designed voices of their speakers.
 *
 * Every take that has words to say and whose speaker has a voice goes through
 * Seed-VC once; the clip is kept (`convertedClips`) and is what synthesis
 * clones from in a game on designed voices. A clip already stored is not made
 * again, so a stopped or killed run is resumed by running it again, and a
 * line shared by several mods is converted for the first of them only.
 *
 * Requests go out in parallel: the service gathers what waits into one batch.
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
import { prepareReferenceAudio } from '../prepareReferenceAudio';
import { isVoiceNotSeparatedError } from '../stems/cleanVoice';
import { canSynthesizeVoiceLine } from '../prepareVoiceTtsText';
import { resolveVoiceSourceFileHashes, voiceSourceHashMapKey } from '../voiceSourceFileHashes';
import { designedVoiceOf, loadDesignedVoices } from './activeDesignedVoices';
import { findConvertedClips, saveConvertedClip, VOICE_CONVERSION_DEFAULTS } from './convertedClips';
import type { VoiceDesign } from './designStore';
import { convertVoice } from './serviceClients';

/** Requests in flight; the service batches them, its pool caps what it is sent at once. */
const CONVERT_CONCURRENCY = 16;
const MAX_WARNINGS = 50;

export type ConvertModVoicesResult = {
  modId: number;
  /** Takes with words to say whose speaker has a voice. */
  takes: number;
  converted: number;
  /** Takes whose clip was already there. */
  alreadyConverted: number;
  failed: number;
  /** Takes whose original is not separated yet (`voice-separate` first). */
  notSeparated: number;
  /** Speakers that have no voice yet, and how many of the mod's takes are theirs. */
  speakersWithoutVoice: string[];
  takesWithoutVoice: number;
  cancelled: boolean;
  /** The first failures, for the log. */
  warnings: string[];
};

export type ConvertModVoicesOptions = {
  tgtLang: string;
  /** Only this speaker's takes. */
  speakerKey?: string;
  shouldCancel?: () => boolean;
  signal?: AbortSignal;
  /** `done` of `total` takes have a clip. */
  onProgress?: (done: number, total: number) => void;
};

type Pending = { entry: VoiceFileEntry; sourceSha1: string; design: VoiceDesign };

export const convertModVoices = async (
  db: Tx,
  modId: number,
  options: ConvertModVoicesOptions,
): Promise<ConvertModVoicesResult> => {
  const mod = await loadImportedMod(db, modId);
  const voice = gamePlugin(mod.game).voice;
  if (!voice?.designedVoices) throw new Error('This game has no designed voices');
  const paths = await loadModImportPaths(db, { modId });
  const voices = await loadDesignedVoices(db, mod.game);

  const takes = (
    await voice.listTakes(db, {
      modId,
      extractDir: paths.extractDir,
      pluginPath: paths.pluginPath,
      srcLang: mod.srcLang,
      targetLang: options.tgtLang.trim().toLowerCase(),
      speakerKey: options.speakerKey?.trim() || undefined,
    })
  ).filter((take) => canSynthesizeVoiceLine(take.source, take.translation));

  const result: ConvertModVoicesResult = {
    modId,
    takes: 0,
    converted: 0,
    alreadyConverted: 0,
    failed: 0,
    notSeparated: 0,
    speakersWithoutVoice: [],
    takesWithoutVoice: 0,
    cancelled: false,
    warnings: [],
  };
  const withoutVoice = new Set<string>();
  const withVoice = takes.filter((take) => {
    if (designedVoiceOf(voices, take.speakerKey)) return true;
    withoutVoice.add(take.speakerKey);
    result.takesWithoutVoice += 1;
    return false;
  });
  result.speakersWithoutVoice = [...withoutVoice].sort();

  const hashes = await resolveVoiceSourceFileHashes(
    db,
    withVoice.map((take) => ({
      modId,
      relPath: take.entry.relPath,
      absPath: take.entry.absolutePath,
    })),
    { trustStored: true },
  );
  // One clip per original file and voice, however many lines share the file.
  const wanted = new Map<string, Pending>();
  for (const take of withVoice) {
    const sourceSha1 = hashes.get(voiceSourceHashMapKey(modId, take.entry.relPath));
    const design = designedVoiceOf(voices, take.speakerKey)?.design;
    if (!sourceSha1 || !design) continue;
    wanted.set(`${design.id}:${sourceSha1}`, { entry: take.entry, sourceSha1, design });
  }
  result.takes = wanted.size;

  const byDesign = new Map<number, Pending[]>();
  for (const item of wanted.values()) {
    byDesign.set(item.design.id, [...(byDesign.get(item.design.id) ?? []), item]);
  }
  const pending: Pending[] = [];
  for (const [designId, items] of byDesign) {
    const stored = await findConvertedClips(db, {
      game: voices.game,
      designId,
      vcVersion: voices.vcVersion,
      sourceSha1s: items.map((item) => item.sourceSha1),
    });
    for (const item of items) {
      if (stored.has(item.sourceSha1)) result.alreadyConverted += 1;
      else pending.push(item);
    }
  }

  const report = (): void =>
    options.onProgress?.(
      result.alreadyConverted + result.converted + result.failed + result.notSeparated,
      result.takes,
    );
  report();
  if (pending.length === 0) return result;

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-convert-'));
  const samples = new Map<number, Promise<Buffer>>();
  const sampleOf = (design: VoiceDesign): Promise<Buffer> => {
    const loaded = samples.get(design.id) ?? fs.promises.readFile(design.absPath);
    samples.set(design.id, loaded);
    return loaded;
  };

  const convertOne = async (item: Pending, index: number): Promise<void> => {
    const workDir = path.join(tempRoot, String(index));
    try {
      await fs.promises.mkdir(workDir, { recursive: true });
      const sourceWav = await prepareReferenceAudio(item.entry, workDir);
      const converted = await convertVoice({
        source: await fs.promises.readFile(sourceWav),
        target: await sampleOf(item.design),
        steps: VOICE_CONVERSION_DEFAULTS.steps,
        signal: options.signal,
      });
      await saveConvertedClip(db, {
        game: voices.game,
        designId: item.design.id,
        vcVersion: voices.vcVersion,
        sourceSha1: item.sourceSha1,
        audio: converted.audio,
        durationSec: converted.durationSec,
      });
      result.converted += 1;
    } catch (err) {
      if (options.signal?.aborted) return;
      // The service is gone for longer than the job may wait: stop, a later run resumes.
      if (isDependencyUnavailableError(err)) throw err;
      if (isVoiceNotSeparatedError(err)) {
        result.notSeparated += 1;
        return;
      }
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
      CONVERT_CONCURRENCY,
      (item) => convertOne(item, index++),
      { shouldAbort: options.shouldCancel },
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  result.cancelled = options.shouldCancel?.() ?? false;
  return result;
};
