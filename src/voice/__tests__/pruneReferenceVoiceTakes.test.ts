import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../../db';
import '../../games';
import { referenceVoiceTakePath } from '../../modStorage';
import {
  pruneListedReferenceVoiceTakes,
  pruneSkippedReferenceVoiceTakes,
} from '../pruneReferenceVoiceTakes';

// A language no real store has, so the test owns every file it touches.
const LANG = `zz${process.pid}`;
const VERSION = 'a'.repeat(40);

const row = (sha: string, sourceText: string, translation: string, game = 'fo4') => ({
  game,
  source_sha1: sha.repeat(40),
  tts_text_version: VERSION,
  file_ext: '.fuz',
  file_size: 1000,
  source_text: sourceText,
  translation,
});

const pathOf = (stored: ReturnType<typeof row>): string =>
  referenceVoiceTakePath({
    game: stored.game,
    lang: LANG,
    sourceSha1: stored.source_sha1,
    ttsTextVersion: stored.tts_text_version,
    fileExt: stored.file_ext,
  });

const BARK = row('1', 'Nuh.', 'Не-а.');
const GRUNT = row('2', 'Hurgh!', 'Хр-рх!', 'sf1');
const SPEECH = row('3', 'Hello there.', 'Привіт.');
const ROWS = [BARK, GRUNT, SPEECH];

const fakeDb = (deletes: unknown[][]): Tx =>
  ({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('DELETE')) {
        deletes.push(params);
        return { rows: [], rowCount: 1 };
      }
      return { rows: ROWS };
    },
  }) as unknown as Tx;

describe('pruneSkippedReferenceVoiceTakes', () => {
  const written: string[] = [];
  const store = (): void => {
    for (const stored of ROWS) {
      const file = pathOf(stored);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'x');
      written.push(file);
    }
  };

  afterEach(() => {
    for (const file of written.splice(0)) {
      // .../_reference_voice/{game}/{lang}/{xx}/{file}: drop the language folder.
      fs.rmSync(path.dirname(path.dirname(file)), { recursive: true, force: true });
    }
  });

  it('only counts on a dry run', async () => {
    store();
    const deletes: unknown[][] = [];
    const result = await pruneSkippedReferenceVoiceTakes(fakeDb(deletes), LANG);

    expect(result).toMatchObject({
      judged: 3,
      rows: 2,
      bytes: 2000,
      byGame: { fo4: 1, sf1: 1 },
      byReason: { phonetic_vocalization: 2 },
      rowsRemoved: 0,
      filesRemoved: 0,
    });
    expect(result.samples).toEqual(['fo4 "Nuh." → "Не-а."', 'sf1 "Hurgh!" → "Хр-рх!"']);
    expect(deletes).toEqual([]);
    for (const stored of ROWS) expect(fs.existsSync(pathOf(stored))).toBe(true);
  });

  it('removes the rows and files of skipped lines and keeps speech', async () => {
    store();
    const deletes: unknown[][] = [];
    const result = await pruneSkippedReferenceVoiceTakes(fakeDb(deletes), LANG, { apply: true });

    expect(result).toMatchObject({ rows: 2, rowsRemoved: 2, filesRemoved: 2 });
    expect(fs.existsSync(pathOf(BARK))).toBe(false);
    expect(fs.existsSync(pathOf(GRUNT))).toBe(false);
    expect(fs.existsSync(pathOf(SPEECH))).toBe(true);
    expect(deletes).toEqual([
      ['fo4', LANG, BARK.source_sha1, VERSION],
      ['sf1', LANG, GRUNT.source_sha1, VERSION],
    ]);
  });

  it('deletes the row of a take whose file is already gone', async () => {
    const deletes: unknown[][] = [];
    const result = await pruneSkippedReferenceVoiceTakes(fakeDb(deletes), LANG, { apply: true });
    expect(result).toMatchObject({ rowsRemoved: 2, filesRemoved: 0 });
  });
});

describe('pruneListedReferenceVoiceTakes', () => {
  const MARKED = row('4', '*sigh* Fine.', '*зітхає* Гаразд.');
  const stored = [SPEECH, MARKED, BARK];
  const list = {
    texts: new Set(['Привіт.', 'Гаразд.', 'Не-а.']),
    madeBefore: new Date('2026-11-29T21:30:00Z'),
  };
  const written: string[] = [];

  const listedDb = (selects: unknown[][], deletes: unknown[][]): Tx =>
    ({
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.startsWith('DELETE')) {
          deletes.push(params);
          return { rows: [], rowCount: 1 };
        }
        selects.push([sql, params]);
        return { rows: stored };
      },
    }) as unknown as Tx;

  afterEach(() => {
    for (const file of written.splice(0)) {
      fs.rmSync(path.dirname(path.dirname(file)), { recursive: true, force: true });
    }
  });

  it('asks only for rows stored before the moment and only counts on a dry run', async () => {
    const selects: unknown[][] = [];
    const deletes: unknown[][] = [];
    const result = await pruneListedReferenceVoiceTakes(listedDb(selects, deletes), LANG, list);

    expect(selects).toHaveLength(1);
    expect(selects[0]![0]).toMatch(/updated_at < \$2/);
    expect(selects[0]![1]).toEqual([LANG, '2026-11-29T21:30:00.000Z']);
    // The bark is on the list, but TTS does not speak it: that is the other rule's row.
    expect(result).toMatchObject({ judged: 3, rows: 2, byReason: { listed: 2 }, rowsRemoved: 0 });
    expect(deletes).toEqual([]);
  });

  it('removes the rows and files of listed texts', async () => {
    for (const item of stored) {
      const file = pathOf(item);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'x');
      written.push(file);
    }
    const deletes: unknown[][] = [];
    const result = await pruneListedReferenceVoiceTakes(listedDb([], deletes), LANG, list, {
      apply: true,
    });

    expect(result).toMatchObject({ rows: 2, rowsRemoved: 2, filesRemoved: 2 });
    expect(fs.existsSync(pathOf(SPEECH))).toBe(false);
    expect(fs.existsSync(pathOf(MARKED))).toBe(false);
    expect(fs.existsSync(pathOf(BARK))).toBe(true);
    expect(deletes).toEqual([
      ['fo4', LANG, SPEECH.source_sha1, VERSION],
      ['fo4', LANG, MARKED.source_sha1, VERSION],
    ]);
  });
});
