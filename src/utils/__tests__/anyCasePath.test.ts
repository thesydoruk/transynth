import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createAnyCaseWriter,
  findDirsAnyCase,
  findInChildDirsAnyCase,
  findPathAnyCase,
  mergeCaseVariantDirs,
  readDirMerged,
} from '../anyCasePath';

const put = (root: string, rel: string, data = 'x'): string => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
  return full;
};

const tree = (root: string): string[] => {
  const out: string[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), childRel);
      else out.push(childRel);
    }
  };
  walk(root, '');
  return out.sort();
};

/** Two spellings of one folder can only exist where the file system tells them apart. */
const caseSensitiveFs = ((): boolean => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'CaseProbe-'));
  try {
    return !fs.existsSync(path.join(path.dirname(probe), path.basename(probe).toLowerCase()));
  } finally {
    fs.rmSync(probe, { recursive: true, force: true });
  }
})();
const onCaseSensitiveFs = caseSensitiveFs ? it : it.skip;

describe('anyCasePath', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'any-case-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('finds a path whose segments are spelled in another case', () => {
    const file = put(root, 'sound/VOICE/Mod.esp/NpcA/0001_1.fuz');
    expect(findPathAnyCase(root, 'Sound/Voice/mod.ESP/npca/0001_1.FUZ')).toBe(file);
    expect(findDirsAnyCase(root, 'Sound/Voice')).toEqual([path.join(root, 'sound', 'VOICE')]);
    expect(findPathAnyCase(root, 'Sound/Voice/Other.esp')).toBeNull();
    expect(findDirsAnyCase(root, 'Sound/Music')).toEqual([]);
  });

  it('steps out of the root where the path says so', () => {
    const file = put(root, 'master/sound/voice/Master.esm/NpcA/0001_1.fuz');
    fs.mkdirSync(path.join(root, 'patch'));
    const from = path.join(root, 'patch');
    expect(findDirsAnyCase(from, '../master/Sound/Voice')).toEqual([
      path.join(root, 'master', 'sound', 'voice'),
    ]);
    expect(findPathAnyCase(from, '../master/Sound/Voice/master.esm/npca/0001_1.fuz')).toBe(file);
  });

  it('finds a child of every subfolder, whatever the case', () => {
    const a = put(root, 'mcm/config/ModA/Config.json');
    const b = put(root, 'mcm/config/ModB/config.json');
    put(root, 'mcm/config/ModC/other.txt');
    expect(findInChildDirsAnyCase(root, 'MCM/Config', 'config.json').sort()).toEqual([a, b]);
  });

  it('writes into the folder that is already there, however the archive spells it', () => {
    put(root, 'Sound/Voice/Mod.esp/NpcA/0001_1.fuz');
    const destOf = createAnyCaseWriter(root);
    expect(destOf('sound\\voice\\mod.esp\\npca\\0002_1.fuz')).toBe(
      path.join(root, 'Sound', 'Voice', 'Mod.esp', 'NpcA', '0002_1.fuz'),
    );
    // A new folder keeps the spelling of the first entry that names it.
    expect(destOf('Meshes/Actors/a.nif')).toBe(path.join(root, 'Meshes', 'Actors', 'a.nif'));
    expect(destOf('meshes/actors/b.nif')).toBe(path.join(root, 'Meshes', 'Actors', 'b.nif'));
    // A file under another spelling is the same file.
    expect(destOf('SOUND/VOICE/MOD.ESP/NPCA/0001_1.FUZ')).toBe(
      path.join(root, 'Sound', 'Voice', 'Mod.esp', 'NpcA', '0001_1.fuz'),
    );
  });

  onCaseSensitiveFs('reads a folder kept in two spellings as one', () => {
    put(root, 'Sound/Voice/Mod.esp/NpcA/0001_1.fuz', 'upper');
    put(root, 'sound/voice/Mod.esp/npca/0002_1.fuz');
    put(root, 'sound/voice/Mod.esp/npca/0001_1.fuz', 'lower');

    const roots = findDirsAnyCase(root, 'Sound/Voice/Mod.esp');
    expect(roots).toEqual([
      path.join(root, 'Sound', 'Voice', 'Mod.esp'),
      path.join(root, 'sound', 'voice', 'Mod.esp'),
    ]);
    const [speaker] = readDirMerged(roots);
    expect(speaker).toMatchObject({ name: 'NpcA', isDirectory: true });
    expect(speaker!.paths).toHaveLength(2);
    const files = readDirMerged(speaker!.paths);
    expect(files.map((file) => file.name).sort()).toEqual(['0001_1.fuz', '0002_1.fuz']);
    // Of two files with one name the exact-spelling folder's wins.
    const first = files.find((file) => file.name === '0001_1.fuz')!;
    expect(fs.readFileSync(first.paths[0]!, 'utf8')).toBe('upper');
    // The exact spelling is asked for first.
    expect(findDirsAnyCase(root, 'sound/voice')[0]).toBe(path.join(root, 'sound', 'voice'));
  });

  onCaseSensitiveFs('folds folders that differ only in case into one', () => {
    put(root, 'Sound/Voice/Mod.esp/NpcA/0001_1.fuz', 'kept');
    put(root, 'sound/voice/Mod.esp/npca/0001_1.fuz', 'dropped');
    put(root, 'sound/voice/Mod.esp/npca/0002_1.fuz');
    put(root, 'sound/voice/Mod.esp/NpcB/0003_1.fuz');
    put(root, 'sound/fx/boom.wav');
    put(root, 'Scripts/a.pex');

    expect(mergeCaseVariantDirs(root)).toBe(1);
    expect(tree(root)).toEqual([
      'Scripts/a.pex',
      'Sound/Voice/Mod.esp/NpcA/0001_1.fuz',
      'Sound/Voice/Mod.esp/NpcA/0002_1.fuz',
      'Sound/Voice/Mod.esp/NpcB/0003_1.fuz',
      'Sound/fx/boom.wav',
    ]);
    expect(fs.readFileSync(path.join(root, 'Sound/Voice/Mod.esp/NpcA/0001_1.fuz'), 'utf8')).toBe(
      'kept',
    );
  });

  it('leaves a tree with one spelling per folder alone', () => {
    put(root, 'Sound/Voice/Mod.esp/NpcA/0001_1.fuz');
    put(root, 'Scripts/a.pex');
    expect(mergeCaseVariantDirs(root)).toBe(0);
    expect(tree(root)).toEqual(['Scripts/a.pex', 'Sound/Voice/Mod.esp/NpcA/0001_1.fuz']);
  });
});
