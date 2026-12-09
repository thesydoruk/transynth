import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../../../../db';
import '../../../../games';
import { gamePlugin } from '../../../../games/registry';
import { toDiskPath } from '../../../../modImport';
import {
  modImportLocalizeDir,
  modImportLocalizeRoot,
  modStorageRoot,
} from '../../../../modStorage/paths';
import type { VoiceFileEntry } from '../../../../voice/discoverVoiceFiles';
import type { VoiceLineCatalog } from '../../../../voice/lineCatalog';
import { voiceTranslationMapKey } from '../../../../voice/loadVoiceTranslations';
import { BETHESDA_VOICE_MARKUP } from '../../../../voice/prepareVoiceTtsText';
import type { SpokenTextList } from '../../../../voice/spokenTextList';
import { originFormidKey } from '../../../../voice/voiceOrigin';
import { resolveVoicePackageContext } from '../context';
import { pruneListedTakesOfCatalog } from '../pruneListedTakes';

const write = (file: string): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  return file;
};

const ORIGIN = 'demo.esp';
const entryOf = (speaker: string, formid: string): VoiceFileEntry => ({
  relPath: `Sound/Voice/Demo.esp/${speaker}/${formid}_1.fuz`,
  absolutePath: '',
  fileName: `${formid}_1.fuz`,
  lineKey: formid.slice(2),
  variant: 1,
  ext: 'fuz',
  originPlugin: ORIGIN,
});

const RELEASE = new Date('2026-11-29T21:30:00Z');
const BEFORE = new Date('2026-11-20T10:00:00Z');
const AFTER = new Date('2026-11-30T10:00:00Z');

describe('pruneListedTakesOfCatalog', () => {
  const modId = 920_000 + (process.pid % 10_000);
  const voice = gamePlugin('fo4').voice!;
  let extractRoot: string;
  let uk: string;
  let catalog: VoiceLineCatalog;

  const OLD = entryOf('DemoVoice', '000219D8');
  const OLD_OTHER = entryOf('OtherVoice', '000219D8');
  const REDONE = entryOf('DemoVoice', '000219D9');
  const UNLISTED = entryOf('DemoVoice', '00825D9B');
  const MARKED = entryOf('DemoVoice', '00825D9C');
  const UNDUBBED = entryOf('DemoVoice', '00825D9D');
  const lines: Array<[VoiceFileEntry, string, string]> = [
    [OLD, 'I do not care.', 'Мені байдуже.'],
    [OLD_OTHER, 'I do not care.', 'Мені байдуже.'],
    [REDONE, 'I do not care.', 'Мені байдуже.'],
    [UNLISTED, 'Hello there.', 'Привіт.'],
    [MARKED, '*sigh* Vault 111.', '*зітхає* Сховище 111.'],
    [UNDUBBED, 'I do not care.', 'Мені байдуже.'],
  ];
  const list: SpokenTextList = {
    texts: new Set(['Мені байдуже.', 'Сховище 111.']),
    madeBefore: RELEASE,
  };
  const takeOf = (entry: VoiceFileEntry): string =>
    toDiskPath(uk, voice.localizedTakeRelPath(entry));
  const dub = (entry: VoiceFileEntry, at: Date): void => {
    fs.utimesSync(write(takeOf(entry)), at, at);
  };

  beforeEach(() => {
    extractRoot = path.join(modStorageRoot(), `_extracted_listed_${process.pid}_${Date.now()}`);
    const pluginPath = write(path.join(extractRoot, 'Demo.esp'));
    for (const [entry] of lines) write(path.join(extractRoot, ...entry.relPath.split('/')));
    uk = modImportLocalizeDir(extractRoot, 'uk');
    for (const entry of [OLD, OLD_OTHER, UNLISTED, MARKED]) dub(entry, BEFORE);
    dub(REDONE, AFTER);

    const rows = lines.map(([entry, source, translation]) => ({
      key: voiceTranslationMapKey(entry.lineKey, entry.variant, entry.originPlugin),
      row: { source, translation, edid: null, stringId: 1, infoFormidHex: entry.fileName },
    }));
    catalog = {
      ok: true,
      modId,
      ctx: resolveVoicePackageContext(pluginPath, 'uk')!,
      voiceFiles: lines.map(([entry]) => entry),
      sources: new Map(rows.map(({ key, row }) => [key, row])),
      translations: new Map(rows.map(({ key, row }) => [key, row])),
      inheritedLookup: null,
      sourceFormids: new Set(lines.map(([entry]) => originFormidKey(ORIGIN, entry.lineKey))),
      speakerRefs: {},
      voiceSimilarities: new Map(),
      markupStyle: BETHESDA_VOICE_MARKUP,
      speakerKeyOf: (entry: VoiceFileEntry) => entry.relPath.split('/')[3]!,
      hasLocalizedTake: (entry: VoiceFileEntry) => fs.existsSync(takeOf(entry)),
    } as unknown as VoiceLineCatalog;
  });

  afterEach(() => {
    fs.rmSync(extractRoot, { recursive: true, force: true });
    fs.rmSync(modImportLocalizeRoot(extractRoot), { recursive: true, force: true });
  });

  const fakeDb = (deletes: unknown[][]): Tx =>
    ({
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.startsWith('DELETE')) deletes.push(params);
        return { rows: [], rowCount: sql.startsWith('DELETE') ? 1 : 0 };
      },
    }) as unknown as Tx;

  it('only counts on a dry run', async () => {
    const deletes: unknown[][] = [];
    const result = await pruneListedTakesOfCatalog(fakeDb(deletes), catalog, voice, 'uk', list);

    expect(result).toMatchObject({ lines: 3, takesRemoved: 0, stampsRemoved: 0 });
    expect(result.samples[0]).toBe('DemoVoice 0219D8_1 "I do not care." → "Мені байдуже."');
    expect(deletes).toEqual([]);
    for (const entry of [OLD, OLD_OTHER, REDONE, UNLISTED, MARKED]) {
      expect(fs.existsSync(takeOf(entry))).toBe(true);
    }
  });

  it('removes the old takes of listed texts and nothing else', async () => {
    const deletes: unknown[][] = [];
    const result = await pruneListedTakesOfCatalog(fakeDb(deletes), catalog, voice, 'uk', list, {
      apply: true,
    });

    expect(result).toMatchObject({ lines: 3, takesRemoved: 3, stampsRemoved: 3 });
    // The spoken text of a line with a sound marker is matched without the marker.
    for (const entry of [OLD, OLD_OTHER, MARKED]) expect(fs.existsSync(takeOf(entry))).toBe(false);
    // A take made after the release already has the new reading.
    expect(fs.existsSync(takeOf(REDONE))).toBe(true);
    expect(fs.existsSync(takeOf(UNLISTED))).toBe(true);
    for (const [entry] of lines) {
      expect(fs.existsSync(path.join(extractRoot, ...entry.relPath.split('/')))).toBe(true);
    }
    expect(deletes.map((params) => [params[1], params[4]])).toEqual([
      ['0219D8', 'DemoVoice'],
      ['0219D8', 'OtherVoice'],
      ['825D9C', 'DemoVoice'],
    ]);
  });

  it('finds nothing the second time, and nothing once the lines are made again', async () => {
    await pruneListedTakesOfCatalog(fakeDb([]), catalog, voice, 'uk', list, { apply: true });
    expect(await pruneListedTakesOfCatalog(fakeDb([]), catalog, voice, 'uk', list)).toMatchObject({
      lines: 0,
    });
    for (const entry of [OLD, OLD_OTHER, MARKED]) dub(entry, AFTER);
    expect(await pruneListedTakesOfCatalog(fakeDb([]), catalog, voice, 'uk', list)).toMatchObject({
      lines: 0,
    });
  });
});
