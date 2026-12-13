import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';
import { writeBa2 } from '../../formats/ba2';
import { writeStringsBuffer } from '../../formats/strings';
import { MOD_IMPORT_MANIFEST_FILE_NAME, readModImportExtractManifest } from '../archiveManifest';
import { extractAllBethesdaArchivesInTreeWithManifest } from '../extractBethesdaArchives';
import { extractGameArchivesForImport } from '../../import/mod/extract';

const tempArtifacts: string[] = [];

afterEach(() => {
  while (tempArtifacts.length > 0) {
    const target = tempArtifacts.pop();
    if (target && fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
  }
});

describe('extractAllBethesdaArchivesInTreeWithManifest', () => {
  it('extracts GNRL BA2 in place and records file provenance', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-manifest-'));
    tempArtifacts.push(root);

    const stringsBuf = writeStringsBuffer(new Map([[1, 'Hello']]), 'STRINGS');
    const ba2 = writeBa2([{ name: 'Strings\\MyMod_en.STRINGS', data: stringsBuf }]);
    fs.writeFileSync(path.join(root, 'MyMod - Main.ba2'), ba2);

    const { archives, files } = extractAllBethesdaArchivesInTreeWithManifest(root);

    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatchObject({
      fileName: 'MyMod - Main.ba2',
      relativePath: 'MyMod - Main.ba2',
      packing: 'ba2',
      extracted: true,
      ba2Type: 'GNRL',
    });
    expect(archives[0]?.entries).toContain('Strings/MyMod_en.STRINGS');
    expect(fs.existsSync(path.join(root, 'MyMod - Main.ba2'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'Strings', 'MyMod_en.STRINGS'))).toBe(true);
    expect(files['Strings/MyMod_en.STRINGS']).toEqual({
      sourceArchiveRelativePath: 'MyMod - Main.ba2',
      entryPath: 'Strings/MyMod_en.STRINGS',
      packing: 'ba2',
    });
  });

  it('writes forward-slash BA2 entries to disk', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-manifest-slash-'));
    tempArtifacts.push(root);

    const ba2 = writeBa2([
      { name: 'materials/HN66FO4/test.bgsm', data: Buffer.from('mat') },
      { name: 'scripts/Source/User/Test.psc', data: Buffer.from('psc') },
    ]);
    fs.writeFileSync(path.join(root, 'Mod - Main.ba2'), ba2);

    extractAllBethesdaArchivesInTreeWithManifest(root);

    expect(fs.existsSync(path.join(root, 'materials', 'HN66FO4', 'test.bgsm'))).toBe(true);
    expect(fs.readFileSync(path.join(root, 'materials', 'HN66FO4', 'test.bgsm'), 'utf8')).toBe(
      'mat',
    );
    expect(fs.existsSync(path.join(root, 'scripts', 'Source', 'User', 'Test.psc'))).toBe(true);
  });
});

describe('folders an archive spells in another case', () => {
  it('extracts into the folder that is already there and records the path on disk', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-manifest-case-'));
    tempArtifacts.push(root);

    const loose = path.join(root, 'Sound', 'Voice', 'Mod.esp', 'NpcA');
    fs.mkdirSync(loose, { recursive: true });
    fs.writeFileSync(path.join(loose, '00000001_1.fuz'), 'loose');
    const ba2 = writeBa2([
      { name: 'sound\\voice\\mod.esp\\npca\\00000002_1.fuz', data: Buffer.from('two') },
      { name: 'Sound\\Voice\\Mod.esp\\NPCA\\00000003_1.fuz', data: Buffer.from('three') },
      { name: 'SCRIPTS\\a.pex', data: Buffer.from('a') },
      { name: 'scripts\\b.pex', data: Buffer.from('b') },
    ]);
    fs.writeFileSync(path.join(root, 'Mod - Main.ba2'), ba2);

    const { files } = extractAllBethesdaArchivesInTreeWithManifest(root);

    // One voice folder, one scripts folder — as the same archive unpacks on Windows.
    expect(fs.readdirSync(root).sort()).toEqual(['SCRIPTS', 'Sound']);
    expect(fs.readdirSync(path.join(root, 'Sound', 'Voice', 'Mod.esp'))).toEqual(['NpcA']);
    expect(fs.readdirSync(loose).sort()).toEqual([
      '00000001_1.fuz',
      '00000002_1.fuz',
      '00000003_1.fuz',
    ]);
    expect(fs.readdirSync(path.join(root, 'SCRIPTS')).sort()).toEqual(['a.pex', 'b.pex']);
    expect(files['Sound/Voice/Mod.esp/NpcA/00000002_1.fuz']).toEqual({
      sourceArchiveRelativePath: 'Mod - Main.ba2',
      entryPath: 'sound/voice/mod.esp/npca/00000002_1.fuz',
      packing: 'ba2',
    });
    expect(files['SCRIPTS/b.pex']?.entryPath).toBe('scripts/b.pex');
  });
});

describe('voice archives in several languages', () => {
  const take = 'sound/voice/dub.esm/npcfmoara/0004487f.wem';
  const LANGUAGES = ['de', 'en', 'es', 'fr', 'ja'];

  const writeVoiceArchives = (root: string, languages: readonly string[]): void => {
    for (const language of languages) {
      const ba2 = writeBa2([{ name: take, data: Buffer.from(`take in ${language}`) }]);
      fs.writeFileSync(path.join(root, `Dub - Voices_${language}.ba2`), ba2);
    }
  };

  it('keeps the takes of the source language whatever order the archives come in', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-voice-lang-'));
    tempArtifacts.push(root);
    writeVoiceArchives(root, LANGUAGES);

    const { archives, files } = extractAllBethesdaArchivesInTreeWithManifest(root, [root], 'en');

    expect(fs.readFileSync(path.join(root, take), 'utf8')).toBe('take in en');
    expect(files[take]?.sourceArchiveRelativePath).toBe('Dub - Voices_en.ba2');
    expect(archives.filter((archive) => archive.extracted).map((a) => a.fileName)).toEqual([
      'Dub - Voices_en.ba2',
    ]);
    expect(archives.find((a) => a.fileName === 'Dub - Voices_ja.ba2')).toMatchObject({
      extracted: false,
      skipReason: 'voice archive of another language',
      entries: [],
    });
    // Nothing of the dropped archives stays behind to be found as a companion archive.
    expect(fs.readdirSync(root).filter((name) => name.endsWith('.ba2'))).toEqual([]);
  });

  it('unpacks the only language there is when the source one is absent', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-voice-lang-'));
    tempArtifacts.push(root);
    writeVoiceArchives(root, ['de']);

    extractAllBethesdaArchivesInTreeWithManifest(root, [root], 'en');

    expect(fs.readFileSync(path.join(root, take), 'utf8')).toBe('take in de');
  });

  it('passes the source language of the import down to the extraction', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-voice-lang-'));
    tempArtifacts.push(root);
    writeVoiceArchives(root, LANGUAGES);

    extractGameArchivesForImport({ extractRoot: root, srcLang: 'ja' });

    expect(fs.readFileSync(path.join(root, take), 'utf8')).toBe('take in ja');
  });
});

describe('extractGameArchivesForImport', () => {
  it('writes import-manifest.json with container metadata', () => {
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-extract-'));
    tempArtifacts.push(uploadDir);

    const extractRoot = path.join(uploadDir, '_extracted_abc');
    fs.mkdirSync(extractRoot, { recursive: true });

    const stringsBuf = writeStringsBuffer(new Map([[1, 'Vault']]), 'STRINGS');
    const ba2 = writeBa2([{ name: 'Strings\\Demo_en.STRINGS', data: stringsBuf }]);
    fs.writeFileSync(path.join(extractRoot, 'Demo - Main.ba2'), ba2);
    fs.writeFileSync(path.join(uploadDir, 'Demo.zip'), Buffer.from('zip-placeholder'));

    const manifest = extractGameArchivesForImport({
      extractRoot,
      container: { fileName: 'Demo.zip', archivePath: path.join(uploadDir, 'Demo.zip') },
    });

    expect(manifest.container).toEqual({
      fileName: 'Demo.zip',
      packing: 'zip',
      relativePath: '../Demo.zip',
    });
    expect(manifest.archives).toHaveLength(1);
    expect(fs.existsSync(path.join(extractRoot, MOD_IMPORT_MANIFEST_FILE_NAME))).toBe(true);
    expect(readModImportExtractManifest(extractRoot)?.files['Strings/Demo_en.STRINGS']).toEqual({
      sourceArchiveRelativePath: 'Demo - Main.ba2',
      entryPath: 'Strings/Demo_en.STRINGS',
      packing: 'ba2',
    });
  });
});
