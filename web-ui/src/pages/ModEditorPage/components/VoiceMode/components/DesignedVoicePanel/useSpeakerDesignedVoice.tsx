import type { ReactNode } from 'react';
import { DesignedVoicePanel } from './DesignedVoicePanel';
import { useDesignedVoicesState } from './useDesignedVoices';

/**
 * The designed-voice side of the voice editor for the selected speaker: the
 * panel under the header and whether lines offer their converted clip. Both
 * are empty for a game whose dub has no designed voices.
 */
export const useSpeakerDesignedVoice = (opts: {
  modId: number;
  speakerKey: string | null;
  speakerName: string;
  srcLang: string;
  targetLang: string;
  playback: {
    playingTrack: string | null;
    loadingTrack: string | null;
    playUrl: (key: string, url: string, errorText: string) => void;
  };
}): { hasVoice: boolean; panel: ReactNode } => {
  const { modId, speakerKey, playback } = opts;
  const state = useDesignedVoicesState(modId);
  if (!state || !speakerKey) return { hasVoice: false, panel: null };
  return {
    hasVoice: Boolean(state.assignments[speakerKey.toLowerCase()]),
    panel: (
      <DesignedVoicePanel
        modId={modId}
        speakerKey={speakerKey}
        speakerName={opts.speakerName}
        srcLang={opts.srcLang}
        targetLang={opts.targetLang}
        state={state}
        playingTrack={playback.playingTrack}
        loadingTrack={playback.loadingTrack}
        onPlayUrl={playback.playUrl}
      />
    ),
  };
};
