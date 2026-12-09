import { describe, expect, it } from '@jest/globals';
import { insertMod, useTestDb } from '../../../testing/testDb';
import { voiceSynthesisStateKey } from '../../voiceSynthesisState';
import {
  loadAnalyzedSoundTakes,
  loadSpeakerSoundEvents,
  saveClipSoundEvents,
  type ClipSoundEventsRow,
} from '../soundEventStore';

const take = (over: Partial<ClipSoundEventsRow>): ClipSoundEventsRow => ({
  speakerKey: 'RaiderMale01',
  lineKey: '021b2a',
  variant: 1,
  originPlugin: 'Fallout4.esm',
  events: [
    { kind: 'laugh', label: 'Laughter', start: 0.4, end: 1.1, score: 0.72, remarked: false },
  ],
  source: 'voice',
  ...over,
});

describe('voice_clip_sound_events', () => {
  const db = useTestDb();

  it('keeps what a take was heard to hold, and a take with nothing heard', async () => {
    const modId = await insertMod(db());
    await saveClipSoundEvents(db(), modId, [
      take({}),
      take({ lineKey: '021b2b', events: [], source: 'original' }),
    ]);

    const analyzed = await loadAnalyzedSoundTakes(db(), modId);
    expect(analyzed).toEqual(
      new Set([
        voiceSynthesisStateKey('RaiderMale01', '021B2A', 1, 'fallout4.esm'),
        voiceSynthesisStateKey('RaiderMale01', '021B2B', 1, 'fallout4.esm'),
      ]),
    );
    const events = await loadSpeakerSoundEvents(db(), modId, 'raidermale01');
    expect(events.get(voiceSynthesisStateKey('RaiderMale01', '021B2A', 1, 'fallout4.esm'))).toEqual(
      take({}).events,
    );
    expect(events.get(voiceSynthesisStateKey('RaiderMale01', '021B2B', 1, 'fallout4.esm'))).toEqual(
      [],
    );
  });

  it('replaces a take on a second run, and counts another model as not listened to', async () => {
    const modId = await insertMod(db());
    await saveClipSoundEvents(db(), modId, [take({})]);
    await saveClipSoundEvents(db(), modId, [take({ events: [] })]);

    const events = await loadSpeakerSoundEvents(db(), modId, 'RaiderMale01');
    expect([...events.values()]).toEqual([[]]);
    expect((await loadAnalyzedSoundTakes(db(), modId, 'another-model')).size).toBe(0);
    const { rows } = await db().query<{ min_score: number; source: string }>(
      `SELECT min_score, source FROM voice_clip_sound_events WHERE mod_id = $1`,
      [modId],
    );
    expect(rows).toEqual([{ min_score: 0.3, source: 'voice' }]);
  });
});
