import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from 'i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../../../i18n';

const intro = {
  id: 1,
  mod_id: 33,
  agent_key: 'gaming-pc',
  file_name: 'Intro_ru.bk2',
  kind: 'video' as const,
  byte_size: 366088784,
  fingerprint: 'abc',
  duration_s: 164.5,
  track_ids: [0, 1],
  source_track_id: 0,
  audio_rel_path: 'src/abc/source.wav',
  status: 'uploaded',
  dub_rel_path: null,
  dub_version: null,
  packed_version: null,
  error: null,
  created_at: '2026-11-05T18:00:00Z',
  updated_at: '2026-11-05T18:00:00Z',
  phrases: { total: 0, translated: 0, takes: 0, overrun: 0 },
  job: null,
};

const phrase = {
  id: 7,
  video_id: 1,
  idx: 0,
  start_s: 1.2,
  end_s: 4.8,
  speaker: 'SPEAKER_00',
  source_text: 'War. War never changes.',
  string_id: 501,
  take_rel_path: 'assets/1/takes/0.wav',
  take_similarity: 0.82,
  take_version: 'v1',
  tempo: 1.12,
  overrun: false,
  translation: 'Війна. Війна ніколи не змінюється.',
  translation_status: 'reviewed',
};

const renderTab = async () => {
  const { MediaTab } = await import('../components/MediaTab');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MediaTab gameId="fo4" modId={33} targetLang="uk" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('MediaTab', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
    // jsdom has no layout; a focused phrase scrolls itself into view.
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    vi.resetModules();
  });

  it('explains where videos come from when the mod has none', async () => {
    const { api } = await import('../../../../../api');
    vi.spyOn(api.video, 'list').mockResolvedValue({ assets: [], services: {} });
    await renderTab();

    expect(await screen.findByText('This mod has no videos')).toBeInTheDocument();
    expect(screen.getByText(/"videos": true/)).toBeInTheDocument();
  });

  it('lists the videos in a navigator and opens the first with its actions', async () => {
    const { api } = await import('../../../../../api');
    vi.spyOn(api.video, 'list').mockResolvedValue({
      assets: [
        intro,
        {
          ...intro,
          id: 2,
          file_name: 'STRENGTH.bk2',
          audio_rel_path: null,
          status: 'registered',
          track_ids: [1, 2, 3, 4, 5],
          source_track_id: 1,
          duration_s: 137.9,
        },
      ],
      services: { separate: false, asr: true, tts: true },
    });
    vi.spyOn(api.video, 'segments').mockResolvedValue({ segments: [] });
    await renderTab();

    expect(await screen.findByRole('heading', { name: 'Intro_ru.bk2' })).toBeInTheDocument();
    expect(screen.getByText('STRENGTH.bk2')).toBeInTheDocument();
    expect(screen.getByText('2:18')).toBeInTheDocument();
    expect(screen.getByText('waiting for the file')).toBeInTheDocument();
    expect(screen.getByText(/2 track\(s\), source 0/)).toBeInTheDocument();
    expect(
      await screen.findByText('No phrases yet — separate the video first.'),
    ).toBeInTheDocument();

    // Separation needs audio-intel's batch lane; it is down in this fixture.
    fireEvent.click(screen.getByRole('button', { name: 'Video actions' }));
    const separate = screen.getByRole('menuitem', { name: /^Separate & transcribe/ });
    expect(separate).toBeDisabled();
    expect(separate).toHaveTextContent('No healthy SEPARATE host right now');

    fireEvent.click(screen.getByText('STRENGTH.bk2'));
    expect(await screen.findByRole('heading', { name: 'STRENGTH.bk2' })).toBeInTheDocument();
  });

  it('shows a phrase as a card with its players, take and editable translation', async () => {
    const { api } = await import('../../../../../api');
    vi.spyOn(api.video, 'list').mockResolvedValue({
      assets: [
        {
          ...intro,
          status: 'dubbed',
          dub_rel_path: 'assets/1/dub_uk.wav',
          dub_version: 'v1',
          phrases: { total: 1, translated: 1, takes: 1, overrun: 0 },
        },
      ],
      services: { separate: true, asr: true, tts: true, tools: true },
    });
    const segments = vi.spyOn(api.video, 'segments').mockResolvedValue({ segments: [phrase] });
    await renderTab();

    expect(await screen.findByText('War. War never changes.')).toBeInTheDocument();
    expect(segments).toHaveBeenCalledWith(33, 1, 'uk');
    expect(screen.getByText('SPEAKER_00')).toBeInTheDocument();
    expect(screen.getByText('0.82')).toBeInTheDocument();
    expect(screen.getByText('×1.12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Redub' })).toBeEnabled();

    fireEvent.click(screen.getByText('Війна. Війна ніколи не змінюється.'));
    expect(screen.getByRole('textbox', { name: '' })).toHaveValue(
      'Війна. Війна ніколи не змінюється.',
    );
  });

  it("plays the phrase's own take, not a slice of the mix, and opens the video", async () => {
    const { api } = await import('../../../../../api');
    vi.spyOn(api.video, 'list').mockResolvedValue({
      assets: [
        {
          ...intro,
          status: 'dubbed',
          dub_rel_path: 'assets/1/dub_uk.wav',
          dub_version: 'v1',
          phrases: { total: 1, translated: 1, takes: 1, overrun: 0 },
        },
      ],
      services: { tts: true, tools: true },
    });
    vi.spyOn(api.video, 'segments').mockResolvedValue({ segments: [phrase] });
    const preview = vi.spyOn(api.video, 'preview').mockResolvedValue({ ready: true });
    // The player loads the URL and plays on `canplay`, which jsdom never fires.
    const played: string[] = [];
    vi.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      if (this.src) played.push(this.src);
    });
    // jsdom has no media playback; opening the video stops the phrase player first.
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    await renderTab();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Listen to the dub of this phrase' }),
    );
    expect(played.at(-1) ?? '').toMatch(/\/api\/mods\/33\/video\/1\/takes\/0\?v=v1$/);

    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    const video = await screen.findByLabelText('Video Intro_ru.bk2');
    expect(preview).toHaveBeenCalledWith(33, 1);
    expect(video).toHaveAttribute('src', expect.stringMatching(/\/video\/1\/preview\.mp4\?v=v1$/));
  });

  it('names a sound by its file and offers no video preview for it', async () => {
    const { api } = await import('../../../../../api');
    const soundPath = 'Sound/FX/OBJ/Television/OBJ_Television_Commercial_FatMan_01.xwm';
    vi.spyOn(api.video, 'list').mockResolvedValue({
      assets: [
        {
          ...intro,
          file_name: soundPath,
          kind: 'sound',
          status: 'dubbed',
          track_ids: [0],
          dub_rel_path: 'assets/1/dub_uk.wav',
          dub_version: 'v1',
          phrases: { total: 1, translated: 1, takes: 1, overrun: 0 },
        },
      ],
      services: { tts: true, tools: true },
    });
    vi.spyOn(api.video, 'segments').mockResolvedValue({ segments: [phrase] });
    await renderTab();

    const heading = await screen.findByRole('heading', {
      name: 'OBJ_Television_Commercial_FatMan_01.xwm',
    });
    expect(heading).toHaveAttribute('title', soundPath);
    expect(await screen.findByText('War. War never changes.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Video' })).not.toBeInTheDocument();
  });
});
