import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from 'i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameJob } from '../../api';
import '../../i18n';

const job = (over: Partial<GameJob>): GameJob => ({
  jobId: 1,
  kind: 'voice-generate',
  modId: 7,
  modName: 'Fallout4.esm',
  speakerKey: null,
  status: 'completed',
  interrupted: false,
  done: 0,
  total: 0,
  error: null,
  queuedAt: 1_700_000_000_000,
  startedAt: 1_700_000_001_000,
  finishedAt: null,
  ...over,
});

const JOBS: GameJob[] = [
  job({ jobId: 12, status: 'running', speakerKey: 'Piper', done: 40, total: 100 }),
  job({ jobId: 11, kind: 'voice-design', status: 'queued' }),
  job({
    jobId: 10,
    kind: 'llm-translate',
    status: 'failed',
    interrupted: true,
    error: 'job stalled more than allowable limit',
  }),
];

const renderPage = async () => {
  const { JobsPage } = await import('../JobsPage');
  const { api } = await import('../../api');
  vi.spyOn(api.gameJobs, 'list').mockResolvedValue(JOBS);
  const stop = vi.spyOn(api.gameJobs, 'stop').mockResolvedValue({ ok: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/games/fo4/jobs']}>
        <Routes>
          <Route path="/games/:gameId/jobs" element={<JobsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { stop };
};

describe('JobsPage', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('lists the jobs with kind, speaker, progress and an interrupted job honestly', async () => {
    await renderPage();

    expect(await screen.findByText('#12')).toBeInTheDocument();
    expect(screen.getByText('Piper')).toBeInTheDocument();
    expect(screen.getByText('40 / 100 (40%)')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: /Voice design/ })).toBeInTheDocument();
    expect(screen.getByText('Interrupted')).toBeInTheDocument();
    expect(screen.getByText('job stalled more than allowable limit')).toBeInTheDocument();
    // Stop only on live jobs.
    expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(2);
  });

  it('filters by status and by kind', async () => {
    await renderPage();
    await screen.findByText('#12');

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'failed' } });
    expect(screen.queryByText('#12')).not.toBeInTheDocument();
    expect(screen.getByText('#10')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'voice-design' } });
    expect(screen.getByText('#11')).toBeInTheDocument();
    expect(screen.queryByText('#10')).not.toBeInTheDocument();
  });

  it('stops one job after a confirmation', async () => {
    const { stop } = await renderPage();
    await screen.findByText('#12');

    fireEvent.click(screen.getAllByRole('button', { name: 'Stop' })[0]);
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop' }));

    await vi.waitFor(() => expect(stop).toHaveBeenCalledWith('fo4', 12));
  });
});
