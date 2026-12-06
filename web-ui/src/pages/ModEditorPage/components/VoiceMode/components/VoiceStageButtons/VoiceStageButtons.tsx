import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, voiceStageAudioUrl, type VoiceLinePreview } from '../../../../../../api';
import { lineKey } from '../../voiceLineKeys';
import type { VoiceRowSlots } from '../VoiceLinesView/VoiceLineRow';
import colors from '../../stageColors.module.scss';
import styles from './VoiceStageButtons.module.scss';

export interface VoiceStageButtonsProps {
  modId: number;
  targetLang: string;
  line: VoiceLinePreview;
  /** The row's own buttons: the original, the converted clip and the final take. */
  slots: VoiceRowSlots;
  playingTrack: string | null;
  loadingTrack: string | null;
  /** The shared single track: a click on the playing stage stops it. */
  onPlayUrl: (key: string, url: string, errorText: string) => void;
}

type StageButton = { key: string; stage: string; color: string; label: string; speaker?: string };

/**
 * A line's playback in the order the take is made: the original, its separation
 * (the line's speaker, other voices, the bed), the converted clip, the dub before
 * the effect and before the mix, and the final take. Shown on every row.
 */
export const VoiceStageButtons = ({
  modId,
  targetLang,
  line,
  slots,
  playingTrack,
  loadingTrack,
  onPlayUrl,
}: VoiceStageButtonsProps) => {
  const { t } = useTranslation();
  const query = useQuery({
    // A new take changes its stages; its similarity is the row's sign of one.
    queryKey: [
      'voiceStages',
      modId,
      targetLang,
      lineKey(line),
      line.hasTranslationAudio,
      line.voiceSimilarity,
    ],
    queryFn: () => api.voiceStems.stages(modId, line, targetLang),
    enabled: !line.isOrphanAudio,
    retry: false,
    staleTime: 60_000,
  });
  const stages = query.data;
  if (!stages) {
    return (
      <>
        {slots.source}
        {slots.designed}
        {slots.final}
      </>
    );
  }

  const separation: StageButton[] = [];
  let other = 1;
  for (const speaker of stages.speakers) {
    separation.push(
      speaker.main
        ? { key: 'main', stage: 'main', color: 'main', label: t('voice.stages.main') }
        : {
            key: `speaker:${speaker.id}`,
            stage: 'speaker',
            color: 'speaker',
            speaker: speaker.id,
            label: t('voice.stages.other', { n: ++other }),
          },
    );
  }
  if (stages.separated && !stages.mainSpeaker) {
    separation.unshift({
      key: 'main',
      stage: 'main',
      color: 'main',
      label: t('voice.stages.speech'),
    });
  }
  if (stages.hasBackground) {
    separation.push({
      key: 'background',
      stage: 'background',
      color: 'background',
      label: t('voice.stages.background'),
    });
  }
  const take: StageButton[] = (['fish', 'effect'] as const)
    .filter((stage) => stages.takeStages.includes(stage))
    .map((stage) => ({ key: stage, stage, color: stage, label: t(`voice.stages.${stage}`) }));

  const stageButton = (button: StageButton) => {
    const track = `stage:${button.key}:${lineKey(line)}`;
    const playing = playingTrack === track;
    const speakerText = stages.speakers.find((s) => s.id === button.speaker)?.text;
    return (
      <button
        key={button.key}
        type="button"
        data-stage={button.color}
        className={`${styles.button} ${colors.stage} ${playing ? styles.playing : ''}`}
        disabled={loadingTrack === track}
        title={speakerText || t(`voice.stages.${button.color}Title`)}
        onClick={() =>
          onPlayUrl(
            track,
            voiceStageAudioUrl(modId, line, button.stage, {
              targetLang,
              speaker: button.speaker,
              version: query.dataUpdatedAt,
            }),
            t('voice.stages.playError'),
          )
        }
      >
        <span className={styles.glyph} aria-hidden>
          {loadingTrack === track ? '⋯' : playing ? '■' : '▶'}
        </span>
        {button.label}
      </button>
    );
  };

  const flags = stages.flags;
  return (
    <>
      {slots.source}
      {!stages.separated && <span className={styles.flag}>{t('voice.stages.notSeparated')}</span>}
      {separation.map(stageButton)}
      {slots.designed}
      {take.map(stageButton)}
      {slots.final}
      {flags?.mainUncertain && (
        <span className={styles.flag}>{t('voice.stages.mainUncertain')}</span>
      )}
      {flags?.otherSpeaks && <span className={styles.flag}>{t('voice.stages.otherSpeaks')}</span>}
      {flags?.noSpeaker && <span className={styles.flag}>{t('voice.stages.noSpeaker')}</span>}
      {stages.mix && (
        <span className={styles.muted} title={stages.mix.version}>
          {t('voice.stages.gain', { gain: stages.mix.gain.toFixed(2) })}
        </span>
      )}
    </>
  );
};
