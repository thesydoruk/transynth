import { req } from '../client';
import type { GameJob } from '../types';

const base = (gameId: string) => `/api/games/${encodeURIComponent(gameId)}/jobs`;

export const gameJobsEndpoints = {
  list: (gameId: string, init?: RequestInit) => req<GameJob[]>(base(gameId), init),
  stop: (gameId: string, jobId: number) =>
    req<{ ok: true }>(`${base(gameId)}/${jobId}/stop`, { method: 'POST' }),
};
