/**
 * Sound events (laughs, coughs, sighs, screams, shouts) heard in a mod's
 * original takes, as a background job (`voice-sound-events`).
 *
 *   POST /api/mods/:modId/voice/sound-events        start; body speakerKey for one speaker
 *   GET  /api/mods/:modId/voice/sound-events        the running job, if any
 *   POST /api/mods/:modId/voice/sound-events/stop   stop it
 *   GET  /api/voice-sound-events-jobs/:jobId        status + result
 */
import type { FastifyInstance } from 'fastify';
import type { Tx } from '../../db';
import {
  listRunningJobSnapshotsForMod,
  readJobStatus,
  stopJobForMod,
} from '../../../worker/src/api/jobStatus';
import { startBackgroundJob } from '../../../worker/src/api/startBackgroundJob';

const KIND = ['voice-sound-events'] as const;

const parseId = (raw: string): number | null => {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
};

export const modVoiceSoundEventsRoutes = async (app: FastifyInstance, db: Tx) => {
  app.post<{ Params: { modId: string }; Body: { speakerKey?: string } | undefined }>(
    '/api/mods/:modId/voice/sound-events',
    async (req, reply) => {
      const modId = parseId(req.params.modId);
      if (modId == null) return reply.code(400).send({ error: 'Invalid modId' });
      const { rows } = await db.query<{ name: string; game: string }>(
        `SELECT name, game FROM mods WHERE id = $1`,
        [modId],
      );
      const mod = rows[0];
      if (!mod) return reply.code(404).send({ error: 'Mod not found' });
      const running = (await listRunningJobSnapshotsForMod([...KIND], modId))[0];
      if (running) {
        return reply
          .code(409)
          .send({ error: `Sound detection already running (job #${running.jobId})` });
      }
      const speakerKey = req.body?.speakerKey?.trim() || null;
      const jobId = await startBackgroundJob(
        {
          kind: 'voice-sound-events',
          modId,
          params: { game: mod.game, modName: mod.name, speakerKey },
        },
        { speakerKey, result: null },
      );
      return reply.send({ jobId });
    },
  );

  app.get<{ Params: { modId: string } }>(
    '/api/mods/:modId/voice/sound-events',
    async (req, reply) => {
      const modId = parseId(req.params.modId);
      if (modId == null) return reply.code(400).send({ error: 'Invalid modId' });
      const running = (await listRunningJobSnapshotsForMod([...KIND], modId))[0];
      return reply.send({ jobId: running?.jobId ?? null });
    },
  );

  app.post<{ Params: { modId: string } }>(
    '/api/mods/:modId/voice/sound-events/stop',
    async (req, reply) => {
      const modId = parseId(req.params.modId);
      if (modId == null) return reply.code(400).send({ error: 'Invalid modId' });
      if (!(await stopJobForMod(KIND, modId))) {
        return reply.code(404).send({ error: 'Running sound detection not found' });
      }
      return reply.send({ ok: true });
    },
  );

  app.get<{ Params: { jobId: string } }>(
    '/api/voice-sound-events-jobs/:jobId',
    async (req, reply) => {
      const jobId = parseId(req.params.jobId);
      if (jobId == null) return reply.code(400).send({ error: 'Invalid jobId' });
      const job = await readJobStatus(jobId, KIND);
      if (!job) return reply.code(404).send({ error: 'Sound detection not found' });
      return reply.send(job);
    },
  );
};
