import type { ReactNode } from 'react';
import type { VoiceLinePreview } from '../../../../api';
import { VoiceSeparatePanel } from './components/VoiceSeparatePanel';
import { VoiceSoundEventsPanel } from './components/VoiceSoundEventsPanel';
import { VoiceEffortJobPanel } from './components/VoiceEffortJobPanel';
import { VoiceStageButtons } from './components/VoiceStageButtons';
import type { VoiceRowSlots } from './components/VoiceLinesView/VoiceLineRow';
import type { useVoicePlayback } from './hooks/useVoicePlayback';

/**
 * The separation controls under the speaker's header (after the designed voice
 * panel) and every line's playback row in stage order.
 */
export const voiceStageViews = (opts: {
  modId: number;
  targetLang: string;
  designedVoice: { panel: ReactNode };
  playback: ReturnType<typeof useVoicePlayback>;
}) => {
  const { modId, targetLang, playback } = opts;
  return {
    voicePanel: (
      <>
        {opts.designedVoice.panel}
        <VoiceSeparatePanel modId={modId} />
        <VoiceSoundEventsPanel modId={modId} />
        <VoiceEffortJobPanel modId={modId} />
      </>
    ),
    renderStages: (line: VoiceLinePreview, slots: VoiceRowSlots) => (
      <VoiceStageButtons
        modId={modId}
        targetLang={targetLang}
        line={line}
        slots={slots}
        playingTrack={playback.playingTrack}
        loadingTrack={playback.loadingTrack}
        onPlayUrl={playback.playUrl}
      />
    ),
  };
};
