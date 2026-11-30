import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../../../../api';
import type { VideoAsset, VideoSegment } from '../../../../../../api';
import { useAudioTrack } from '../../../../../../hooks/useAudioTrack';
import type { CommitAdvance } from '../VoiceLinesView/VoiceLineRow';
import { useLineCursor } from '../../hooks/useVoiceLineCursor';
import { useVoiceKeyboard } from '../../hooks/useVoiceKeyboard';
import {
  isUntranslatedPhrase,
  mediaPhraseCounts,
  selectVisiblePhrases,
  type MediaPhraseFilter,
} from './mediaPhrases';

export type PhraseTrack = 'speech' | 'dub';

/** The player key of one phrase's track; the whole-video tracks use `whole:<kind>`. */
export const phraseTrackKey = (kind: PhraseTrack, seg: VideoSegment): string => `${kind}:${seg.id}`;

type Params = {
  modId: number;
  asset: VideoAsset | null;
  segments: VideoSegment[];
  segmentsKey: readonly unknown[];
  targetLang: string;
};

/**
 * The phrase stream of one video: filters, the keyboard cursor, inline edits
 * of the translation (the phrase's VIDEO string) and one player for all of it.
 */
export const useMediaPhrases = ({ modId, asset, segments, segmentsKey, targetLang }: Params) => {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<MediaPhraseFilter>('all');
  const [find, setFind] = useState('');
  const [pendingIds, setPendingIds] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const visible = useMemo(
    () => selectVisiblePhrases(segments, filter, find),
    [segments, filter, find],
  );
  const counts = useMemo(() => mediaPhraseCounts(segments), [segments]);
  const view = useMemo(() => {
    const editable = visible.filter((seg) => seg.string_id != null);
    return {
      ids: editable.map((seg) => seg.string_id!),
      byId: new Map(editable.map((seg) => [seg.string_id!, seg])),
    };
  }, [visible]);
  const cursor = useLineCursor(view.ids, view.byId, isUntranslatedPhrase);

  const track = useAudioTrack();
  const { play } = track;
  const playPhrase = useCallback(
    (seg: VideoSegment, kind: PhraseTrack) => {
      if (!asset) return;
      // The phrase as the actor spoke it is a slice of the speech track; the dub is
      // the phrase's own take, not a slice of the mix, so no background sounds under it.
      const url =
        kind === 'speech'
          ? api.video.audioUrl(modId, asset.id, 'speech', { from: seg.start_s, to: seg.end_s })
          : api.video.takeUrl(modId, asset.id, seg.idx, seg.take_version);
      play(phraseTrackKey(kind, seg), url, t('video.phrase.playError'));
    },
    [asset, modId, play, t],
  );
  const playWhole = (kind: 'source' | 'dub') => {
    if (asset)
      play(`whole:${kind}`, api.video.audioUrl(modId, asset.id, kind), t('video.phrase.playError'));
  };

  const patch = (stringId: number, fields: Partial<VideoSegment>) =>
    qc.setQueryData<{ segments: VideoSegment[] }>(segmentsKey, (old) =>
      old
        ? {
            segments: old.segments.map((s) => (s.string_id === stringId ? { ...s, ...fields } : s)),
          }
        : old,
    );

  const withPending = async (stringId: number, work: () => Promise<void>) => {
    setPendingIds((prev) => new Set(prev).add(stringId));
    try {
      await work();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(stringId);
        return next;
      });
      void qc.invalidateQueries({ queryKey: ['video-assets', modId] });
    }
  };

  const clear = (seg: VideoSegment) => {
    const stringId = seg.string_id;
    if (stringId == null || !seg.translation) return;
    void withPending(stringId, async () => {
      await api.strings.clearTranslation(stringId, targetLang);
      patch(stringId, { translation: null, translation_status: null });
    });
  };

  const save = (seg: VideoSegment, text: string) => {
    const stringId = seg.string_id;
    if (stringId == null) return;
    const trimmed = text.trim();
    if (trimmed === (seg.translation ?? '').trim()) return;
    if (trimmed === '') return clear(seg);
    void withPending(stringId, async () => {
      const saved = await api.strings.saveTranslation(stringId, text, 'draft', targetLang);
      patch(stringId, { translation: saved.text, translation_status: 'draft' });
    });
  };

  const commit = (seg: VideoSegment, text: string, advance: CommitAdvance) => {
    save(seg, text);
    if (advance === 'next') cursor.step(1, true);
    else if (advance === 'nextTodo') cursor.goToNextTodo(true);
    else cursor.closeEditor();
  };

  useVoiceKeyboard({
    stepLine: (delta) => cursor.step(delta),
    goToNextTodo: () => cursor.goToNextTodo(),
    edit: () => cursor.edit(),
    playVoice: () => {
      const seg = cursor.focusedId === null ? undefined : view.byId.get(cursor.focusedId);
      if (seg) playPhrase(seg, seg.take_rel_path ? 'dub' : 'speech');
    },
    clearFocus: () => cursor.focus(null),
    isEditing: cursor.editingId !== null,
  });

  return {
    filter,
    setFilter,
    find,
    setFind,
    visible,
    hiddenCount: segments.length - visible.length,
    counts,
    cursor,
    pendingIds,
    error: error ?? track.error,
    dismissError: () => setError(null),
    playingTrack: track.playingKey,
    loadingTrack: track.loadingKey,
    playPhrase,
    playWhole,
    stopAudio: track.stop,
    commit,
    clear,
  };
};

export type MediaPhrases = ReturnType<typeof useMediaPhrases>;
