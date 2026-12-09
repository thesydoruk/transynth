/**
 * Every job of a game in one place — the game page's Jobs tab.
 *
 *   GET  /api/games/:gameId/jobs               jobs of the game's mods (and game-wide ones)
 *   POST /api/games/:gameId/jobs/:jobId/stop   stop that one job
 *
 * A Redis outage answers 503 at once (the tab polls), as `/api/ai-jobs/active` does.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Tx } from '../../db';
import { QueueUnavailableError, withSharedRedis } from '../../../worker/src/core/connection';
import { listJobsFor, stopOneJob, type JobOwnerFilter } from '../../../worker/src/api/gameJobs';

const parseId = (raw: string): number | null => {
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : null;
};

/** The game's mods by id, and a filter that keeps their jobs and the game's own. */
const gameScope = async (
  db: Tx,
  gameId: string,
): Promise<{ modNames: Map<number, string>; belongs: JobOwnerFilter }> => {
  const { rows } = await db.query<{ id: number; name: string }>(
    `SELECT id, name FROM mods WHERE game = $1`,
    [gameId],
  );
  const modNames = new Map(rows.map((row) => [Number(row.id), row.name]));
  const belongs: JobOwnerFilter = ({ modId, params }) =>
    modId != null ? modNames.has(modId) : params.game === gameId;
  return { modNames, belongs };
};

const unavailable = (reply: FastifyReply, err: unknown) => {
  if (err instanceof QueueUnavailableError) return reply.code(503).send({ error: err.message });
  throw err;
};

export const gameJobsRoutes = async (app: FastifyInstance, db: Tx) => {
  app.get<{ Params: { gameId: string } }>('/api/games/:gameId/jobs', async (req, reply) => {
    const { gameId } = req.params;
    const { modNames, belongs } = await gameScope(db, gameId);
    try {
      const jobs = await withSharedRedis(() => listJobsFor(belongs), 10_000);
      return jobs.map((job) => ({
        ...job,
        modName: job.modId != null ? (modNames.get(job.modId) ?? null) : null,
      }));
    } catch (err) {
      return unavailable(reply, err);
    }
  });

  app.post<{ Params: { gameId: string; jobId: string } }>(
    '/api/games/:gameId/jobs/:jobId/stop',
    async (req, reply) => {
      const { gameId } = req.params;
      const jobId = parseId(req.params.jobId);
      if (jobId == null) return reply.code(400).send({ error: 'Invalid jobId' });
      const { belongs } = await gameScope(db, gameId);
      try {
        const result = await withSharedRedis(() => stopOneJob(jobId, belongs), 10_000);
        if (result === 'not-found') return reply.code(404).send({ error: 'Job not found' });
        if (result === 'finished') return reply.code(409).send({ error: 'Job already finished' });
        return { ok: true };
      } catch (err) {
        return unavailable(reply, err);
      }
    },
  );
};
