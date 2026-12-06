/**
 * The designed voices synthesis actually uses for a game.
 *
 * Voices are stored per game (`designStore`), but a take is cloned from one only
 * for a game that has them switched on (Settings → Voice, `voice.game_tts`,
 * `voiceSource: 'designed'`). Everything that stamps a take or picks its
 * reference asks here, so a game on original voices behaves exactly as it did
 * before designed voices existed.
 */
import type { Tx } from '../../db';
import { referenceGameKey } from '../../games/referenceKey';
import { findGamePlugin } from '../../games/registry';
import { getAllProjectSettings } from '../../web/services/projectSettings';
import { gameTtsMatchFor } from '../gameTtsSettings';
import { VOICE_CONVERSION_DEFAULTS, voiceConversionVersion } from './convertedClips';
import {
  designSpeakerKey,
  findAssignedVoiceDesigns,
  type AssignedVoiceDesign,
} from './designStore';
import { applyVoiceFx } from './serviceClients';
import {
  effectChainStamp,
  MATCHED_EFFECT,
  voiceEffectChain,
  voiceEffectStamp,
  type VoiceEffectStep,
} from './voiceEffect';

export type ActiveDesignedVoices = {
  /** Reference game key the voices belong to. */
  game: string;
  /** Conversion a line's clip must have been made with. */
  vcVersion: string;
  /** Speakers that have a voice, keyed by {@link designSpeakerKey}. */
  bySpeaker: ReadonlyMap<string, AssignedVoiceDesign>;
};

/** Whether the game's voice paths know designed voices at all (`GameVoiceAdapter`). */
export const gameSupportsDesignedVoices = (game: string | null | undefined): boolean =>
  findGamePlugin(game)?.voice?.designedVoices === true;

/** Whether the game clones its takes from designed voices. */
export const designedVoicesSwitchedOn = async (
  db: Tx,
  game: string | null | undefined,
): Promise<boolean> => {
  if (!gameSupportsDesignedVoices(game)) return false;
  const settings = await getAllProjectSettings(db);
  return gameTtsMatchFor(settings['voice.game_tts'], game).voiceSource === 'designed';
};

/**
 * The voices the game's speakers have, whether or not the game clones from them
 * yet: lines are converted, and voices made, before the switch is turned.
 */
export const loadDesignedVoices = async (
  db: Tx,
  game: string | null | undefined,
): Promise<ActiveDesignedVoices> => ({
  game: referenceGameKey(game),
  vcVersion: voiceConversionVersion(VOICE_CONVERSION_DEFAULTS),
  bySpeaker: await findAssignedVoiceDesigns(db, game),
});

/** The voices of the game's speakers; null when the game clones from the original actors. */
export const loadActiveDesignedVoices = async (
  db: Tx,
  game: string | null | undefined,
): Promise<ActiveDesignedVoices | null> =>
  (await designedVoicesSwitchedOn(db, game)) ? loadDesignedVoices(db, game) : null;

export const designedVoiceOf = (
  voices: ActiveDesignedVoices,
  speakerKey: string | null | undefined,
): AssignedVoiceDesign | null => voices.bySpeaker.get(designSpeakerKey(speakerKey ?? '')) ?? null;

/**
 * The chain put over the speaker's takes: the preset's, or the one matched to
 * the speaker's originals; null for a plain voice.
 */
export const speakerEffectChain = (
  assigned: AssignedVoiceDesign | null | undefined,
): readonly VoiceEffectStep[] | null => {
  const effect = assigned?.effect;
  if (!effect) return null;
  if (effect !== MATCHED_EFFECT) return voiceEffectChain(effect);
  return assigned.matchedEffect?.chain ?? null;
};

const speakerEffectStamp = (assigned: AssignedVoiceDesign): string | null => {
  const effect = assigned.effect;
  if (!effect) return null;
  if (effect !== MATCHED_EFFECT) return voiceEffectStamp(effect);
  const chain = speakerEffectChain(assigned);
  return chain ? effectChainStamp(MATCHED_EFFECT, chain) : null;
};

/**
 * How the reference of a designed voice is put together (`designedReference`).
 * `ref-whole` (2026-12-06): the sample goes whole, with its words; takes made from
 * the sample cut to 14 s and labelled with the line's text are stale.
 */
const DESIGNED_REFERENCE_VERSION = 'ref-whole';

/**
 * What a take's version stamp says about its voice: nothing (null) for a game
 * on original voices, else the speaker's design, the conversion and the effect
 * put over the take, if any. A speaker without a voice gets a stamp no take can
 * carry, so a take cloned from the actor is never taken for current.
 *
 * @example designedVoiceStamp(voices, 'MaleBoston') // 'designed:12:3f9a0c5d2b7e8a41:ref-whole'
 * @example designedVoiceStamp(voices, 'NPCMStrong') // 'designed:14:3f9a0c5d2b7e8a41:ref-whole:creature-b80bd581'
 * @example designedVoiceStamp(voices, 'RobotMrHandy') // 'designed:15:3f9a0c5d2b7e8a41:ref-whole:matched-0c1d2e3f'
 */
export const designedVoiceStamp = (
  voices: ActiveDesignedVoices | null,
  speakerKey: string | null | undefined,
): string | null => {
  if (!voices) return null;
  const assigned = designedVoiceOf(voices, speakerKey);
  if (!assigned) return 'designed:none';
  const voice = `designed:${assigned.design.id}:${voices.vcVersion.slice(0, 16)}:${DESIGNED_REFERENCE_VERSION}`;
  const effect = speakerEffectStamp(assigned);
  return effect ? `${voice}:${effect}` : voice;
};

/**
 * The take as the speaker's effect leaves it; the same buffer for a speaker
 * without one, or a game on original voices. The take is scored against its
 * reference before this, never after: the effect is not the voice.
 */
export const applyDesignedVoiceEffect = async (
  wav: Buffer,
  voices: ActiveDesignedVoices | null | undefined,
  speakerKey: string | null | undefined,
  signal?: AbortSignal,
): Promise<Buffer> => {
  const chain = voices ? speakerEffectChain(designedVoiceOf(voices, speakerKey)) : null;
  // An empty matched chain: the originals needed no effect.
  if (!chain || chain.length === 0) return wav;
  return applyVoiceFx({ audio: wav, chain, signal });
};

/** The game uses designed voices and this speaker has none yet: nothing to clone from. */
export const lacksDesignedVoice = (
  voices: ActiveDesignedVoices | null,
  speakerKey: string | null | undefined,
): boolean => voices != null && designedVoiceOf(voices, speakerKey) == null;

export const NO_DESIGNED_VOICE_MESSAGE = 'the speaker has no designed voice';
