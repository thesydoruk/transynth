import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeEffortMeasurePool, measureTakeEffortOffThread } from '../effortMeasurePool';
import { measureTakeEffort, type TakeToMeasure } from '../measureTakeEffort';

/** A second of a voiced-like tone: a fundamental with harmonics, loud enough to count as speech. */
const writeTone = (file: string, hz: number): void => {
  const rate = 22_050;
  const pcm = Buffer.alloc(rate * 2);
  for (let i = 0; i < rate; i++) {
    const t = i / rate;
    const sample =
      Math.sin(2 * Math.PI * hz * t) +
      0.5 * Math.sin(2 * Math.PI * 2 * hz * t) +
      0.25 * Math.sin(2 * Math.PI * 3 * hz * t);
    pcm.writeInt16LE(Math.round(sample * 9000), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, pcm]));
};

describe('measureTakeEffortOffThread', () => {
  let dir: string;
  const take = (name: string): TakeToMeasure => ({
    absolutePath: path.join(dir, name),
    ext: 'wav',
    lineKey: name,
    variant: 1,
  });

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-pool-'));
    writeTone(path.join(dir, 'low.wav'), 120);
    writeTone(path.join(dir, 'high.wav'), 240);
  });

  afterAll(() => {
    closeEffortMeasurePool();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Whether the threads start depends on the process (they need a TypeScript
  // loader); either way a take must come back with the numbers of the calling thread.
  it('gives every take the numbers the calling thread gives it', async () => {
    const names = ['low.wav', 'high.wav', 'low.wav', 'high.wav', 'low.wav'];
    const expected = new Map<string, unknown>();
    for (const name of new Set(names)) {
      expected.set(name, await measureTakeEffort(take(name), path.join(dir, `direct-${name}`)));
    }
    expect(expected.get('low.wav')).not.toBeNull();
    expect(expected.get('high.wav')).not.toEqual(expected.get('low.wav'));

    const measured = await Promise.all(
      names.map((name, i) => measureTakeEffortOffThread(take(name), path.join(dir, `w${i}`), 2)),
    );
    expect(measured).toEqual(names.map((name) => expected.get(name)));
  }, 60_000);

  it('removes the take scratch folder and fails a take that cannot be decoded', async () => {
    const workDir = path.join(dir, 'scratch');
    await measureTakeEffortOffThread(take('low.wav'), workDir, 2);
    expect(fs.existsSync(workDir)).toBe(false);

    const broken = path.join(dir, 'broken');
    await expect(measureTakeEffortOffThread(take('missing.wav'), broken, 2)).rejects.toThrow();
    expect(fs.existsSync(broken)).toBe(false);
  }, 60_000);
});
