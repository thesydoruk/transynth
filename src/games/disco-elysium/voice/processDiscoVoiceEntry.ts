/**
 * Synthesize one Disco Final Cut line to localized `.wav` (no FUZ / FaceFX).
 */
import { DISCO_VOICE_MARKUP } from './markup';
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../../../db';
import { log } from '../../../logger';
import { toDiskPath, writeIfChanged } from '../../../modImport';
import { isDependencyUnavailableError } from '../../../pipeline/errors';
import { synthesizeWav, type TtsSynthesisParams } from '../../../tts/ttsClient';
import type { GameId } from '../../../types';
import { ensureDir } from '../../../utils/file';
import type { VoiceFileEntry } from '../../../voice/discoverVoiceFiles';
import type { VoiceSourceRow, VoiceTranslationRow } from '../../../voice/loadVoiceTranslations';
import {
  pickVoiceTtsReference,
  type SpeakerRefCacheEntry,
} from '../../../voice/pickVoiceTtsReference';
import { prepareReferenceAudio } from '../../../voice/prepareReferenceAudio';
import {
  spokenSourceText,
  stripVoiceNonSpeechBlocks,
  type PrepareVoiceTtsTextResult,
} from '../../../voice/prepareVoiceTtsText';
import {
  lookupVoiceSynthesisVersion,
  voiceSynthesisStateKey,
} from '../../../voice/voiceSynthesisState';
import { voiceTtsPayloadVersionFromPrepared } from '../../../voice/voiceTtsPayloadVersion';
import {
  lookupVoiceResynthStamp,
  settleVoiceResynthTake,
  voiceLineSynthesisParams,
  voiceTakeNeedsWork,
  type VoiceResynthContext,
} from '../../../voice/voiceResynth';
import { resolveTtsLanguage, type TtsReferenceMode } from '../../../voice/voiceToolPaths';
import { recordVoiceTake, voiceTakeSource } from '../../../voice/referenceVoiceTakeHooks';
import { discoVoiceSpeakerKey } from './discoverDiscoVoiceFiles';
import { outputLocalizedWavRelPath } from './voicePaths';

export type ProcessDiscoVoiceEntryOptions = {
  db: Tx;
  modId: number;
  extractDir: string;
  localizeDir: string;
  tempRoot: string;
  game: GameId;
  ttsBaseUrl: string;
  referenceMode: TtsReferenceMode;
  synthesis: TtsSynthesisParams;
  tgtLang: string;
  force: boolean;
  /** Set for a `low-similarity` job: its picks, retry policy and replacement rule. */
  resynth?: VoiceResynthContext;
  voiceSources: Map<string, VoiceSourceRow>;
  speakerRefCache: Map<string, SpeakerRefCacheEntry>;
  getSiblingEntries: (speakerKey: string, current: VoiceFileEntry) => VoiceFileEntry[];
  storedVersions: Map<string, string>;
  signal?: AbortSignal;
  /** When false, write the WAV but do not stamp voice_synthesis_state (preview). */
  persistState?: boolean;
};

export type ProcessDiscoVoiceEntryResult =
  | { kind: 'written'; relPath: string; voiceSimilarity: number | null }
  /** A re-synthesis that did not beat the stored take; `voiceSimilarity` is the stored score. */
  | { kind: 'kept'; relPath: string; reason: string; voiceSimilarity: number | null }
  | { kind: 'skipped'; relPath: string }
  | { kind: 'warning'; message: string };

export const processDiscoVoiceEntry = async (
  entry: VoiceFileEntry,
  row: VoiceTranslationRow,
  prepared: Extract<PrepareVoiceTtsTextResult, { action: 'synthesize' }>,
  options: ProcessDiscoVoiceEntryOptions,
): Promise<ProcessDiscoVoiceEntryResult> => {
  const {
    db,
    modId,
    extractDir,
    localizeDir,
    tempRoot,
    ttsBaseUrl,
    referenceMode,
    synthesis,
    tgtLang,
    force,
    resynth,
    voiceSources,
    speakerRefCache,
    getSiblingEntries,
    storedVersions,
    signal,
    persistState = true,
  } = options;

  const wavRel = outputLocalizedWavRelPath(entry);
  const wavDest = toDiskPath(localizeDir, wavRel);
  let workDir: string | undefined;

  try {
    const speakerKey = discoVoiceSpeakerKey(entry);
    const versionKey = voiceSynthesisStateKey(speakerKey, entry.lineKey, entry.variant);
    const payloadVersion = voiceTtsPayloadVersionFromPrepared(prepared, tgtLang);
    const due = voiceTakeNeedsWork({
      force,
      resynth,
      speakerKey,
      lineKey: entry.lineKey,
      variant: entry.variant,
      storedVersion: lookupVoiceSynthesisVersion(
        storedVersions,
        speakerKey,
        entry.lineKey,
        entry.variant,
      ),
      payloadVersion,
      fileExists: fs.existsSync(wavDest),
    });
    if (!due) return { kind: 'skipped', relPath: wavRel };

    workDir = path.join(tempRoot, `${speakerKey}_${entry.lineKey}_${entry.variant}`);
    ensureDir(workDir);

    const lineEnglishWav = await prepareReferenceAudio(entry, workDir);
    const picked = await pickVoiceTtsReference({
      db,
      modId,
      packageDir: extractDir,
      pluginRelPath: 'disco.po',
      speakerKey,
      entry,
      lineEnglishWav,
      lineSource: row.source,
      referenceMode,
      voiceSources,
      getSiblingEntries: (key) => getSiblingEntries(key, entry),
      speakerRefCache,
      markup: DISCO_VOICE_MARKUP,
    });
    // First clip speaker_text is the same spoken EN span as prepared.speakerText.
    const tts = await synthesizeWav(
      prepared.text,
      picked.clips.map((clip, index) => {
        const spokenEn =
          index === 0
            ? (prepared.speakerText ?? clip.speakerText ?? row.source)
            : (clip.speakerText ?? row.source);
        return {
          wavPath: clip.wavPath,
          speakerText: stripVoiceNonSpeechBlocks(spokenEn, DISCO_VOICE_MARKUP) || undefined,
        };
      }),
      {
        baseUrl: ttsBaseUrl,
        language: resolveTtsLanguage(tgtLang),
        sourceText: spokenSourceText(row.source, DISCO_VOICE_MARKUP),
        synthesis: await voiceLineSynthesisParams(db, synthesis, resynth),
        signal,
      },
    );

    const reference = { ...voiceTakeSource(entry, row), takePath: wavDest };

    if (resynth && persistState) {
      const take = {
        modId,
        lineKey: entry.lineKey,
        variant: entry.variant,
        targetLang: tgtLang,
        speakerKey,
      };
      const settled = await settleVoiceResynthTake(
        db,
        resynth,
        take,
        { payloadVersion, newSimilarity: tts.voiceSimilarity },
        () => {
          ensureDir(path.dirname(wavDest));
          fs.writeFileSync(wavDest, tts.wav);
        },
        reference,
      );
      if (settled.kind === 'kept') {
        log.info(`Disco voice ${wavRel} kept (${settled.reason})`);
        return {
          kind: 'kept',
          relPath: wavRel,
          reason: settled.reason,
          voiceSimilarity:
            lookupVoiceResynthStamp(resynth, speakerKey, entry.lineKey, entry.variant)
              ?.voiceSimilarity ?? null,
        };
      }
      storedVersions.set(versionKey, payloadVersion);
      log.info(`Disco voice ${wavRel}`);
      return { kind: 'written', relPath: wavRel, voiceSimilarity: tts.voiceSimilarity };
    }

    const persist = async (): Promise<void> => {
      if (!persistState) return;
      await recordVoiceTake(db, reference, {
        modId,
        lineKey: entry.lineKey,
        variant: entry.variant,
        speakerKey,
        targetLang: tgtLang,
        ttsTextVersion: payloadVersion,
        voiceSimilarity: tts.voiceSimilarity,
      });
      storedVersions.set(versionKey, payloadVersion);
    };

    const baselinePath = fs.existsSync(wavDest) ? wavDest : null;
    if (!force && writeIfChanged(wavDest, tts.wav, baselinePath)) {
      await persist();
      log.info(`Disco voice ${wavRel}`);
      return { kind: 'written', relPath: wavRel, voiceSimilarity: tts.voiceSimilarity };
    }
    if (force) {
      ensureDir(path.dirname(wavDest));
      fs.writeFileSync(wavDest, tts.wav);
      await persist();
      log.info(`Disco voice ${wavRel}`);
      return { kind: 'written', relPath: wavRel, voiceSimilarity: tts.voiceSimilarity };
    }
    return { kind: 'skipped', relPath: wavRel };
  } catch (err) {
    if (signal?.aborted) return { kind: 'skipped', relPath: wavRel };
    if (isDependencyUnavailableError(err)) throw err;
    const message = `${entry.relPath}: ${err instanceof Error ? err.message : String(err)}`;
    log.warn(`Disco voice synthesis failed ${message}`);
    return { kind: 'warning', message };
  } finally {
    if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
  }
};
