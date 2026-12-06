import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import { seedWavVoiceStemsSync, useTempModStorage } from '../../testing/voiceStems';
import {
  AUTO_SELECT_GOOD_ENOUGH_SCORE,
  computeHesitationPenalty,
  resolveSpeakerReferenceForSpeaker,
  scoreReferencePcm,
  scoreReferenceWav,
  speakerReferenceCacheRoot,
  voiceSpeakerKey,
} from '../speakerReference';

const SAMPLE_RATE = 22_050;

const writeTestWav = (filePath: string, samples: Int16Array): void => {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    buffer.writeInt16LE(samples[i]!, 44 + i * 2);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
};

const makeSpeechLike = (durationSec: number): Int16Array => {
  const count = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE;
    const amp = 6000 + 2000 * Math.sin(t * 3.7);
    samples[i] = Math.round(amp * Math.sin(2 * Math.PI * (180 + 40 * Math.sin(t * 5)) * t));
  }
  return samples;
};

const makeSustainedVowel = (durationSec: number): Int16Array => {
  const count = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = Math.round(7000 * Math.sin((2 * Math.PI * 210 * i) / SAMPLE_RATE));
  }
  return samples;
};

describe('voiceSpeakerKey', () => {
  const voiceRoot = 'Data/Sound/Voice/Mod.esp';

  it('extracts speaker folder from voice rel path', () => {
    const entry = {
      relPath: 'Data/Sound/Voice/Mod.esp/AlexanderBrown/00002CBA_4.fuz',
    } as VoiceFileEntry;
    expect(voiceSpeakerKey(entry, voiceRoot)).toBe('AlexanderBrown');
  });

  it('reads the speaker below any origin folder, not only the plugin own one', () => {
    const entry = {
      relPath: 'Sound/Voice/Fallout4.esm/MaleRough/x.fuz',
    } as VoiceFileEntry;
    expect(voiceSpeakerKey(entry, 'Sound/Voice/Mod.esp')).toBe('MaleRough');
  });

  it('returns empty when file is directly under voice root', () => {
    const entry = {
      relPath: 'Data/Sound/Voice/Mod.esp/00002CBA_4.fuz',
    } as VoiceFileEntry;
    expect(voiceSpeakerKey(entry, voiceRoot)).toBe('');
  });
});

describe('scoreReferencePcm', () => {
  it('prefers natural speech over sustained vowel hesitations', () => {
    const speech = makeSpeechLike(5);
    const vowel = makeSustainedVowel(5);
    expect(scoreReferencePcm(speech, SAMPLE_RATE)).toBeGreaterThan(
      scoreReferencePcm(vowel, SAMPLE_RATE),
    );
  });

  it('rejects mostly silent clips', () => {
    const silent = new Int16Array(SAMPLE_RATE * 4);
    expect(scoreReferencePcm(silent, SAMPLE_RATE)).toBe(Number.NEGATIVE_INFINITY);
  });

  it('rejects very short clips', () => {
    const shortClip = makeSpeechLike(0.4);
    expect(scoreReferencePcm(shortClip, SAMPLE_RATE)).toBe(Number.NEGATIVE_INFINITY);
  });

  it('rejects clips the TTS backend considers under a second', () => {
    for (const durationSec of [0.8, 0.9, 1]) {
      expect(scoreReferencePcm(makeSpeechLike(durationSec), SAMPLE_RATE)).toBe(
        Number.NEGATIVE_INFINITY,
      );
    }
  });

  it('prefers medium-length speech over very short active clips', () => {
    const medium = makeSpeechLike(5);
    const short = makeSpeechLike(1.2);
    expect(scoreReferencePcm(medium, SAMPLE_RATE)).toBeGreaterThan(
      scoreReferencePcm(short, SAMPLE_RATE),
    );
  });

  it('scores the 8–12s band higher than a 5s clip', () => {
    expect(scoreReferencePcm(makeSpeechLike(10), SAMPLE_RATE)).toBeGreaterThan(
      scoreReferencePcm(makeSpeechLike(5), SAMPLE_RATE),
    );
  });
});

describe('computeHesitationPenalty', () => {
  it('penalizes long low-ZCR active runs', () => {
    const frames = [
      ...Array.from({ length: 20 }, () => ({ rms: 9000, zcr: 0.01 })),
      ...Array.from({ length: 5 }, () => ({ rms: 9000, zcr: 0.2 })),
    ];
    const mixed = [
      ...Array.from({ length: 5 }, () => ({ rms: 9000, zcr: 0.2 })),
      ...Array.from({ length: 5 }, () => ({ rms: 9000, zcr: 0.2 })),
    ];
    expect(computeHesitationPenalty(frames)).toBeGreaterThan(computeHesitationPenalty(mixed));
  });
});

describe('scoreReferenceWav integration', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'speaker-ref-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('scores WAV files on disk', () => {
    const wavPath = path.join(tmpDir, 'speech.wav');
    writeTestWav(wavPath, makeSpeechLike(10));
    expect(scoreReferenceWav(wavPath)).toBeGreaterThan(0);
  });
});

describe('resolveSpeakerReferenceForSpeaker', () => {
  useTempModStorage({ beforeAll, afterAll });
  let tmpDir: string;
  let modId: number;

  const createMockDb = () => {
    const picks = new Map<string, { lineKey: string; variant: number; originPlugin: string }>();
    return {
      query: async (sql: string, params: unknown[] = []) => {
        const key = params[1] as string | undefined;
        if (sql.includes('SELECT line_key, variant') && key) {
          const pick = picks.get(key);
          return {
            rows: pick
              ? [
                  {
                    line_key: pick.lineKey,
                    variant: pick.variant,
                    origin_plugin: pick.originPlugin,
                  },
                ]
              : [],
          };
        }
        if (sql.includes('INSERT INTO voice_speaker_refs')) {
          picks.set(params[1] as string, {
            lineKey: params[2] as string,
            variant: params[3] as number,
            originPlugin: (params[5] as string | undefined) ?? '',
          });
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
  };

  const makeEntry = (
    packageDir: string,
    speaker: string,
    lineKey: string,
    variant: number,
    samples: Int16Array,
    origin?: string,
  ): VoiceFileEntry => {
    const fileName = `${lineKey}_${variant}.wav`;
    const relPath = `Data/Sound/Voice/${origin ?? 'Mod.esp'}/${speaker}/${fileName}`;
    const absolutePath = path.join(packageDir, ...relPath.split('/'));
    writeTestWav(absolutePath, samples);
    seedWavVoiceStemsSync(absolutePath);
    return {
      relPath,
      absolutePath,
      fileName,
      lineKey,
      variant,
      ext: 'wav',
      ...(origin ? { originPlugin: origin.toLowerCase() } : {}),
    };
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'speaker-ref-resolve-'));
    modId = 90_000 + Math.floor(Math.random() * 10_000);
    fs.rmSync(speakerReferenceCacheRoot(modId), { recursive: true, force: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(speakerReferenceCacheRoot(modId), { recursive: true, force: true });
  });

  it('reuses the cached speaker reference WAV on a second resolve', async () => {
    const speaker = 'AlexanderBrown';
    const entry = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(5));
    const db = createMockDb() as unknown as import('../../db').Tx;

    const first = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: entry,
      getFallbackEntries: () => [],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });
    const second = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: entry,
      getFallbackEntries: () => [],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });

    expect(first?.wavPath).toBe(second?.wavPath);
    expect(first?.source).toBe('auto');
    expect(fs.existsSync(first!.wavPath)).toBe(true);
  });

  it('uses the current line without scanning siblings when it is already 8–12s', async () => {
    const speaker = 'AlexanderBrown';
    const preferred = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(10));
    const sibling = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(10));
    let fallbackCalled = false;
    const db = createMockDb() as unknown as import('../../db').Tx;

    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: preferred,
      getFallbackEntries: () => {
        fallbackCalled = true;
        return [sibling];
      },
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });

    expect(result?.source).toBe('auto');
    expect(result?.pick).toEqual({ lineKey: '00002CBA', variant: 1, originPlugin: null });
    expect(fallbackCalled).toBe(false);
  });

  it('scans siblings and prefers an 8–12s clip over a short current line', async () => {
    const speaker = 'AlexanderBrown';
    const preferred = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(5));
    const sibling = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(10));
    let fallbackCalled = false;
    const db = createMockDb() as unknown as import('../../db').Tx;

    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: preferred,
      getFallbackEntries: () => {
        fallbackCalled = true;
        return [sibling];
      },
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });

    expect(result?.source).toBe('auto');
    expect(result?.pick).toEqual({ lineKey: '00002CBB', variant: 1, originPlugin: null });
    expect(fallbackCalled).toBe(true);
  });

  it('does not match a saved pick of one origin to a take of another with the same lower-6', async () => {
    const speaker = 'AlexanderBrown';
    const db = createMockDb() as unknown as import('../../db').Tx;
    const base = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(10), 'Fallout4.esm');
    await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: base,
      getFallbackEntries: () => [],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });
    fs.rmSync(speakerReferenceCacheRoot(modId), { recursive: true, force: true });

    const other = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(10), 'DLCRobot.esm');
    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: other,
      getFallbackEntries: () => [other],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });

    // The saved pick is fallout4.esm; `other` is dlcrobot.esm, so it is re-picked, not reused.
    expect(result?.source).toBe('auto');
    expect(result?.pick).toEqual({ lineKey: '00002CBA', variant: 1, originPlugin: 'dlcrobot.esm' });
  });

  it('picks the closest longer clip when no 8–12s sibling exists', async () => {
    const speaker = 'AlexanderBrown';
    const preferred = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(5));
    const longer = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(13.2));
    const longest = makeEntry(tmpDir, speaker, '00002CBC', 1, makeSpeechLike(13.8));
    const db = createMockDb() as unknown as import('../../db').Tx;

    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: preferred,
      getFallbackEntries: () => [longer, longest],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });

    expect(result?.pick).toEqual({ lineKey: '00002CBB', variant: 1, originPlugin: null });
    // Three ffmpeg decodes of 5–14 s clips exceed Jest's 5 s default on Windows.
  }, 20_000);

  it('prefers the 8–12s clip whose speaking rate is closer to 5 syl/s', async () => {
    const speaker = 'AlexanderBrown';
    const preferred = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(10));
    const sibling = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(10));
    const db = createMockDb() as unknown as import('../../db').Tx;
    const pace = (syllables: number) => Array.from({ length: syllables }, () => 'go').join(' ');

    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: preferred,
      getFallbackEntries: () => [sibling],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
      getSourceText: (formid) => (formid === '00002CBA' ? pace(80) : pace(50)),
    });

    expect(result?.pick).toEqual({ lineKey: '00002CBB', variant: 1, originPlugin: null });
  });

  it('scans sibling entries when the current line is too short to use', async () => {
    const speaker = 'AlexanderBrown';
    const preferred = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(0.4));
    const sibling = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(10));
    let fallbackCalled = false;
    const db = createMockDb() as unknown as import('../../db').Tx;

    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: preferred,
      getFallbackEntries: () => {
        fallbackCalled = true;
        return [sibling];
      },
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });

    expect(result?.source).toBe('auto');
    expect(result?.pick).toEqual({ lineKey: '00002CBB', variant: 1, originPlugin: null });
    expect(fallbackCalled).toBe(true);
  });

  it('never picks a clip that has no dialogue text', async () => {
    const speaker = 'AlexanderBrown';
    const orphan = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(5));
    const withText = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(5));
    const db = createMockDb() as unknown as import('../../db').Tx;

    const result = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: orphan,
      getFallbackEntries: () => [withText],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
      isEligible: (lineKey) => lineKey !== '00002CBA',
    });

    expect(result?.pick).toEqual({ lineKey: '00002CBB', variant: 1, originPlugin: null });
  });

  it('drops a saved pick that lost its dialogue text', async () => {
    const speaker = 'AlexanderBrown';
    const orphan = makeEntry(tmpDir, speaker, '00002CBA', 1, makeSpeechLike(5));
    const withText = makeEntry(tmpDir, speaker, '00002CBB', 1, makeSpeechLike(5));
    const db = createMockDb() as unknown as import('../../db').Tx;

    const saved = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: orphan,
      getFallbackEntries: () => [withText],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
    });
    expect(saved?.pick.lineKey).toBe('00002CBA');

    const reresolved = await resolveSpeakerReferenceForSpeaker({
      db,
      modId,
      speakerKey: speaker,
      preferredEntry: orphan,
      getFallbackEntries: () => [withText],
      packageDir: tmpDir,
      pluginRelPath: 'Data/Mod.esp',
      isEligible: (lineKey) => lineKey !== '00002CBA',
    });

    expect(reresolved?.pick).toEqual({ lineKey: '00002CBB', variant: 1, originPlugin: null });
  });

  it('scores an 8–12s speech clip as a usable reference', () => {
    const speechScore = scoreReferencePcm(makeSpeechLike(10), SAMPLE_RATE);
    expect(speechScore).toBeGreaterThanOrEqual(AUTO_SELECT_GOOD_ENOUGH_SCORE);
  });
});
