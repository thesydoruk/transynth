import { afterAll, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../../games';
import { PATHS } from '../../paths';
import { insertMod, useTestDb } from '../../testing/testDb';
import { useTestApp } from '../../testing/testApp';
import { registerModVideoPreviewRoutes } from '../../web/routes/mods/videoPreview';
import { resolveVideoAudioPath, videoFileRelPath } from '../audioStore';
import { getVideoAsset, registerVideoAsset, setVideoAssetAudio } from '../db';
import { makeVideoPreview, videoPreviewRelPath } from '../preview';

const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'video-preview-'));
PATHS.videoUploads = uploads;

const intro = {
  fileName: 'Intro_ru.bk2',
  byteSize: 366088784,
  fingerprint: 'abc123',
  agentKey: 'gaming-pc',
};

const put = (rel: string, content: string) => {
  const file = resolveVideoAudioPath(rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

describe('video preview', () => {
  const db = useTestDb();
  const app = useTestApp(db, registerModVideoPreviewRoutes);
  let modId: number;
  beforeEach(async () => {
    modId = await insertMod(db(), { name: 'Fallout4' });
  });
  afterAll(() => fs.rmSync(uploads, { recursive: true, force: true }));

  /** A video whose file and narration are on the server, as after the agent's upload. */
  const uploaded = async () => {
    const asset = await registerVideoAsset(db(), modId, intro);
    put(videoFileRelPath(asset), 'BINK-video');
    const narration = path.join('src', asset.fingerprint, 'source.wav');
    put(narration, 'RIFF');
    await setVideoAssetAudio(db(), asset.id, narration);
    return (await getVideoAsset(db(), asset.id))!;
  };

  it('makes the preview with the dub once there is one, and drops the earlier one', async () => {
    const asset = await uploaded();
    const sounds: string[] = [];
    const convert = async (req: { soundPath: string; outPath: string }) => {
      sounds.push(path.basename(req.soundPath));
      fs.mkdirSync(path.dirname(req.outPath), { recursive: true });
      fs.writeFileSync(req.outPath, 'MP4');
      return 3;
    };
    const first = await makeVideoPreview(db(), { videoId: asset.id, convert });
    expect(first).toMatchObject({ reused: false, bytes: 3 });
    expect(first.previewRelPath).toMatch(/preview-source\.mp4$/);
    expect(await makeVideoPreview(db(), { videoId: asset.id, convert })).toMatchObject({
      reused: true,
    });

    put(`assets/${asset.id}/dub_uk.wav`, 'RIFF-dub');
    await db().query(
      `UPDATE video_assets SET dub_rel_path = $2, dub_version = 'v2abc', status = 'dubbed' WHERE id = $1`,
      [asset.id, `assets/${asset.id}/dub_uk.wav`],
    );
    const dubbed = await makeVideoPreview(db(), { videoId: asset.id, convert });
    expect(dubbed.previewRelPath).toMatch(/preview-v2abc\.mp4$/);
    expect(sounds).toEqual(['source.wav', 'dub_uk.wav']);
    expect(fs.existsSync(resolveVideoAudioPath(first.previewRelPath))).toBe(false);
  });

  it('serves a made preview in byte ranges, and says why none can be made', async () => {
    const asset = await uploaded();
    const url = `/api/mods/${modId}/video/${asset.id}/preview`;
    expect((await app().inject({ method: 'GET', url: `${url}.mp4` })).statusCode).toBe(404);

    put(videoPreviewRelPath(asset), '0123456789');
    expect((await app().inject({ method: 'POST', url })).json()).toEqual({ ready: true });
    const whole = await app().inject({ method: 'GET', url: `${url}.mp4` });
    expect(whole.statusCode).toBe(200);
    expect(whole.headers['accept-ranges']).toBe('bytes');
    const part = await app().inject({
      method: 'GET',
      url: `${url}.mp4`,
      headers: { range: 'bytes=2-5' },
    });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-5/10');
    expect(part.body).toBe('2345');

    const bare = await registerVideoAsset(db(), modId, {
      ...intro,
      fileName: 'B.bk2',
      fingerprint: 'b',
    });
    const refused = await app().inject({
      method: 'POST',
      url: `/api/mods/${modId}/video/${bare.id}/preview`,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatch(/not on the server/);
  });
});
