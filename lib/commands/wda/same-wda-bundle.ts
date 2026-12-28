import {lstat, readdir, readFile} from 'node:fs/promises';
import path from 'node:path';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const EXECUTABLE_FILE = 0o100755;
const INSTALLED_LIBRARY = 0o100644;

/**
 * Compare local Simulator bundles including plug-ins and file permissions.
 * Different WDA releases can have the same runner version. Reject symlinks.
 * @internal
 */
export async function matchesWdaBundle(candidate: string, installed: string): Promise<boolean> {
  const [a, b] = await Promise.all([lstat(candidate), lstat(installed)]);
  if (!a.isDirectory() || !b.isDirectory() || a.mode !== b.mode) {
    return false;
  }
  return await matchesDirectory(candidate, installed);
}

async function matchesDirectory(left: string, right: string): Promise<boolean> {
  const [entries, other] = await Promise.all([readdir(left), readdir(right)]);
  const names = new Set(other);
  if (entries.length !== names.size || entries.some((name) => !names.has(name))) {
    return false;
  }
  // WDA changes most often in PlugIns. Check it before the XCTest frameworks.
  entries.sort((a, b) => Number(b === 'PlugIns') - Number(a === 'PlugIns'));
  for (const name of entries) {
    const a = path.join(left, name);
    const b = path.join(right, name);
    const [x, y] = await Promise.all([lstat(a), lstat(b)]);
    if (x.mode !== y.mode && !isInstalledLibrary(a, x.mode, y.mode)) {
      return false;
    }
    if (x.isDirectory() && y.isDirectory()) {
      if (!(await matchesDirectory(a, b))) {
        return false;
      }
      continue;
    }
    // Fall back to installation for special files or unusually large binaries.
    if (!x.isFile() || !y.isFile() || x.size !== y.size || x.size > MAX_FILE_BYTES) {
      return false;
    }
    const [first, second] = await Promise.all([readFile(a), readFile(b)]);
    if (!first.equals(second)) {
      return false;
    }
  }
  return true;
}

// CoreSimulator drops execute bits on embedded libraries and XCTest plug-ins.
// The runner executable itself must still match, as must every file's contents.
function isInstalledLibrary(file: string, sourceMode: number, installedMode: number): boolean {
  if (sourceMode !== EXECUTABLE_FILE || installedMode !== INSTALLED_LIBRARY) {
    return false;
  }
  const parent = path.basename(path.dirname(file));
  const name = path.basename(file);
  return (
    parent === `${name}.framework` ||
    parent === `${name}.xctest` ||
    (parent === 'Frameworks' && name.endsWith('.dylib'))
  );
}
