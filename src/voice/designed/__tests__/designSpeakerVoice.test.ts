/**
 * A speaker with no separated take is skipped before any service is asked:
 * what counts as separated comes from the store, not from a manifest per take.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import type { VoiceTake } from '../../../games/contract/voice';

// The game registry (test setup) already evaluated the voice modules; start
// from an empty registry so the mocks below are what the module under test links to.
jest.resetModules();

const MOD_ID = 7;
let takes: VoiceTake[] = [];

const registry = await import('../../../games/registry');
jest.unstable_mockModule('../../../games/registry', () => ({
  ...registry,
  gamePlugin: () => ({ voice: { designedVoices: {}, listTakes: async () => takes } }),
}));
const modImport = await import('../../../modImport');
jest.unstable_mockModule('../../../modImport', () => ({
  ...modImport,
  loadImportedMod: async () => ({ id: MOD_ID, game: 'stand-in', srcLang: 'en' }),
}));
const resolvePaths = await import('../../../import/mod/resolvePaths');
jest.unstable_mockModule('../../../import/mod/resolvePaths', () => ({
  ...resolvePaths,
  loadModImportPaths: async () => ({ extractDir: '/mod', pluginPath: '/mod/Mod.esp' }),
}));

// Imported after the mocks, and from the same registry as the module under test.
const { fakeVoiceStemsDb, useTempModStorage } = await import('../../../testing/voiceStems');
const { voiceStemsRoot } = await import('../../../modStorage');
const { MANIFEST_FILE } = await import('../../stems/manifest');
const { designSpeakerVoice, MIN_SEPARATED_TAKES } = await import('../designSpeakerVoice');

useTempModStorage({ beforeAll, afterAll });
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(voiceStemsRoot(), { recursive: true, force: true });
});

const sha = (n: number): string => 'aa' + n.toString(16).padStart(38, '0');
const relPath = (n: number): string => `Sound/Voice/Mod.esp/Speaker/0000000${n}_1.fuz`;

const take = (n: number): VoiceTake => ({
  entry: {
    relPath: relPath(n),
    absolutePath: `/mod/${relPath(n)}`,
    fileName: `0000000${n}_1`,
    lineKey: `0000000${n}`,
    variant: 1,
    ext: 'fuz',
  },
  speakerKey: 'Speaker',
  destRelPath: relPath(n),
  source: 'Hello there.',
  translation: 'Привіт.',
});

describe('designSpeakerVoice', () => {
  it('skips a speaker whose takes are not separated, a lost separation included', async () => {
    const { db, rows, rowKey } = fakeVoiceStemsDb((sql) =>
      /FROM voice_source_file_hashes/.test(sql)
        ? {
            rows: [1, 2].map((n) => ({
              mod_id: MOD_ID,
              rel_path: relPath(n).toLowerCase(),
              file_size: 1,
              sha1: sha(n),
              mtime_ms: 1,
            })),
          }
        : null,
    );
    // The first take has a row and no files; the second was never separated.
    rows.add(rowKey(sha(1)));
    takes = [take(1), take(2)];
    const readSync = jest.spyOn(fs, 'readFileSync');
    const progress: Array<[number, number]> = [];

    const result = await designSpeakerVoice(db, {
      modId: MOD_ID,
      tgtLang: 'uk',
      speakerKey: 'Speaker',
      instruct: 'A calm low voice.',
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(result).toMatchObject({
      skipped: 'not-separated',
      separatedTakes: 0,
      needed: MIN_SEPARATED_TAKES,
    });
    expect(progress.at(-1)?.[0]).toBe(progress.at(-1)?.[1]);
    expect(readSync.mock.calls.filter(([file]) => String(file).includes(MANIFEST_FILE))).toEqual(
      [],
    );
  });
});
