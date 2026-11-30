/**
 * Sound media: speech mixed into a game's sound effects (Fallout 4's TV
 * commercial), dubbed the way a cutscene is.
 *
 * A sound is a `video_assets` row like a video, so separation, phrases,
 * translation, takes and the mix apply unchanged. It is named by its path
 * inside the data folder (`Sound/FX/OBJ/Television/…_01.xwm`), a video by its
 * bare file name — the `/` tells them apart (a video manifest refuses one). The
 * dub is encoded back into the sound's own format and ships at that path.
 */
import type { GameMediaAdapter, GameSoundMedia } from '../games/contract';

export type MediaKind = 'video' | 'sound';

export const mediaKindOf = (fileName: string): MediaKind =>
  fileName.includes('/') ? 'sound' : 'video';

export const isSoundAssetName = (fileName: string): boolean => mediaKindOf(fileName) === 'sound';

/**
 * A sound's asset name from a path the user gave: `/`-separated, inside the
 * game's sound folder (`Data/` and case of the folder forgiven), with an
 * extension the game's sounds have. Null when it is none of that.
 */
export const soundAssetName = (raw: string, sound: GameSoundMedia): string | null => {
  const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() === 'data') parts.shift();
  const dir = sound.dir.split('/').filter(Boolean);
  if (parts.length <= dir.length) return null;
  if (dir.some((name, i) => parts[i]!.toLowerCase() !== name.toLowerCase())) return null;
  if (parts.some((name) => name === '.' || name === '..')) return null;
  const file = parts[parts.length - 1]!;
  const ext = file.slice(file.lastIndexOf('.')).toLowerCase();
  if (!file.includes('.') || !sound.extensions.includes(ext)) return null;
  return [...dir, ...parts.slice(dir.length)].join('/');
};

/** Where a dubbed asset goes inside the langpack: a video under the pack folder, a sound at its own path. */
export const mediaPackPath = (media: GameMediaAdapter, fileName: string): string =>
  isSoundAssetName(fileName) ? fileName : `${media.packDir}/${fileName}`;

/** The file name alone, for labels and EDIDs (`…_FatMan_01.xwm`). */
export const mediaBaseName = (fileName: string): string =>
  fileName.slice(fileName.lastIndexOf('/') + 1);
