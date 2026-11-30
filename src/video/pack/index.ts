/**
 * Write a video's finished dub into the asset's own copy of the video.
 *
 * Bink 2 is written by RAD's tools alone, which run under Wine in
 * bethesda-tools (the `tools` pool): the video and the dub go there, the
 * mixed video comes back as `assets/<id>/<file name>` and `packed_version`
 * records which dub it carries. The mod's langpack takes the video from these
 * copies; the game's own file is never touched. A sound asset (`Sound/FX/…`)
 * has no video to write into: its dub is encoded in the sound's own format
 * (`soundPack.ts`) and kept at the same place.
 */
import fs from 'node:fs';
import type { Tx } from '../../db';
import { log } from '../../logger';
import { ensureDependencyHealthy } from '../../pipeline/waitForHealthy';
import { servicePool } from '../../services/pools';
import { resolveVideoAudioPath, videoFile, videoPackedRelPath } from '../audioStore';
import { getVideoAsset, setVideoAssetPacked, setVideoAssetStatus } from '../db';
import { binkMixViaRemote, type BinkMixRequest } from './binkMixClient';
import { isSoundAssetName } from '../soundMedia';
import { encodeSoundDub } from './soundPack';
import { assertBinkSound } from './wavFormat';

export type PackVideoOptions = {
  videoId: number;
  signal?: AbortSignal;
  /** The call to the tools host; the pool's own by default. */
  mix?: (req: BinkMixRequest) => Promise<number>;
  /** A sound asset's encoder (mix → the sound's format); `encodeSoundDub` by default. */
  encodeSound?: (dubWav: string, outPath: string) => Promise<number>;
};

export type PackVideoOutcome = { packedRelPath: string; dubVersion: string; bytes: number };

/**
 * One call to the tools pool, tried twice: on the first production run the first
 * pass on each host hung until the timeout and the retry went through in seconds,
 * so a transport error or a timeout is not the end of the job.
 */
export const runOnToolsPool = async <T>(
  label: string,
  call: (host: string) => Promise<T>,
): Promise<T> => {
  const tools = servicePool('tools');
  if (tools.hosts().length === 0) {
    throw new Error('No bethesda-tools instance: none in the fleet and BETHESDA_TOOLS_URL unset');
  }
  await ensureDependencyHealthy('tools');
  try {
    return await tools.run(call);
  } catch (err) {
    if (!isRetryableMixError(err)) throw err;
    log.warn(
      `${label} failed once (${err instanceof Error ? err.message : String(err)}); trying again`,
    );
    await ensureDependencyHealthy('tools');
    return tools.run(call);
  }
};

const poolMix = (req: BinkMixRequest): Promise<number> =>
  runOnToolsPool('BinkMix', (host) => binkMixViaRemote(host, req));

/** A hung or unreachable host, not a refused request (a 4xx names what is wrong with the input). */
export const isRetryableMixError = (err: unknown): boolean => {
  const message = err instanceof Error ? err.message : String(err);
  return !/HTTP 4\d\d/.test(message);
};

export const packVideo = async (db: Tx, opts: PackVideoOptions): Promise<PackVideoOutcome> => {
  const asset = await getVideoAsset(db, opts.videoId);
  if (!asset) throw new Error(`Video #${opts.videoId} not found`);
  const video = videoFile(asset);
  if (!video)
    throw new Error(`Video #${asset.id} ${asset.file_name}: the file is not on the server`);
  if (!asset.dub_rel_path || !asset.dub_version) {
    throw new Error(`Video #${asset.id} ${asset.file_name}: no dub to write`);
  }
  const dub = resolveVideoAudioPath(asset.dub_rel_path);
  if (!fs.existsSync(dub)) throw new Error(`Video #${asset.id}: ${asset.dub_rel_path} is missing`);
  if (asset.track_ids.length === 0) {
    throw new Error(`Video #${asset.id} ${asset.file_name}: no audio track to replace`);
  }
  assertBinkSound(dub);

  await setVideoAssetStatus(db, asset.id, 'packing');
  const packedRelPath = videoPackedRelPath(asset);
  try {
    const outPath = resolveVideoAudioPath(packedRelPath);
    const bytes = isSoundAssetName(asset.file_name)
      ? await (opts.encodeSound ?? encodeSoundDub)(dub, outPath)
      : await (opts.mix ?? poolMix)({
          videoPath: video,
          soundPath: dub,
          trackIds: asset.track_ids,
          outPath,
        });
    if (opts.signal?.aborted) throw new Error('Pack cancelled');
    await setVideoAssetPacked(db, asset.id, asset.dub_version);
    log.info(
      `Video #${asset.id} ${asset.file_name}: dub ${asset.dub_version.slice(0, 12)} written into ${asset.track_ids.length} track(s), ${bytes} bytes`,
    );
    return { packedRelPath, dubVersion: asset.dub_version, bytes };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setVideoAssetStatus(db, asset.id, 'error', message);
    throw err;
  }
};
