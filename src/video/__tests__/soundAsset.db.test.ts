import { afterAll, describe, expect, it, jest } from '@jest/globals';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'sound-asset-'));
process.env.VIDEO_UPLOAD_DIR = uploads;
// The setup file has loaded `paths` already; reload it so the upload dir above applies.
jest.resetModules();

await import('../../games');
const { insertMod, useTestDb } = await import('../../testing/testDb');
const { addSoundAsset } = await import('../addSound');
const { getVideoAsset } = await import('../db');
const { packVideo } = await import('../pack');
const { resolveVideoAudioPath, videoFile, videoPackedFile } = await import('../audioStore');
type VideoAssetRow = import('../types').VideoAssetRow;

const COMMERCIAL = 'Sound/FX/OBJ/Television/OBJ_Television_Commercial_FatMan_01.xwm';

afterAll(() => fs.rmSync(uploads, { recursive: true, force: true }));

const gameFile = (name: string, body: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sound-asset-src-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  return file;
};

describe('sound assets', () => {
  const db = useTestDb();

  it('registers a sound by its data path, keeps the file by hash and reads it once', async () => {
    const modId = await insertMod(db(), { name: 'Fallout4', game: 'fo4' });
    const file = gameFile('OBJ_Television_Commercial_FatMan_01.xwm', 'XWMA commercial');
    const ingested: VideoAssetRow[] = [];
    const ingest = async (_db: unknown, asset: VideoAssetRow) => {
      ingested.push(asset);
    };

    const asset = await addSoundAsset(
      db(),
      { modId, filePath: file, assetPath: `Data\\${COMMERCIAL.replace(/\//g, '\\')}` },
      ingest,
    );
    expect(asset).toMatchObject({
      mod_id: modId,
      file_name: COMMERCIAL,
      fingerprint: crypto.createHash('sha1').update('XWMA commercial').digest('hex'),
      byte_size: 15,
      status: 'registered',
    });
    expect(fs.readFileSync(videoFile(asset)!, 'utf8')).toBe('XWMA commercial');
    expect(ingested.map((a) => a.id)).toEqual([asset.id]);

    // The same file again is the same asset.
    const again = await addSoundAsset(
      db(),
      { modId, filePath: file, assetPath: COMMERCIAL },
      ingest,
    );
    expect(again.id).toBe(asset.id);
    const { rows } = await db().query(`SELECT count(*)::int AS n FROM video_assets`);
    expect(rows[0].n).toBe(1);
  });

  it('refuses a path outside the sound folder and a file of another format', async () => {
    const modId = await insertMod(db(), { game: 'fo4' });
    const xwm = gameFile('a.xwm', 'XWMA');
    const ingest = async () => undefined;
    await expect(
      addSoundAsset(db(), { modId, filePath: xwm, assetPath: 'Video/a.xwm' }, ingest),
    ).rejects.toThrow(/not a .* file under Sound\/FX/);
    await expect(
      addSoundAsset(
        db(),
        { modId, filePath: gameFile('a.wav', 'RIFF'), assetPath: 'Sound/FX/a.xwm' },
        ingest,
      ),
    ).rejects.toThrow(/differ in format/);
    expect(
      (await db().query(`SELECT 1 FROM video_assets WHERE mod_id = $1`, [modId])).rows,
    ).toHaveLength(0);
  });

  it("encodes a sound's dub at its own path instead of writing it into a video", async () => {
    const modId = await insertMod(db(), { game: 'fo4' });
    const asset = await addSoundAsset(
      db(),
      { modId, filePath: gameFile('c.xwm', 'XWMA original'), assetPath: COMMERCIAL },
      async () => undefined,
    );
    const dubRel = `assets/${asset.id}/dub_uk.wav`;
    fs.mkdirSync(path.dirname(resolveVideoAudioPath(dubRel)), { recursive: true });
    // A 48 kHz 16-bit stereo header is all the Bink check before packing reads.
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(2, 22);
    header.writeUInt32LE(48000, 24);
    header.writeUInt32LE(192000, 28);
    header.writeUInt16LE(4, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    fs.writeFileSync(resolveVideoAudioPath(dubRel), header);
    await db().query(
      `UPDATE video_assets SET track_ids = '[0]', dub_rel_path = $2, dub_version = 'v1',
              status = 'dubbed' WHERE id = $1`,
      [asset.id, dubRel],
    );

    const encoded: Array<[string, string]> = [];
    const outcome = await packVideo(db(), {
      videoId: asset.id,
      mix: async () => {
        throw new Error('a sound has no video to mix into');
      },
      encodeSound: async (dub, out) => {
        encoded.push([dub, out]);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, 'XWMA dub');
        return 8;
      },
    });

    expect(outcome.packedRelPath).toBe(path.join('assets', String(asset.id), COMMERCIAL));
    expect(encoded).toEqual([
      [resolveVideoAudioPath(dubRel), resolveVideoAudioPath(outcome.packedRelPath)],
    ]);
    const packed = (await getVideoAsset(db(), asset.id))!;
    expect(packed).toMatchObject({ status: 'packed', packed_version: 'v1' });
    expect(fs.readFileSync(videoPackedFile(packed)!, 'utf8')).toBe('XWMA dub');
  });
});
