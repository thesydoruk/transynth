/**
 * One original through a stand-in audio-intel: the tracks come back as WAV and
 * are kept as FLAC beside a manifest that names the line's speaker.
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SeparationJob, SeparationResult } from '../../../audioIntel/jobs';
import { useTempModStorage } from '../../../testing/voiceStems';
import { readVoiceStems, readVoiceStemsAsync, RESULT_FILE } from '../manifest';
import { separateVoiceFile } from '../separateVoiceFile';
import { floatWav } from '../stemAudio';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'separate-voice-'));
useTempModStorage({ beforeAll, afterAll });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const tone = (seconds: number, amp: number): Buffer =>
  floatWav(Float32Array.from({ length: seconds * 48000 }, (_, i) => amp * Math.sin(i / 20)));

const job: SeparationJob = {
  id: 'job-1',
  status: 'done',
  stage: '',
  progress: 1,
  error: null,
  host: 'http://audio-intel.invalid',
};

const result: SeparationResult = {
  text: "It's okay, Shaun. Daddy's here.",
  confidence: 0.9,
  duration: 2,
  language: 'en',
  segments: [
    {
      start: 0.2,
      end: 1.6,
      text: "It's okay, Shaun. Daddy's here.",
      confidence: 0.9,
      speaker: 'SPEAKER_01',
    },
  ],
  speakers: [
    { id: 'SPEAKER_00', speech_seconds: 1.9, segment_count: 0 },
    { id: 'SPEAKER_01', speech_seconds: 1.4, segment_count: 1 },
  ],
  tracks: {
    speakers: { SPEAKER_00: 'spk0.wav', SPEAKER_01: 'spk1.wav' },
    background: 'bed.wav',
    speech: 'speech.wav',
    master: null,
    rttm: null,
    metadata: null,
  },
  overlaps: [],
  raw: { words: 'kept as sent' },
};

describe('separateVoiceFile', () => {
  it('keeps every track as FLAC and names the speaker whose words are the line', async () => {
    const original = path.join(root, '000D84C0_1.wav');
    fs.writeFileSync(original, tone(2, 0.3));
    const workDir = path.join(root, 'work');
    fs.mkdirSync(workDir);
    const removed: string[] = [];
    const submitted: string[] = [];

    const manifest = await separateVoiceFile(
      {
        entry: { absolutePath: original, ext: 'wav' },
        sourceSha1: 'ab'.repeat(20),
        lineText: "It's okay, Shaun. Daddy's here.",
        srcLang: 'en',
        workDir,
      },
      {
        submit: async (file) => {
          submitted.push(fs.readFileSync(file).subarray(0, 4).toString('latin1'));
          return job;
        },
        wait: async () => result,
        download: async (_job, _name, dest) => {
          fs.writeFileSync(dest, tone(2, 0.1));
          return dest;
        },
        remove: async (done) => {
          removed.push(done.id);
          return true;
        },
      },
    );

    expect(submitted).toEqual(['RIFF']);
    expect(removed).toEqual(['job-1']);
    expect(manifest.mainSpeaker).toBe('SPEAKER_01');
    expect(manifest.flags).toEqual({ mainUncertain: false, otherSpeaks: false, noSpeaker: false });
    expect(manifest.speakers.map((s) => [s.id, s.file, s.speechSec])).toEqual([
      ['SPEAKER_00', 'speaker_speaker_00.flac', 1.9],
      ['SPEAKER_01', 'speaker_speaker_01.flac', 1.4],
    ]);

    const stems = readVoiceStems('ab'.repeat(20))!;
    expect(await readVoiceStemsAsync('ab'.repeat(20))).toEqual(stems);
    expect(stems.mainPath.endsWith('speaker_speaker_01.flac')).toBe(true);
    expect(stems.otherPaths.map((p) => path.basename(p))).toEqual(['speaker_speaker_00.flac']);
    for (const file of [stems.mainPath, stems.backgroundPath!, ...stems.otherPaths]) {
      expect(fs.readFileSync(file).subarray(0, 4).toString('latin1')).toBe('fLaC');
    }
    expect(JSON.parse(fs.readFileSync(path.join(stems.dir, RESULT_FILE), 'utf8'))).toEqual({
      words: 'kept as sent',
    });
  }, 60_000);

  it('removes the job from the service when it fails', async () => {
    const original = path.join(root, 'fail.wav');
    fs.writeFileSync(original, tone(1, 0.3));
    const workDir = path.join(root, 'work-fail');
    fs.mkdirSync(workDir);
    const removed: string[] = [];
    await expect(
      separateVoiceFile(
        {
          entry: { absolutePath: original, ext: 'wav' },
          sourceSha1: 'cd'.repeat(20),
          lineText: 'No!',
          srcLang: 'en',
          workDir,
        },
        {
          submit: async () => job,
          wait: async () => {
            throw new Error('audio-intel job job-1 failed: out of memory');
          },
          download: async (_job, _name, dest) => dest,
          remove: async (done) => {
            removed.push(done.id);
            return true;
          },
        },
      ),
    ).rejects.toThrow(/out of memory/);
    expect(removed).toEqual(['job-1']);
    expect(readVoiceStems('cd'.repeat(20))).toBeNull();
    expect(await readVoiceStemsAsync('cd'.repeat(20))).toBeNull();
  });
});
