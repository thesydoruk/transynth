/**
 * A voice a person brings: any audio file of someone speaking, kept as a
 * designed voice and given to a speaker. It is not measured here (that takes
 * the voice-design service, which may be down), so the pick rules cannot
 * compare it to anything; whoever uploads it answers for whose voice it is.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Tx } from '../../db';
import { execFileAsync } from '../../utils/execFile';
import { decodeAudioToReferenceWav } from '../ffmpegAudio';
import { wavDurationSec } from '../speakerReference/pcm';
import { resolveFfmpegPath } from '../voiceToolPaths';
import { assignVoiceDesign, createVoiceDesign, type VoiceDesign } from './designStore';

/** Seed-VC needs a few seconds of the voice and uses no more than half a minute of it. */
const MIN_SAMPLE_SEC = 3;
const MAX_SAMPLE_SEC = 60;
const SAMPLE_RATE = 44_100;

export const storeUploadedVoice = async (
  db: Tx,
  input: {
    game: string | null | undefined;
    speakerKey: string;
    audio: Buffer;
    label?: string;
    /** What the recording says, when the person knows. */
    refText?: string | null;
  },
): Promise<VoiceDesign> => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-upload-'));
  try {
    const original = path.join(workDir, 'upload');
    const flac = path.join(workDir, 'sample.flac');
    const wav = path.join(workDir, 'sample.wav');
    await fs.promises.writeFile(original, input.audio);
    try {
      await execFileAsync(resolveFfmpegPath(), [
        '-y',
        '-i',
        original,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-c:a',
        'flac',
        flac,
      ]);
      await decodeAudioToReferenceWav(flac, wav);
    } catch {
      throw new Error('The file is not audio ffmpeg can read');
    }
    const durationSec = wavDurationSec(wav);
    if (!(durationSec >= MIN_SAMPLE_SEC && durationSec <= MAX_SAMPLE_SEC)) {
      throw new Error(
        `The recording is ${durationSec.toFixed(1)} s long; it must be ${MIN_SAMPLE_SEC}–${MAX_SAMPLE_SEC} s`,
      );
    }
    const design = await createVoiceDesign(db, {
      game: input.game,
      origin: 'uploaded',
      audio: await fs.promises.readFile(flac),
      durationSec,
      label: input.label?.trim() || input.speakerKey,
      refText: input.refText,
    });
    await assignVoiceDesign(db, {
      game: input.game,
      speakerKey: input.speakerKey,
      designId: design.id,
    });
    return design;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
};
