---
title: Environment Variables
---

The driver recognizes several environment variables, which can be set when launching the Appium server.

For other environment variables recognized by the Appium server, see
[their Appium docs reference page](https://appium.io/docs/en/latest/reference/cli/env-vars/).

## `APPIUM_XCUITEST_PREFER_DEVICECTL`

Whether the driver should prefer using the `devicectl` Xcode utility for fetching the list of
available device UDIDs, instead of the built-in `usbmuxd` client. 
 
This flag may be useful for some scenarios where `usbmuxd` is unable to detect connected devices.
See [PR #2194](https://github.com/appium/appium-xcuitest-driver/pull/2194) for more details.

## `MJPEG_SCALING_FACTOR`

Overrides the default value of the [`mjpegScalingFactor`](./settings.md#mjpegscalingfactor) setting.
Must be in range `1..100`.

This value only affects the MJPEG stream and can still be changed later via the aforementioned
setting. See the [MJPEG guide](../guides/mjpeg.md) for more details.

## `MJPEG_SERVER_SCREENSHOT_QUALITY`

Overrides the default value of the [`mjpegServerScreenshotQuality`](./settings.md#mjpegserverscreenshotquality)
setting. Must be in range `1..100`.

This value only affects the MJPEG stream and can still be changed later via the aforementioned
setting. See the [MJPEG guide](../guides/mjpeg.md) for more details.
