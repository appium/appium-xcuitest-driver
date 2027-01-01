---
title: W3C Actions
---

The XCUITest driver implements the [W3C WebDriver Actions API](https://www.w3.org/TR/webdriver2/#actions)
for iOS and iPadOS. Use it to coordinate multiple fingers, send keystrokes
or control the timing of a gesture. For a single tap, swipe or pinch, see
[Gestures](gestures.md).

## Input Sources

Send an `actions` array to `POST /session/{sessionId}/actions` in `NATIVE_APP`.
Give each source a unique string `id`. Use one pointer source per finger.

| Source | Actions | Native behavior |
| --- | --- | --- |
| `pointer` | `pointerMove`, `pointerDown`, `pointerUp`, `pause` | Position a finger, press, drag and lift. See [cancellation](#release-and-cancellation) for `pointerCancel`. |
| `key` | `keyDown`, `keyUp`, `pause` | Type text or hold modifiers where XCTest supports key events. |
| `none` | `pause` | Requires [shared ticks](#shared-ticks). Sets a wait without adding a contact. |
| `wheel` | `scroll` | Unsupported in native context. Use a touch drag or [`mobile: scroll`](../reference/execute-methods.md#mobile-scroll). |

## Timing a Press

This request asks WebDriverAgent (WDA) to hold a finger at `(100, 200)` for 400 ms.
Pick a point inside your target. Put the pause directly on the finger so the
gesture works with or without shared ticks.

```json
{
  "actions": [
    {
      "type": "pointer",
      "id": "finger",
      "parameters": {"pointerType": "touch"},
      "actions": [
        {"type": "pointerMove", "origin": "viewport", "x": 100, "y": 200, "duration": 0},
        {"type": "pointerDown", "button": 0},
        {"type": "pause", "duration": 400},
        {"type": "pointerUp", "button": 0}
      ]
    }
  ]
}
```

### Shared Ticks

The driver checks `value.build.version` in the **WDA** `GET /status` response
cached at session startup. If you supply your own WDA, its running version
determines how the driver handles pauses.

- **Before 17.9.0**. WDA times each source independently and rejects `none`.
  Put waits on each finger. An omitted move duration means 0 ms. The driver
  removes explicit zero pauses. It also removes them if the version is
  missing or invalid, or the agent runs on tvOS or watchOS.
- **17.9.0 or later on iOS and iPadOS**. The driver preserves zero pauses. Actions at the same index
  start together. The longest pause or move sets the tick duration.
  A move with no duration takes the full tick. Set `duration: 0` to move
  immediately.

Only with shared ticks can you move the 400 ms wait to a separate `none`
source. The same press then looks like this. Each column is one tick.

| Source | Tick 1 | Tick 2 | Tick 3 | Tick 4 |
| --- | --- | --- | --- | --- |
| `finger` | Move to target | Press | Pause 0 ms | Lift |
| `clock` (`none`) | Pause 0 ms | Pause 0 ms | Pause 400 ms | — |

The finger's zero pause keeps the lift in tick 4. Removing it moves the
lift to the start of tick 3, before the wait. Actual event times can vary.

## Pointer Types

Some clients default to `mouse`. The XCUITest driver converts all native
pointer sources to touch before forwarding the request to WDA.

| Requested `parameters.pointerType` | Through XCUITest driver | Directly to WDA |
| --- | --- | --- |
| Omitted | Touch | Rejected |
| `touch` | Touch | Touch |
| `mouse` | Touch | Rejected |
| `pen` | Touch | Rejected |

Use `button: 0` for a finger. Supplying `pen` does not simulate an Apple Pencil.
Use whole, nonnegative milliseconds for pauses and moves. Supply `pressure`
as a number from 0 to 1 or omit it. WDA accepts `null` pressure as omitted.
The device and target app determine whether pressure affects the gesture.

## Coordinates

Start with a `pointerMove` to a viewport point or a native element. Supply
both `x` and `y` in points. WDA rejects a move with only one coordinate.

| Move origin | Meaning of `x` and `y` |
| --- | --- |
| `viewport` or omitted | Absolute position from the top-left corner. Both coordinates are required. |
| Native element reference | Offsets from the element's center. Use `0, 0` for the center. Omitting both asks WDA for the element's hit point. |
| `pointer` | Offsets from this finger's previous position in the request. Both can be negative. Omitting both keeps the previous position. |

For example, to drag 120 points to the right over 400 ms, replace the finger's
400 ms pause with the following move. Specify the duration explicitly.

```json
{"type": "pointerMove", "origin": "pointer", "x": 120, "y": 0, "duration": 400}
```

## Release and Cancellation

Keep each gesture in one request. Pair each `pointerDown` with a `pointerUp`.
Release a held key with `keyUp`. Send text and touches in separate requests.

A finger cannot stay down across native requests. In a native context,
`DELETE /session/{sessionId}/actions` (Release Actions) has no effect.

WDA processes `pointerCancel` before playback. Without shared ticks, it drops
the cancel and the preceding action in that source. With shared ticks, it
replaces both with zero-duration pauses to preserve subsequent tick indices.
Cancellation cannot interrupt a gesture already playing.

## Further Reading

* [WDA's W3C Actions guide](https://github.com/appium/appium-ios/blob/main/packages/webdriveragent/docs/w3c-actions.md) covers input ranges and timing limits.
* [iOS Input Events](input-events.md) explains how XCTest represents touches.
* [W3C Actions with Web Elements](input-events.md#w3c-actions-with-web-elements) describes how the default atoms backend resolves web element origins.
* [`mobile: startAutomationSession`](../reference/execute-methods.md#mobile-startautomationsession) starts an automation session in the current Safari web view.
