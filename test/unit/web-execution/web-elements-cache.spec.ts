import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import {util} from 'appium/support.js';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('web elements cache', function () {
  let driver: XCUITestDriver;

  const elements = (from: number, count: number) =>
    Array.from({length: count}, (_, i) => util.wrapElement(`:wdc:${from + i}`));
  const isUsable = (el: any) => driver.webElementsCache.has(util.unwrapElement(el));

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
  });

  it('should cache only the first elements of a response exceeding the limit', function () {
    const result = driver.cacheWebElements(elements(0, 1500)) as any[];

    assert.equal(result.length, 1500);
    assert.ok(result.slice(0, 1024).every(isUsable));
    assert.ok(!result.slice(1024).some(isUsable));
  });

  it('should apply the limit to a whole nested response', function () {
    const result = driver.cacheWebElements({a: elements(0, 600), b: [{c: elements(600, 600)}]}) as any;

    assert.ok([...result.a, ...result.b[0].c.slice(0, 424)].every(isUsable));
    assert.ok(!result.b[0].c.slice(424).some(isUsable));
  });

  it('should evict the last elements of a response first', function () {
    const first = driver.cacheWebElements(elements(0, 1024)) as any[];

    const second = driver.cacheWebElements(elements(1024, 1)) as any[];

    assert.ok([first[0], first[1022], second[0]].every(isUsable));
    assert.equal(isUsable(first[1023]), false);
  });

  it('should not evict anything for a response without elements', function () {
    const first = driver.cacheWebElements(elements(0, 1024)) as any[];

    driver.cacheWebElements(true);
    driver.cacheWebElements([]);

    assert.ok(first.every(isUsable));
  });

  it('should leave a non-string id returned by a user script untouched', function () {
    assert.deepEqual(driver.cacheWebElements({ELEMENT: 5}), {ELEMENT: 5});
    assert.equal(driver.webElementsCache.size, 0);
  });
});
