/**
 * Where the separated tracks of original voice files live in mod storage:
 *
 *   _voice_stems/{sha1[0:2]}/{sha1}/{version[0:16]}/stems.json
 *   _voice_stems/{sha1[0:2]}/{sha1}/{version[0:16]}/<track>.flac
 *   _voice_stages/{modId}/{lang}/<take path without extension>/<stage>.flac
 *
 * Stems are keyed by the original file's SHA-1 alone: the same file in two mods,
 * games or voice types is one recording and is separated once. Stages belong to
 * one take of one mod. Every part ends up in a path, so anything but the
 * expected alphabet throws.
 */
import path from 'node:path';
import { modStorageRoot } from './paths';

export const voiceStemsRoot = (): string => path.join(modStorageRoot(), '_voice_stems');
export const voiceStagesRoot = (): string => path.join(modStorageRoot(), '_voice_stages');

/** The folder of one separation of one original file. */
export const voiceStemsDir = (sourceSha1: string, version: string): string => {
  const sha1 = sourceSha1.trim().toLowerCase();
  const ver = version.trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(sha1)) throw new Error(`Invalid source SHA-1: ${sha1}`);
  if (!/^[0-9a-f]{16,}$/.test(ver)) throw new Error(`Invalid separation version: ${ver}`);
  return path.join(voiceStemsRoot(), sha1.slice(0, 2), sha1, ver.slice(0, 16));
};

const TRACK_FILE_RE = /^[a-z0-9][a-z0-9_.-]{0,80}\.flac$/i;

/** One track of a separation; the name comes from the manifest. */
export const voiceStemFile = (dir: string, fileName: string): string => {
  if (!TRACK_FILE_RE.test(fileName) || fileName.includes('..')) {
    throw new Error(`Invalid stem file name: ${fileName}`);
  }
  return path.join(dir, fileName);
};

/** The stage folder of one take: `takeRel` is its path inside the localize directory. */
export const voiceTakeStagesDir = (modId: number, lang: string, takeRel: string): string => {
  if (!Number.isInteger(modId) || modId < 1) throw new Error(`Invalid mod id: ${modId}`);
  const tgt = lang.trim().toLowerCase();
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(tgt)) throw new Error(`Invalid language: ${lang}`);
  const parts = takeRel
    .replace(/\\/g, '/')
    .replace(/\.[^./]+$/, '')
    .split('/')
    .filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === '.' || part === '..')) {
    throw new Error(`Invalid take path: ${takeRel}`);
  }
  return path.join(voiceStagesRoot(), String(modId), tgt, ...parts);
};
