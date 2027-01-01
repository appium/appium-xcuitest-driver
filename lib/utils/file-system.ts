import path from 'node:path';

import {errors} from 'appium/driver.js';
import {fs, util} from 'appium/support.js';

export interface ResolveOptions {
  /** Do not follow a link in the last path segment */
  keepLink?: boolean;
  /** Folders outside of the root, which links are still allowed to point to */
  linkedRoots?: string[];
}

/**
 * Resolve links in `itemPath` and verify that the result is still inside `root`
 */
export async function resolveWithinRoot(itemPath: string, root: string, options: ResolveOptions = {}): Promise<string> {
  const {keepLink = false, linkedRoots = []} = options;
  const normalizedPath = path.posix.resolve(itemPath);
  const normalizedRoot = path.posix.resolve(root);
  const outsideError = () =>
    new errors.InvalidArgumentError(`'${normalizedPath}' is expected to be a subpath of '${normalizedRoot}'`);
  if (!util.isSubPath(normalizedPath, normalizedRoot, true)) {
    throw outsideError();
  }
  const realPath =
    keepLink && normalizedPath !== normalizedRoot
      ? path.posix.join(await resolveRealPath(path.posix.dirname(normalizedPath)), path.posix.basename(normalizedPath))
      : await resolveRealPath(normalizedPath);
  // Linked folders are only resolved if needed, so a broken one does not affect the root
  for (const allowedRoot of [normalizedRoot, ...linkedRoots]) {
    if (util.isSubPath(realPath, await resolveRealPath(allowedRoot), true)) {
      return realPath;
    }
  }
  throw outsideError();
}

/**
 * Same as `fs.realpath`, but the trailing part of the path does not have to exist
 */
export async function resolveRealPath(itemPath: string): Promise<string> {
  try {
    return await fs.realpath(itemPath);
  } catch (e) {
    if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) {
      throw e;
    }
  }
  // Writing would follow a dangling link to a location which cannot be verified
  if (await isSymlink(itemPath)) {
    throw new errors.InvalidArgumentError(`'${itemPath}' is a link to a missing item`);
  }
  const parent = path.posix.dirname(itemPath);
  return parent === itemPath ? itemPath : path.posix.join(await resolveRealPath(parent), path.posix.basename(itemPath));
}

/**
 * Check if the item exists and is a symbolic link
 */
export async function isSymlink(itemPath: string): Promise<boolean> {
  return await fs.lstat(itemPath).then(
    (stats) => stats.isSymbolicLink(),
    () => false,
  );
}

/**
 * Check if the item is a folder or a link to one
 */
export async function isFolder(itemPath: string): Promise<boolean> {
  return await fs.stat(itemPath).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
}

/**
 * Check if the item is a link to the given existing item
 */
export async function isLinkTo(itemPath: string, target: string): Promise<boolean> {
  if (!(await isSymlink(itemPath)) || !(await fs.exists(target))) {
    return false;
  }
  return (await isFolder(itemPath)) && (await fs.realpath(itemPath)) === (await fs.realpath(target));
}

/**
 * Check if both paths are the same item, without following a link in the last segment
 */
export async function isSameItem(itemPath: string, otherPath: string): Promise<boolean> {
  try {
    const [item, other] = await Promise.all([fs.lstat(itemPath), fs.lstat(otherPath)]);
    return item.dev === other.dev && item.ino === other.ino;
  } catch {
    return false;
  }
}

/**
 * Delete the content of a folder, except for the items with the given names
 */
export async function emptyFolder(folderPath: string, keptNames: string[] = []): Promise<void> {
  const names = (await fs.readdir(folderPath)).filter((name) => !keptNames.includes(name));
  await Promise.all(names.map((name) => fs.rimraf(path.join(folderPath, name))));
}
