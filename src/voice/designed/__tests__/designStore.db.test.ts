import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from '@jest/globals';
import { referenceGameKey } from '../../../games/referenceKey';
import { PATHS } from '../../../paths';
import { useTestDb } from '../../../testing/testDb';
import { sha1Hex } from '../../../utils/hash';
import {
  countConvertedClips,
  findConvertedClips,
  saveConvertedClip,
  voiceConversionVersion,
} from '../convertedClips';
import {
  assignVoiceDesign,
  createVoiceDesign,
  deleteVoiceDesign,
  findAssignedVoiceDesigns,
  getVoiceDesign,
  listVoiceDesigns,
  saveMatchedEffect,
  setVoiceDesignEffect,
  unassignVoiceDesign,
  type MatchedEffect,
} from '../designStore';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'transynth-designed-voice-'));
const realModUploads = PATHS.modUploads;
PATHS.modUploads = path.join(tmp, 'mod');

const GAME = 'fo4';
const VERSION = voiceConversionVersion();
const LINE = sha1Hex('the original line');

describe('designed voice store', () => {
  const db = useTestDb();

  beforeEach(() => {
    fs.rmSync(PATHS.modUploads, { recursive: true, force: true });
  });

  afterAll(() => {
    PATHS.modUploads = realModUploads;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const design = (sample = 'a voice', game = GAME) =>
    createVoiceDesign(db(), {
      game,
      origin: 'designed',
      audio: Buffer.from(sample),
      durationSec: 21.5,
      label: ' Gruff man ',
      instruct: 'A gruff middle-aged man.',
      pitchSt: 11.25,
      embedding: [0.6, -0.8],
      embeddingModel: 'ecapa',
    });

  it('keeps the sample under the id of its row', async () => {
    const made = await design();

    expect(made).toMatchObject({
      game: referenceGameKey(GAME),
      origin: 'designed',
      label: 'Gruff man',
      instruct: 'A gruff middle-aged man.',
      refText: null,
      audioSha1: sha1Hex('a voice'),
      fileSize: 7,
      durationSec: 21.5,
      pitchSt: 11.25,
      embeddingModel: 'ecapa',
    });
    expect(made.embedding?.[1]).toBeCloseTo(-0.8);
    expect(fs.readFileSync(made.absPath, 'utf8')).toBe('a voice');
    expect(fs.readdirSync(path.dirname(made.absPath))).toEqual([`${made.id}.flac`]);
    expect(await getVoiceDesign(db(), made.id)).toEqual(made);
    expect(await listVoiceDesigns(db(), GAME)).toEqual([made]);
    expect(await listVoiceDesigns(db(), 'sf1')).toEqual([]);
  });

  it('gives a speaker one voice of its own game, whatever the case of the key', async () => {
    const first = await design('first');
    const second = await design('second');
    const foreign = await design('foreign', 'sf1');

    await assignVoiceDesign(db(), {
      game: GAME,
      speakerKey: 'MaleBoston',
      designId: first.id,
      actorSimilarity: 0.12,
      actorPitchSt: 14,
    });
    await assignVoiceDesign(db(), { game: GAME, speakerKey: 'maleboston', designId: second.id });
    await expect(
      assignVoiceDesign(db(), { game: GAME, speakerKey: 'Piper', designId: foreign.id }),
    ).rejects.toThrow(/does not exist for game/);

    const assigned = await findAssignedVoiceDesigns(db(), GAME, ['MALEBOSTON', 'Piper']);
    expect([...assigned.keys()]).toEqual(['maleboston']);
    expect(assigned.get('maleboston')).toMatchObject({
      design: { id: second.id },
      actorSimilarity: null,
    });
    expect((await findAssignedVoiceDesigns(db(), GAME)).size).toBe(1);

    expect(await deleteVoiceDesign(db(), second.id)).toBe('assigned');
    expect(await unassignVoiceDesign(db(), GAME, 'MaleBoston')).toBe(true);
    expect(await unassignVoiceDesign(db(), GAME, 'MaleBoston')).toBe(false);
  });

  it('keeps one converted clip per line, design and conversion version', async () => {
    const voice = await design();
    const set = { game: GAME, designId: voice.id, vcVersion: VERSION };

    const stored = await saveConvertedClip(db(), {
      ...set,
      sourceSha1: LINE.toUpperCase(),
      audio: Buffer.from('converted'),
      durationSec: 3.2,
    });
    await saveConvertedClip(db(), { ...set, sourceSha1: LINE, audio: Buffer.from('again') });
    await saveConvertedClip(db(), {
      ...set,
      vcVersion: voiceConversionVersion({ steps: 10 }),
      sourceSha1: LINE,
      audio: Buffer.from('ten steps'),
    });

    expect(fs.readFileSync(stored, 'utf8')).toBe('again');
    expect(await countConvertedClips(db(), set)).toBe(1);
    const found = await findConvertedClips(db(), {
      ...set,
      sourceSha1s: [LINE, sha1Hex('another line')],
    });
    expect([...found.values()]).toEqual([{ sourceSha1: LINE, durationSec: null, absPath: stored }]);

    // A row whose file is gone holds nothing.
    fs.rmSync(stored);
    expect((await findConvertedClips(db(), { ...set, sourceSha1s: [LINE] })).size).toBe(0);
  });

  it('removes a voice with its sample and everything converted into it', async () => {
    const voice = await design();
    const set = { game: GAME, designId: voice.id, vcVersion: VERSION };
    const clip = await saveConvertedClip(db(), {
      ...set,
      sourceSha1: LINE,
      audio: Buffer.from('converted'),
    });

    expect(await deleteVoiceDesign(db(), voice.id)).toBe('deleted');
    expect(await deleteVoiceDesign(db(), voice.id)).toBe('missing');
    expect(fs.existsSync(voice.absPath)).toBe(false);
    expect(fs.existsSync(clip)).toBe(false);
    expect(await countConvertedClips(db(), set)).toBe(0);
  });

  it('switches a matched effect on and off, and forgets the chain on request', async () => {
    const voice = await design();
    await assignVoiceDesign(db(), { game: GAME, speakerKey: 'Robot', designId: voice.id });
    const matched: MatchedEffect = {
      chain: [{ type: 'ring' }],
      designId: voice.id,
      distanceBefore: 0.4,
      distanceAfter: 0.2,
      blocks: { ring: 0.5 },
      model: 'afx-rep',
      fitter: 'cma-sparse-1',
      options: {},
      sources: [],
      seconds: 1,
      matchedAt: '2026-12-09T00:00:00Z',
    };
    const effectOf = async () => (await findAssignedVoiceDesigns(db(), GAME)).get('robot');

    expect(await setVoiceDesignEffect(db(), GAME, 'Robot', 'matched')).toBe(false);
    expect(await saveMatchedEffect(db(), GAME, 'Robot', matched, true)).toBe(true);
    expect(await effectOf()).toMatchObject({
      effect: 'matched',
      matchedEffect: { designId: voice.id },
    });

    expect(await setVoiceDesignEffect(db(), GAME, 'Robot', null)).toBe(true);
    expect(await effectOf()).toMatchObject({ effect: null, matchedEffect: { designId: voice.id } });

    expect(
      await setVoiceDesignEffect(db(), GAME, 'Robot', 'matched', { forgetMatched: true }),
    ).toBe(false);
    expect(
      await setVoiceDesignEffect(db(), GAME, 'Robot', 'creature', { forgetMatched: true }),
    ).toBe(true);
    expect(await effectOf()).toMatchObject({ effect: 'creature', matchedEffect: null });
  });
});
