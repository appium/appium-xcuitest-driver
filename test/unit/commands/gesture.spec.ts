import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import type {ActionSequence} from '@appium/types';
import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('gesture commands', function () {
  const driver = new XCUITestDriver({} as any);
  let mockDriver: sinon.SinonMock;

  beforeEach(function () {
    mockDriver = sinon.mock(driver);
  });

  afterEach(function () {
    mockDriver.verify();
  });

  describe('mobile methods', function () {
    describe('anything other than scroll', function () {
      it('should throw an error', async function () {
        await assert.rejects(driver.execute('mobile: somesuch'));
      });
    });

    describe('scroll', function () {
      it('should throw an error if no scroll type is specified', async function () {
        await assert.rejects(
          driver.execute('mobile: scroll', {element: 4}),
          /Mobile scroll supports the following strategies/,
        );
      });
      it('should pass through bare element', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/scroll', 'POST', {direction: 'down'});
        await driver.execute('mobile: scroll', {element: 4, direction: 'down'});
      });
      it('should unpack element object', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/scroll', 'POST', {direction: 'down'});
        await driver.execute('mobile: scroll', {element: {ELEMENT: 4}, direction: 'down'});
      });
      it('should pass name strategy exclusively', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/scroll', 'POST', {name: 'something'});
        await driver.execute('mobile: scroll', {element: 4, direction: 'down', name: 'something'});
      });
      it('should pass direction strategy exclusively', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/scroll', 'POST', {direction: 'down'});
        await driver.execute('mobile: scroll', {
          element: 4,
          direction: 'down',
          predicateString: 'something',
        });
      });
      it('should pass predicateString strategy exclusively', async function () {
        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/element/4/scroll', 'POST', {predicateString: 'something'});
        await driver.execute('mobile: scroll', {
          element: 4,
          toVisible: true,
          predicateString: 'something',
        });
      });
      it('should pass distance only for direction strategy', async function () {
        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/element/4/scroll', 'POST', {direction: 'down', distance: 0.6});
        await driver.execute('mobile: scroll', {
          element: 4,
          direction: 'down',
          distance: 0.6,
        });
      });
      it('should ignore distance for non-direction strategy', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/scroll', 'POST', {name: 'something'});
        await driver.execute('mobile: scroll', {
          element: 4,
          name: 'something',
          distance: 0.6,
        });
      });
    });

    describe('shake', function () {
      it('should shake the simulator', async function () {
        const shake = sinon.stub().resolves();
        driver._device = {shake} as any;
        mockDriver.expects('isSimulator').once().returns(true);
        await driver.mobileShake();
        assert.strictEqual(shake.calledOnce, true);
      });

      it('should throw on a real device', async function () {
        const shake = sinon.stub().resolves();
        driver._device = {shake} as any;
        mockDriver.expects('isSimulator').once().returns(false);
        await assert.rejects(driver.mobileShake(), /can only be performed on Simulator/);
        assert.strictEqual(shake.called, false);
      });
    });

    describe('swipe', function () {
      const commandName = 'swipe';

      it('should throw an error if no direction is specified', async function () {
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {element: 4}));
      });

      it('should throw an error if invalid direction', async function () {
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {element: 4, direction: 'foo'}));
      });

      it('should proxy a swipe up request through to WDA', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/swipe', 'POST', {direction: 'up'});
        await driver.execute(`mobile: ${commandName}`, {element: 4, direction: 'up'});
      });
    });

    describe('pinch', function () {
      const commandName = 'pinch';

      it('should throw an error if no mandatory parameter is specified', async function () {
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {element: 4, scale: 4.1}));
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {element: 4, velocity: -0.5}));
      });

      it('should throw an error if param is invalid', async function () {
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {element: 4, scale: '', velocity: 1}),
          /should be a valid number/,
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {element: 4, scale: 0, velocity: null}),
          /should be a valid number/,
        );
      });

      it('should proxy a pinch request through to WDA', async function () {
        const opts = {element: 4, scale: 1, velocity: '1'};

        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/element/4/pinch', 'POST', {
            scale: opts.scale,
            velocity: parseInt(opts.velocity, 10),
          });
        await driver.execute(`mobile: ${commandName}`, opts);
      });
    });

    describe('doubleTap', function () {
      const commandName = 'doubleTap';

      it('should proxy a doubleTap request without element through to WDA', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/doubleTap', 'POST', {x: undefined, y: undefined});
        await driver.execute(`mobile: ${commandName}`);
      });

      it('should proxy a doubleTap request for an element through to WDA', async function () {
        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/element/4/doubleTap', 'POST', {x: undefined, y: undefined});
        await driver.execute(`mobile: ${commandName}`, {element: 4});
      });

      it('should proxy a doubleTap request for a coordinate point through to WDA', async function () {
        const opts = {x: 100, y: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/doubleTap', 'POST', opts);
        await driver.execute(`mobile: ${commandName}`, opts);
      });
    });

    describe('twoFingerTap', function () {
      const commandName = 'twoFingerTap';

      it('should proxy a twoFingerTap request for an element through to WDA', async function () {
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/twoFingerTap', 'POST');
        await driver.execute(`mobile: ${commandName}`, {element: 4});
      });
    });

    describe('touchAndHold', function () {
      const commandName = 'touchAndHold';

      it('should throw an error if no mandatory parameter is specified', async function () {
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {x: 100, y: 200}));
      });

      it('should throw an error if param is invalid', async function () {
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {duration: '', x: 1, y: 1}),
          /should be a valid number/,
        );
      });

      it('should proxy a touchAndHold request without element through to WDA', async function () {
        const opts = {duration: 100};

        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/touchAndHold', 'POST', {
            ...opts,
            x: undefined,
            y: undefined,
          });

        await driver.execute(`mobile: ${commandName}`, opts);
      });

      it('should proxy a touchAndHold request for an element through to WDA', async function () {
        const opts = {elementId: 4, duration: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/touchAndHold', 'POST', {
          duration: 100,
          x: undefined,
          y: undefined,
        });
        await driver.execute(`mobile: ${commandName}`, opts);
      });

      it('should proxy a touchAndHold request for a coordinate point through to WDA', async function () {
        const opts = {duration: 100, x: 100, y: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/touchAndHold', 'POST', opts);
        await driver.execute('mobile: touchAndHold', opts);
      });
    });

    describe('tap', function () {
      const commandName = 'tap';

      it('should proxy a tap request for an element through to WDA', async function () {
        const opts = {elementId: 4, x: 100, y: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/tap', 'POST', {x: 100, y: 100});
        await driver.execute(`mobile: ${commandName}`, opts);
      });

      it('should proxy a tap request for a coordinate point through to WDA', async function () {
        const opts = {x: 100, y: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/tap', 'POST', {x: 100, y: 100});
        await driver.execute(`mobile: ${commandName}`, opts);
      });
    });

    describe('selectPickerWheelValue', function () {
      const commandName = 'selectPickerWheelValue';

      it('should throw an error if no mandatory parameter is specified', async function () {
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {}));
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {element: 4}));
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {order: 'next'}));
      });

      it('should throw an error if offset value cannot be parsed', async function () {
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {element: 4, order: 'next', offset: 'bla'}),
          /should be a valid number/,
        );
      });

      it('should throw an error if param is invalid', async function () {
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {element: 4, order: 'bla'}),
          /is expected to be equal/,
        );
      });

      it('should pass value and maxAttempts through to WDA', async function () {
        const opts = {elementId: 4, order: 'next', value: 'myvalue', maxAttempts: 50};
        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/pickerwheel/4/select', 'POST', {order: 'next', value: 'myvalue', maxAttempts: 50});
        await driver.execute(`mobile: ${commandName}`, opts);
      });

      it('should proxy a selectPickerWheel request for an element through to WDA', async function () {
        const opts = {elementId: 4, order: 'next', offset: 0.3};
        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/pickerwheel/4/select', 'POST', {order: 'next', offset: 0.3});
        await driver.execute(`mobile: ${commandName}`, opts);
      });

      it('should pass value and maxAttempts through to WDA', async function () {
        const opts = {elementId: 4, order: 'next', value: 'myvalue', maxAttempts: 50};
        mockDriver
          .expects('proxyCommand')
          .once()
          .withExactArgs('/wda/pickerwheel/4/select', 'POST', {order: 'next', value: 'myvalue', maxAttempts: 50});
        await driver.execute(`mobile: ${commandName}`, opts);
      });
    });

    describe('dragFromToForDuration', function () {
      const commandName = 'dragFromToForDuration';

      it('should throw an error if no mandatory parameter is specified', async function () {
        await assert.rejects(driver.execute(`mobile: ${commandName}`, {fromX: 1, fromY: 1, toX: 100, toY: 100}));
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromY: 1,
            toX: 100,
            toY: 100,
          }),
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: 1,
            toX: 100,
            toY: 100,
          }),
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: 1,
            fromY: 1,
            toY: 100,
          }),
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: 1,
            fromY: 1,
            toX: 100,
          }),
        );
      });

      it('should throw an error if param is invalid', async function () {
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: '',
            fromX: 1,
            fromY: 1,
            toX: 100,
            toY: 100,
          }),
          /should be a valid number/,
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: '',
            fromY: 1,
            toX: 100,
            toY: 100,
          }),
          /should be a valid number/,
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: 1,
            fromY: null,
            toX: 100,
            toY: 100,
          }),
          /should be a valid number/,
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: 1,
            fromY: 1,
            toX: 'blabla',
            toY: 100,
          }),
          /should be a valid number/,
        );
        await assert.rejects(
          driver.execute(`mobile: ${commandName}`, {
            duration: 100,
            fromX: 1,
            fromY: 1,
            toX: 100,
            toY: NaN,
          }),
          /should be a valid number/,
        );
      });

      it('should proxy a dragFromToForDuration request for an element through to WDA', async function () {
        const opts = {element: 4, duration: 100, fromX: 1, fromY: 1, toX: 100, toY: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/element/4/dragfromtoforduration', 'POST', {
          duration: 100,
          fromX: 1,
          fromY: 1,
          toX: 100,
          toY: 100,
        });
        await driver.execute(`mobile: ${commandName}`, opts);
      });

      it('should proxy a dragFromToForDuration request for a coordinate point through to WDA', async function () {
        const opts = {duration: 100, fromX: 1, fromY: 1, toX: 100, toY: 100};
        mockDriver.expects('proxyCommand').once().withExactArgs('/wda/dragfromtoforduration', 'POST', {
          duration: 100,
          fromX: 1,
          fromY: 1,
          toX: 100,
          toY: 100,
        });
        await driver.execute(`mobile: ${commandName}`, opts);
      });
    });
  });
});

describe('W3C actions', function () {
  const driver = new XCUITestDriver({} as any);
  it('releaseActions should exist and do nothing', async function () {
    await driver.releaseActions();
  });
});

describe('performActions', function () {
  let sandbox: sinon.SinonSandbox;
  let driver: XCUITestDriver;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    driver = new XCUITestDriver({} as any);
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('in a web context, delegates to _webExecutionBackend.performActions', async function () {
    sandbox.stub(driver, 'isWebContext').returns(true);
    const backendStub = {performActions: sandbox.stub().resolves()};
    sandbox.stub(driver, '_webExecutionBackend').get(() => backendStub as any);
    const actions = [{type: 'pointer', id: 'finger1', actions: []}] as any;

    await driver.performActions(actions);

    assert.strictEqual(backendStub.performActions.calledOnceWithExactly(actions), true);
  });

  for (const status of [null, {}, {supportsW3CActionTicks: false}]) {
    it(`keeps the zero-pause workaround with WDA status ${JSON.stringify(status)}`, async function () {
      driver.cachedWdaStatus = status;
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();
      const down = {type: 'pointerDown', button: 0} as const;
      const wait = {type: 'pause', duration: 100} as const;

      await driver.performActions([
        {
          type: 'pointer',
          id: 'finger',
          parameters: {pointerType: 'mouse'},
          actions: [{type: 'pause', duration: 0}, down, wait],
        },
      ]);

      assert.strictEqual(
        proxy.calledOnceWithExactly('/actions', 'POST', {
          actions: [{type: 'pointer', id: 'finger', parameters: {pointerType: 'touch'}, actions: [down, wait]}],
        }),
        true,
      );
    });
  }

  it('preserves tick indices, omitted durations and explicit zero on a supporting WDA', async function () {
    driver.cachedWdaStatus = {supportsW3CActionTicks: true};
    const proxy = sandbox.stub(driver, 'proxyCommand').resolves();
    const zero = {type: 'pause', duration: 0};
    const actions = [
      {
        type: 'pointer',
        id: 'mouse',
        parameters: {pointerType: 'mouse'},
        actions: [
          {type: 'pointerMove', x: 10, y: 20, duration: 0},
          {type: 'pointerDown', button: 0, pressure: 0},
          zero,
          {type: 'pointerMove', origin: 'pointer', x: 20, y: 0, pressure: 0.5},
          {type: 'pointerUp', button: 0},
        ],
      },
      {
        type: 'none',
        id: 'clock',
        actions: [zero, zero, {type: 'pause', duration: 400}, {type: 'pause', duration: 200}],
      },
      {type: 'key', id: 'keyboard', actions: [zero, {type: 'pause'}]},
    ] as any;
    const original = structuredClone(actions);

    await driver.performActions(actions);

    assert.deepStrictEqual(actions, original);
    original[0].parameters.pointerType = 'touch';
    assert.strictEqual(proxy.calledOnceWithExactly('/actions', 'POST', {actions: original}), true);
  });

  for (const pointerType of ['mouse', 'pen'] as const) {
    it(`forwards native ${pointerType} properties and shared ticks without modifying the request`, async function () {
      driver.opts.useNativePointerTypes = true;
      driver.cachedWdaStatus = {supportsW3CActionTicks: true};
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();
      const pause = {type: 'pause', duration: 0} as const;
      const button = pointerType === 'mouse' ? 2 : 0;
      const down = {type: 'pointerDown', button, pressure: 0.6, tiltX: -15, twist: 80} as const;
      const actions: ActionSequence[] = [
        {
          type: 'pointer',
          id: 'tool',
          parameters: {pointerType},
          actions: [
            {
              type: 'pointerMove',
              origin: {'element-6066-11e4-a52e-4f735466cecf': 'native-id'},
              x: 1,
              y: 2,
              duration: 0,
            },
            down,
            pause,
            {type: 'pointerMove', origin: 'pointer', x: 40, y: 0},
            {type: 'pointerUp', button},
          ],
        },
        {type: 'none', id: 'clock', actions: [pause, pause, {type: 'pause', duration: 100}]},
      ];
      const original = structuredClone(actions);
      await driver.performActions(actions);
      assert.deepStrictEqual(actions, original);
      assert.ok(proxy.calledOnceWithExactly('/actions', 'POST', {actions: original}));
    });

    it(`does not retry unsupported ${pointerType} input as a finger`, async function () {
      driver.opts.useNativePointerTypes = true;
      driver.cachedWdaStatus = null;
      const error = new errors.UnsupportedOperationError('Unsupported pointer');
      const proxy = sandbox.stub(driver, 'proxyCommand').rejects(error);
      const move = {type: 'pointerMove', x: 10, y: 20} as const;
      const source = {type: 'pointer' as const, id: 'tool', parameters: {pointerType}, actions: [move]};
      await assert.rejects(driver.performActions([{...source, actions: [{type: 'pause', duration: 0}, move]}]), error);
      assert.ok(proxy.calledOnceWithExactly('/actions', 'POST', {actions: [source]}));
    });
  }

  it('defaults omitted native pointer types to touch without mutating the request', async function () {
    driver.opts.useNativePointerTypes = true;
    const proxy = sandbox.stub(driver, 'proxyCommand').resolves();
    const actions = [
      {type: 'pointer', id: 'implicit', actions: []},
      {type: 'pointer', id: 'empty', parameters: {}, actions: []},
      {type: 'pointer', id: 'finger', parameters: {pointerType: 'touch'}, actions: []},
    ] as ActionSequence[];
    const original = structuredClone(actions);

    await driver.performActions(actions);

    assert.deepStrictEqual(actions, original);
    assert.deepStrictEqual(proxy.firstCall.args[2], {
      actions: original.map((source) => ({...source, parameters: {pointerType: 'touch'}})),
    });
  });

  it('leaves malformed native pointer parameters for WDA to reject', async function () {
    driver.opts.useNativePointerTypes = true;
    const proxy = sandbox.stub(driver, 'proxyCommand').resolves();
    const actions = [
      {type: 'pointer', id: 'invalid', parameters: null, actions: []},
      {type: 'pointer', id: 'unknown', parameters: {pointerType: 'trackpad'}, actions: []},
    ] as unknown as ActionSequence[];
    await driver.performActions(actions);
    assert.ok(proxy.calledOnceWithExactly('/actions', 'POST', {actions}));
  });

  it('keeps mapping a pen to touch when native pointer types are disabled', async function () {
    driver.opts.useNativePointerTypes = false;
    const proxy = sandbox.stub(driver, 'proxyCommand').resolves();
    await driver.performActions([{type: 'pointer', id: 'pen', parameters: {pointerType: 'pen'}, actions: []}]);
    assert.deepStrictEqual(proxy.firstCall.args[2], {
      actions: [{type: 'pointer', id: 'pen', parameters: {pointerType: 'touch'}, actions: []}],
    });
  });

  it('propagates WDA validation failures without retrying or dropping pauses', async function () {
    driver.cachedWdaStatus = {supportsW3CActionTicks: true};
    const error = new errors.InvalidArgumentError('Invalid pressure');
    const proxy = sandbox.stub(driver, 'proxyCommand').rejects(error);
    const up = {type: 'pointerUp', button: 0, pressure: 1.1} as const;
    const sequence = [{type: 'pause', duration: 0} as const, up];

    await assert.rejects(driver.performActions([{type: 'pointer', id: 'touch', actions: sequence}]), error);
    assert.strictEqual(proxy.calledOnce, true);
    assert.deepStrictEqual(proxy.firstCall.args[2], {
      actions: [{type: 'pointer', id: 'touch', parameters: {pointerType: 'touch'}, actions: sequence}],
    });
  });

  it('rejects an action sequence that references a web element when proxying to WDA', async function () {
    sandbox.stub(driver, 'isWebContext').returns(false);
    sandbox.stub(driver, 'proxyCommand');
    const actions = [
      {type: 'pointer', id: 'finger1', actions: [{type: 'pointerMove', origin: {ELEMENT: ':wdc:123'}}]},
    ] as any;

    await assert.rejects(driver.performActions(actions), errors.InvalidArgumentError);
  });

  it('allows a native element origin through to WDA - it is shaped just like a web element, but is not one', async function () {
    sandbox.stub(driver, 'isWebContext').returns(false);
    const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
    // not a web element id, so this is a native element
    const actions = [
      {type: 'pointer', id: 'finger1', actions: [{type: 'pointerMove', origin: {ELEMENT: 'native-element-id'}}]},
    ] as any;

    await driver.performActions(actions);

    assert.strictEqual(proxyStub.calledOnce, true);
    assert.strictEqual(proxyStub.firstCall.args[0], '/actions');
  });
});
