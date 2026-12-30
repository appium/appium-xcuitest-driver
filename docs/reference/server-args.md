---
title: Appium Server Arguments
---

Some properties of the XCUITest driver can be configured when launching the Appium server. This can
be done as follows:

```
appium --driver-xcuitest-[argName]=[argValue]
```

For other command line arguments recognized by the Appium server, see
[their Appium docs reference page](https://appium.io/docs/en/latest/reference/cli/server/).

## `webdriveragent-port`

> Example: `--driver-xcuitest-webdriveragent-port=8200`

The local port used for communicating with WebDriverAgent. Equivalent to the
[`appium:wdaRemotePort`](./capabilities.md#webdriveragent) capability, but applies for all sessions.
