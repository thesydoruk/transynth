/**
 * A video's browser preview: H.264 at up to 720 lines with the dub (or the
 * original narration), made once by bethesda-tools and kept beside the asset.
 *
 *   POST /api/mods/:id/video/:videoId/preview      — `{ ready: true }` when the preview of
 *                                                    the current sound exists, else starts
 *                                                    (or joins) a `video-preview` job and
 *                                                    returns its `jobId`; 409 when the file
 *                                                    or a tools host is missing
 *   GET  /api/mods/:id/video/:videoId/preview.mp4  — the preview, with byte ranges (Safari
 *                                                    plays nothing without them, others
 *                                                    cannot seek)
 *   GET  /api/video-preview/:jobId                 — job status
 */
import fs from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Tx } from '../../../db';
import { log } from '../../../logger';
import { probeKindsHealthy } from '../../../services/kindHealth';
import { listRunningJobSnapshotsForMod, readJobStatus } from '../../../../worker/src/api/jobStatus';
import { startBackgroundJob } from '../../../../worker/src/api/startBackgroundJob';
import { getVideoAssetOfMod } from '../../../video/db';
import { previewProblem, videoPreviewFile } from '../../../video/preview';
import { parseRouteId } from '../parseRouteId';

type VideoParams = { id: string; videoId: string };

const ids = (params: VideoParams): [number, number] | null => {
  const modId = parseRouteId(params.id);
  const videoId = parseRouteId(params.videoId);
  return modId === null || videoId === null ? null : [modId, videoId];
};

/** `bytes=a-b`, `bytes=a-` or `bytes=-n` against a file of `size` bytes; null when unusable. */
export const parseByteRange = (
  header: string | undefined,
  size: number,
): { start: number; end: number } | null => {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (m[1] === '' && m[2] === '') || size === 0) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : null;
};

const sendVideo = (reply: FastifyReply, file: string, rangeHeader: string | undefined) => {
  const size = fs.statSync(file).size;
  reply.header('Content-Type', 'video/mp4').header('Accept-Ranges', 'bytes');
  if (rangeHeader === undefined) {
    return reply.header('Content-Length', String(size)).send(fs.createReadStream(file));
  }
  const range = parseByteRange(rangeHeader, size);
  if (!range) {
    return reply.code(416).header('Content-Range', `bytes */${size}`).send();
  }
  return reply
    .code(206)
    .header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    .header('Content-Length', String(range.end - range.start + 1))
    .send(fs.createReadStream(file, { start: range.start, end: range.end }));
};

export const registerModVideoPreviewRoutes = async (app: FastifyInstance, db: Tx) => {
  app.post<{ Params: VideoParams }>('/api/mods/:id/video/:videoId/preview', async (req, reply) => {
    const pair = ids(req.params);
    if (!pair) return reply.code(400).send({ error: 'Invalid id' });
    const asset = await getVideoAssetOfMod(db, ...pair);
    if (!asset) return reply.code(404).send({ error: 'Not found' });
    if (videoPreviewFile(asset)) return { ready: true };
    const problem = previewProblem(asset);
    if (problem) return reply.code(409).send({ error: problem });

    const running = await listRunningJobSnapshotsForMod(['video-preview'], asset.mod_id);
    const joined = running.find((snap) => Number(snap.data.videoId) === asset.id);
    if (joined) return { ready: false, jobId: joined.jobId };

    const health = await probeKindsHealthy(['tools']);
    if (!health.tools) {
      return reply.code(409).send({ error: 'No healthy tools host', missing: 'tools' });
    }
    const jobId = await startBackgroundJob(
      { kind: 'video-preview', modId: asset.mod_id, params: { videoId: asset.id } },
      { videoId: asset.id, stage: 'queued' },
    );
    log.info(`Video #${asset.id} ${asset.file_name}: preview job #${jobId}`);
    return { ready: false, jobId };
  });

  app.get<{ Params: VideoParams }>(
    '/api/mods/:id/video/:videoId/preview.mp4',
    async (req, reply) => {
      const pair = ids(req.params);
      if (!pair) return reply.code(400).send({ error: 'Invalid id' });
      const asset = await getVideoAssetOfMod(db, ...pair);
      if (!asset) return reply.code(404).send({ error: 'Not found' });
      const file = videoPreviewFile(asset);
      if (!file) return reply.code(404).send({ error: 'No preview of the current sound yet' });
      return sendVideo(reply, file, req.headers.range);
    },
  );

  app.get<{ Params: { jobId: string } }>('/api/video-preview/:jobId', async (req, reply) => {
    const jobId = parseRouteId(req.params.jobId);
    if (jobId === null) return reply.code(400).send({ error: 'Invalid jobId' });
    const status = await readJobStatus(jobId, ['video-preview']);
    if (!status) return reply.code(404).send({ error: 'Job not found' });
    return status;
  });
};
