import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../../../components/CircularProgressButton';
import { useStartVoiceSeparate } from '../../../hooks/useStartVoiceSeparate';
import {
  convertMenuItems,
  useDesignedVoicesState,
  useStartConvert,
} from '../components/VoiceMode/components/DesignedVoicePanel';

/**
 * The mod's voice menu items besides synthesis: separate the voice from the
 * background in every original, and convert the lines into the designed voices
 * once any speaker of the game has one.
 */
export const useModVoiceMenuExtras = (
  modId: number,
  srcLang: string,
  targetLang: string,
): CircularProgressButtonMenuItem[] => {
  const { t } = useTranslation();
  const startSeparate = useStartVoiceSeparate();
  const startConvert = useStartConvert();
  const state = useDesignedVoicesState(modId);
  return [
    { label: t('voice.separate.menu'), onClick: () => startSeparate(modId, srcLang, targetLang) },
    ...convertMenuItems({
      state,
      start: (input) => startConvert(modId, srcLang, targetLang, input),
      t: (key) => t(key),
    }),
  ];
};
