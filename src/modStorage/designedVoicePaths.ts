/**
 * Where designed voices and the lines converted into them live in mod storage:
 *
 *   _designed_voice/{game}/designs/{id}.flac
 *   _designed_voice/{game}/converted/{designId}/{sha1[0:2]}/{sha1}-{version[0:16]}.flac
 *
 * Every part ends up in a file name, so anything but the expected alphabet throws.
 */
import path from 'node:path';
import { modStorageRoot } from './paths';

export const designedVoiceRoot = (): string => path.join(modStorageRoot(), '_designed_voice');

const gameDir = (game: string): string => {
  const key = game.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(key)) throw new Error(`Invalid reference game key: ${key}`);
  return path.join(designedVoiceRoot(), key);
};

const designIdPart = (designId: number | string): string => {
  const id = String(designId).trim();
  if (!/^[1-9][0-9]{0,17}$/.test(id)) throw new Error(`Invalid voice design id: ${id}`);
  return id;
};

/** The sample of one designed voice. */
export const voiceDesignAudioPath = (key: { game: string; designId: number | string }): string =>
  path.join(gameDir(key.game), 'designs', `${designIdPart(key.designId)}.flac`);

export type ConvertedClipKey = {
  /** Reference game key (`referenceGameKey`). */
  game: string;
  designId: number | string;
  /** SHA-1 of the original voice file. */
  sourceSha1: string;
  /** Hash of the conversion settings (`voiceConversionVersion`). */
  vcVersion: string;
};

/** Everything converted into one designed voice; removed with the voice. */
export const convertedClipsDir = (key: { game: string; designId: number | string }): string =>
  path.join(gameDir(key.game), 'converted', designIdPart(key.designId));

/** One original line converted into one designed voice. */
export const convertedClipPath = (key: ConvertedClipKey): string => {
  const sha1 = key.sourceSha1.trim().toLowerCase();
  const version = key.vcVersion.trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(sha1)) throw new Error(`Invalid source SHA-1: ${sha1}`);
  if (!/^[0-9a-f]{16,}$/.test(version)) throw new Error(`Invalid conversion version: ${version}`);
  return path.join(
    gameDir(key.game),
    'converted',
    designIdPart(key.designId),
    sha1.slice(0, 2),
    `${sha1}-${version.slice(0, 16)}.flac`,
  );
};
