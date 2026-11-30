import { useTranslation } from 'react-i18next';
import type { VideoAsset } from '../../../../../../api';
import { ProgressPill } from '../../../DialogsMode/components/ProgressPill';
import nav from '../VoiceNavigator/VoiceNavigator.module.scss';
import { formatDuration, mediaLabel } from './mediaPhrases';
import { isBusyVideo } from './useMediaTab';
import s from './MediaTab.module.scss';

export interface MediaNavigatorProps {
  videos: VideoAsset[];
  totalCount: number;
  activeId: number | null;
  search: string;
  onSearchChange: (value: string) => void;
  onSelect: (id: number) => void;
  onStep: (delta: number) => void;
  isLoading: boolean;
}

/** Left column of the media tab: the mod's videos, as the characters tab lists speakers. */
export const MediaNavigator = ({
  videos,
  totalCount,
  activeId,
  search,
  onSearchChange,
  onSelect,
  onStep,
  isLoading,
}: MediaNavigatorProps) => {
  const { t } = useTranslation();

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      onStep(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return (
    <aside className={nav.navigator}>
      <div className={nav.header}>
        <p className={nav.title}>{t('video.navigator.title')}</p>
      </div>

      <div className={nav.controls}>
        <input
          className={nav.search}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder={t('video.navigator.search')}
          aria-label={t('video.navigator.search')}
        />
      </div>

      <div className={nav.list}>
        {isLoading ? (
          <p className={nav.note}>{t('common.loading')}</p>
        ) : videos.length === 0 ? (
          <p className={nav.note}>{t('video.navigator.noMatches')}</p>
        ) : (
          videos.map((video) => (
            <div key={video.id} className={s.videoSlot}>
              <MediaVideoRow video={video} active={video.id === activeId} onSelect={onSelect} />
            </div>
          ))
        )}
      </div>

      <footer className={nav.footer}>
        {t('video.navigator.count', { shown: videos.length, total: totalCount })}
      </footer>
    </aside>
  );
};

type RowProps = { video: VideoAsset; active: boolean; onSelect: (id: number) => void };

/** One video: its name and length, a pulse while a job runs, and how much of it is dubbed. */
const MediaVideoRow = ({ video, active, onSelect }: RowProps) => {
  const { t } = useTranslation();
  const busy = isBusyVideo(video);
  const { phrases } = video;
  const status = t(`video.status.${video.status}`, { defaultValue: video.status });

  return (
    <button
      type="button"
      className={`${nav.row} ${active ? nav.rowActive : ''} ${busy ? nav.rowSynthesizing : ''}`}
      onClick={() => onSelect(video.id)}
      title={`${video.file_name} · ${status}`}
      aria-current={active || undefined}
    >
      <span className={nav.rowTop}>
        <span className={nav.rowLabel}>
          {busy && (
            <span className={nav.synthDot} aria-hidden>
              ●
            </span>
          )}
          {mediaLabel(video.file_name)}
        </span>
        <span className={nav.rowLines}>{formatDuration(video.duration_s)}</span>
      </span>
      <span className={nav.rowBottom}>
        {phrases.total > 0 && (
          <ProgressPill
            done={phrases.takes}
            total={phrases.total}
            showCount
            title={t('video.navigator.phrasesTitle', phrases)}
          />
        )}
        {(phrases.total === 0 || busy || video.status === 'error') && (
          <span className={video.status === 'error' ? s.rowStatusError : s.rowStatus}>
            {status}
          </span>
        )}
      </span>
    </button>
  );
};
