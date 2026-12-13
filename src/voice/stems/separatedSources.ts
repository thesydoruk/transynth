/**
 * Which of many original files already have a separation of the current version.
 *
 * The database answers first, in a few queries: a row is written after the
 * manifest of its separation (`saveVoiceStemsRow`) and carries the version, so a
 * row of this version says files of this version were written. The disk is then
 * asked whether they are still there, by listing the store's two-letter folders
 * (256 listings at most) instead of opening a manifest per file: a row whose
 * folder is gone does not count, and the file is separated again.
 *
 * A manifest is opened only for a file that has a folder and no row — a run
 * killed between the two writes, or the folder of an older version. A valid one
 * counts and gets its row.
 *
 * Every read is asynchronous and few run at once: a job that asks about a
 * hundred thousand files leaves the event loop free.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '../../db';
import { voiceStemsRoot } from '../../modStorage';
import { mapWithConcurrency } from '../../utils/concurrency';
import { readVoiceStemsAsync, VOICE_STEMS_VERSION } from './manifest';
import { findVoiceStemsRows, saveVoiceStemsRow } from './stemStore';

/** Folder listings and manifest reads in flight. */
const DISK_CONCURRENCY = 8;

export type FindSeparatedSourcesOptions = {
  shouldCancel?: () => boolean;
  /** `separated` of the `checked` files looked at so far have a separation. */
  onChecked?: (checked: number, separated: number) => void;
};

export type SeparatedSources = {
  /** Lower-cased SHA-1 of every file that has a separation. */
  separated: Set<string>;
  /** Stopped early: files not looked at are not in `separated`. */
  cancelled: boolean;
};

/** The files that have a folder in the store, of those whose SHA-1 starts with `shard`. */
const listShard = async (shard: string): Promise<Set<string>> => {
  try {
    return new Set(await fs.promises.readdir(path.join(voiceStemsRoot(), shard)));
  } catch (err) {
    // No folder yet: nothing with this prefix is separated. Any other error is
    // the disk's, and must not read as "separate everything again".
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw err;
  }
};

export const findSeparatedSources = async (
  db: Tx,
  sourceSha1s: readonly string[],
  options: FindSeparatedSourcesOptions = {},
): Promise<SeparatedSources> => {
  const sha1s = [...new Set(sourceSha1s.map((sha1) => sha1.trim().toLowerCase()))];
  const separated = new Set<string>();
  const cancelled = (): boolean => options.shouldCancel?.() ?? false;
  if (sha1s.length === 0 || cancelled()) return { separated, cancelled: cancelled() };

  const rows = await findVoiceStemsRows(db, VOICE_STEMS_VERSION, sha1s);
  const shards = new Map<string, string[]>();
  for (const sha1 of sha1s) {
    const shard = sha1.slice(0, 2);
    const members = shards.get(shard);
    if (members) members.push(sha1);
    else shards.set(shard, [sha1]);
  }

  let checked = 0;
  await mapWithConcurrency(
    [...shards],
    DISK_CONCURRENCY,
    async ([shard, members]) => {
      const stored = await listShard(shard);
      for (const sha1 of members) {
        if (!stored.has(sha1)) continue;
        if (rows.has(sha1)) {
          separated.add(sha1);
          continue;
        }
        if (cancelled()) return;
        const stems = await readVoiceStemsAsync(sha1);
        if (!stems) continue;
        await saveVoiceStemsRow(db, stems);
        separated.add(sha1);
      }
      checked += members.length;
      options.onChecked?.(checked, separated.size);
    },
    { shouldAbort: cancelled },
  );
  return { separated, cancelled: cancelled() };
};
