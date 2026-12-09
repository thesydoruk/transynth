import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { VoiceEffortChoice, VoiceLinePreview } from '../../../../../../api';
import { playTrackKey, type PlayKind } from '../../voiceLineKeys';
import { VoiceSimilarityScore } from '../../../VoiceSimilarityScore';
import { VoiceEffortBadge } from './VoiceEffortBadge';
import { VoiceSoundBadges } from './VoiceSoundBadges';
import colors from '../../stageColors.module.scss';
import styles from './VoiceLineRow.module.scss';

/** The row's own playback, placed by the stage row: before, inside and after the take's stages. */
export type VoiceRowSlots = { source: ReactNode; designed: ReactNode; final: ReactNode };

const STAGE_COLOR: Record<PlayKind, string> = {
  source: 'original',
  designed: 'convert',
  translation: 'final',
};

/** The original, the converted clip, and the final take with its score and effort tag. */
export const voiceRowSlots = ({
  line,
  t,
  designedVoice,
  effort,
  playingTrack,
  loadingTrack,
  onPlay,
}: {
  line: VoiceLinePreview;
  t: TFunction;
  designedVoice: boolean;
  effort?: {
    active: boolean;
    pending: boolean;
    onChoose: (line: VoiceLinePreview, choice: VoiceEffortChoice) => void;
  };
  playingTrack: string | null;
  loadingTrack: string | null;
  onPlay: (line: VoiceLinePreview, kind: PlayKind) => void;
}): VoiceRowSlots => {
  const skipReason = line.ttsSkipReason;
  const hasTranslationAudio = !skipReason && Boolean(line.hasTranslationAudio);

  const voiceButton = (kind: PlayKind, label: string, title: string, visible: boolean) => {
    if (!visible) return null;
    const track = playTrackKey(kind, line);
    const playing = playingTrack === track;
    const loading = loadingTrack === track;

    return (
      <button
        type="button"
        data-stage={STAGE_COLOR[kind]}
        className={`${styles.voiceButton} ${colors.stage} ${playing ? styles.voicePlaying : ''}`}
        onClick={() => void onPlay(line, kind)}
        disabled={loading}
        title={playing ? t('dialogs.stopPlayback') : title}
        aria-label={playing ? t('dialogs.stopPlayback') : title}
      >
        <span className={styles.voiceGlyph} aria-hidden>
          {loading ? '⋯' : playing ? '■' : '▶'}
        </span>
        {label}
      </button>
    );
  };

  return {
    source: voiceButton('source', t('dialogs.playSource'), t('modEditor.voicePlayTitle'), true),
    designed: voiceButton(
      'designed',
      t('voice.designed.playClip'),
      t('voice.designed.playClipTitle'),
      designedVoice && !line.isOrphanAudio,
    ),
    final: skipReason ? (
      <span className={styles.skipReason} title={t(`dialogs.ttsSkipReason.${skipReason}`)}>
        {t(`dialogs.ttsSkipReason.${skipReason}`)}
      </span>
    ) : (
      <>
        {voiceButton(
          'translation',
          t('dialogs.playTranslation'),
          t('modEditor.voicePlayTranslationTitle'),
          hasTranslationAudio,
        )}
        {hasTranslationAudio && <VoiceSimilarityScore score={line.voiceSimilarity} />}
        {effort && !line.isOrphanAudio && (
          <VoiceEffortBadge
            line={line}
            active={effort.active}
            pending={effort.pending}
            onChoose={effort.onChoose}
          />
        )}
        <VoiceSoundBadges line={line} />
      </>
    ),
  };
};
