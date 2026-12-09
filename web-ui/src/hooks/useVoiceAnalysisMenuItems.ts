import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../components/CircularProgressButton';
import { startModVoiceEffort } from '../modAiVoiceEffortRunner';
import { useGameInfo } from './useGameInfo';
import { useStartVoiceSoundEvents } from './useStartVoiceSoundEvents';

/**
 * Voice menu items that listen to the originals without synthesizing anything:
 * shouts and whispers (vocal effort, only where the game reads line directions)
 * and laughs, coughs and sighs (sound events). For the whole mod, or one speaker.
 */
export const useVoiceAnalysisMenuItems = (
  modId: number,
  gameId: string,
  speakerKey?: string | null,
): CircularProgressButtonMenuItem[] => {
  const { t } = useTranslation();
  const startSounds = useStartVoiceSoundEvents();
  const analyzesEffort = useGameInfo(gameId).game?.vocalEffort === true;
  const speaker = speakerKey ?? undefined;
  return [
    ...(analyzesEffort
      ? [
          {
            label: t('modEditor.aiVoiceAnalyzeEffort'),
            onClick: () => void startModVoiceEffort(modId, speaker),
          },
        ]
      : []),
    { label: t('voice.sounds.menu'), onClick: () => startSounds(modId, speaker) },
  ];
};
