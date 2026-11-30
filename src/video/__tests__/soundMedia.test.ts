import { describe, expect, it } from '@jest/globals';
import { mediaBaseName, mediaKindOf, mediaPackPath, soundAssetName } from '../soundMedia';
import { videoPhraseEdid, videoPhrasePath, parseVideoPhrasePath } from '../videoRecords';

const sound = { dir: 'Sound/FX', extensions: ['.xwm', '.wav'] };
const media = { videoDir: 'Data/Video', videoExtensions: ['.bk2'], packDir: 'Video', sound };
const COMMERCIAL = 'Sound/FX/OBJ/Television/OBJ_Television_Commercial_FatMan_01.xwm';

describe('sound media', () => {
  it('tells a sound (a data path) from a video (a bare file name)', () => {
    expect(mediaKindOf('Intro_ru.bk2')).toBe('video');
    expect(mediaKindOf(COMMERCIAL)).toBe('sound');
  });

  it('normalizes the path a user gives to the folder and slashes the game uses', () => {
    expect(
      soundAssetName(
        'Data\\sound\\fx\\OBJ\\Television\\OBJ_Television_Commercial_FatMan_01.xwm',
        sound,
      ),
    ).toBe(COMMERCIAL);
    expect(soundAssetName(`/${COMMERCIAL}`, sound)).toBe(COMMERCIAL);
  });

  it('refuses a path outside the sound folder, a folder alone, an escape or another format', () => {
    expect(
      soundAssetName('Sound/Voice/Fallout4.esm/NPCMTVAnchorman/00046D71_1.fuz', sound),
    ).toBeNull();
    expect(soundAssetName('Sound/FX', sound)).toBeNull();
    expect(soundAssetName('Sound/FX/../Voice/x.xwm', sound)).toBeNull();
    expect(soundAssetName('Sound/FX/OBJ/Television/notes.txt', sound)).toBeNull();
    expect(soundAssetName('Sound/FX/OBJ/Television/noext', sound)).toBeNull();
  });

  it('ships a video under the pack folder and a sound at its own path', () => {
    expect(mediaPackPath(media, 'Intro_ru.bk2')).toBe('Video/Intro_ru.bk2');
    expect(mediaPackPath(media, COMMERCIAL)).toBe(COMMERCIAL);
  });

  it("names a sound's phrases by its file and keeps the path round-trippable", () => {
    expect(mediaBaseName(COMMERCIAL)).toBe('OBJ_Television_Commercial_FatMan_01.xwm');
    expect(videoPhraseEdid(COMMERCIAL, 3)).toBe('OBJ_Television_Commercial_FatMan_01#003');
    expect(parseVideoPhrasePath(videoPhrasePath(COMMERCIAL, 3))).toEqual({
      fileName: COMMERCIAL,
      idx: 3,
    });
  });
});
