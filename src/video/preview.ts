/**
 * A video the browser can play: the editor's preview of a cutscene.
 *
 * Browsers play no Bink, and FFmpeg cannot decode a Bink 2 picture, so the tools
 * pool makes the preview (`POST /v1/binkpreview`: RAD's BinkConv, then H.264 at
 * up to 720 lines). It carries the dub once the video has one, the original
 * narration before that, and is kept as `assets/<id>/preview-<dub>.mp4`: a new dub
 * names a new file, and the one it replaces is removed once the new one is made.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../db';
import { log } from '../logger';
import { resolveVideoAudioPath, videoAssetRelDir, videoAudioFile, videoFile } from './audioStore';
import { getVideoAsset } from './db';
import { runOnToolsPool } from './pack';
import { binkPreviewViaRemote, type BinkPreviewRequest } from './pack/binkMixClient';
import type { VideoAssetRow } from './types';

const PREVIEW_PREFIX = 'preview-';

type PreviewKey = Pick<VideoAssetRow, 'id' | 'dub_version'>;

/** Which sound the preview carries: the dub's version, or `source` before the first dub. */
const soundKey = (asset: PreviewKey): string =>
  asset.dub_version ? asset.dub_version.slice(0, 16) : 'source';

export const videoPreviewRelPath = (asset: PreviewKey): string =>
  path.join(videoAssetRelDir(asset), `${PREVIEW_PREFIX}${soundKey(asset)}.mp4`);

/** The preview of the video's current sound, or null until one is made. */
export const videoPreviewFile = (asset: PreviewKey): string | null => {
  const file = resolveVideoAudioPath(videoPreviewRelPath(asset));
  return fs.existsSync(file) ? file : null;
};

/** The sound the preview carries: the dub when there is one, else the original narration. */
const previewSound = (asset: VideoAssetRow): string | null =>
  videoAudioFile(asset, 'dub') ?? videoAudioFile(asset, 'source');

/** Why no preview can be made of this video now, or null when one can. */
export const previewProblem = (asset: VideoAssetRow): string | null => {
  if (!videoFile(asset)) return 'The video file is not on the server';
  if (!previewSound(asset)) return 'The video has no audio on the server yet';
  return null;
};

export type MakePreviewOptions = {
  videoId: number;
  /** The call to the tools host; the pool's own by default. */
  convert?: (req: BinkPreviewRequest) => Promise<number>;
};

export type MakePreviewOutcome = { previewRelPath: string; bytes: number; reused: boolean };

export const makeVideoPreview = async (
  db: Tx,
  opts: MakePreviewOptions,
): Promise<MakePreviewOutcome> => {
  const asset = await getVideoAsset(db, opts.videoId);
  if (!asset) throw new Error(`Video #${opts.videoId} not found`);
  const previewRelPath = videoPreviewRelPath(asset);
  const existing = videoPreviewFile(asset);
  if (existing) return { previewRelPath, bytes: fs.statSync(existing).size, reused: true };

  const problem = previewProblem(asset);
  if (problem) throw new Error(`Video #${asset.id} ${asset.file_name}: ${problem}`);
  const outPath = resolveVideoAudioPath(previewRelPath);
  const req = { videoPath: videoFile(asset)!, soundPath: previewSound(asset)!, outPath };
  const bytes = await (
    opts.convert ??
    ((r: BinkPreviewRequest) =>
      runOnToolsPool('Bink preview', (host) => binkPreviewViaRemote(host, r)))
  )(req);

  // The previews of earlier sounds are dead weight once this one exists.
  const dir = path.dirname(outPath);
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(PREVIEW_PREFIX) && name !== path.basename(outPath)) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
  log.info(`Video #${asset.id} ${asset.file_name}: preview ${soundKey(asset)}, ${bytes} bytes`);
  return { previewRelPath, bytes, reused: false };
};
