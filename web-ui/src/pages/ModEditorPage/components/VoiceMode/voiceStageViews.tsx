import type { ReactNode } from 'react';
import type { VoiceLinePreview } from '../../../../api';
import { VoiceSeparatePanel } from './components/VoiceSeparatePanel';
import { VoiceStageButtons } from './components/VoiceStageButtons';
import type { useVoicePlayback } from './hooks/useVoicePlayback';

/**
 * The separation controls under the speaker's header (after the designed voice
 * panel) and the stage buttons of the focused line.
 */
export const voiceStageViews = (opts: {
  modId: number;
  speakerKey: string | null;
  srcLang: string;
  targetLang: string;
  designedVoice: { panel: ReactNode; hasVoice: boolean };
  playback: ReturnType<typeof useVoicePlayback>;
}) => {
  const { modId, srcLang, targetLang, playback } = opts;
  return {
    voicePanel: (
      <>
        {opts.designedVoice.panel}
        <VoiceSeparatePanel
          modId={modId}
          speakerKey={opts.speakerKey}
          srcLang={srcLang}
          targetLang={targetLang}
          designedVoice={opts.designedVoice.hasVoice}
        />
      </>
    ),
    renderStages: (line: VoiceLinePreview) => (
      <VoiceStageButtons
        modId={modId}
        targetLang={targetLang}
        line={line}
        playingTrack={playback.playingTrack}
        loadingTrack={playback.loadingTrack}
        onPlayUrl={playback.playUrl}
      />
    ),
  };
};
