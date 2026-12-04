import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  designedVoiceClipUrl,
  voiceAudioUrl,
  voiceTranslationAudioUrl,
  type VoiceLinePreview,
} from '../../../../../api';
import { useAudioTrack } from '../../../../../hooks/useAudioTrack';
import { playTrackKey, type PlayKind } from '../voiceLineKeys';

const URL_OF: Record<PlayKind, typeof voiceAudioUrl> = {
  source: voiceAudioUrl,
  translation: voiceTranslationAudioUrl,
  designed: designedVoiceClipUrl,
};

const ERROR_KEY: Record<PlayKind, string> = {
  source: 'modEditor.voicePlayError',
  translation: 'modEditor.voicePlayTranslationError',
  designed: 'voice.designed.clipMissing',
};

/** Play the original, converted or generated take of a voice line. */
export const useVoicePlayback = (modId: number) => {
  const { t } = useTranslation();
  const track = useAudioTrack();
  const { play } = track;

  const handlePlay = useCallback(
    async (line: VoiceLinePreview, kind: PlayKind) => {
      const url = URL_OF[kind](
        modId,
        line.lineKey,
        line.variant,
        line.speakerKey,
        line.originPlugin ?? undefined,
      );
      play(playTrackKey(kind, line), url, t(ERROR_KEY[kind]));
    },
    [modId, play, t],
  );

  return {
    playingTrack: track.playingKey,
    loadingTrack: track.loadingKey,
    playError: track.error,
    handlePlay,
    /** Any other clip on the same single track, so it stops whatever line is playing. */
    playUrl: play,
  };
};
