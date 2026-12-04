import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Write through a temp file in the same directory, so a reader never sees half a file. */
export const writeBufferAtomic = async (to: string, data: Buffer): Promise<void> => {
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  const temp = `${to}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    await fs.promises.writeFile(temp, data);
    await fs.promises.rename(temp, to);
  } catch (err) {
    await fs.promises.unlink(temp).catch(() => undefined);
    throw err;
  }
};
