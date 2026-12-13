import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  mcmTranslationMatchesMod,
  mcmFileStemFromPath,
  resolveMcmLocaleKey,
  isMcmTranslationArchivePath,
  resolveMcmModPrefix,
  resolveModDirectoryFromPath,
  findFirstMcmTranslationFile,
  hasMcmTranslationFiles,
} from '../mcmDiscovery';

describe('mcmTranslationMatchesMod', () => {
  it('matches standard MCM Helper file names', () => {
    expect(mcmTranslationMatchesMod('Dank_LEO_en.txt', 'Dank_LEO')).toBe(true);
    expect(mcmTranslationMatchesMod('Dank_LEO_ptbr.txt', 'Dank_LEO')).toBe(true);
    expect(mcmTranslationMatchesMod('OtherMod_en.txt', 'Dank_LEO')).toBe(false);
  });

  it('matches FallUI-style custom stems', () => {
    expect(mcmTranslationMatchesMod('FallUIInv_en.txt', 'FallUI')).toBe(true);
    expect(mcmTranslationMatchesMod('MCM_FallUIInv_en.txt', 'FallUI')).toBe(true);
    expect(mcmTranslationMatchesMod('FallUIInv_en.txt', ['FallUI', 'FallUIInv'])).toBe(true);
  });
});

describe('mcmFileStemFromPath', () => {
  it('extracts stem before locale suffix', () => {
    expect(mcmFileStemFromPath('FallUIInv_en.txt')).toBe('FallUIInv');
    expect(mcmFileStemFromPath('MCM/Config/FallUI/Translation/MCM_FallUIInv_ru.txt')).toBe(
      'MCM_FallUIInv',
    );
  });
});

describe('isMcmTranslationArchivePath', () => {
  it('accepts Translation and Translations archive paths', () => {
    expect(isMcmTranslationArchivePath('Interface\\Translations\\Mod_en.txt')).toBe(true);
    expect(
      isMcmTranslationArchivePath('interface\\FallUI Inventory\\Translation\\FallUIInv_en.txt'),
    ).toBe(true);
    expect(isMcmTranslationArchivePath('Strings\\Mod_en.STRINGS')).toBe(false);
  });
});

describe('resolveMcmModPrefix', () => {
  it('uses file stem without locale for MCM translation txt anchors', () => {
    expect(resolveMcmModPrefix('/mod', 'MCM_FallUIInv_ru.txt')).toBe('MCM_FallUIInv');
  });
});

describe('MCM-only translation patches', () => {
  it('finds translation files and mod root in a patch folder layout', () => {
    const modDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcm-patch-'));
    const transDir = path.join(modDir, 'MCM', 'Config', 'FallUI', 'Translation');
    fs.mkdirSync(transDir, { recursive: true });
    fs.writeFileSync(path.join(transDir, 'MCM_FallUIInv_ru.txt'), '$Key=Value\n', 'utf8');

    const txtPath = findFirstMcmTranslationFile(modDir);
    expect(txtPath).toBe(path.join(transDir, 'MCM_FallUIInv_ru.txt'));
    expect(hasMcmTranslationFiles(modDir)).toBe(true);
    expect(resolveModDirectoryFromPath(txtPath!)).toBe(modDir);

    fs.rmSync(modDir, { recursive: true, force: true });
  });

  it('finds translation files under folders spelled in another case', () => {
    const modDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcm-patch-'));
    const transDir = path.join(modDir, 'mcm', 'config', 'FallUI', 'translation');
    fs.mkdirSync(transDir, { recursive: true });
    fs.writeFileSync(path.join(transDir, 'MCM_FallUIInv_ru.txt'), '$Key=Value\n', 'utf8');

    expect(findFirstMcmTranslationFile(modDir)).toBe(path.join(transDir, 'MCM_FallUIInv_ru.txt'));
    expect(hasMcmTranslationFiles(modDir)).toBe(true);

    fs.rmSync(modDir, { recursive: true, force: true });
  });

  it('resolves package root from Optional plugin via sibling content folder', () => {
    const extract = fs.mkdtempSync(path.join(os.tmpdir(), 'mcm-optional-'));
    const pkg = path.join(extract, 'FallUI - Inventory');
    const optionalEsp = path.join(extract, 'Optional', 'Helper.esp');
    fs.mkdirSync(path.join(pkg, 'MCM', 'Config', 'FallUI'), { recursive: true });
    fs.mkdirSync(path.join(pkg, 'Interface'), { recursive: true });
    fs.mkdirSync(path.dirname(optionalEsp), { recursive: true });
    fs.writeFileSync(optionalEsp, Buffer.from('TES4'));

    expect(resolveModDirectoryFromPath(optionalEsp)).toBe(pkg);

    fs.rmSync(extract, { recursive: true, force: true });
  });

  it('never leaves a Vortex unit folder for a sibling unit that has an Interface folder', () => {
    // Every unit of a Vortex group is unpacked into v<group>_<sha1> under one
    // parent; a Creation Club plugin with no Interface of its own must not pick
    // up the base game's (or a stray VR patch's) Translate_en.txt next door.
    const group = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-group-'));
    const ccUnit = path.join(group, `v1_${'a'.repeat(40)}`);
    const neighbour = path.join(group, `v1_${'0'.repeat(40)}`);
    fs.mkdirSync(path.join(neighbour, 'Interface'), { recursive: true });
    fs.mkdirSync(ccUnit, { recursive: true });
    const esl = path.join(ccUnit, 'ccBGSFO4096-AS_Enclave.esl');
    fs.writeFileSync(esl, Buffer.from('TES4'));

    expect(resolveModDirectoryFromPath(esl)).toBe(ccUnit);

    fs.rmSync(group, { recursive: true, force: true });
  });
});

describe('resolveMcmLocaleKey', () => {
  it('resolves short and extended Fallout 4 locale codes', () => {
    const locales = new Map([
      ['en', new Map([['$k', 'English']])],
      ['cn', new Map([['$k', 'Chinese']])],
      ['ptbr', new Map([['$k', 'Portuguese']])],
      ['esmx', new Map([['$k', 'Spanish MX']])],
    ]);

    expect(resolveMcmLocaleKey(locales, 'en')?.resolvedKey).toBe('en');
    expect(resolveMcmLocaleKey(locales, 'english')?.resolvedKey).toBe('en');
    expect(resolveMcmLocaleKey(locales, 'zh')?.resolvedKey).toBe('cn');
    expect(resolveMcmLocaleKey(locales, 'pt')?.resolvedKey).toBe('ptbr');
    expect(resolveMcmLocaleKey(locales, 'esmx')?.resolvedKey).toBe('esmx');
  });
});
