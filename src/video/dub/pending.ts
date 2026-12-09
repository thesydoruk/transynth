/**
 * The mod's videos and sounds that a `changed` dub would give a new take: their
 * speech is separated, no job holds them, and a translated phrase has no take or
 * one made for other text, timing or speaker. "Missing only" queues a dub for each,
 * so a voiced commercial in `Sound/FX` is not left behind with the dialogue done.
 */
import type { Tx } from '../../db';
import { videoAudioFile } from '../audioStore';
import { listVideoAssets } from '../db';
import { listVideoSegments } from '../segments';
import { VIDEO_BUSY_STATUSES, type VideoAssetRow } from '../types';
import { takeIsStale, takeTextOf } from './synthesize';

export const listVideoAssetsToDub = async (
  db: Tx,
  modId: number,
  tgtLang: string,
): Promise<VideoAssetRow[]> => {
  const due: VideoAssetRow[] = [];
  for (const asset of await listVideoAssets(db, modId)) {
    if (VIDEO_BUSY_STATUSES.has(asset.status)) continue;
    if (!videoAudioFile(asset, 'speech', tgtLang)) continue;
    const segments = await listVideoSegments(db, asset.id, tgtLang);
    const stale = segments.some((seg) => {
      const text = takeTextOf(seg);
      return text != null && takeIsStale(seg, text);
    });
    if (stale) due.push(asset);
  }
  return due;
};
