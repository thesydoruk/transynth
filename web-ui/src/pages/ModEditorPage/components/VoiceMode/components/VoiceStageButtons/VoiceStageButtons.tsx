import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, voiceStageAudioUrl, type VoiceLinePreview } from '../../../../../../api';
import { lineKey } from '../../voiceLineKeys';
import colors from '../../stageColors.module.scss';
import styles from './VoiceStageButtons.module.scss';

export interface VoiceStageButtonsProps {
  modId: number;
  targetLang: string;
  line: VoiceLinePreview;
  playingTrack: string | null;
  loadingTrack: string | null;
  /** The shared single track: a click on the playing stage stops it. */
  onPlayUrl: (key: string, url: string, errorText: string) => void;
}

type StageButton = { key: string; stage: string; color: string; label: string; speaker?: string };

/**
 * Every stage of the focused line's take on its own: the separated original
 * (the line's speaker, other voices, the bed) and the dub before it was mixed.
 * The original, the converted clip and the final take stay on the line's row.
 */
export const VoiceStageButtons = ({
  modId,
  targetLang,
  line,
  playingTrack,
  loadingTrack,
  onPlayUrl,
}: VoiceStageButtonsProps) => {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['voiceStages', modId, targetLang, lineKey(line)],
    queryFn: () => api.voiceStems.stages(modId, line, targetLang),
    enabled: !line.isOrphanAudio,
    retry: false,
  });
  const stages = query.data;
  if (line.isOrphanAudio) return null;
  if (!stages) {
    return query.isError ? null : <div className={styles.stages} />;
  }

  const buttons: StageButton[] = [];
  let other = 1;
  for (const speaker of stages.speakers) {
    buttons.push(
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
    buttons.unshift({ key: 'main', stage: 'main', color: 'main', label: t('voice.stages.speech') });
  }
  if (stages.hasBackground) {
    buttons.push({
      key: 'background',
      stage: 'background',
      color: 'background',
      label: t('voice.stages.background'),
    });
  }
  for (const stage of ['fish', 'effect'] as const) {
    if (stages.takeStages.includes(stage)) {
      buttons.push({ key: stage, stage, color: stage, label: t(`voice.stages.${stage}`) });
    }
  }

  const flags = stages.flags;
  return (
    <div className={styles.stages}>
      {!stages.separated && <span className={styles.flag}>{t('voice.stages.notSeparated')}</span>}
      {buttons.map((button) => {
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
      })}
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
    </div>
  );
};
