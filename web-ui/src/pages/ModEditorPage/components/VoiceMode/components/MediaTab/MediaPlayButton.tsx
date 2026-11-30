import { useTranslation } from 'react-i18next';
import row from '../VoiceLinesView/VoiceLineRow.module.scss';

export interface MediaPlayButtonProps {
  trackKey: string;
  playingTrack: string | null;
  loadingTrack: string | null;
  label: string;
  title: string;
  onPlay: () => void;
}

/** ▶ / ■ for one track of the media tab's single player, styled as in the characters tab. */
export const MediaPlayButton = ({
  trackKey,
  playingTrack,
  loadingTrack,
  label,
  title,
  onPlay,
}: MediaPlayButtonProps) => {
  const { t } = useTranslation();
  const playing = playingTrack === trackKey;
  const loading = loadingTrack === trackKey;
  const hint = playing ? t('dialogs.stopPlayback') : title;
  return (
    <button
      type="button"
      className={`${row.voiceButton} ${playing ? row.voicePlaying : ''}`}
      onClick={onPlay}
      disabled={loading}
      title={hint}
      aria-label={hint}
    >
      <span className={row.voiceGlyph} aria-hidden>
        {loading ? '⋯' : playing ? '■' : '▶'}
      </span>
      {label}
    </button>
  );
};
