/**
 * Paths inside a mod package, read the way the game reads them: without regard
 * to the case of their letters.
 *
 * The engine and Windows do not tell `Sound/Voice` from `sound/voice`; mods
 * ship both spellings, sometimes inside one archive. A Linux host keeps them as
 * two folders, and code that opens one spelling silently misses the other.
 * Everything here answers "what is on disk under this name, whatever its case".
 */
import fs from 'node:fs';
import path from 'node:path';

const segmentsOf = (relPath: string): string[] => relPath.split(/[/\\]/).filter(Boolean);

const readDirSafe = (dir: string): fs.Dirent[] => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/**
 * Exact spelling first, then the rest in a stable order. `.` and `..` are taken
 * as they are: a plugin may lie outside the folder its path is counted from.
 */
const variantsOf = (dir: string, segment: string, dirsOnly: boolean): string[] => {
  if (segment === '.' || segment === '..') return [segment];
  const want = segment.toLowerCase();
  return readDirSafe(dir)
    .filter((child) => child.name.toLowerCase() === want && (!dirsOnly || child.isDirectory()))
    .map((child) => child.name)
    .sort((a, b) => Number(b === segment) - Number(a === segment) || (a < b ? -1 : a > b ? 1 : 0));
};

/**
 * Every folder on disk that `relDir` names when case is ignored, the exact
 * spelling first. More than one when the package holds the same folder in two
 * spellings; empty when it holds none.
 */
export const findDirsAnyCase = (root: string, relDir: string): string[] => {
  let current = [root];
  for (const segment of segmentsOf(relDir)) {
    current = current.flatMap((dir) =>
      variantsOf(dir, segment, true).map((name) => path.join(dir, name)),
    );
    if (current.length === 0) return [];
  }
  return current;
};

/**
 * A file or folder by its package-relative path, whatever case each segment has
 * on disk. The exact spelling wins; null when nothing matches.
 */
export const findPathAnyCase = (root: string, relPath: string): string | null => {
  const segments = segmentsOf(relPath);
  const last = segments.pop();
  if (last == null) return fs.existsSync(root) ? root : null;
  for (const dir of findDirsAnyCase(root, segments.join('/'))) {
    const [name] = variantsOf(dir, last, false);
    if (name) return path.join(dir, name);
  }
  return null;
};

/**
 * `childName` inside each subfolder of `parentRel` — `MCM/Config/<mod>/config.json`
 * for every `<mod>` — with no segment's case taken on trust.
 */
export const findInChildDirsAnyCase = (
  root: string,
  parentRel: string,
  childName: string,
): string[] => {
  const found: string[] = [];
  for (const child of readDirMerged(findDirsAnyCase(root, parentRel))) {
    if (!child.isDirectory) continue;
    for (const dir of child.paths) {
      const [name] = variantsOf(dir, childName, false);
      if (!name) continue;
      found.push(path.join(dir, name));
      break;
    }
  }
  return found;
};

/** One entry of a folder read through all of its spellings at once. */
export type MergedDirEntry = {
  /** The name as first met; the exact-spelling folder is read first. */
  name: string;
  isDirectory: boolean;
  /** Every path on disk behind the name: several for a folder in two spellings. */
  paths: string[];
};

/**
 * The children of one folder given as all of its on-disk spellings, merged by
 * name without regard to case. Of two files with the same name the first wins.
 */
export const readDirMerged = (dirs: readonly string[]): MergedDirEntry[] => {
  const byName = new Map<string, MergedDirEntry>();
  for (const dir of dirs) {
    for (const child of readDirSafe(dir)) {
      const key = child.name.toLowerCase();
      const seen = byName.get(key);
      const full = path.join(dir, child.name);
      if (!seen) {
        byName.set(key, { name: child.name, isDirectory: child.isDirectory(), paths: [full] });
      } else if (seen.isDirectory && child.isDirectory()) {
        seen.paths.push(full);
      }
    }
  }
  return [...byName.values()];
};

/**
 * Where to write archive entries so that a folder is never created twice in two
 * spellings: each segment reuses the spelling already on disk under `outDir`.
 * A file that is there under another spelling is overwritten, as on Windows.
 */
export const createAnyCaseWriter = (outDir: string): ((entryName: string) => string) => {
  const children = new Map<string, Map<string, string>>();
  const namesIn = (dir: string): Map<string, string> => {
    let names = children.get(dir);
    if (!names) {
      names = new Map(readDirSafe(dir).map((child) => [child.name.toLowerCase(), child.name]));
      children.set(dir, names);
    }
    return names;
  };
  return (entryName) => {
    let current = outDir;
    for (const segment of segmentsOf(entryName)) {
      const names = namesIn(current);
      const key = segment.toLowerCase();
      const spelled = names.get(key) ?? segment;
      names.set(key, spelled);
      current = path.join(current, spelled);
    }
    return current;
  };
};

const moveInto = (from: string, intoDir: string): void => {
  const names = new Map(readDirSafe(intoDir).map((child) => [child.name.toLowerCase(), child]));
  for (const child of readDirSafe(from)) {
    const source = path.join(from, child.name);
    const taken = names.get(child.name.toLowerCase());
    if (!taken) {
      fs.renameSync(source, path.join(intoDir, child.name));
    } else if (child.isDirectory() && taken.isDirectory()) {
      moveInto(source, path.join(intoDir, taken.name));
    } else {
      fs.rmSync(source, { recursive: true, force: true });
    }
  }
  fs.rmdirSync(from);
};

/**
 * Fold folders that differ only in case into one, everywhere under `root` —
 * what unpacking the same archive on Windows would have produced. The spelling
 * that sorts first is kept (`Sound` before `sound`); of two files with the same
 * name the one already in the kept folder stays.
 *
 * @returns How many folders were folded into another.
 */
export const mergeCaseVariantDirs = (root: string): number => {
  let merged = 0;
  const kept = new Map<string, string>();
  for (const child of readDirSafe(root).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!child.isDirectory()) continue;
    const key = child.name.toLowerCase();
    const target = kept.get(key);
    if (target == null) {
      kept.set(key, child.name);
      continue;
    }
    moveInto(path.join(root, child.name), path.join(root, target));
    merged += 1;
  }
  for (const name of kept.values()) merged += mergeCaseVariantDirs(path.join(root, name));
  return merged;
};
