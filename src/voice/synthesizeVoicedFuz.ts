import fs from 'node:fs';
import path from 'node:path';
import { writeFuz } from '../formats/fuz';
import type { GameId } from '../types';
import { generateLipFile } from './faceFx';
import { convertToFo4Wav, writeTempWav } from './ffmpegAudio';
import { encodeWavToXwm } from './xwmEncode';

const voiceStem = (fileName: string): string => fileName.replace(/\.(fuz|wav|xwm)$/i, '');

export type BuiltVoicedFuz = {
  fuzData: Buffer;
  /** FO4 WAV used for encode (browser preview). Omitted when not requested. */
  previewWav?: Buffer;
};

/**
 * Build a Bethesda `.fuz` from TTS WAV bytes (FO4 convert + LIP + xWMA).
 * Speech level is already matched on the TTS server to the first speaker_wav.
 * `lipWav`: the voice alone, when the take's audio is a mix.
 */
export const buildVoicedFuzFromTtsWav = async (
  game: GameId,
  ttsWavBytes: Buffer,
  workDir: string,
  fileName: string,
  translation: string,
  options?: { includePreviewWav?: boolean; lipWav?: Buffer },
): Promise<BuiltVoicedFuz> => {
  const stem = voiceStem(fileName);
  const rawWav = path.join(workDir, `${stem}.raw.wav`);
  const fo4Wav = path.join(workDir, `${stem}.fo4.wav`);
  const xwmPath = path.join(workDir, `${stem}.xwm`);
  const lipPath = path.join(workDir, `${stem}.lip`);

  writeTempWav(rawWav, ttsWavBytes);
  await convertToFo4Wav(rawWav, fo4Wav);

  await encodeWavToXwm(fo4Wav, xwmPath);
  let lipSource = fo4Wav;
  if (options?.lipWav) {
    const rawLip = path.join(workDir, `${stem}.lip.raw.wav`);
    lipSource = path.join(workDir, `${stem}.lip.fo4.wav`);
    writeTempWav(rawLip, options.lipWav);
    await convertToFo4Wav(rawLip, lipSource);
  }
  await generateLipFile(game, lipSource, lipPath, translation);

  return {
    fuzData: writeFuz(fs.readFileSync(lipPath), fs.readFileSync(xwmPath)),
    ...(options?.includePreviewWav ? { previewWav: fs.readFileSync(fo4Wav) } : {}),
  };
};
