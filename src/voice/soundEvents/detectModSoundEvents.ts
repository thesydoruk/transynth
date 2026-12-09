/**
 * Listen to a mod's original takes (or one speaker's) for laughs, coughs,
 * sighs, screams and shouts, and store what was heard per take.
 *
 * Each take goes to audio-intel once per model: its separated voice when the
 * file has been separated (no effects or other voices to mistake for the
 * speaker), else the file as it is. Results are saved chunk by chunk, so a
 * stopped or killed run is resumed by running it again. Nothing here changes
 * a translation, a tag or a take: the events are only shown in the editor.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listenForSounds } from '../../audioIntel/soundEvents';
import type { Tx } from '../../db';
import { gamePlugin } from '../../games/registry';
import { loadModImportPaths } from '../../import/mod/resolvePaths';
import { loadImportedMod } from '../../modImport';
import { mapWithConcurrency } from '../../utils/concurrency';
import { decodeAudioToReferenceWav } from '../ffmpegAudio';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import { voiceTranslationMapKey } from '../loadVoiceTranslations';
import { sourceSha1Of } from '../stems/cleanVoice';
import { readVoiceStems } from '../stems/manifest';
import { decodeOriginalForSeparation } from '../stems/separateVoiceFile';
import { voiceSynthesisStateKey } from '../voiceSynthesisState';
import {
  loadAnalyzedSoundTakes,
  saveClipSoundEvents,
  type ClipSoundEventsRow,
} from './soundEventStore';
import { SOUND_EVENT_MIN_SCORE, soundEventsOfSegments } from './soundKinds';

export type DetectSoundEventsOptions = {
  /** Only this speaker's takes (any case). */
  speakerKey?: string;
  /** Takes in flight at once. */
  workers?: number;
  /** Listen to every take again instead of only the new ones. */
  force?: boolean;
  onProgress?: (done: number, total: number) => void;
  shouldCancel?: () => boolean;
  log?: (message: string) => void;
  /** Takes per saved chunk: what a killed run can lose at most. */
  chunkSize?: number;
  /** The service call; tests replace it. */
  listen?: (wavPath: string) => Promise<unknown[]>;
};

export type DetectSoundEventsResult = {
  modId: number;
  takes: number;
  listened: number;
  failed: number;
  /** Takes with at least one sound. */
  withSounds: number;
  /** Takes with a sound their text and actor note do not mention. */
  unremarked: number;
  /** Takes sent as the file itself, having no separated voice. */
  fromOriginal: number;
  skipped: boolean;
  reason?: string;
  cancelled?: boolean;
};

const DEFAULT_WORKERS = 4;
const DEFAULT_CHUNK_SIZE = 200;

type Take = { entry: VoiceFileEntry; speakerKey: string; remarks: (string | null)[] };

/** Decode what the service should hear: the clean voice, else the original. */
const decodeForListening = async (
  entry: VoiceFileEntry,
  workDir: string,
): Promise<{ wav: string; source: 'voice' | 'original' }> => {
  fs.mkdirSync(workDir, { recursive: true });
  const wav = path.join(workDir, 'take.wav');
  const stems = readVoiceStems(await sourceSha1Of(entry.absolutePath));
  if (stems) {
    await decodeAudioToReferenceWav(stems.mainPath, wav);
    return { wav, source: 'voice' };
  }
  await decodeAudioToReferenceWav(await decodeOriginalForSeparation(entry, workDir), wav);
  return { wav, source: 'original' };
};

export const detectModSoundEvents = async (
  db: Tx,
  modId: number,
  options: DetectSoundEventsOptions = {},
): Promise<DetectSoundEventsResult> => {
  const result: DetectSoundEventsResult = {
    modId,
    takes: 0,
    listened: 0,
    failed: 0,
    withSounds: 0,
    unremarked: 0,
    fromOriginal: 0,
    skipped: false,
  };
  const listen =
    options.listen ?? ((wav: string) => listenForSounds(wav, { minScore: SOUND_EVENT_MIN_SCORE }));
  let paths;
  try {
    paths = await loadModImportPaths(db, { modId });
  } catch (err) {
    return { ...result, skipped: true, reason: err instanceof Error ? err.message : String(err) };
  }
  const mod = await loadImportedMod(db, modId);
  const voice = gamePlugin(mod.game).voice;
  if (!voice) return { ...result, skipped: true, reason: 'the game has no voice support' };
  const catalog = await voice.loadLineCatalog(db, {
    modId,
    pluginPath: paths.pluginPath,
    srcLang: mod.srcLang,
    targetLang: paths.targetLang,
  });
  if (!catalog.ok) return { ...result, skipped: true, reason: catalog.message };
  const directions = voice.loadLineDirections?.(paths.pluginPath);

  const only = options.speakerKey?.trim().toLowerCase();
  const takes = new Map<string, Take>();
  for (const entry of catalog.voiceFiles) {
    const speakerKey = catalog.speakerKeyOf(entry);
    if (only && speakerKey.toLowerCase() !== only) continue;
    const key = voiceSynthesisStateKey(
      speakerKey,
      entry.lineKey,
      entry.variant,
      entry.originPlugin,
    );
    if (takes.has(key)) continue;
    const lineKey = voiceTranslationMapKey(entry.lineKey, entry.variant, entry.originPlugin);
    const remarks = [
      catalog.sources.get(lineKey)?.source ?? null,
      directions?.get(lineKey)?.actorNote ?? null,
    ];
    takes.set(key, { entry, speakerKey, remarks });
  }
  result.takes = takes.size;

  const done = options.force ? new Set<string>() : await loadAnalyzedSoundTakes(db, modId);
  const pending = [...takes].filter(([key]) => !done.has(key));
  const earlier = takes.size - pending.length;
  options.onProgress?.(earlier, takes.size);
  const stopped = (): boolean => options.shouldCancel?.() ?? false;
  const chunkSize = Math.max(1, options.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-sounds-'));
  let handled = 0;
  try {
    for (let start = 0; start < pending.length && !stopped(); start += chunkSize) {
      const rows: ClipSoundEventsRow[] = [];
      await mapWithConcurrency(
        pending.slice(start, start + chunkSize),
        Math.max(1, options.workers ?? DEFAULT_WORKERS),
        async ([, take], i) => {
          const workDir = path.join(tempRoot, String(start + i));
          try {
            const { wav, source } = await decodeForListening(take.entry, workDir);
            const events = soundEventsOfSegments(await listen(wav), take.remarks);
            rows.push({
              speakerKey: take.speakerKey,
              lineKey: take.entry.lineKey,
              variant: take.entry.variant,
              originPlugin: take.entry.originPlugin,
              events,
              source,
            });
            result.listened += 1;
            if (source === 'original') result.fromOriginal += 1;
            if (events.length > 0) result.withSounds += 1;
            if (events.some((event) => !event.remarked)) result.unremarked += 1;
          } catch (err) {
            result.failed += 1;
            if (result.failed <= 5) {
              options.log?.(
                `take ${take.entry.lineKey}/${take.entry.variant} failed: ${String(err)}`,
              );
            }
          } finally {
            fs.rmSync(workDir, { recursive: true, force: true });
          }
          handled += 1;
          options.onProgress?.(earlier + handled, takes.size);
        },
        { shouldAbort: stopped },
      );
      if (rows.length > 0) await saveClipSoundEvents(db, modId, rows);
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  if (stopped()) return { ...result, cancelled: true };
  return result;
};
