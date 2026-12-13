/**
 * A mod-wide separation over a stand-in game: what it reports before and while
 * it looks up the stored separations, and which files it sends.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import type { VoiceTake } from '../../../games/contract/voice';
import type { SeparateVoiceFileInput } from '../separateVoiceFile';

// The game registry (test setup) already evaluated the voice modules; start
// from an empty registry so the mocks below are what the module under test links to.
jest.resetModules();

const MOD_ID = 7;
let takes: VoiceTake[] = [];

const registry = await import('../../../games/registry');
jest.unstable_mockModule('../../../games/registry', () => ({
  ...registry,
  gamePlugin: () => ({ voice: { listTakes: async () => takes } }),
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
const { fakeVoiceStemsDb, seedVoiceStemsOfSha1Sync, useTempModStorage } =
  await import('../../../testing/voiceStems');
const { voiceStemsRoot } = await import('../../../modStorage');
const { MANIFEST_FILE, VOICE_STEMS_VERSION } = await import('../manifest');
const { separateModVoices } = await import('../separateModVoices');

useTempModStorage({ beforeAll, afterAll });
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(voiceStemsRoot(), { recursive: true, force: true });
});

const sha = (shard: string, n: number): string => shard + n.toString(16).padStart(38, '0');
const relPath = (n: number): string => `Sound/Voice/Mod.esp/Speaker/0000000${n}_1.fuz`;

const take = (n: number, source = 'Hello there.'): VoiceTake => ({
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
  source,
  translation: 'Привіт.',
});

/** The mod's files and their stored hashes; `voice_source_stems` starts empty. */
const modDb = (sha1s: string[]) =>
  fakeVoiceStemsDb((sql) =>
    /FROM voice_source_file_hashes/.test(sql)
      ? {
          rows: sha1s.map((sha1, i) => ({
            mod_id: MOD_ID,
            rel_path: relPath(i + 1).toLowerCase(),
            file_size: 1,
            sha1,
            mtime_ms: 1,
          })),
        }
      : null,
  );

const separated = (input: SeparateVoiceFileInput) => ({
  version: VOICE_STEMS_VERSION,
  sourceSha1: input.sourceSha1,
  durationSec: 1,
  mainSpeaker: 'SPEAKER_00',
  mainFile: 'main.flac',
  speakers: [{ id: 'SPEAKER_00', file: 'main.flac', speechSec: 1, text: input.lineText }],
  backgroundFile: null,
  speechFile: null,
  segments: [],
  flags: { mainUncertain: false, otherSpeaks: false, noSpeaker: false },
});

describe('separateModVoices', () => {
  it('shows the total first and sends only the files without a separation', async () => {
    const [done, lost, orphan, fresh] = [sha('aa', 1), sha('aa', 2), sha('bb', 3), sha('cc', 4)];
    const { db, rows, rowKey } = modDb([done, lost, orphan, fresh]);
    seedVoiceStemsOfSha1Sync(done);
    rows.add(rowKey(done));
    rows.add(rowKey(lost)); // a row whose files are gone
    seedVoiceStemsOfSha1Sync(orphan); // files whose row was never written
    // A fifth take with nothing to say is not a file to separate.
    takes = [take(1), take(2), take(3), take(4), take(5, '')];
    const progress: Array<[number, number]> = [];
    const sent: string[] = [];
    const readSync = jest.spyOn(fs, 'readFileSync');

    const result = await separateModVoices(
      db,
      MOD_ID,
      { tgtLang: 'uk', onProgress: (d, total) => progress.push([d, total]) },
      async (input) => {
        sent.push(input.sourceSha1);
        return separated(input);
      },
    );

    expect(progress[0]).toEqual([0, 4]);
    expect(progress.at(-1)).toEqual([4, 4]);
    expect(sent.sort()).toEqual([lost, fresh].sort());
    expect(result).toMatchObject({
      files: 4,
      alreadySeparated: 2,
      separated: 2,
      failed: 0,
      cancelled: false,
    });
    expect([...rows].sort()).toEqual([done, lost, orphan, fresh].map((s) => rowKey(s)).sort());
    expect(readSync.mock.calls.filter(([file]) => String(file).includes(MANIFEST_FILE))).toEqual(
      [],
    );
  });

  it('finishes with nothing sent when every file is separated', async () => {
    const sha1s = [sha('aa', 1), sha('ab', 2)];
    const { db, rows, rowKey } = modDb(sha1s);
    for (const sha1 of sha1s) {
      seedVoiceStemsOfSha1Sync(sha1);
      rows.add(rowKey(sha1));
    }
    takes = [take(1), take(2)];
    const progress: Array<[number, number]> = [];
    const separate = jest.fn(async (input: SeparateVoiceFileInput) => separated(input));

    const result = await separateModVoices(
      db,
      MOD_ID,
      { tgtLang: 'uk', onProgress: (d, total) => progress.push([d, total]) },
      separate,
    );

    expect(progress[0]).toEqual([0, 2]);
    expect(progress.at(-1)).toEqual([2, 2]);
    expect(separate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ files: 2, alreadySeparated: 2, separated: 0 });
  });

  it('stops during the lookup when cancelled, and sends nothing', async () => {
    const sha1s = [sha('aa', 1), sha('ab', 2)];
    const { db } = modDb(sha1s);
    takes = [take(1), take(2)];
    let cancel = false;
    const separate = jest.fn(async (input: SeparateVoiceFileInput) => separated(input));

    const result = await separateModVoices(
      db,
      MOD_ID,
      {
        tgtLang: 'uk',
        shouldCancel: () => cancel,
        // The first report carries the total; the job is stopped right after it.
        onProgress: () => {
          cancel = true;
        },
      },
      separate,
    );

    expect(result).toMatchObject({ files: 2, cancelled: true, separated: 0 });
    expect(separate).not.toHaveBeenCalled();
  });
});
