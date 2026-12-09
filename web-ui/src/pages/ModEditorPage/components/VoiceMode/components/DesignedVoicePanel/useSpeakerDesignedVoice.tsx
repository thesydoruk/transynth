import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../../../../../../components/CircularProgressButton';
import { DesignedVoicePanel } from './DesignedVoicePanel';
import { useDesignedVoicesState } from './useDesignedVoices';
import { convertMenuItems, useStartConvert } from './useStartConvert';

/**
 * The designed-voice side of the voice editor for the selected speaker: the
 * panel under the header, the speaker's voice menu items that convert their
 * lines, and whether lines offer their converted clip. All are empty for a
 * game whose dub has no designed voices.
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
}): {
  hasVoice: boolean;
  /** The game is dubbed in designed voices. */
  switchedOn: boolean;
  panel: ReactNode;
  menuItems: CircularProgressButtonMenuItem[];
} => {
  const { modId, speakerKey, playback } = opts;
  const { t } = useTranslation();
  const state = useDesignedVoicesState(modId);
  const startConvert = useStartConvert();
  if (!state || !speakerKey)
    return { hasVoice: false, switchedOn: Boolean(state?.switchedOn), panel: null, menuItems: [] };
  return {
    switchedOn: state.switchedOn,
    menuItems: convertMenuItems({
      state,
      speakerKey,
      start: (input) => startConvert(modId, opts.srcLang, opts.targetLang, input),
      t: (key) => t(key),
    }),
    hasVoice: Boolean(state.assignments[speakerKey.toLowerCase()]),
    panel: (
      <DesignedVoicePanel
        modId={modId}
        speakerKey={speakerKey}
        speakerName={opts.speakerName}
        targetLang={opts.targetLang}
        state={state}
        playingTrack={playback.playingTrack}
        loadingTrack={playback.loadingTrack}
        onPlayUrl={playback.playUrl}
      />
    ),
  };
};
