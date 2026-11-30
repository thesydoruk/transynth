/**
 * Register one sound effect of a mod as a sound asset, by hand.
 *
 * The file is the game's own, taken out of its archive (`Fallout4 - Sounds.ba2`
 * is not synced by the agent), and the path is where it sits inside the data
 * folder; the dub ships at that path. From here the asset is a video in all
 * but name: the server decodes it to `source.wav`, and the media tab separates,
 * translates and dubs it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../db';
import { gamePlugin } from '../games/registry';
import { ensureDir } from '../utils/file';
import { resolveVideoAudioPath, videoFile, videoFileRelPath } from './audioStore';
import { getVideoAsset, registerVideoAsset } from './db';
import { ingestVideoFile } from './ingest';
import { soundAssetName } from './soundMedia';
import type { VideoAssetRow } from './types';

export type AddSoundAssetInput = {
  modId: number;
  /** The sound file on this machine, byte for byte as the game ships it. */
  filePath: string;
  /** Its path inside the data folder (`Sound/FX/OBJ/Television/…_01.xwm`). */
  assetPath: string;
};

export const addSoundAsset = async (
  db: Tx,
  input: AddSoundAssetInput,
  ingest: (db: Tx, asset: VideoAssetRow) => Promise<unknown> = ingestVideoFile,
): Promise<VideoAssetRow> => {
  const { rows } = await db.query<{ game: string }>(`SELECT game FROM mods WHERE id = $1`, [
    input.modId,
  ]);
  if (!rows[0]) throw new Error(`Mod #${input.modId} not found`);
  const sound = gamePlugin(rows[0].game).media?.sound;
  if (!sound) throw new Error(`${rows[0].game} declares no sound media`);
  const fileName = soundAssetName(input.assetPath, sound);
  if (!fileName) {
    throw new Error(
      `${input.assetPath} is not a ${sound.extensions.join('/')} file under ${sound.dir}`,
    );
  }
  if (path.extname(input.filePath).toLowerCase() !== path.extname(fileName).toLowerCase()) {
    throw new Error(`${input.filePath} and ${fileName} differ in format`);
  }

  const bytes = fs.readFileSync(input.filePath);
  const asset = await registerVideoAsset(db, input.modId, {
    fileName,
    byteSize: bytes.length,
    fingerprint: crypto.createHash('sha1').update(bytes).digest('hex'),
    agentKey: null,
  });
  if (!videoFile(asset)) {
    const dest = resolveVideoAudioPath(videoFileRelPath(asset));
    ensureDir(path.dirname(dest));
    fs.writeFileSync(dest, bytes);
  }
  await ingest(db, asset);
  return (await getVideoAsset(db, asset.id)) ?? asset;
};
