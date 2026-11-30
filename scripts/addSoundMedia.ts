#!/usr/bin/env tsx
/**
 * Register a sound effect with speech (a TV commercial) as a sound asset of a
 * mod, so the media tab can separate, translate and dub it like a video.
 *
 * The file is the game's own, extracted from its archive beforehand; the path
 * is where it sits inside the data folder, and the dub ships there.
 *
 * Usage:
 *   npm run media:add-sound -- --mod=206 \
 *     --file=/tmp/OBJ_Television_Commercial_FatMan_01.xwm \
 *     --path=Sound/FX/OBJ/Television/OBJ_Television_Commercial_FatMan_01.xwm
 */
// Registers the game plugins; the registry lookups below depend on it.
import '../src/games';
import '../src/loadEnv';
import { closeDb, openDb } from '../src/db';
import { addSoundAsset } from '../src/video/addSound';
import { ensureVideoSchema } from '../src/video/schema';

const arg = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
};

const modId = Number(arg('mod'));
const filePath = arg('file')?.trim();
const assetPath = arg('path')?.trim();
if (!Number.isInteger(modId) || modId <= 0 || !filePath || !assetPath) {
  console.error('Usage: npm run media:add-sound -- --mod=ID --file=LOCAL_FILE --path=Sound/FX/…');
  process.exit(1);
}

const db = openDb();
try {
  await ensureVideoSchema(db);
  const asset = await addSoundAsset(db, { modId, filePath, assetPath });
  console.log(
    `Sound #${asset.id} ${asset.file_name} (mod #${asset.mod_id}): ${asset.status}, ` +
      `${asset.duration_s?.toFixed(1) ?? '?'} s, sha1 ${asset.fingerprint}`,
  );
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await closeDb();
}
