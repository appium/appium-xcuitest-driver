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

  it('should keep every id of a response larger than the limit', function () {
    const result = driver.cacheWebElements(elements(0, 600)) as any[];

    assert.ok(result.every(isUsable));
    assert.equal(driver.webElementsCache.size, 600);
  });

  it('should keep every id of a large nested response', function () {
    const result = driver.cacheWebElements({a: elements(0, 300), b: [{c: elements(300, 300)}]}) as any;

    assert.ok([...result.a, ...result.b[0].c].every(isUsable));
  });

  it('should keep a previously cached id which occurs late in a large response', function () {
    driver.cacheWebElements(elements(599, 1));

    const result = driver.cacheWebElements(elements(0, 600)) as any[];

    assert.ok(result.every(isUsable));
  });

  it('should trim to the limit on the next response, least recently used first', function () {
    const first = driver.cacheWebElements(elements(0, 600)) as any[];
    driver.getAtomsElement(first[0]);

    const second = driver.cacheWebElements(elements(600, 1)) as any[];

    assert.equal(driver.webElementsCache.size, 500);
    assert.ok([first[0], first[599], second[0]].every(isUsable));
    assert.equal(isUsable(first[1]), false);
  });
});
