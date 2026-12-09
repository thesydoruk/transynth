import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../../../components/CircularProgressButton';
import { useStartVoiceSeparate } from '../../../hooks/useStartVoiceSeparate';
import { useVoiceAnalysisMenuItems } from '../../../hooks/useVoiceAnalysisMenuItems';
import {
  convertMenuItems,
  useDesignedVoicesState,
  useStartConvert,
} from '../components/VoiceMode/components/DesignedVoicePanel';

/**
 * The mod's voice menu items besides synthesis: separate the voice from the
 * background in every original, listen to them for shouts, whispers and
 * laughs, and convert the lines into the designed voices
 * once any speaker of the game has one.
 */
export const useModVoiceMenuExtras = (
  modId: number,
  srcLang: string,
  targetLang: string,
  gameId: string,
): CircularProgressButtonMenuItem[] => {
  const { t } = useTranslation();
  const startSeparate = useStartVoiceSeparate();
  const startConvert = useStartConvert();
  const state = useDesignedVoicesState(modId);
  const analysis = useVoiceAnalysisMenuItems(modId, gameId);
  return [
    { label: t('voice.separate.menu'), onClick: () => startSeparate(modId, srcLang, targetLang) },
    ...analysis,
    ...convertMenuItems({
      state,
      start: (input) => startConvert(modId, srcLang, targetLang, input),
      t: (key) => t(key),
    }),
  ];
};
