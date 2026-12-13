import { describe, expect, it } from '@jest/globals';
import type pg from 'pg';
import { insertMod, useTestDb } from '../../testing/testDb';
import { listVoiceReuseDonorModIds } from '../voiceReuseDonors';

const stamp = async (db: pg.Pool, modId: number, lineKey: string, lang = 'uk'): Promise<void> => {
  await db.query(
    `INSERT INTO voice_synthesis_state
       (mod_id, line_key, variant, target_lang, speaker_key, origin_plugin, tts_text_version)
     VALUES ($1, $2, 1, $3, 'MaleBoston', 'mod.esp', 'v1')`,
    [modId, lineKey, lang],
  );
};

describe('listVoiceReuseDonorModIds', () => {
  const db = useTestDb();

  it('offers the mods of the same game that share a line key, in the same language', async () => {
    const dest = await insertMod(db(), { game: 'fo4' });
    const sameGame = await insertMod(db(), { game: 'fo4' });
    const otherLine = await insertMod(db(), { game: 'fo4' });
    const otherLang = await insertMod(db(), { game: 'fo4' });
    // A Starfield FormID that happens to equal a Fallout 4 one.
    const otherGame = await insertMod(db(), { game: 'sf1' });
    await stamp(db(), dest, '011111');
    await stamp(db(), sameGame, '011111');
    await stamp(db(), otherLine, '0ABCDE');
    await stamp(db(), otherLang, '011111', 'de');
    await stamp(db(), otherGame, '011111');

    const donors = await listVoiceReuseDonorModIds(
      db(),
      { modId: dest, game: 'fo4', lines: [{ lineKey: '011111' }, { lineKey: '022222' }] },
      ' UK ',
    );

    expect(donors).toEqual([sameGame]);
  });

  it('puts other versions of the mod first, and only those of its game', async () => {
    const dest = await insertMod(db(), { name: 'Depravity', versionHash: 'v3', game: 'fo4' });
    const older = await insertMod(db(), { name: 'Depravity', versionHash: 'v2', game: 'fo4' });
    const namesake = await insertMod(db(), { name: 'Depravity', versionHash: 'v1', game: 'sf1' });
    const sharing = await insertMod(db(), { game: 'fo4' });
    await stamp(db(), sharing, '011111');
    await stamp(db(), namesake, '011111');

    const donors = await listVoiceReuseDonorModIds(
      db(),
      { modId: dest, game: 'fo4', lines: [{ lineKey: '011111' }] },
      'uk',
    );

    expect(donors).toEqual([older, sharing]);
  });

  it('takes the donors the caller named as they are, without the mod itself', async () => {
    const dest = await insertMod(db(), { game: 'fo4' });

    const donors = await listVoiceReuseDonorModIds(
      db(),
      { modId: dest, game: 'fo4', lines: [] },
      'uk',
      [7, dest, 7, 0, 9],
    );

    expect(donors).toEqual([7, 9]);
  });

  it('asks nothing about line keys when the mod has no lines', async () => {
    const dest = await insertMod(db(), { game: 'fo4' });
    const other = await insertMod(db(), { game: 'fo4' });
    await stamp(db(), other, '011111');

    expect(
      await listVoiceReuseDonorModIds(db(), { modId: dest, game: 'fo4', lines: [] }, 'uk'),
    ).toEqual([]);
  });
});
