/**
 * "Already separated" for many files at once: the database's rows, confirmed by
 * a listing of the store, and a manifest opened only where a folder has no row.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { voiceStemsDir, voiceStemsRoot } from '../../../modStorage';
import {
  fakeVoiceStemsDb,
  seedVoiceStemsOfSha1Sync,
  useTempModStorage,
} from '../../../testing/voiceStems';
import { MANIFEST_FILE, VOICE_STEMS_VERSION } from '../manifest';
import { findSeparatedSources } from '../separatedSources';

useTempModStorage({ beforeAll, afterAll });
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(voiceStemsRoot(), { recursive: true, force: true });
});

/** A SHA-1 in the two-letter folder `shard`. */
const sha = (shard: string, n: number): string => shard + n.toString(16).padStart(38, '0');

describe('findSeparatedSources', () => {
  it('counts a file whose row and folder are both there, without opening its manifest', async () => {
    const { db, rows, rowKey } = fakeVoiceStemsDb();
    const stored = sha('aa', 1);
    seedVoiceStemsOfSha1Sync(stored);
    rows.add(rowKey(stored));
    const readSync = jest.spyOn(fs, 'readFileSync');
    const readAsync = jest.spyOn(fs.promises, 'readFile');

    const found = await findSeparatedSources(db, [stored.toUpperCase(), sha('aa', 2)]);

    expect([...found.separated]).toEqual([stored]);
    expect(found.cancelled).toBe(false);
    const manifestReads = [...readSync.mock.calls, ...readAsync.mock.calls].filter(([file]) =>
      String(file).includes(MANIFEST_FILE),
    );
    expect(manifestReads).toEqual([]);
  });

  it('asks the database for the current version only', async () => {
    const { db, rows, lookups, rowKey } = fakeVoiceStemsDb();
    const older = sha('ab', 1);
    // Separated by an older engine: its row and its folder are of that version.
    rows.add(rowKey(older, 'f'.repeat(64)));
    fs.mkdirSync(voiceStemsDir(older, 'f'.repeat(64)), { recursive: true });

    const found = await findSeparatedSources(db, [older]);

    expect(found.separated.size).toBe(0);
    expect(lookups.map((params) => params[0])).toEqual([VOICE_STEMS_VERSION]);
  });

  it('does not trust a row whose folder is gone', async () => {
    const { db, rows, rowKey } = fakeVoiceStemsDb();
    const lost = sha('ac', 1);
    rows.add(rowKey(lost));

    expect((await findSeparatedSources(db, [lost])).separated.size).toBe(0);
  });

  it('reads the manifest of a folder without a row, and writes the row', async () => {
    const { db, rows, rowKey } = fakeVoiceStemsDb();
    const orphan = sha('ad', 1);
    const halfDone = sha('ad', 2);
    seedVoiceStemsOfSha1Sync(orphan);
    // Tracks without a manifest: a run killed before it finished the file.
    fs.mkdirSync(voiceStemsDir(halfDone, VOICE_STEMS_VERSION), { recursive: true });

    const found = await findSeparatedSources(db, [orphan, halfDone]);

    expect([...found.separated]).toEqual([orphan]);
    expect([...rows]).toEqual([rowKey(orphan)]);
  });

  it('reports what it has looked at, folder by folder', async () => {
    const { db, rows, rowKey } = fakeVoiceStemsDb();
    const files = [sha('ba', 1), sha('ba', 2), sha('bb', 1)];
    for (const sha1 of files.slice(0, 2)) {
      seedVoiceStemsOfSha1Sync(sha1);
      rows.add(rowKey(sha1));
    }
    const seen: Array<[number, number]> = [];

    await findSeparatedSources(db, files, {
      onChecked: (checked, separated) => seen.push([checked, separated]),
    });

    expect(seen).toHaveLength(2);
    expect(seen.at(-1)).toEqual([3, 2]);
  });

  it('stops when cancelled, before the database and between folders', async () => {
    const { db, rows, lookups, rowKey } = fakeVoiceStemsDb();
    expect(await findSeparatedSources(db, [sha('ca', 1)], { shouldCancel: () => true })).toEqual({
      separated: new Set(),
      cancelled: true,
    });
    expect(lookups).toHaveLength(0);

    // More folders than are listed at once, so some are still waiting when it stops.
    const files = Array.from({ length: 40 }, (_, i) => sha((0xc0 + i).toString(16), 1));
    for (const sha1 of files) {
      seedVoiceStemsOfSha1Sync(sha1);
      rows.add(rowKey(sha1));
    }
    let stop = false;
    const found = await findSeparatedSources(db, files, {
      shouldCancel: () => stop,
      onChecked: () => {
        stop = true;
      },
    });

    expect(found.cancelled).toBe(true);
    expect(found.separated.size).toBeGreaterThan(0);
    expect(found.separated.size).toBeLessThan(files.length);
  });

  it('fails on a store it cannot list instead of calling everything unseparated', async () => {
    const { db, rows, rowKey } = fakeVoiceStemsDb();
    const sha1 = sha('da', 1);
    rows.add(rowKey(sha1));
    fs.mkdirSync(voiceStemsRoot(), { recursive: true });
    fs.writeFileSync(path.join(voiceStemsRoot(), 'da'), 'not a folder');

    await expect(findSeparatedSources(db, [sha1])).rejects.toThrow(/ENOTDIR/);
  });
});
