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
| `pointer` | `pointerMove`, `pointerDown`, `pointerUp`, `pause` | Position a finger, mouse or pen, press, drag and release. See [cancellation](#release-and-cancellation) for `pointerCancel`. |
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

By default the driver sends every native pointer as a finger. This keeps
existing gestures working when clients send `mouse` for touch input.

To select a mouse or Apple Pencil in `NATIVE_APP`, set the session capability
`appium:useNativePointerTypes` to `true` and use a compatible WDA. Specify
`mouse` or `pen` explicitly. Omitting `parameters` or `parameters.pointerType`
still sends a finger gesture.

| Requested `parameters.pointerType` | Default session | `useNativePointerTypes: true` with compatible WDA |
| --- | --- | --- |
| Omitted | Touch | Touch |
| `touch` | Touch | Touch |
| `mouse` | Touch | Mouse |
| `pen` | Touch | Apple Pencil |

For example, this request draws a short stroke on iPad. To drag with a mouse,
change `pointerType` to `mouse` and omit the pen angles.

```json
{
  "actions": [{
    "type": "pointer",
    "id": "stylus",
    "parameters": {"pointerType": "pen"},
    "actions": [
      {"type": "pointerMove", "origin": "viewport", "x": 100, "y": 200, "duration": 0},
      {"type": "pointerDown", "button": 0, "altitudeAngle": 0.7, "azimuthAngle": 1.1},
      {"type": "pointerMove", "origin": "pointer", "x": 120, "y": 0, "duration": 300},
      {"type": "pointerUp", "button": 0}
    ]
  }]
}
```

- [Mouse input](https://github.com/appium/appium-ios/pull/402) requires WDA
  with mouse support and a device with pointer interaction. Move while
  released to hover. Press one button at a time (0 primary, 1 middle, 2 secondary).
  WDA leaves at least 1 ms between a press or prior drag and the next drag
  to avoid an extra delay in XCTest. Mouse moves take at least 2 ms.
  On iPadOS a hover immediately after touch may produce no hover events,
  even when XCTest reports success.
- [Pen input](https://github.com/appium/appium-ios/pull/403) requires WDA
  with pen support and compatible Recap and stylus APIs on the iPad's main
  display (iPadOS 17+). Use one active pen with button 0. A move before
  contact positions the tip. Pen hover is unsupported. WDA accepts tilt,
  polar angles and twist. UIKit can report zero force even with pressure set.
- Older agents can reject these requests. The tick support flag does not
  indicate mouse or pen support. The driver propagates WDA errors without
  retrying the gesture as touch. Web contexts keep their existing behavior.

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
| `pointer` | Offsets from this pointer's previous position in the request. Both can be negative. Omitting both keeps the previous position. |

For example, to drag 120 points to the right over 400 ms, replace the finger's
pause in tick 3 with the following move. It inherits the clock's duration.

```json
{"type": "pointerMove", "origin": "pointer", "x": 120, "y": 0}
```

## Release and Cancellation

Keep each gesture in one request. Pair each `pointerDown` with a `pointerUp`.
Release a held key with `keyUp`. If you repeat `keyDown` before releasing
the key, send the sequence separately from active pointers.

A pointer cannot stay down across native requests. In a native context,
`DELETE /session/{sessionId}/actions` (Release Actions) has no effect.

WDA processes `pointerCancel` before playback. It replaces the cancel and
the preceding action in that source with zero-duration pauses. It cannot
interrupt a gesture already playing.

See [WDA's W3C Actions guide](https://github.com/appium/appium-ios/blob/main/packages/webdriveragent/docs/w3c-actions.md)
for input ranges and timing limits. See [iOS Input Events](input-events.md)
for how XCTest represents touches. For web contexts, see
[W3C Actions with Web Elements](input-events.md#w3c-actions-with-web-elements)
and [Safari automation sessions](../reference/execute-methods.md#mobile-startautomationsession).
