import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../../../../../components/CircularProgressButton';
import { useStartVoiceSeparate } from '../../../../../hooks/useStartVoiceSeparate';
import { useVoiceAnalysisMenuItems } from '../../../../../hooks/useVoiceAnalysisMenuItems';

/**
 * The speaker's voice menu items besides synthesis: separate the voice from
 * the background in their originals, listen to them for shouts, whispers and
 * laughs, then whatever the designed voices add.
 */
export const useSpeakerVoiceMenuExtras = (opts: {
  modId: number;
  gameId: string;
  speakerKey: string | null;
  srcLang: string;
  targetLang: string;
  designedItems: CircularProgressButtonMenuItem[];
}): CircularProgressButtonMenuItem[] => {
  const { modId, speakerKey, srcLang, targetLang } = opts;
  const { t } = useTranslation();
  const startSeparate = useStartVoiceSeparate();
  const analysis = useVoiceAnalysisMenuItems(modId, opts.gameId, speakerKey);
  if (!speakerKey) return [];
  return [
    {
      label: t('voice.separate.menu'),
      onClick: () => startSeparate(modId, srcLang, targetLang, speakerKey),
    },
    ...analysis,
    ...opts.designedItems,
  ];
};
