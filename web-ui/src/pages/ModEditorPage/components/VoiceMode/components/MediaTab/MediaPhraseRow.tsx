import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoSegment } from '../../../../../../api';
import { StatusBadge } from '../../../../../../components/StatusBadge';
import { VoiceSimilarityScore } from '../../../VoiceSimilarityScore';
import row from '../VoiceLinesView/VoiceLineRow.module.scss';
import type { CommitAdvance } from '../VoiceLinesView/VoiceLineRow';
import { formatDuration } from './mediaPhrases';
import { MediaPlayButton } from './MediaPlayButton';
import { phraseTrackKey, type PhraseTrack } from './useMediaPhrases';
import s from './MediaTab.module.scss';

export interface MediaPhraseRowProps {
  seg: VideoSegment;
  /** The video has a speech track to slice the phrase from. */
  hasSpeech: boolean;
  /** The video has a mixed dub to slice the phrase's take from. */
  hasDub: boolean;
  focused: boolean;
  editing: boolean;
  saving: boolean;
  /** A dub may start now (separated video, TTS host up, nothing else running). */
  canDub: boolean;
  playingTrack: string | null;
  loadingTrack: string | null;
  onPlay: (seg: VideoSegment, kind: PhraseTrack) => void;
  onFocus: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onCommit: (text: string, advance: CommitAdvance) => void;
  onClear: () => void;
  onDub: () => void;
}

/** One phrase of a video, laid out as a voice line of the characters tab. */
export const MediaPhraseRow = ({
  seg,
  hasSpeech,
  hasDub,
  focused,
  editing,
  saving,
  canDub,
  playingTrack,
  loadingTrack,
  onPlay,
  onFocus,
  onEdit,
  onCancel,
  onCommit,
  onClear,
  onDub,
}: MediaPhraseRowProps) => {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const cancelledRef = useRef(false);
  const [draft, setDraft] = useState(seg.translation ?? '');
  const editable = seg.string_id != null;
  const translated = Boolean(seg.translation?.trim());
  const hasTake = seg.take_rel_path != null;

  useEffect(() => {
    if (editing) {
      cancelledRef.current = false;
      setDraft(seg.translation ?? '');
    }
  }, [editing, seg.translation]);

  useEffect(() => {
    if (focused) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  useEffect(() => {
    const area = areaRef.current;
    if (!editing || !area) return;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight}px`;
  }, [editing, draft]);

  const commit = (advance: CommitAdvance) => {
    cancelledRef.current = advance !== 'none';
    onCommit(draft, advance);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && event.ctrlKey) {
      event.preventDefault();
      commit(event.shiftKey ? 'nextTodo' : 'next');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelledRef.current = true;
      onCancel();
    }
  };

  const play = (kind: PhraseTrack, label: string, title: string) => (
    <MediaPlayButton
      trackKey={phraseTrackKey(kind, seg)}
      playingTrack={playingTrack}
      loadingTrack={loadingTrack}
      label={label}
      title={title}
      onPlay={() => onPlay(seg, kind)}
    />
  );

  return (
    <article
      ref={rowRef}
      className={`${row.row} ${focused ? row.focused : ''} ${saving ? row.saving : ''}`}
      onMouseDown={editable ? onFocus : undefined}
    >
      <div className={row.meta}>
        <code className={row.idCode}>
          #{seg.idx} · {formatDuration(seg.start_s)}–{formatDuration(seg.end_s)}
        </code>
        {seg.speaker && (
          <span className={s.speaker} title={t('video.segments.speaker')}>
            {seg.speaker}
          </span>
        )}
        {seg.translation_status && <StatusBadge status={seg.translation_status} small />}
        <div className={row.voice}>
          {hasSpeech &&
            play('speech', t('video.phrase.playSource'), t('video.phrase.playSourceTitle'))}
          {hasTake &&
            hasDub &&
            play('dub', t('video.phrase.playDub'), t('video.phrase.playDubTitle'))}
          {hasTake && <VoiceSimilarityScore score={seg.take_similarity} />}
          {seg.tempo != null && seg.tempo > 1 && (
            <span className={s.tempo} title={t('video.segments.tempo')}>
              ×{seg.tempo.toFixed(2)}
            </span>
          )}
          {seg.overrun && <span className={s.overrun}>{t('video.segments.overrun')}</span>}
        </div>
        <span className={row.spacer} />
        {saving && <span className={row.savingTag}>{t('dialogs.saving')}</span>}
        <div className={row.actions}>
          {editable && (
            <button
              type="button"
              className={row.action}
              onClick={onClear}
              disabled={!seg.translation}
              title={t('video.phrase.clearTitle')}
            >
              {t('dialogs.clear')}
            </button>
          )}
          <button
            type="button"
            className={row.action}
            onClick={onDub}
            disabled={!translated || !canDub}
            title={translated ? t('video.phrase.dubTitle') : t('video.phrase.dubNeedsTranslation')}
          >
            {hasTake ? t('video.phrase.redub') : t('video.phrase.dub')}
          </button>
        </div>
      </div>

      <p className={row.source}>{seg.source_text}</p>

      {editable && editing ? (
        <textarea
          ref={areaRef}
          className={row.textarea}
          value={draft}
          disabled={saving}
          autoFocus
          rows={1}
          placeholder={t('modEditor.enterTranslation')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (!cancelledRef.current) commit('none');
          }}
        />
      ) : editable ? (
        <button
          type="button"
          className={`${row.translation} ${seg.translation ? '' : row.empty}`}
          onClick={onEdit}
          title={t('dialogs.clickToEdit')}
        >
          {seg.translation || t('dialogs.noTranslation')}
        </button>
      ) : (
        <p className={seg.translation ? row.translationReadOnly : row.emptyTranslation}>
          {seg.translation || t('dialogs.noTranslation')}
        </p>
      )}
    </article>
  );
};
