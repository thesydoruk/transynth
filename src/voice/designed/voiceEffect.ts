/**
 * Effects put over the finished take of a speaker whose voice is not a plain
 * human one: a super mutant, a robot, a radio set, a ghost.
 *
 * The voice itself is designed like any other and the line is converted like
 * any other; what makes it a robot is processing after Fish Speech (the
 * voice-fx service, github.com/thesydoruk/voice-fx). Seed-VC carries the delivery of the
 * original line but not its processing, so the processing has to be put back.
 *
 * An effect is a chain of the service's steps (`src/voice_fx_server/steps.py` there);
 * the chain is sent whole with every take, so a preset is retuned here alone.
 *
 * `creature` was rated blind on 8 lines of two Fallout 4 super mutant voices:
 * the effect over the finished take was picked for 6 lines, the effect on the
 * voice sample before conversion for 1, and the unprocessed take for none; of
 * the two strengths tried the weaker took 5. The other presets (2026-12-04) are
 * first settings for the listening page, not yet rated; the band limits of
 * `robot`, `synth` and `announcer` follow the originals, whose energy sits
 * 90–100 % inside 300–3400 Hz (Mr Handy, Gen-1 synths, the relay tower).
 *
 * A speaker embedding hears the processing and not the person: the two super
 * mutant actors are 0.56 alike (human actors 0.02–0.19), and any designed voice
 * goes from 0.1–0.3 to 0.4–0.7 against both of them once the effect is on. So a
 * voice is picked, and a take is scored against its reference, before the
 * effect — never after.
 */
import { sha1Hex } from '../../utils/hash';

/** One step of the service's chain: its type and the parameters that differ from the defaults. */
export type VoiceEffectStep = { type: string } & Record<string, number | string>;

type Preset = { chain: readonly VoiceEffectStep[] };

const creatureShelves = [
  { type: 'shelf', kind: 'low', freq: 180, gain_db: 4 },
  { type: 'shelf', kind: 'high', freq: 5000, gain_db: -3 },
] as const;

export const VOICE_EFFECTS = {
  /** Super mutants: the setting picked by ear (2026-12-03). */
  creature: {
    chain: [
      { type: 'voice', formant: 0.86, pitch: 0.94, sub_db: -14 },
      { type: 'drive', amount: 1.2 },
      ...creatureShelves,
    ],
  },
  /** Behemoths, werewolves: the stronger setting of the same test. */
  'creature-strong': {
    chain: [
      { type: 'voice', formant: 0.78, pitch: 0.85, sub_db: -9 },
      { type: 'drive', amount: 2 },
      ...creatureShelves,
    ],
  },
  /** Talking household robots: Mr Handy, VASCO, a mainframe. */
  robot: {
    chain: [
      { type: 'voice', range: 0.6 },
      { type: 'comb', delay_ms: 3.5, feedback: 0.55, mix: 0.45 },
      { type: 'ring', freq: 38, mix: 0.25 },
      { type: 'band', low_hz: 300, high_hz: 3800 },
      { type: 'drive', amount: 0.8 },
    ],
  },
  /** Combat and utility robots: Protectron, Assaultron, Sentry Bot, turrets. */
  'robot-heavy': {
    chain: [
      { type: 'voice', range: 0.15 },
      { type: 'ring', freq: 85, mix: 0.55 },
      { type: 'comb', delay_ms: 2.2, feedback: 0.6, mix: 0.5 },
      { type: 'crush', bits: 9, rate: 11025 },
      { type: 'band', low_hz: 250, high_hz: 5000 },
      { type: 'drive', amount: 2 },
    ],
  },
  /** First-generation synths: a flattened, slightly digital human. */
  synth: {
    chain: [
      { type: 'voice', range: 0.4 },
      { type: 'comb', delay_ms: 5, feedback: 0.4, mix: 0.35 },
      { type: 'ring', freq: 30, mix: 0.15 },
      { type: 'crush', bits: 12, rate: 16000 },
      { type: 'band', low_hz: 280, high_hz: 4000 },
    ],
  },
  /** A broadcast heard on a radio set. */
  radio: {
    chain: [
      { type: 'compress', threshold_db: -20, ratio: 4 },
      { type: 'drive', amount: 1.8 },
      { type: 'noise', level_db: -34 },
      { type: 'band', low_hz: 300, high_hz: 3400, order: 4 },
    ],
  },
  /** The other end of a telephone line. */
  phone: {
    chain: [
      { type: 'compress', threshold_db: -18, ratio: 3 },
      { type: 'crush', bits: 10, rate: 8000 },
      { type: 'band', low_hz: 350, high_hz: 3300, order: 6 },
      { type: 'drive', amount: 1.4 },
    ],
  },
  /** Public address, announcers, ship and station systems. */
  announcer: {
    chain: [
      { type: 'band', low_hz: 300, high_hz: 3800, order: 6 },
      { type: 'compress', threshold_db: -20, ratio: 3 },
      { type: 'drive', amount: 1.3 },
      { type: 'echo', delay_ms: 90, feedback: 0.25, mix: 0.15 },
      { type: 'reverb', seconds: 1.6, damping: 0.4, mix: 0.22 },
    ],
  },
  /** A voice inside a closed helmet. */
  helmet: {
    chain: [
      { type: 'band', low_hz: 180, high_hz: 4500 },
      { type: 'comb', delay_ms: 1.6, feedback: 0.45, mix: 0.35 },
      { type: 'reverb', seconds: 0.25, damping: 0.7, mix: 0.18, predelay_ms: 2 },
      { type: 'drive', amount: 1.2 },
    ],
  },
  /** Starborn: several throats, a breath under the voice, a large space. */
  ethereal: {
    chain: [
      { type: 'double', cents: 10, delay_ms: 22, level_db: -5 },
      { type: 'whisper', level_db: -16 },
      { type: 'reverb', seconds: 2.5, damping: 0.3, mix: 0.3, predelay_ms: 20 },
      { type: 'shelf', kind: 'high', freq: 6000, gain_db: 2 },
    ],
  },
  /** Ghosts and spirits, the Unity: farther away than `ethereal`, with repeats. */
  spectral: {
    chain: [
      { type: 'double', cents: 18, delay_ms: 30, level_db: -4 },
      { type: 'whisper', level_db: -10 },
      { type: 'echo', delay_ms: 220, feedback: 0.35, mix: 0.2 },
      { type: 'reverb', seconds: 3.5, damping: 0.2, mix: 0.38, predelay_ms: 30 },
      { type: 'band', low_hz: 140 },
    ],
  },
  /** Hags and witches: an old, rasping voice that is more than one. */
  crone: {
    chain: [
      { type: 'voice', formant: 0.9, pitch: 0.88 },
      { type: 'whisper', level_db: -12 },
      { type: 'double', cents: 25, delay_ms: 12, level_db: -8 },
      { type: 'drive', amount: 1.4 },
      { type: 'reverb', seconds: 0.9, damping: 0.5, mix: 0.15 },
    ],
  },
  /** A deep inner voice from far down: Disco's Ancient Reptilian Brain. */
  primal: {
    chain: [
      { type: 'voice', formant: 0.85, pitch: 0.8, sub_db: -16 },
      { type: 'shelf', kind: 'low', freq: 150, gain_db: 4 },
      { type: 'reverb', seconds: 2.8, damping: 0.6, mix: 0.3 },
    ],
  },
  /** Mostly breath: Disco's Limbic System, a hissing voice. */
  whisper: {
    chain: [
      { type: 'whisper', level_db: 6, dry: 0.15 },
      { type: 'drive', amount: 1.3 },
      { type: 'reverb', seconds: 1.2, damping: 0.5, mix: 0.2 },
    ],
  },
} as const satisfies Record<string, Preset>;

export type VoiceEffectId = keyof typeof VOICE_EFFECTS;

export const VOICE_EFFECT_IDS = Object.keys(VOICE_EFFECTS) as VoiceEffectId[];

export const isVoiceEffectId = (value: unknown): value is VoiceEffectId =>
  typeof value === 'string' && Object.hasOwn(VOICE_EFFECTS, value);

/** The chain of steps the service runs for an effect. */
export const voiceEffectChain = (effect: VoiceEffectId): readonly VoiceEffectStep[] =>
  VOICE_EFFECTS[effect].chain;

/**
 * The effect voice-fx matched to the speaker's own original takes
 * (`/v1/match-effect`): a chain of its own per speaker, kept with the
 * speaker's assignment, instead of one of the presets above.
 */
export const MATCHED_EFFECT = 'matched';

/** What a speaker's effect may be: a preset, or the chain matched to the speaker. */
export type SpeakerEffect = VoiceEffectId | typeof MATCHED_EFFECT;

export const SPEAKER_EFFECT_IDS: readonly SpeakerEffect[] = [...VOICE_EFFECT_IDS, MATCHED_EFFECT];

export const isSpeakerEffect = (value: unknown): value is SpeakerEffect =>
  value === MATCHED_EFFECT || isVoiceEffectId(value);

/** Bumped when the service changes what the same chain sounds like. */
const EFFECT_PROCESSING = 'voice-fx-chain-1';

/**
 * What a take's version stamp says about its effect: the effect and a hash of
 * its chain, so retuning an effect stales the takes made with it.
 *
 * @example voiceEffectStamp('creature') // 'creature-<8 hex>'
 */
export const voiceEffectStamp = (effect: VoiceEffectId): string =>
  effectChainStamp(effect, voiceEffectChain(effect));

/**
 * The same for any named chain: a matched one is stamped `matched-<hash>`, so
 * matching the speaker again stales the takes made with the chain before.
 */
export const effectChainStamp = (name: string, chain: readonly VoiceEffectStep[]): string =>
  `${name}-${sha1Hex(JSON.stringify([EFFECT_PROCESSING, chain])).slice(0, 8)}`;
