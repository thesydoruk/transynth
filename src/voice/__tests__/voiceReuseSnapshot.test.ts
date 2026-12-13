/**
 * The reuse snapshot of a mod over a stand-in game: which lines have their
 * localized take, read from folder listings and not from a disk call per take.
 */
import { afterAll, afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Tx } from '../../db';
import type { VoiceTake } from '../../games/contract/voice';

// The game registry (test setup) already evaluated the voice modules; start
// from an empty registry so the mocks below are what the module under test links to.
jest.resetModules();

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reuse-snapshot-'));
const localizeDir = path.join(root, 'localize');
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  jest.restoreAllMocks();
});

let takes: VoiceTake[] = [];

const registry = await import('../../games/registry');
jest.unstable_mockModule('../../games/registry', () => ({
  ...registry,
  gamePlugin: () => ({
    voice: { takes: { sidecarExtensions: ['.lip'] }, listTakes: async () => takes },
  }),
}));
const modImport = await import('../../modImport');
jest.unstable_mockModule('../../modImport', () => ({
  ...modImport,
  loadImportedMod: async () => ({ modId: 7, modName: 'Mod', game: 'stand-in', srcLang: 'en' }),
}));
const resolvePaths = await import('../../import/mod/resolvePaths');
jest.unstable_mockModule('../../import/mod/resolvePaths', () => ({
  ...resolvePaths,
  loadModImportPaths: async () => ({ extractDir: '/mod', pluginPath: '/mod/Mod.esp', localizeDir }),
}));

const { loadVoiceReuseSnapshot } = await import('../voiceReuseSnapshot');

// No stamps, no settings, no designed voices: every lookup comes back empty.
const db = { query: async () => ({ rows: [] }) } as unknown as Tx;

const take = (speaker: string, n: number): VoiceTake => {
  const relPath = `Sound/Voice/Mod.esp/${speaker}/0000000${n}_1.fuz`;
  return {
    entry: {
      relPath,
      absolutePath: `/mod/${relPath}`,
      fileName: `0000000${n}_1`,
      lineKey: `0000000${n}`,
      variant: 1,
      ext: 'fuz',
    },
    speakerKey: speaker,
    destRelPath: relPath,
    source: 'Hello there.',
    translation: 'Привіт.',
  };
};

const put = (relPath: string): void => {
  const file = path.join(localizeDir, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'take');
};

describe('loadVoiceReuseSnapshot', () => {
  it('marks the lines whose take and sidecar are on disk, without a disk call per take', async () => {
    takes = [take('Nora', 1), take('Nora', 2), take('Nate', 3), take('Nobody', 4)];
    // Whole; a take that lost its sidecar; whole; a speaker with no folder.
    put(takes[0]!.destRelPath);
    put(takes[0]!.destRelPath.replace(/\.fuz$/, '.lip'));
    put(takes[1]!.destRelPath);
    put(takes[2]!.destRelPath);
    put(takes[2]!.destRelPath.replace(/\.fuz$/, '.lip'));
    const exists = jest.spyOn(fs, 'existsSync');
    const listed = jest.spyOn(fs.promises, 'readdir');

    const snapshot = await loadVoiceReuseSnapshot(db, 7, 'uk');

    expect(snapshot?.lines.map((line) => line.hasLocalized)).toEqual([true, false, true, false]);
    expect(listed).toHaveBeenCalledTimes(3);
    expect(exists.mock.calls.filter(([file]) => String(file).startsWith(localizeDir))).toEqual([]);
  });
});
