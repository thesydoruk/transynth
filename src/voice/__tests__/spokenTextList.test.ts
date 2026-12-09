import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lineIsListed, readSpokenTexts, spokenTextsOfLine } from '../spokenTextList';

describe('readSpokenTexts', () => {
  const file = path.join(os.tmpdir(), `spoken-texts-${process.pid}.jsonl`);
  afterEach(() => fs.rmSync(file, { force: true }));

  it('reads one JSON string per line, trimmed, without blanks', () => {
    fs.writeFileSync(file, '"Мені байдуже."\n\n" Сховище 111. "\n"Він сказав: \\"ні\\"."\n""\n');
    expect([...readSpokenTexts(file)]).toEqual([
      'Мені байдуже.',
      'Сховище 111.',
      'Він сказав: "ні".',
    ]);
  });

  it('refuses a line that is not a string', () => {
    fs.writeFileSync(file, '"ok"\n{"text":"no"}\n');
    expect(() => readSpokenTexts(file)).toThrow(/:2: expected a JSON string/);
  });
});

describe('spokenTextsOfLine', () => {
  it('gives the text TTS is sent', () => {
    expect(spokenTextsOfLine('Hello there.', 'Привіт.')).toEqual(['Привіт.']);
  });

  it('gives the text with and without the sound tag for a line with a sound marker', () => {
    const texts = spokenTextsOfLine('*sigh* Fine.', '*зітхає* Гаразд.');
    expect(texts[0]).toBe('Гаразд.');
    expect(texts).toHaveLength(2);
    expect(texts[1]).toMatch(/Гаразд\.$/);
    expect(texts[1]).not.toBe(texts[0]);
  });

  it('gives nothing for a line TTS does not speak or one without a translation', () => {
    expect(spokenTextsOfLine('(Growl)', '(ричить)')).toEqual([]);
    expect(spokenTextsOfLine('Hello there.', '  ')).toEqual([]);
    expect(spokenTextsOfLine('Hello there.', null)).toEqual([]);
  });
});

describe('lineIsListed', () => {
  const texts = new Set(['Гаразд.']);

  it('matches the spoken text, not the translation as written', () => {
    expect(lineIsListed(texts, '*sigh* Fine.', '*зітхає* Гаразд.')).toBe(true);
    expect(lineIsListed(texts, 'Fine.', 'Гаразд!')).toBe(false);
  });
});
