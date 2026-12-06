/**
 * The finished take: the translated voice laid over what the original had
 * besides the line's speaker.
 *
 * The dry take (Fish Speech, then the speaker's effect) is placed on the
 * original's timeline (`placeTake`), brought to the level the original speaker
 * had, and summed with the bed and with every other speaker's track as they
 * were recorded. The voice alone on the same timeline goes to lip-sync.
 */
import type { VoiceStems } from './manifest';
import { applyPlacement, mainSpeechSpans, planPlacement, voicedSpans } from './placeTake';
import type { Placement } from './placeTake';
import { activeRms, decodeMono, floatWav, frameLevels, MIX_RATE } from './stemAudio';

/**
 * Raise when placement or mixing changes: takes finished with an older version
 * are mixed again from their stored dry voice, without synthesis.
 */
export const VOICE_MIX_VERSION = 'place-mix/1';

/** The level match never moves the voice further than this (×). */
const MAX_GAIN = 4;
/** The mix is scaled down when its peak would pass this. */
const PEAK_LIMIT = 0.98;

export type MixedTake = {
  /** The take's audio: voice, bed and other speakers (mono float WAV). */
  mixWav: Buffer;
  /** The placed voice alone, at its mixed level (mono float WAV). */
  voiceWav: Buffer;
  plan: Placement[];
  gain: number;
  version: string;
};

const addInto = (out: Float32Array, track: Float32Array, gain = 1): void => {
  const n = Math.min(out.length, track.length);
  for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) + (track[i] ?? 0) * gain;
};

export const mixTakeOverStems = async (
  stems: Pick<
    VoiceStems,
    'mainPath' | 'backgroundPath' | 'otherPaths' | 'segments' | 'mainSpeaker'
  >,
  /** The dry take: Fish Speech's WAV, or a stored stage FLAC. */
  dryPath: string,
): Promise<MixedTake> => {
  const [dry, main, bed, ...others] = await Promise.all([
    decodeMono(dryPath),
    decodeMono(stems.mainPath),
    stems.backgroundPath ? decodeMono(stems.backgroundPath) : Promise.resolve(new Float32Array()),
    ...stems.otherPaths.map((file) => decodeMono(file)),
  ]);

  const spans = mainSpeechSpans(stems, frameLevels(main));
  const pieces = voicedSpans(frameLevels(dry));
  const plan = planPlacement(spans, pieces, dry.length / MIX_RATE);
  const originalS = Math.max(main.length, bed.length) / MIX_RATE;
  const placed = applyPlacement(dry, plan, MIX_RATE, originalS);

  const target = activeRms(main);
  const current = activeRms(placed);
  const gain =
    target > 0 && current > 0 ? Math.min(MAX_GAIN, Math.max(1 / MAX_GAIN, target / current)) : 1;

  const length = Math.max(placed.length, bed.length, ...others.map((track) => track.length));
  const mix = new Float32Array(length);
  addInto(mix, bed);
  for (const track of others) addInto(mix, track);
  addInto(mix, placed, gain);
  let peak = 0;
  for (const sample of mix) peak = Math.max(peak, Math.abs(sample));
  const scale = peak > PEAK_LIMIT ? PEAK_LIMIT / peak : 1;
  if (scale < 1) for (let i = 0; i < mix.length; i++) mix[i] = (mix[i] ?? 0) * scale;

  const voice = new Float32Array(length);
  addInto(voice, placed, gain * scale);
  return {
    mixWav: floatWav(mix),
    voiceWav: floatWav(voice),
    plan,
    gain: Math.round(gain * scale * 1000) / 1000,
    version: VOICE_MIX_VERSION,
  };
};
