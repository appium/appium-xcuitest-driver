---
hide:
  - toc

title: Running Tests in Parallel
---

It is possible to execute tests in parallel using XCUITest driver. Appium allows to do this on a
per-process (multiple server processes running on different ports managing single session) or a
per-request basis (single server process managing multiple sessions, more preferable, uses less
resources and ensures better control over running sessions).

Within one driver process, session requests for the same UDID (case insensitive) wait in
claim order. Each startup can finish before the next request replaces its session. A successful
session can therefore be short-lived. Use a separate device for each concurrent test.

Each request has 15 seconds in total to wait for earlier startups and device release. This limit
does not apply to its own startup. A request that expires in the queue cannot later stop the owner. Once
shutdown starts it runs to completion, even if the requester times out. A timeout fails the waiting
request instead of letting it use a busy device. If cleanup hangs, investigate the driver logs
and recover the device before restarting the affected server. Separate Appium processes must
coordinate access themselves.

!!! note

    If you are _not_ going to run your tests in parallel, consider enabling the `--session-override`
    Appium server argument. It forces the server to close all pending sessions before a new one
    could be opened, which allows you to avoid possible issues with such sessions silently
    running/expiring in the background.

### Important Real Device Capabilities

- `udid` must be a unique device UDID for each parallel session.
- `wdaLocalPort` must be a unique port number for each parallel session. The default value is `8100`.
- `derivedDataPath` set the unique derived data path root for each driver instance. This will help
  to avoid possible conflicts and to speed up the parallel execution.
- `mjpegServerPort` must be a unique port number for each parallel session if you are going to
  record a video stream from it. The default value is `9100`.

### Important Simulator Capabilities

- Either `udid`, which is the unique simulator UDID for each parallel session (it could be retrieved
  from `xcrun simctl list` command output), or a unique combination of `deviceName` and
  `platformVersion` capabilities to identify the appropriate simulator with the given name and
  version number for each parallel session. Different versions may select the same simulator, like
  `18` and `18.0`. A session that selects a simulator used by another session on the same server
  terminates that session. Without `udid`, set `enforceFreshSimulatorCreation` to `true` to create
  a new simulator for each session.
- `wdaLocalPort` must be a unique port number for each parallel session. The default value is `8100`.
- `derivedDataPath` set the unique derived data path root for each driver instance. This will help
  to avoid possible conflicts and to speed up the parallel execution.
- `mjpegServerPort` must be a unique port number for each parallel session if you are going to
  record a video stream from it. The default value is `9100`.
