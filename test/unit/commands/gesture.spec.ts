import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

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

  it('outside a web context (or via AtomsBackend), normalizes pointer type to touch, strips zero-duration pauses, and proxies to WDA', async function () {
    sandbox.stub(driver, 'isWebContext').returns(false);
    const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
    const actions = [
      {
        type: 'pointer',
        id: 'finger1',
        parameters: {pointerType: 'mouse'},
        actions: [
          {type: 'pause', duration: 0},
          {type: 'pointerDown', button: 0},
        ],
      },
    ] as any;

    await driver.performActions(actions);

    assert.strictEqual(proxyStub.calledOnce, true);
    const [endpoint, method, body] = proxyStub.firstCall.args as [string, string, any];
    assert.strictEqual(endpoint, '/actions');
    assert.strictEqual(method, 'POST');
    assert.strictEqual(body.actions[0].parameters.pointerType, 'touch');
    assert.deepStrictEqual(
      body.actions[0].actions.map((a: any) => a.type),
      ['pointerDown'],
    );
  });

  describe('with touches and keys', function () {
    const pause = (duration = 0) => ({type: 'pause', duration});
    const tap = (x: number) => [
      {type: 'pointerMove', duration: 0, x, y: 0, origin: 'viewport'},
      {type: 'pointerDown', button: 0},
      {type: 'pointerUp', button: 0},
    ];
    const press = (value: string) => [
      {type: 'keyDown', value},
      {type: 'keyUp', value},
    ];

    const origin = {ELEMENT: 'native-element-id'};
    const rect = {x: 20, y: 60, width: 350, height: 44};
    let proxyStub: sinon.SinonStub;

    async function perform(pointer: any[], key: any[], secondPointer: any[] = []): Promise<any[][]> {
      sandbox.stub(driver, 'isWebContext').returns(false);
      proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
      proxyStub.withArgs('/element/native-element-id/rect', 'GET').resolves(rect);
      await driver.performActions([
        {type: 'pointer', id: 'finger1', actions: pointer},
        ...(secondPointer.length > 0 ? [{type: 'pointer', id: 'finger2', actions: secondPointer}] : []),
        {type: 'key', id: 'key', actions: key},
      ] as any);
      return proxyStub
        .withArgs('/actions')
        .args.map(([, , body]: any[]) => body.actions.map(({actions}: any) => actions));
    }

    it('sends a touch before the text that follows it', async function () {
      const requests = await perform([...tap(1), pause(), pause()], [pause(), pause(), pause(), ...press('a')]);

      assert.deepStrictEqual(requests, [[tap(1)], [press('a')]]);
    });

    it('sends text before the touch that follows it', async function () {
      const requests = await perform([pause(), pause(), ...tap(1)], [...press('a'), pause(), pause(), pause()]);

      assert.deepStrictEqual(requests, [[press('a')], [tap(1)]]);
    });

    it('keeps the position of the pointer', async function () {
      const [move, down, up] = tap(5);
      const requests = await perform(
        [...tap(1), pause(), pause(), {...move, y: 7, origin: 'pointer'}, down, up],
        [pause(), pause(), pause(), ...press('a')],
      );

      assert.deepStrictEqual(requests[2], [[{...move, x: 6, y: 7}, down, up]]);
    });

    it('keeps the position of the pointer after a move without coordinates', async function () {
      const [move, down, up] = tap(1);
      const requests = await perform(
        [...tap(1), pause(), pause(), {type: 'pointerMove', origin: 'pointer'}, down, up],
        [pause(), pause(), pause(), ...press('a')],
      );

      assert.deepStrictEqual(requests[2], [[{type: 'pointerMove', origin: 'viewport', x: move.x, y: 0}, down, up]]);
    });

    it('touches the same point again after the element was touched', async function () {
      const [, down, up] = tap(1);
      const requests = await perform(
        [{type: 'pointerMove', origin}, down, up, pause(), pause(), down, up],
        [pause(), pause(), pause(), ...press('a')],
      );

      assert.deepStrictEqual(requests[0], [[{type: 'pointerMove', origin}, down, up]]);
      assert.deepStrictEqual(requests[2], [
        [{type: 'pointerMove', duration: 0, origin: 'viewport', x: 195, y: 82}, down, up],
      ]);
      assert.deepStrictEqual(
        proxyStub.args.map(([url]) => url),
        ['/element/native-element-id/rect', '/actions', '/actions', '/actions'],
      );
    });

    it('adds a move to the center of the element that was touched', async function () {
      const [, down, up] = tap(1);
      const requests = await perform(
        [
          {type: 'pointerMove', origin, x: 0, y: 0},
          down,
          up,
          pause(),
          pause(),
          {type: 'pointerMove', origin: 'pointer', x: 5, y: 7},
          down,
          up,
        ],
        [pause(), pause(), pause(), ...press('a')],
      );

      assert.deepStrictEqual(requests[2], [[{type: 'pointerMove', origin: 'viewport', x: 200, y: 89}, down, up]]);
    });

    it('does not touch for a move without a touch', async function () {
      const requests = await perform([pause(), pause(), tap(1)[0]], press('a'));

      assert.deepStrictEqual(requests, [[press('a')]]);
    });

    it('sends only the fingers that touch', async function () {
      const idle = Array.from({length: 5}, () => pause());
      const requests = await perform(
        [...tap(1), pause(), pause(), ...tap(2)],
        [pause(), pause(), pause(), ...press('a')],
        [...idle, ...tap(3)],
      );

      assert.deepStrictEqual(requests, [[tap(1)], [press('a')], [tap(2), tap(3)]]);
    });

    it('waits for a pause between a touch and text', async function () {
      const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      const result = perform(
        [...tap(1), pause(200), pause(), pause()],
        [pause(), pause(), pause(), pause(), ...press('a')],
      );

      await clock.tickAsync(199);
      assert.strictEqual(proxyStub.callCount, 1);
      await clock.tickAsync(1);
      assert.strictEqual(proxyStub.callCount, 2);
      await result;
    });

    it('waits for a pause at the end', async function () {
      const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      let isDone = false;
      const result = perform(tap(1), [pause(), pause(), pause(), ...press('a'), pause(200)]).then(() => {
        isDone = true;
      });

      await clock.tickAsync(199);
      assert.strictEqual(isDone, false);
      await clock.tickAsync(1);
      assert.strictEqual(isDone, true);
      await result;
    });

    it('sends a touch with a held key as one request', async function () {
      const [down, up] = press('\uE008');
      const requests = await perform([pause(), ...tap(1), pause()], [down, pause(), pause(), pause(), up]);

      assert.deepStrictEqual(requests, [[tap(1), [down, up]]]);
    });

    it('sends a touch and a key in the same step as one request', async function () {
      const requests = await perform([...tap(1), pause(), pause()], [...press('a'), pause(), ...press('b')]);

      assert.deepStrictEqual(requests, [[tap(1), [...press('a'), ...press('b')]]]);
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
