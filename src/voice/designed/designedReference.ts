/**
 * The reference clips of a line in a game on designed voices.
 *
 * The line's own clip is its original take already converted into the
 * speaker's voice (`convertedClips`); where the original path would add or
 * substitute the speaker's reference, the sample of the designed voice stands
 * in, whole and with its own words: the sample always says `refText`, so it is
 * never cut (a cut sample has no transcript, and a clip labelled with words it
 * does not say derails Fish). Nothing here falls back to the actor's audio: a
 * speaker without a voice, or a line not converted yet, is an error the caller
 * reports.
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
import { padShortClips, TTS_REFERENCE_MAX_SEC, trimmedLineClip } from '../fitTtsReference';
import { lineRefClip, type VoiceTtsRefClip } from '../pickShortVoiceReferences';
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
 * The sample of a voice as a reference WAV, whole. Decoded once and kept: every
 * short line of the speaker uses it.
 */
const designSampleWav = async (design: VoiceDesign): Promise<string> => {
  const name = `${design.id}-${design.audioSha1.slice(0, 12)}-whole.wav`;
  const cached = path.join(sampleCacheRoot(), name);
  if (fs.existsSync(cached)) return cached;
  await fs.promises.mkdir(sampleCacheRoot(), { recursive: true });
  const decoded = path.join(sampleCacheRoot(), `tmp-${crypto.randomBytes(6).toString('hex')}.wav`);
  try {
    await decodeAudioToReferenceWav(design.absPath, decoded);
    await fs.promises.rename(decoded, cached);
  } finally {
    await fs.promises.unlink(decoded).catch(() => undefined);
  }
  return cached;
};

/**
 * The sample as a clip with its words, or null when it cannot go: a recording
 * without a transcript, or a sample longer than the server takes in `roomSec`.
 */
const sampleClip = async (
  design: VoiceDesign,
  roomSec = TTS_REFERENCE_MAX_SEC,
): Promise<VoiceTtsRefClip | null> => {
  const text = design.refText?.trim();
  if (!text) return null;
  const wavPath = await designSampleWav(design);
  if (wavDurationSec(wavPath) > roomSec) return null;
  return lineRefClip(wavPath, text, path.basename(wavPath));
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
  const lineSec = wavDurationSec(convertedWav);
  if (lineSec > TTS_REFERENCE_MAX_SEC) {
    const sample = await sampleClip(design);
    return sample
      ? { clips: [sample], strategy: 'speaker', matchTiming: false }
      : { clips: [trimmedLineClip(lineClip)], strategy: 'line', matchTiming: false };
  }
  const decision = decideVoiceReferenceSource(
    input.referenceMode,
    isLineReferenceSuitable(convertedWav),
    isLineReferenceTooLong(convertedWav),
  );
  if (decision.kind === 'line') return { clips: [lineClip], strategy: 'line' };
  if (decision.kind === 'speaker') {
    const sample = await sampleClip(design);
    return sample
      ? { clips: [sample], strategy: 'speaker' }
      : { clips: [lineClip], strategy: 'line' };
  }
  // A short line: its clip and the whole sample, when both fit the server's limit.
  const sample = await sampleClip(design, TTS_REFERENCE_MAX_SEC - lineSec);
  return sample
    ? { clips: padShortClips([lineClip, sample]), strategy: 'short_with_default' }
    : { clips: padShortClips([lineClip]), strategy: 'line' };
};
