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
| `none` | `pause` | Set the duration of a tick without adding a contact. |
| `wheel` | `scroll` | Unsupported by native WebDriverAgent (WDA). Use a touch drag or [mobile: scroll](../reference/execute-methods.md#mobile-scroll). |

## Timing a Press

This request asks WDA to hold a finger at `(100, 200)` for 400 ms. Pick a point inside your target.
For a single finger you can put the 400 ms pause directly on the finger. A separate
clock is useful when several fingers need to wait for the same interval.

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
        {"type": "pause", "duration": 0},
        {"type": "pointerUp", "button": 0}
      ]
    },
    {
      "type": "none",
      "id": "clock",
      "actions": [
        {"type": "pause", "duration": 0},
        {"type": "pause", "duration": 0},
        {"type": "pause", "duration": 400}
      ]
    }
  ]
}
```

Each column is a tick. Actions at the same index start together. The longest
pause or move determines when the next tick starts.

| Source | Tick 1 | Tick 2 | Tick 3 | Tick 4 |
| --- | --- | --- | --- | --- |
| `finger` | Move to target | Press | Pause 0 ms | Lift |
| `clock` | Pause 0 ms | Pause 0 ms | Pause 400 ms | — |

The zero pause keeps the lift in tick 4. Removing it from the finger would
move the lift to the start of tick 3, before the 400 ms wait. A `pointerMove`
with no duration uses the full tick. Set `duration: 0` to move immediately.

Check WDA's `GET /status` response when reusing an existing agent. The driver
preserves zero pauses only when `supportsW3CActionTicks` is `true`. With a
missing or false flag it removes explicit zero pauses for compatibility.
The flag describes tick scheduling. Actual event times can vary, especially
when XCTest needs separate records for repeated taps.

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
pause in tick 3 with the following move. It inherits the clock's duration.

```json
{"type": "pointerMove", "origin": "pointer", "x": 120, "y": 0}
```

## Release and Cancellation

Keep each gesture in one request. Pair each `pointerDown` with a `pointerUp`.
Release a held key with `keyUp`. If you repeat `keyDown` before releasing
the key, send the sequence separately from active touches.

A finger cannot stay down across native requests. In a native context,
`DELETE /session/{sessionId}/actions` (Release Actions) has no effect.

WDA processes `pointerCancel` before playback. It replaces the cancel and
the preceding action in that source with zero-duration pauses. It cannot
interrupt a gesture already playing.

See [WDA's W3C Actions guide](https://github.com/appium/appium-ios/blob/main/packages/webdriveragent/docs/w3c-actions.md)
for input ranges and timing limits. See [iOS Input Events](input-events.md)
for how XCTest represents touches. For web contexts, see
[W3C Actions with Web Elements](input-events.md#w3c-actions-with-web-elements)
and [Safari automation sessions](../reference/execute-methods.md#mobile-startautomationsession).
