/**
 * Take presence for a whole mod from one listing per folder: the same answers
 * as `takeOnDisk`, without a disk call per take.
 */
import { afterAll, afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { takeOnDisk } from '../takeSidecars';
import { listTakesOnDisk } from '../takesOnDisk';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'takes-on-disk-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  jest.restoreAllMocks();
});

const put = (...parts: string[]): string => {
  const file = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'take');
  return file;
};

describe('listTakesOnDisk', () => {
  it('answers like takeOnDisk for takes that are there, missing, or without a sidecar', async () => {
    const whole = put('a', 'Nora', '00001_1.wem');
    put('a', 'Nora', '00001_1.ffxanim');
    const bare = put('a', 'Nora', '00002_1.wem');
    const missing = path.join(root, 'a', 'Nora', '00003_1.wem');
    const noFolder = path.join(root, 'a', 'Nobody', '00004_1.wem');
    const paths = [whole, bare, missing, noFolder];

    const onDisk = await listTakesOnDisk(paths);

    for (const sidecars of [[], ['.ffxanim']]) {
      expect(paths.map((file) => onDisk.has(file, sidecars))).toEqual(
        paths.map((file) => takeOnDisk(file, sidecars)),
      );
    }
    expect(onDisk.has(whole, ['.ffxanim'])).toBe(true);
    expect(onDisk.has(bare, ['.ffxanim'])).toBe(false);
    expect(onDisk.has(bare, [])).toBe(true);
  });

  it('lists each folder once and then answers without the disk', async () => {
    const takes = Array.from({ length: 50 }, (_, i) => put('b', `Voice${i % 5}`, `${i}_1.fuz`));
    const listed = jest.spyOn(fs.promises, 'readdir');

    const onDisk = await listTakesOnDisk(takes);
    const exists = jest.spyOn(fs, 'existsSync');

    expect(listed).toHaveBeenCalledTimes(5);
    expect(takes.every((file) => onDisk.has(file, []))).toBe(true);
    expect(exists).not.toHaveBeenCalled();
  });

  it('asks the disk about a take whose folder it did not list', async () => {
    const listedTake = put('c', 'Nora', '1_1.fuz');
    const other = put('c', 'Nate', '1_1.fuz');

    const onDisk = await listTakesOnDisk([listedTake]);

    expect(onDisk.has(other, [])).toBe(true);
    expect(onDisk.has(path.join(root, 'c', 'Nate', '2_1.fuz'), [])).toBe(false);
  });

  it('fails on a folder it cannot list instead of calling its takes missing', async () => {
    jest
      .spyOn(fs.promises, 'readdir')
      .mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }));

    await expect(listTakesOnDisk([path.join(root, 'd', '1_1.fuz')])).rejects.toThrow(/EIO/);
  });
});
