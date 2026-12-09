import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { FastifyInstance } from 'fastify';
import type { Tx } from '../../../db';

type Owner = { modId: number | null; params: Record<string, unknown> };
type Filter = (owner: Owner) => boolean;

const listJobsFor = jest.fn<(belongs: Filter) => Promise<Array<Record<string, unknown>>>>();
const stopOneJob = jest.fn<(jobId: number, belongs: Filter) => Promise<string>>();

jest.unstable_mockModule('../../../../worker/src/api/gameJobs', () => ({
  listJobsFor,
  stopOneJob,
}));
jest.unstable_mockModule('../../../../worker/src/core/connection', () => ({
  QueueUnavailableError: class QueueUnavailableError extends Error {},
  withSharedRedis: <T>(work: () => Promise<T>) => work(),
}));

const { default: Fastify } = await import('fastify');
const { gameJobsRoutes } = await import('../gameJobs');

const db = {
  query: jest.fn(async (_sql: string, params: unknown[]) => ({
    rows: params[0] === 'fo4' ? [{ id: 7, name: 'Fallout4.esm' }] : [],
  })),
} as unknown as Tx;

describe('game jobs routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await gameJobsRoutes(app, db);
    await app.ready();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("lists the game's jobs with mod names and scopes the filter to its mods", async () => {
    listJobsFor.mockResolvedValue([
      { jobId: 2, modId: 7, status: 'running' },
      { jobId: 3, modId: null, status: 'completed' },
    ]);

    const res = await app.inject({ method: 'GET', url: '/api/games/fo4/jobs' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { jobId: 2, modId: 7, status: 'running', modName: 'Fallout4.esm' },
      { jobId: 3, modId: null, status: 'completed', modName: null },
    ]);
    const belongs = listJobsFor.mock.calls[0][0];
    expect(belongs({ modId: 7, params: {} })).toBe(true);
    expect(belongs({ modId: 8, params: {} })).toBe(false);
    expect(belongs({ modId: null, params: { game: 'fo4' } })).toBe(true);
    expect(belongs({ modId: null, params: { game: 'sf1' } })).toBe(false);
  });

  it('stops one job and maps the outcomes to status codes', async () => {
    stopOneJob.mockResolvedValueOnce('stopped');
    const ok = await app.inject({ method: 'POST', url: '/api/games/fo4/jobs/2/stop' });
    expect(ok.statusCode).toBe(200);
    expect(stopOneJob.mock.calls[0][0]).toBe(2);

    stopOneJob.mockResolvedValueOnce('finished');
    expect(
      (await app.inject({ method: 'POST', url: '/api/games/fo4/jobs/2/stop' })).statusCode,
    ).toBe(409);
    stopOneJob.mockResolvedValueOnce('not-found');
    expect(
      (await app.inject({ method: 'POST', url: '/api/games/fo4/jobs/9/stop' })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: '/api/games/fo4/jobs/x/stop' })).statusCode,
    ).toBe(400);
  });
});
