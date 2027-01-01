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

Check `value.supportsW3CActionTicks` in the **WDA** `GET /status` response,
including when using the agent bundled with the driver.

- **Missing or false** (including WDA 17.8.2). WDA times each source
  independently and rejects `none`. Put waits on each finger. An omitted
  move duration means 0 ms. The driver removes explicit zero pauses.
- **True**. The driver preserves zero pauses. Actions at the same index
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
400 ms pause with the following move. Specify the duration explicitly.

```json
{"type": "pointerMove", "origin": "pointer", "x": 120, "y": 0, "duration": 400}
```

## Release and Cancellation

Keep each gesture in one request. Pair each `pointerDown` with a `pointerUp`.
Release a held key with `keyUp`. Send text and pointer gestures in separate requests.

A pointer cannot stay down across native requests. In a native context,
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
