import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../../../../api';
import type { VideoAsset, VideoRunningJob } from '../../../../../../api';

const BUSY = new Set(['separating', 'dubbing', 'packing']);

/** Statuses from which a (re)separation may start. */
const SEPARATABLE = new Set(['uploaded', 'separated', 'dubbed', 'packed', 'error']);
/** A video that was separated once is offered the run again, and the tracks-only run. */
export const RESEPARATE_STATUSES = new Set([
  'separated',
  'dubbing',
  'dubbed',
  'packing',
  'packed',
  'error',
]);
/** Statuses from which a dub may start: the speech track exists. */
const DUBBABLE = new Set(['separated', 'dubbed', 'packed', 'error']);
/** A dub that is not in the video yet (a pack failed, or the file arrived after the dub). */
const PACKABLE = new Set(['dubbed', 'error']);

/** Whether an action may start, and which host it waits for when one is down. */
export type MediaGate = { ok: boolean; missing: string | null };

export const isBusyVideo = (asset: VideoAsset): boolean => BUSY.has(asset.status);

/**
 * The cutscene videos of a mod: the one picked in the navigator, its phrases,
 * and the jobs that move a video on. Polls faster while a job runs.
 */
export const useMediaTab = (modId: number, targetLang: string) => {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['video-assets', modId, targetLang],
    queryFn: () => api.video.list(modId, targetLang),
    refetchInterval: (query) => (query.state.data?.assets.some(isBusyVideo) ? 3000 : 30000),
  });
  const assets = useMemo(() => list.data?.assets ?? [], [list.data]);
  const services = list.data?.services ?? {};
  const query = search.trim().toLowerCase();
  const visible = useMemo(
    () => (query ? assets.filter((a) => a.file_name.toLowerCase().includes(query)) : assets),
    [assets, query],
  );
  const selected = visible.find((a) => a.id === selectedId) ?? visible[0] ?? null;

  const segmentsKey = ['video-segments', modId, selected?.id ?? null, targetLang] as const;
  const segments = useQuery({
    queryKey: segmentsKey,
    queryFn: () => api.video.segments(modId, selected!.id, targetLang),
    enabled: selected != null,
    refetchInterval: selected && isBusyVideo(selected) ? 5000 : false,
  });

  // A job that just ended changed the phrases or their takes: read them once more.
  const lastSeen = useRef<{ id: number; status: string } | null>(null);
  const selectedIdNow = selected?.id ?? null;
  const selectedStatus = selected?.status ?? null;
  useEffect(() => {
    const previous = lastSeen.current;
    lastSeen.current =
      selectedIdNow == null || selectedStatus == null
        ? null
        : { id: selectedIdNow, status: selectedStatus };
    if (previous && previous.id === selectedIdNow && previous.status !== selectedStatus) {
      void qc.invalidateQueries({ queryKey: ['video-segments', modId] });
    }
  }, [selectedIdNow, selectedStatus, qc, modId]);

  const run = useMutation({
    mutationFn: (start: () => Promise<unknown>) => start(),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['video-assets', modId] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const missingOf = (kinds: readonly string[]): string | null =>
    kinds.find((kind) => services[kind as keyof typeof services] === false) ?? null;

  const gate = (allowed: boolean, needs: readonly string[]): MediaGate => {
    if (!allowed || run.isPending) return { ok: false, missing: null };
    const missing = missingOf(needs);
    return { ok: !missing, missing };
  };

  const canSeparate = (asset: VideoAsset) =>
    gate(asset.audio_rel_path != null && SEPARATABLE.has(asset.status), ['separate', 'asr']);
  /** A dub needs a separated video with a translation somewhere, and a TTS host. */
  const canDub = (asset: VideoAsset) => gate(DUBBABLE.has(asset.status), ['tts']);
  /** Writing the dub into the video needs a dub the video does not carry yet, and a tools host. */
  const canPack = (asset: VideoAsset) =>
    gate(
      asset.dub_rel_path != null &&
        PACKABLE.has(asset.status) &&
        asset.packed_version !== asset.dub_version,
      ['tools'],
    );

  const stepVideo = (delta: number) => {
    if (visible.length === 0) return;
    const current = selected ? visible.indexOf(selected) : -1;
    const next = Math.min(Math.max(current + delta, 0), visible.length - 1);
    setSelectedId(visible[next]!.id);
  };

  return {
    assets,
    visible,
    services,
    isLoading: list.isLoading,
    error: error ?? (list.error instanceof Error ? list.error.message : null),
    clearError: () => setError(null),
    search,
    setSearch,
    selected,
    select: setSelectedId,
    stepVideo,
    segments: segments.data?.segments ?? [],
    segmentsKey,
    segmentsLoading: segments.isLoading,
    separate: (id: number, keepPhrases = false) =>
      run.mutate(() => api.video.separate(modId, id, keepPhrases)),
    dub: (id: number, scope = 'changed') => run.mutate(() => api.video.dub(modId, id, scope)),
    pack: (id: number) => run.mutate(() => api.video.pack(modId, id)),
    stop: (job: VideoRunningJob) =>
      run.mutate(() =>
        job.kind === 'dub' ? api.video.stopDub(job.jobId) : api.video.stopSeparate(job.jobId),
      ),
    canSeparate,
    canDub,
    canPack,
  };
};

export type MediaTabState = ReturnType<typeof useMediaTab>;

/**
 * Whether this mod has any video at all: without one the voice editor shows the
 * characters alone, with no tabs. Shares the media tab's list query and cache.
 */
export const useModHasVideos = (modId: number, targetLang: string, enabled: boolean): boolean => {
  const { data } = useQuery({
    queryKey: ['video-assets', modId, targetLang],
    queryFn: () => api.video.list(modId, targetLang),
    enabled,
    staleTime: 30_000,
  });
  return (data?.assets.length ?? 0) > 0;
};

/** Whether the mod's game ships videos the agent can dub, from the cached catalogue. */
export const useGameHasMedia = (gameId: string | null | undefined): boolean => {
  const { data: games } = useQuery({
    queryKey: ['games'],
    queryFn: api.games.list,
    staleTime: 60_000,
  });
  const id = (gameId ?? '').toLowerCase();
  return games?.find((game) => game.id === id)?.media === true;
};
