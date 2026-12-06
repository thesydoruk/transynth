/**
 * Separations for tests: every path that listens to an original take needs its
 * clean voice (`voice/stems/cleanVoice`), and a test has no audio-intel.
 *
 * `useTempModStorage` points mod storage at a temporary folder for the suite;
 * `seedVoiceStems` stands in for a separation, with the take's own audio as the
 * main speaker's track and, when given, a bed under it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { voiceStemsDir } from '../modStorage';
import { PATHS } from '../paths';
import type { VoiceFileEntry } from '../voice/discoverVoiceFiles';
import { sourceSha1Of } from '../voice/stems/cleanVoice';
import {
  VOICE_STEMS_VERSION,
  writeVoiceStemsManifest,
  type VoiceStemSegment,
} from '../voice/stems/manifest';
import { decodeOriginalForSeparation } from '../voice/stems/separateVoiceFile';
import { encodeFlac } from '../voice/stems/stemAudio';

type Hooks = {
  beforeAll: (fn: () => void) => void;
  afterAll: (fn: () => void) => void;
};

/** Mod storage in a temporary folder for the suite; returns a getter for it. */
export const useTempModStorage = (hooks: Hooks): (() => string) => {
  let dir = '';
  let saved = '';
  hooks.beforeAll(() => {
    saved = PATHS.modUploads;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mod-storage-'));
    (PATHS as { modUploads: string }).modUploads = dir;
  });
  hooks.afterAll(() => {
    (PATHS as { modUploads: string }).modUploads = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return () => dir;
};

const writeManifest = (
  dir: string,
  sha1: string,
  background: boolean,
  segments: VoiceStemSegment[],
) =>
  writeVoiceStemsManifest(dir, {
    version: VOICE_STEMS_VERSION,
    sourceSha1: sha1,
    durationSec: null,
    mainSpeaker: 'SPEAKER_00',
    mainFile: 'main.flac',
    speakers: [{ id: 'SPEAKER_00', file: 'main.flac', speechSec: 0, text: '' }],
    backgroundFile: background ? 'background.flac' : null,
    speechFile: null,
    segments: segments.map((segment) => ({ ...segment, speaker: 'SPEAKER_00' })),
    flags: { mainUncertain: false, otherSpeaks: false, noSpeaker: false },
  });

/**
 * A WAV take separated into itself, without ffmpeg: the WAV bytes stand as the
 * main track (ffmpeg reads them by their content, whatever the name says).
 */
export const seedWavVoiceStemsSync = (absolutePath: string): void => {
  const bytes = fs.readFileSync(absolutePath);
  const sha1 = crypto.createHash('sha1').update(bytes).digest('hex');
  const dir = voiceStemsDir(sha1, VOICE_STEMS_VERSION);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.flac'), bytes);
  writeManifest(dir, sha1, false, []);
};

export const seedVoiceStems = async (
  entry: Pick<VoiceFileEntry, 'absolutePath' | 'ext'>,
  options: { background?: string; segments?: VoiceStemSegment[] } = {},
): Promise<string> => {
  const sha1 = await sourceSha1Of(entry.absolutePath);
  const dir = voiceStemsDir(sha1, VOICE_STEMS_VERSION);
  fs.mkdirSync(dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-stems-'));
  try {
    await encodeFlac(await decodeOriginalForSeparation(entry, work), path.join(dir, 'main.flac'));
    if (options.background) await encodeFlac(options.background, path.join(dir, 'background.flac'));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  writeManifest(dir, sha1, !!options.background, options.segments ?? []);
  return dir;
};
