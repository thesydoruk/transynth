/**
 * Which takes are on disk, asked about many takes at once.
 *
 * A mod-wide job asks it about every take of a mod before it does anything. One
 * `existsSync` per take is a hundred thousand waits on the disk in the worker's
 * only thread: nothing else in the process moves meanwhile, and past the job
 * lock BullMQ calls the job stalled. Here every folder the takes sit in is
 * listed once, a few at a time and off the event loop, and each answer is read
 * from the listings.
 *
 * The listings are what was there when they were made. That is what a job's
 * pre-pass wants; a writer that must not overwrite still checks the file itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import { mapWithConcurrency } from '../utils/concurrency';
import { takeOnDisk, takeSidecarPath } from './takeSidecars';

/** Folders being listed at once. */
const LIST_CONCURRENCY = 8;

export type TakesOnDisk = {
  /** {@link takeOnDisk} from the listings: the take and every sidecar its format needs. */
  has: (takePath: string, sidecarExtensions: readonly string[]) => boolean;
};

const listFolder = async (dir: string): Promise<Set<string>> => {
  try {
    return new Set(await fs.promises.readdir(dir));
  } catch (err) {
    // No such folder: none of its takes is there. Any other error is the disk's,
    // and must not read as "every take is missing".
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return new Set();
    throw err;
  }
};

/** List the folders of these take paths; `has` then answers without touching the disk. */
export const listTakesOnDisk = async (takePaths: Iterable<string>): Promise<TakesOnDisk> => {
  const dirs = new Set<string>();
  for (const takePath of takePaths) dirs.add(path.dirname(takePath));
  const listings = new Map<string, Set<string>>();
  await mapWithConcurrency([...dirs], LIST_CONCURRENCY, async (dir) => {
    listings.set(dir, await listFolder(dir));
  });
  return {
    has: (takePath, sidecarExtensions) => {
      const names = listings.get(path.dirname(takePath));
      // A take whose folder was not asked about: the disk answers, as before.
      if (!names) return takeOnDisk(takePath, sidecarExtensions);
      return (
        names.has(path.basename(takePath)) &&
        sidecarExtensions.every((extension) =>
          names.has(path.basename(takeSidecarPath(takePath, extension))),
        )
      );
    },
  };
};
