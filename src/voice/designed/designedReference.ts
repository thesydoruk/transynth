/**
 * The reference clips of a line in a game on designed voices.
 *
 * The line's own clip is its original take already converted into the
 * speaker's voice (`convertedClips`); where the original path would add or
 * substitute the speaker's reference, the sample of the designed voice stands
 * in. Nothing here falls back to the actor's audio: a speaker without a voice,
 * or a line not converted yet, is an error the caller reports.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../../db';
import { PATHS } from '../../paths';
import { sha1HexFile } from '../../utils/hash';
import {
  decideVoiceReferenceSource,
  isLineReferenceSuitable,
  isLineReferenceTooLong,
} from '../decideVoiceReferenceSource';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import { decodeAudioToReferenceWav } from '../ffmpegAudio';
import { padShortClips, TTS_REFERENCE_MAX_SEC, writeWavOfLength } from '../fitTtsReference';
import { lineRefClip, type VoiceTtsRefClip } from '../pickShortVoiceReferences';
import { MAX_REFERENCE_DURATION_SEC } from '../speakerReference/constants';
import { wavDurationSec } from '../speakerReference/pcm';
import type { TtsReferenceMode } from '../voiceToolPaths';
import {
  designedVoiceOf,
  NO_DESIGNED_VOICE_MESSAGE,
  type ActiveDesignedVoices,
} from './activeDesignedVoices';
import { findConvertedClips } from './convertedClips';
import type { VoiceDesign } from './designStore';

export type DesignedReferenceGap = 'no_voice' | 'not_converted';

/** The line cannot be cloned from a designed voice yet. */
export class DesignedVoiceUnavailableError extends Error {
  constructor(
    readonly gap: DesignedReferenceGap,
    message: string,
  ) {
    super(message);
    this.name = 'DesignedVoiceUnavailableError';
  }
}

export type PickedDesignedReference = {
  clips: VoiceTtsRefClip[];
  strategy: 'line' | 'speaker' | 'short_with_default';
  matchTiming?: false;
};

const sampleCacheRoot = (): string => path.join(PATHS.voicePreview, '_designed');

/**
 * The sample of a voice as a reference WAV, cut to the longest reference worth
 * sending. Decoded once and kept: every short line of the speaker uses it.
 */
const designSampleWav = async (design: VoiceDesign): Promise<string> => {
  const cached = path.join(sampleCacheRoot(), `${design.id}-${design.audioSha1.slice(0, 12)}.wav`);
  if (fs.existsSync(cached)) return cached;
  await fs.promises.mkdir(sampleCacheRoot(), { recursive: true });
  const stem = path.join(sampleCacheRoot(), `tmp-${crypto.randomBytes(6).toString('hex')}`);
  const decoded = `${stem}.wav`;
  let cut: string | null = null;
  try {
    await decodeAudioToReferenceWav(design.absPath, decoded);
    const whole = wavDurationSec(decoded) <= MAX_REFERENCE_DURATION_SEC;
    if (!whole) cut = writeWavOfLength(decoded, MAX_REFERENCE_DURATION_SEC, 'cut');
    await fs.promises.rename(cut ?? decoded, cached);
  } finally {
    await fs.promises.unlink(decoded).catch(() => undefined);
    if (cut) await fs.promises.unlink(cut).catch(() => undefined);
  }
  return cached;
};

/** The sample as a clip; its text is sent only when the sample was not cut. */
const sampleClip = async (design: VoiceDesign): Promise<VoiceTtsRefClip> => {
  const wavPath = await designSampleWav(design);
  const whole = design.durationSec <= MAX_REFERENCE_DURATION_SEC;
  return lineRefClip(wavPath, whole ? (design.refText ?? '') : '', path.basename(wavPath));
};

export const pickDesignedVoiceTtsReference = async (input: {
  db: Tx;
  voices: ActiveDesignedVoices;
  speakerKey: string | null;
  entry: Pick<VoiceFileEntry, 'absolutePath' | 'fileName' | 'lineKey' | 'variant'>;
  /** Where the line's work files go. */
  workDir: string;
  lineSource: string;
  referenceMode: TtsReferenceMode;
}): Promise<PickedDesignedReference> => {
  const assigned = designedVoiceOf(input.voices, input.speakerKey);
  if (!assigned) {
    throw new DesignedVoiceUnavailableError(
      'no_voice',
      `${NO_DESIGNED_VOICE_MESSAGE} (${input.speakerKey ?? 'unknown speaker'})`,
    );
  }
  const design = assigned.design;
  const sourceSha1 = await sha1HexFile(input.entry.absolutePath);
  const stored = (
    await findConvertedClips(input.db, {
      game: input.voices.game,
      designId: design.id,
      vcVersion: input.voices.vcVersion,
      sourceSha1s: [sourceSha1],
    })
  ).get(sourceSha1);
  if (!stored) {
    throw new DesignedVoiceUnavailableError(
      'not_converted',
      'the line is not converted into its designed voice yet',
    );
  }
  const convertedWav = path.join(
    input.workDir,
    `${input.entry.lineKey}_${input.entry.variant}.designed.wav`,
  );
  await decodeAudioToReferenceWav(stored.absPath, convertedWav);
  const lineClip = lineRefClip(convertedWav, input.lineSource, input.entry.fileName);

  // The same choices as for an original take (`pickVoiceTtsReference`), with the
  // sample of the voice where that path uses the speaker's reference.
  if (wavDurationSec(convertedWav) > TTS_REFERENCE_MAX_SEC) {
    return { clips: [await sampleClip(design)], strategy: 'speaker', matchTiming: false };
  }
  const decision = decideVoiceReferenceSource(
    input.referenceMode,
    isLineReferenceSuitable(convertedWav),
    isLineReferenceTooLong(convertedWav),
  );
  if (decision.kind === 'line') return { clips: [lineClip], strategy: 'line' };
  if (decision.kind === 'speaker') {
    return { clips: [await sampleClip(design)], strategy: 'speaker' };
  }
  return {
    clips: padShortClips([lineClip, await sampleClip(design)]),
    strategy: 'short_with_default',
  };
};
