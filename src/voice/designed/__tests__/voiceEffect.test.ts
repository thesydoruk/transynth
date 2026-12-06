import { describe, expect, it } from '@jest/globals';
import {
  designedVoiceStamp,
  speakerEffectChain,
  type ActiveDesignedVoices,
} from '../activeDesignedVoices';
import type { AssignedVoiceDesign, MatchedEffect, VoiceDesign } from '../designStore';
import {
  isVoiceEffectId,
  VOICE_EFFECT_IDS,
  voiceEffectChain,
  voiceEffectStamp,
  type VoiceEffectStep,
} from '../voiceEffect';

const VC_VERSION = 'a'.repeat(40);

const assigned = (
  speakerKey: string,
  effect: AssignedVoiceDesign['effect'],
): AssignedVoiceDesign => ({
  speakerKey,
  design: { id: 14 } as VoiceDesign,
  actorSimilarity: null,
  actorPitchSt: null,
  effect,
  matchedEffect: null,
  assignedAt: new Date(0),
});

const voices = (...speakers: AssignedVoiceDesign[]): ActiveDesignedVoices => ({
  game: 'fo4',
  vcVersion: VC_VERSION,
  bySpeaker: new Map(speakers.map((speaker) => [speaker.speakerKey, speaker])),
});

describe('voice effect', () => {
  it('knows its effects and nothing else', () => {
    expect(VOICE_EFFECT_IDS).toContain('creature');
    expect(isVoiceEffectId('creature')).toBe(true);
    expect(isVoiceEffectId('robot')).toBe(true);
    expect(isVoiceEffectId('robots')).toBe(false);
    expect(isVoiceEffectId('toString')).toBe(false);
    expect(isVoiceEffectId(null)).toBe(false);
  });

  it('stamps an effect with its name and a hash of its chain', () => {
    expect(voiceEffectStamp('creature')).toMatch(/^creature-[0-9a-f]{8}$/);
    const hashes = VOICE_EFFECT_IDS.map((id) => voiceEffectStamp(id).slice(-8));
    expect(new Set(hashes).size).toBe(VOICE_EFFECT_IDS.length);
  });

  it('builds every effect from steps the service knows', () => {
    const known = [
      'voice',
      'whisper',
      'double',
      'ring',
      'comb',
      'crush',
      'band',
      'shelf',
      'drive',
      'compress',
      'noise',
      'echo',
      'reverb',
    ];
    for (const id of VOICE_EFFECT_IDS) {
      const chain = voiceEffectChain(id);
      expect(chain.length).toBeGreaterThan(0);
      for (const step of chain) expect(known).toContain(step.type);
    }
  });

  it('puts the effect into the stamp of the speaker that has one', () => {
    const active = voices(assigned('npcmstrong', 'creature'), assigned('npcmvirgil', null));
    const plain = `designed:14:${VC_VERSION.slice(0, 16)}:ref-whole`;
    expect(designedVoiceStamp(active, 'NPCMVirgil')).toBe(plain);
    expect(designedVoiceStamp(active, 'NPCMStrong')).toBe(
      `${plain}:${voiceEffectStamp('creature')}`,
    );
    expect(designedVoiceStamp(active, 'MaleBoston')).toBe('designed:none');
    expect(designedVoiceStamp(null, 'NPCMStrong')).toBeNull();
  });

  it('stamps a matched chain by its own steps, so matching again stales the takes', () => {
    const matched = (chain: VoiceEffectStep[]): AssignedVoiceDesign => ({
      ...assigned('robotmrhandy', 'matched'),
      matchedEffect: { chain } as MatchedEffect,
    });
    const first = [{ type: 'band', low_hz: 1470, high_hz: 10360 }];
    const second = [{ type: 'band', low_hz: 1500, high_hz: 10360 }];
    const plain = `designed:14:${VC_VERSION.slice(0, 16)}:ref-whole`;
    const stamp = (chain: VoiceEffectStep[]) =>
      designedVoiceStamp(voices(matched(chain)), 'RobotMrHandy');
    expect(stamp(first)).toMatch(new RegExp(`^${plain}:matched-[0-9a-f]{8}$`));
    expect(stamp(first)).not.toBe(stamp(second));
    expect(speakerEffectChain(matched(first))).toEqual(first);
    // `matched` without a chain is no effect at all.
    expect(designedVoiceStamp(voices(assigned('robotmrhandy', 'matched')), 'RobotMrHandy')).toBe(
      plain,
    );
  });
});
