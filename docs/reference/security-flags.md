---
title: Insecure Features
---

Some [insecure driver features](https://appium.io/docs/en/latest/guides/security/) are disabled by
default. They can be enabled upon launching Appium as follows:
```
appium --allow-insecure xcuitest:<feature-name>
```
or
```
appium --relaxed-security
```

For other insecure feature names recognized by the Appium server, see
[their Appium docs reference page](https://appium.io/docs/en/latest/reference/cli/insecure-features/).

## `audio_record`

Allows recording of host audio input(s) using the [`mobile: startAudioRecording`](./execute-methods.md#mobile-startaudiorecording)
execute method.

## `customize_result_bundle_path`

Allows customizing paths to result bundles using the [`appium:resultBundlePath`](./capabilities.md#webdriveragent)
capability.

## `get_server_logs`

Enables retrieval of Appium server logs using the [getLogEvents](https://appium.io/docs/en/latest/reference/api/appium/#getlogevents)
endpoint and the [`log.entryAdded`](./bidi.md#logentryadded) BiDi event.

## `perf_record`

Allows recording the system performance and other metrics using the [`mobile: startPerfRecord`](./execute-methods.md#mobile-startperfrecord)
execute method.

Only required for simulators.

## `shutdown_other_sims`

Allows shutdown of any running simulators on the host using the [`appium:shutdownOtherSimulators`](./capabilities.md#simulator)
capability.

## `xctest_screen_record`

Allows screen recording via XCTest using the [`mobile: startXCTestScreenRecording`](./execute-methods.md#mobile-startxctestscreenrecording)
execute method.

Only required for real devices on iOS 17 or older, due to the inability to programmatically delete
recorded videos.
