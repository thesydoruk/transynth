/**
 * Match a speaker's effect to the speaker's own original takes.
 *
 * The originals carry the game's treatment (a robot's band and resonance, a
 * radio set, a helmet); the lines converted into the speaker's designed voice
 * by Seed-VC carry none of it, but say the same words with the same timing.
 * voice-fx (`/v1/match-effect`) searches the chain that brings the second to
 * the first; that chain is kept with the speaker and, unless told otherwise,
 * becomes the speaker's effect, put over every Fish Speech take after it.
 *
 * The method was rated by ear on four Fallout 4 speakers (2026-12-04): fitted
 * on 4 lines it held on lines it had not seen, and the price on every effect
 * kept 3–4 effects per speaker without adding what the originals do not have.
 * So the speaker's lines have to be converted first: the fit takes pairs of an
 * original and its converted clip, the longest ones.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Tx } from '../../db';
import { gamePlugin } from '../../games/registry';
import { loadModImportPaths } from '../../import/mod/resolvePaths';
import { loadImportedMod } from '../../modImport';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import { prepareReferenceAudio } from '../prepareReferenceAudio';
import { canSynthesizeVoiceLine } from '../prepareVoiceTtsText';
import { resolveVoiceSourceFileHashes, voiceSourceHashMapKey } from '../voiceSourceFileHashes';
import { designedVoiceOf, loadDesignedVoices } from './activeDesignedVoices';
import { findConvertedClips } from './convertedClips';
import { saveMatchedEffect, type MatchedEffect } from './designStore';
import {
  matchVoiceFx,
  type MatchEffectOptions,
  type MatchEffectProgress,
  type MatchEffectResult,
} from './matchEffectClient';

/** Pairs sent to the fit; the service takes 8 at most, and the time grows with the audio. */
export const MATCH_PAIRS = 6;
/** Clip lengths a pair may have: shorter says too little, the service refuses over 60 s. */
const MIN_SEC = 1.5;
const MAX_SEC = 20;

export type MatchCandidate = { sourceSha1: string; durationSec: number | null };

/** The longest distinct lines inside the length window, longest first. */
export const pickMatchPairs = <T extends MatchCandidate>(
  candidates: readonly T[],
  count = MATCH_PAIRS,
): T[] => {
  const seen = new Set<string>();
  return [...candidates]
    .filter((c) => c.durationSec != null && c.durationSec >= MIN_SEC && c.durationSec <= MAX_SEC)
    .sort((a, b) => b.durationSec! - a.durationSec!)
    .filter((c) => !seen.has(c.sourceSha1) && seen.add(c.sourceSha1))
    .slice(0, count);
};

export type MatchSpeakerEffectResult = {
  speakerKey: string;
  matched: MatchedEffect;
  /** Whether the chain is now the speaker's effect. */
  switchedOn: boolean;
};

export const matchSpeakerEffect = async (
  db: Tx,
  modId: number,
  input: {
    speakerKey: string;
    tgtLang: string;
    options?: MatchEffectOptions;
    /** Make the chain the speaker's effect (default); false keeps it to listen to first. */
    switchOn?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: MatchEffectProgress) => void;
    /** For tests. */
    match?: typeof matchVoiceFx;
  },
): Promise<MatchSpeakerEffectResult> => {
  const mod = await loadImportedMod(db, modId);
  const voice = gamePlugin(mod.game).voice;
  if (!voice?.designedVoices) throw new Error('This game has no designed voices');
  const voices = await loadDesignedVoices(db, mod.game);
  const assigned = designedVoiceOf(voices, input.speakerKey);
  if (!assigned) throw new Error(`${input.speakerKey} has no designed voice`);
  const design = assigned.design;

  const paths = await loadModImportPaths(db, { modId });
  const takes = (
    await voice.listTakes(db, {
      modId,
      extractDir: paths.extractDir,
      pluginPath: paths.pluginPath,
      srcLang: mod.srcLang,
      targetLang: input.tgtLang.trim().toLowerCase(),
      speakerKey: input.speakerKey,
    })
  ).filter((take) => canSynthesizeVoiceLine(take.source, take.translation));
  const hashes = await resolveVoiceSourceFileHashes(
    db,
    takes.map((take) => ({ modId, relPath: take.entry.relPath, absPath: take.entry.absolutePath })),
    { trustStored: true },
  );
  const entryBySha1 = new Map<string, VoiceFileEntry>();
  for (const take of takes) {
    const sha1 = hashes.get(voiceSourceHashMapKey(modId, take.entry.relPath));
    if (sha1 && !entryBySha1.has(sha1)) entryBySha1.set(sha1, take.entry);
  }
  const clips = await findConvertedClips(db, {
    game: voices.game,
    designId: design.id,
    vcVersion: voices.vcVersion,
    sourceSha1s: [...entryBySha1.keys()],
  });
  const pairs = pickMatchPairs([...clips.values()]);
  if (pairs.length < 2) {
    throw new Error(
      `${input.speakerKey}: ${pairs.length} of the lines are converted into the voice ` +
        `(${MIN_SEC}–${MAX_SEC} s); convert the speaker's lines first`,
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-match-'));
  let result: MatchEffectResult;
  try {
    const originals = await Promise.all(
      pairs.map(async (pair, index) => ({
        audio: await fs.promises.readFile(
          await prepareReferenceAudio(entryBySha1.get(pair.sourceSha1)!, tempDir),
        ),
        name: `original-${index}.wav`,
      })),
    );
    const synthesized = await Promise.all(
      pairs.map(async (pair, index) => ({
        audio: await fs.promises.readFile(pair.absPath),
        name: `voice-${index}.flac`,
      })),
    );
    result = await (input.match ?? matchVoiceFx)({
      originals,
      synthesized,
      options: input.options,
      signal: input.signal,
      onProgress: input.onProgress,
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const matched: MatchedEffect = {
    chain: result.chain,
    designId: design.id,
    distanceBefore: result.distanceBefore,
    distanceAfter: result.distanceAfter,
    blocks: result.blocks,
    model: result.model,
    fitter: result.fitter,
    options: result.options,
    sources: pairs.map((pair) => pair.sourceSha1),
    seconds: result.seconds,
    matchedAt: new Date().toISOString(),
  };
  const switchedOn = input.switchOn !== false;
  if (!(await saveMatchedEffect(db, mod.game, input.speakerKey, matched, switchedOn))) {
    throw new Error(`${input.speakerKey} lost its designed voice during the match`);
  }
  return { speakerKey: input.speakerKey, matched, switchedOn };
};
