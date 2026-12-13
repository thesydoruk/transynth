import fs from 'node:fs';
import path from 'node:path';
import { Ba2Reader, foreignVoiceArchives } from '../formats/ba2';
import { isBa2GnrArchive, readBa2ArchiveType } from '../formats/ba2/readBa2ArchiveType';
import { BsaReader } from '../formats/bsa';
import { log } from '../logger';
import { createAnyCaseWriter } from '../utils/anyCasePath';
import { ensureDir } from '../utils/file';
import type { ModImportArchiveRecord, ModImportFileProvenance } from './archiveManifest';

const normalizeEntryPath = (entryPath: string): string => entryPath.replace(/\\/g, '/');

const relativeFromRoot = (extractRoot: string, absPath: string): string =>
  normalizeEntryPath(path.relative(extractRoot, absPath));

const listBa2ArchiveEntries = (archivePath: string): string[] => {
  const reader = new Ba2Reader(archivePath);
  try {
    return reader.listFiles();
  } finally {
    reader.close();
  }
};

/**
 * Extract a GNRL BA2 archive into `outDir`, preserving internal paths.
 *
 * A folder that is already there under another spelling is reused: archives
 * name `sound\voice` where the loose files beside them say `Sound/Voice`, and
 * one archive can use both. On Windows that is one folder; it has to be here.
 *
 * @returns Where each entry went, by its name in the archive.
 */
const extractBa2ToDir = (archivePath: string, outDir: string): Map<string, string> => {
  const written = new Map<string, string>();
  if (!isBa2GnrArchive(archivePath)) {
    log.warn(`Skipping non-GNRL BA2: ${path.basename(archivePath)}`);
    return written;
  }

  const destOf = createAnyCaseWriter(outDir);
  const reader = new Ba2Reader(archivePath);
  try {
    for (const entry of reader.listEntries()) {
      const dest = destOf(entry.name);
      ensureDir(path.dirname(dest));
      fs.writeFileSync(dest, reader.extractEntry(entry));
      written.set(entry.name, dest);
    }
  } finally {
    reader.close();
  }
  return written;
};

/** Extract a BSA archive into `outDir`, preserving internal paths — see {@link extractBa2ToDir}. */
const extractBsaToDir = (archivePath: string, outDir: string): Map<string, string> => {
  const written = new Map<string, string>();
  const destOf = createAnyCaseWriter(outDir);
  const reader = new BsaReader(archivePath);
  for (const entry of reader.list()) {
    const dest = destOf(entry.name);
    ensureDir(path.dirname(dest));
    fs.writeFileSync(dest, reader.extractEntry(entry));
    written.set(entry.name, dest);
  }
  return written;
};

export type BethesdaExtractWithManifestResult = {
  archive: ModImportArchiveRecord;
  fileProvenance: ModImportFileProvenance[];
  /** Where each entry was written, by its name in the archive. */
  written: Map<string, string>;
};

/**
 * Like {@link extractBethesdaArchiveInPlace} but also records per-file provenance relative to
 * `extractRoot`.
 */
const extractBethesdaArchiveInPlaceWithManifest = (
  archivePath: string,
  extractRoot: string,
): BethesdaExtractWithManifestResult | null => {
  const ext = path.extname(archivePath).toLowerCase();
  const fileName = path.basename(archivePath);
  const archiveRelativePath = relativeFromRoot(extractRoot, archivePath);
  const outDir = path.dirname(archivePath);

  if (ext === '.ba2') {
    const ba2Type = readBa2ArchiveType(archivePath);
    if (!isBa2GnrArchive(archivePath)) {
      log.warn(`Skipping non-GNRL BA2: ${fileName}`);
      return {
        archive: {
          fileName,
          relativePath: archiveRelativePath,
          packing: 'ba2',
          extracted: false,
          skipReason: ba2Type ? `unsupported BA2 type ${ba2Type}` : 'invalid BA2 archive',
          entries: [],
          ba2Type,
        },
        fileProvenance: [],
        written: new Map(),
      };
    }

    const entries = listBa2ArchiveEntries(archivePath);
    const written = extractBa2ToDir(archivePath, outDir);
    fs.unlinkSync(archivePath);
    log.debug(`Extracted and removed ${fileName}`);

    const fileProvenance: ModImportFileProvenance[] = entries.map((entryPath) => ({
      sourceArchiveRelativePath: archiveRelativePath,
      entryPath: normalizeEntryPath(entryPath),
      packing: 'ba2',
    }));

    return {
      archive: {
        fileName,
        relativePath: archiveRelativePath,
        packing: 'ba2',
        extracted: true,
        entries: entries.map(normalizeEntryPath),
        ba2Type,
      },
      fileProvenance,
      written,
    };
  }

  if (ext === '.bsa') {
    const reader = new BsaReader(archivePath);
    const entries = reader.list().map((entry) => entry.name);
    const bsaVersion = reader.version;
    const written = extractBsaToDir(archivePath, outDir);
    fs.unlinkSync(archivePath);
    log.debug(`Extracted and removed ${fileName}`);

    const fileProvenance = entries.map((entryPath) => ({
      sourceArchiveRelativePath: archiveRelativePath,
      entryPath: normalizeEntryPath(entryPath),
      packing: 'bsa' as const,
    }));

    return {
      archive: {
        fileName,
        relativePath: archiveRelativePath,
        packing: 'bsa',
        extracted: true,
        entries: entries.map(normalizeEntryPath),
        bsaVersion,
      },
      fileProvenance,
      written,
    };
  }

  return null;
};

const walkBethesdaArchives = (dir: string, out: string[]): string[] => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkBethesdaArchives(full, out);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (ext === '.ba2' || ext === '.bsa') out.push(full);
  }
  return out;
};

const collectBethesdaArchivesInDirs = (dirs: string[]): string[] => {
  const archives = new Set<string>();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const archivePath of walkBethesdaArchives(dir, [])) {
      archives.add(archivePath);
    }
  }
  return [...archives];
};

/** Remove another language's voice archive unread: its takes would replace the source ones. */
const dropForeignVoiceArchive = (
  archivePath: string,
  extractRoot: string,
): ModImportArchiveRecord => {
  const fileName = path.basename(archivePath);
  fs.unlinkSync(archivePath);
  log.debug(`Removed ${fileName}: voice archive of another language`);
  return {
    fileName,
    relativePath: relativeFromRoot(extractRoot, archivePath),
    packing: path.extname(archivePath).toLowerCase() === '.bsa' ? 'bsa' : 'ba2',
    extracted: false,
    skipReason: 'voice archive of another language',
    entries: [],
  };
};

/**
 * Extract every BA2/BSA under `root` and build a provenance manifest.
 *
 * @param srcLang - The language the mod is translated from. Given it, a voice
 *   archive of another language is dropped when the source-language one is
 *   there too: they hold the same paths and would overwrite each other.
 */
export const extractAllBethesdaArchivesInTreeWithManifest = (
  root: string,
  scopeDirs: string[] = [root],
  srcLang?: string,
): {
  archives: ModImportArchiveRecord[];
  files: Record<string, ModImportFileProvenance>;
} => {
  const archives = collectBethesdaArchivesInDirs(scopeDirs);
  archives.sort((a, b) => b.length - a.length);
  const foreign = new Set(srcLang ? foreignVoiceArchives(archives, srcLang) : []);

  const archiveRecords: ModImportArchiveRecord[] = [];
  const files: Record<string, ModImportFileProvenance> = {};

  for (const archivePath of archives) {
    if (!fs.existsSync(archivePath)) continue;
    if (foreign.has(archivePath)) {
      archiveRecords.push(dropForeignVoiceArchive(archivePath, root));
      continue;
    }
    const result = extractBethesdaArchiveInPlaceWithManifest(archivePath, root);
    if (!result) continue;
    archiveRecords.push(result.archive);
    const writtenByEntry = new Map(
      [...result.written].map(([name, dest]) => [normalizeEntryPath(name), dest]),
    );
    for (const provenance of result.fileProvenance) {
      // The path as it is on disk: a folder may have been reused under another spelling.
      const dest =
        writtenByEntry.get(provenance.entryPath) ??
        path.join(path.dirname(archivePath), provenance.entryPath);
      files[relativeFromRoot(root, dest)] = provenance;
    }
  }

  return { archives: archiveRecords, files };
};
