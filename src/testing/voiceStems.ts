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
import type { Tx } from '../db';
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

/**
 * A separation of the file with this SHA-1, with an empty stand-in track: for
 * tests that ask whether a file is separated and never listen to it.
 */
export const seedVoiceStemsOfSha1Sync = (sha1: string): string => {
  const dir = voiceStemsDir(sha1, VOICE_STEMS_VERSION);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.flac'), '');
  writeManifest(dir, sha1, false, []);
  return dir;
};

const stemsRowKey = (sha1: string, version: string = VOICE_STEMS_VERSION): string =>
  `${sha1}|${version}`;

/**
 * A stand-in database that holds `voice_source_stems` and nothing else: the
 * two statements of `stemStore`, answered from memory. `other` answers any
 * other query a test's code sends.
 */
export const fakeVoiceStemsDb = (
  other: (sql: string, params: unknown[]) => { rows: unknown[] } | null = () => null,
): { db: Tx; rows: Set<string>; lookups: unknown[][]; rowKey: typeof stemsRowKey } => {
  const rows = new Set<string>();
  const lookups: unknown[][] = [];
  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> => {
    if (/INSERT INTO voice_source_stems/.test(sql)) {
      rows.add(stemsRowKey(String(params[0]), String(params[1])));
      return { rows: [] };
    }
    if (/FROM voice_source_stems/.test(sql)) {
      lookups.push(params);
      const [version, sha1s] = params as [string, string[]];
      return {
        rows: sha1s
          .filter((sha1) => rows.has(stemsRowKey(sha1, version)))
          .map((sha1) => ({
            source_sha1: sha1,
            speaker_count: 1,
            main_uncertain: false,
            other_speaks: false,
            no_speaker: false,
          })),
      };
    }
    const answer = other(sql, params);
    if (!answer) throw new Error(`Unexpected query: ${sql}`);
    return answer;
  };
  return { db: { query } as unknown as Tx, rows, lookups, rowKey: stemsRowKey };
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
