/**
 * bethesda-tools' Bink routes: the video (and its sound) go up as one multipart
 * request, streamed from disk (the video weighs hundreds of megabytes), and the
 * answer streams back into `outPath`.
 *
 *   POST /v1/binkmix      — the dub written into the video (Bink 2)
 *   POST /v1/binkpreview  — the video as an MP4 the browser plays
 */
import fs, { openAsBlob } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Agent, fetch as undiciFetch, FormData } from 'undici';

/**
 * BinkMix takes seconds per track and a preview a couple of minutes; the sidecar
 * gives a step up to fifteen minutes, and this waits a little longer plus the transfer.
 */
const BINK_TIMEOUT_MS = 16 * 60_000;

const binkAgent = new Agent({ headersTimeout: BINK_TIMEOUT_MS, bodyTimeout: BINK_TIMEOUT_MS });

export type BinkMixRequest = {
  videoPath: string;
  soundPath: string;
  trackIds: readonly number[];
  outPath: string;
};

export type BinkPreviewRequest = { videoPath: string; soundPath: string; outPath: string };

/** POST `form` to `route`, stream the answer into `outPath`; the byte count it wrote. */
const postForFile = async (
  baseUrl: string,
  route: string,
  form: FormData,
  outPath: string,
): Promise<number> => {
  const res = await undiciFetch(`${baseUrl}${route}`, {
    method: 'POST',
    body: form,
    dispatcher: binkAgent,
  }).catch((err: unknown) => {
    const cause =
      err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
    throw new Error(
      `bethesda-tools ${route}: ${err instanceof Error ? err.message : String(err)}${cause}`,
    );
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`bethesda-tools ${route} HTTP ${res.status}: ${detail.slice(0, 240)}`);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const part = `${outPath}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(part));
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
  const bytes = fs.statSync(part).size;
  if (bytes === 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`bethesda-tools ${route} returned an empty body`);
  }
  fs.renameSync(part, outPath);
  return bytes;
};

const videoAndSound = async (videoPath: string, soundPath: string): Promise<FormData> => {
  const form = new FormData();
  form.append(
    'video',
    await openAsBlob(videoPath, { type: 'application/octet-stream' }),
    path.basename(videoPath),
  );
  form.append('sound', await openAsBlob(soundPath, { type: 'audio/wav' }), 'sound.wav');
  return form;
};

export const binkMixViaRemote = async (baseUrl: string, req: BinkMixRequest): Promise<number> => {
  const form = await videoAndSound(req.videoPath, req.soundPath);
  form.append('trackIds', req.trackIds.join(','));
  return postForFile(baseUrl, '/v1/binkmix', form, req.outPath);
};

export const binkPreviewViaRemote = async (
  baseUrl: string,
  req: BinkPreviewRequest,
): Promise<number> =>
  postForFile(
    baseUrl,
    '/v1/binkpreview',
    await videoAndSound(req.videoPath, req.soundPath),
    req.outPath,
  );
