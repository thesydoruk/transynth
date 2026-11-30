/**
 * `POST /v1/binkpreview`: the multipart request (`video`, `sound`) lands in a
 * temporary folder, one conversion runs at a time (the frames of a long video
 * take gigabytes, and one stream at 720 lines leaves the GPU to everyone else),
 * and the MP4 streams back as `video/mp4`. The folder goes once the response is sent.
 */
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { readParts, sendJson } from './binkMixRoute';
import { makeBinkPreview, type BinkPreviewTool } from './binkPreview';

export const createBinkPreviewHandler = (tool: BinkPreviewTool) => {
  // One conversion at a time: a promise chain, never rejected, is the whole mutex.
  let queue: Promise<unknown> = Promise.resolve();

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!fs.existsSync(tool.exe)) {
      sendJson(res, 503, { ok: false, error: `${path.basename(tool.exe)} is not in this image` });
      return;
    }
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bethesda-preview-'));
    res.on('close', () => fs.rmSync(work, { recursive: true, force: true }));
    const parts = await readParts(req, work);
    if (!parts.video || !parts.sound) {
      sendJson(res, 400, { ok: false, error: 'video and sound are required' });
      return;
    }
    const output = path.join(work, 'preview.mp4');
    const turn = queue.then(() =>
      makeBinkPreview(tool, {
        inputBk2: parts.video!,
        soundWav: parts.sound!,
        outMp4: output,
        workDir: work,
      }),
    );
    queue = turn.catch(() => undefined);
    const outcome = await turn;
    // The frames are gigabytes for a long video; they go before the MP4 is sent.
    fs.rmSync(path.join(work, 'frames'), { recursive: true, force: true });
    res.writeHead(200, {
      'content-type': 'video/mp4',
      'content-length': fs.statSync(output).size,
      'x-preview-encoder': outcome.encoder,
      'x-preview-frames': String(outcome.frames),
    });
    await pipeline(fs.createReadStream(output), res);
  };
};
