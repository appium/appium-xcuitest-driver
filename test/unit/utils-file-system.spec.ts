import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {errors} from 'appium/driver.js';
import {fs, tempDir} from 'appium/support.js';

import {
  emptyFolder,
  isFolder,
  isLinkTo,
  isSameItem,
  isSymlink,
  resolveRealPath,
  resolveWithinRoot,
} from '../../lib/utils/file-system.js';

describe('file-system utils', function () {
  let tmpRoot: string;
  let root: string;
  let outside: string;

  beforeEach(async function () {
    tmpRoot = await fs.realpath(await tempDir.openDir());
    root = path.join(tmpRoot, 'root');
    outside = path.join(tmpRoot, 'root-sibling');
    await fs.mkdirp(path.join(root, 'folder'));
    await fs.mkdir(outside);
    await fs.writeFile(path.join(root, 'file'), 'data');
    await fs.symlink('folder', path.join(root, 'folder-link'));
    await fs.symlink(outside, path.join(root, 'outside-link'));
    await fs.symlink(path.join(outside, 'missing'), path.join(root, 'dangling-link'));
  });

  afterEach(async function () {
    await fs.rimraf(tmpRoot);
  });

  describe('resolveWithinRoot', function () {
    it('should resolve links and items which do not exist yet', async function () {
      assert.strictEqual(await resolveWithinRoot(root, root), root);
      assert.strictEqual(
        await resolveWithinRoot(path.join(root, 'folder-link', 'new', 'item'), root),
        path.join(root, 'folder', 'new', 'item'),
      );
    });

    it('should reject items outside of the root', async function () {
      for (const name of ['../root-sibling', 'outside-link', 'outside-link/item', 'dangling-link']) {
        await assert.rejects(resolveWithinRoot(path.join(root, name), root), errors.InvalidArgumentError);
      }
    });

    it('should not follow a link in the last segment if asked to keep it', async function () {
      for (const name of ['outside-link', 'dangling-link']) {
        const link = path.join(root, name);
        assert.strictEqual(await resolveWithinRoot(link, root, {keepLink: true}), link);
      }
    });

    it('should allow links into the given folders', async function () {
      assert.strictEqual(
        await resolveWithinRoot(path.join(root, 'outside-link'), root, {linkedRoots: [outside]}),
        outside,
      );
    });

    it('should only resolve linked folders for items outside of the root', async function () {
      const linkedRoots = [path.join(root, 'dangling-link')];
      const item = path.join(root, 'file');

      assert.strictEqual(await resolveWithinRoot(item, root, {linkedRoots}), item);
    });
  });

  it('resolveRealPath should handle a path below a file', async function () {
    const itemPath = path.join(root, 'file', 'item');
    assert.strictEqual(await resolveRealPath(itemPath), itemPath);
  });

  it('isSymlink and isFolder should tell links from folders', async function () {
    const link = path.join(root, 'folder-link');
    assert.deepStrictEqual([await isSymlink(link), await isFolder(link)], [true, true]);
    assert.deepStrictEqual([await isSymlink(root), await isFolder(path.join(root, 'file'))], [false, false]);
    assert.strictEqual(await isFolder(path.join(root, 'missing')), false);
  });

  it('isLinkTo should only match a link to the given folder', async function () {
    const link = path.join(root, 'outside-link');
    assert.strictEqual(await isLinkTo(link, outside), true);
    assert.strictEqual(await isLinkTo(link, root), false);
    assert.strictEqual(await isLinkTo(outside, outside), false);
  });

  it('isSameItem should not follow links', async function () {
    assert.strictEqual(await isSameItem(root, `${root}/folder/..`), true);
    assert.strictEqual(await isSameItem(path.join(root, 'outside-link'), outside), false);
    assert.strictEqual(await isSameItem(path.join(root, 'missing'), path.join(root, 'missing')), false);
  });

  it('emptyFolder should keep the given names and link targets', async function () {
    await fs.writeFile(path.join(outside, 'item'), 'data');

    await emptyFolder(root, ['file']);

    assert.deepStrictEqual(await fs.readdir(root), ['file']);
    assert.deepStrictEqual(await fs.readdir(outside), ['item']);
  });
});
