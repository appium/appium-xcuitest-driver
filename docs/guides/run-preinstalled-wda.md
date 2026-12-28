---
title: Run Preinstalled WDA
---

The XCUITest driver can be configured to launch an already-installed `WebDriverAgentRunner-Runner`
application (WDA) on a real device and a simulator. This allows you to start a session without the `xcodebuild`
command execution, improving the session startup performance.

!!! warning "iOS/tvOS 17 / watchOS 10 or later required (WebDriverAgent v13+)"

    As of WebDriverAgent v13 (XCUITest driver v11.5.0), this approach is only supported starting
    from iOS/tvOS 17 and watchOS 10. For older OS versions, use the default `xcodebuild` flow, or
    provide `appium:webDriverAgentUrl` if you already have a running WDA server.

## Capabilities

- Required
    - [`appium:usePreinstalledWDA`](../reference/capabilities.md#webdriveragent)
- Optional
    - [`appium:updatedWDABundleId`](../reference/capabilities.md#webdriveragent)
    - [`appium:updatedWDABundleIdSuffix`](../reference/capabilities.md#webdriveragent)
    - [`appium:prebuiltWDAPath`](../reference/capabilities.md#webdriveragent)

## Install WebDriverAgent

### Using Xcode

Running a test for the WDA package in Xcode is the easiest way to prepare the device environment:

1. Open WebDriverAgent project in Xcode via `appium driver run xcuitest open-wda`
2. Select the _WebDriverAgentRunner_ scheme
3. Select the scheme as _Product -> Scheme -> WebDriverAgentRunner_ (or _WebDriverAgentRunner\_tvOS_ for tvOS)
4. Select your device in _Product -> Destination_
5. Select _Product -> Test_ to build and install the WDA app

If using a real device, you may need to change your bundle ID. Please check the
[Full Manual Provisioning Profile setup](../getting-started/provisioning-profile/full-manual-config.md) for details.

### Using 3rd Party Tools

Some 3rd party tools such as [pymobiledevice3](https://github.com/doronz88/pymobiledevice3),
[ios-deploy](https://github.com/ios-control/ios-deploy), [go-ios](https://github.com/danielpaulus/go-ios) and
[tidevice](https://github.com/alibaba/taobao-iphone-device) can install the WebDriverAgent package.

Some tools let you set an arbitrary bundle identifier (`CFBundleIdentifier` for the `Info.plist`) and sign it with the bundle identifier.
It may not have `.xctrunner` as the bundle identifier.
XCUITest driver automatically adds the `.xctrunner` suffix to the provided bundle identifier unless a different suffix is specified by the `appium:updatedWDABundleIdSuffix` capability.
If the value is an empty string, then no suffix will be added to the provided bundle identifier.

The WDA app package (`WebDriverAgentRunner-Runner.app`) can be generated in the _derivedDataPath_
directory, as explained in [Manual Configuration for a Generic Device](../getting-started/provisioning-profile/generic-device-config.md).
The app can then be installed without `xcodebuild` using the 3rd party tools.

### Additional requirement for real devices on iOS/tvOS 17+

Preinstalled WDA on real devices is started over a RemoteXPC tunnel via CoreDevice's process control
service, falling back to `xcrun devicectl device process launch` when RemoteXPC itself is unavailable.
On iOS/tvOS 27+, this `devicectl` launch fallback is disabled: on that stack, the XCTest runner
launched via `devicectl` never enters the background and never starts its HTTP server (see
[appium/appium#22636](https://github.com/appium/appium/issues/22636)), so a missing/broken RemoteXPC
tunnel now fails fast there with an actionable error instead of hanging for the WDA launch timeout.
On iOS/tvOS 17-26, the `devicectl` fallback still applies as before.

| Configuration | iOS/tvOS 18 / 26 | iOS/tvOS 27 |
|---|---|---|
| `usePreinstalledWDA: true`, RemoteXPC available | Uses RemoteXPC to launch WDA in the background. | Uses the same RemoteXPC launch path. |
| `usePreinstalledWDA: true`, RemoteXPC unavailable | Falls back to `devicectl`. With the Xcode 27 DDI/XCTest stack, this can leave the runner in the foreground and prevent the WDA HTTP server from starting. | Fails immediately. |
| `usePrebuiltWDA: true`, `usePreinstalledWDA` omitted/`false` | Uses `xcodebuild test-without-building`. RemoteXPC is not required for this WDA launch path. | Uses the same `xcodebuild` launch path. |
| Both capabilities enabled | Uses the preinstalled path described above. | Uses the preinstalled path described above. |

The runner app should not include embedded `Frameworks/XC**` copies (use the device's local XCTest frameworks instead).

For example, after building the WebDriverAgent with Xcode with proper sign, it generates `/Users/<user>/Library/Developer/Xcode/DerivedData/WebDriverAgent-ezumztihszjoxgacuhatrhxoklbh/Build/Products/Debug-appletvos/WebDriverAgentRunner-Runner.app`.
Then you can remove `Frameworks/XC**` in `WebDriverAgentRunner-Runner.app` like `rm -rf WebDriverAgentRunner-Runner.app/Frameworks/XC**`.

Configuring `appium:prebuiltWDAPath` to the `/Users/<user>/Library/Developer/Xcode/DerivedData/WebDriverAgent-ezumztihszjoxgacuhatrhxoklbh/Build/Products/Debug-appletvos/WebDriverAgentRunner-Runner.app` would install the `WebDriverAgentRunner-Runner.app`, which has no `Frameworks/XC**` to the target device and launch it as part of `appium:usePreinstalledWDA` functionality.

!!! note

    A `WebDriverAgentRunner-Runner.app` installed directly onto a real device by a prior `xcodebuild` session
    still contains the bundled `Frameworks/XC**` files, so reusing that on-device bundle with
    `appium:usePreinstalledWDA: true` can cause the runner process to exit before starting its HTTP server.

    You can also remove other frameworks such as  `Frameworks/Testing.framework` to reduce the package size
    because WebDriverAgent doesn't need them. Then, the total size of the WebDriverAgent runner app can be 3MB or less.
    `Testing.framework` is almost 6MB and `libXCTestSwiftSupport.dylib` is 2.6MB with Xcode 16 build.
    Please check the matching [prebuilt WDA release](./run-prebuilt-wda.md#download-prebuilt-wda-and-run-them-with-appiumprebuiltwdapath-and-appiumusepreinstalledwda)
    to see what frameworks are needed.

## Launch the Session

After installing the `WebDriverAgentRunner-Runner` application, you can start the Appium server
and launch an XCUITest driver session with the specified capabilities:

```
appium
```

```ruby
# Ruby
capabilities: {
  "platformName": "ios",
  "appium:automationName": "xcuitest",
  "appium:udid": "<udid>",
  "appium:usePreinstalledWDA": true,
  "appium:updatedWDABundleId": "com.appium.WebDriverAgentRunner"
}
@core = Appium::Core.for capabilities: capabilities
driver = @core.start_driver
# do something
driver.quit
```

If the `<udid>` device has a WebDriverAgent package with `com.appium.WebDriverAgentRunner.xctrunner`
bundle ID, the session will launch the WebDriverAgent process without `xcodebuild`.

!!! note

    Please ensure that the WDA application is launchable before starting an XCUITest driver session.
    For example, check whether the provisioning profile is trusted.


!!! note

    Please make sure the device under test has the developer disk image mounted.
    This is necessary to start an XCTest session and load the required XCTest libraries from the device.
    For example, starting Xcode after connecting the device to the host machine will mount the developer disk image automatically.
    Using third-party tools can also help to mount the developer disk image service.
    Please check the documentation for each tool to understand how to mount the developer disk image.


```ruby
# Ruby
capabilities: {
  "platformName": "ios",
  "appium:automationName": "xcuitest",
  "appium:udid": "<udid>",
  "appium:usePreinstalledWDA": true,
  "appium:updatedWDABundleId": "io.appium.wda"
  "appium:updatedWDABundleIdSuffix": ""
}
@core = Appium::Core.for capabilities: capabilities
driver = @core.start_driver
# do something
driver.quit
```

If the `<udid>` device has a WebDriverAgent package with `io.appium.wda` bundle ID (it does not have `.xctrunner`),
the session will launch the WebDriverAgent process without `xcodebuild`.

## Set `appium:prebuiltWDAPath`

When you supply `appium:prebuiltWDAPath`, the driver launches the specified WDA for each session.
On a Simulator, it skips reinstallation if it can verify that the installed bundle matches the supplied
bundle, including nested plug-ins and file permissions. Runner versions alone can match across different builds.
Skipping reinstallation preserves the runner's data container. Set `appium:useNewWDA` to `true` to force
reinstallation. Requesting a full reset also forces installation.

On real devices the driver installs the supplied bundle for each session. Sign the bundle for the target device.

Usually you can find the WDA application bundle at the below location if you use Xcode to build it.

```
~/Library/Developer/Xcode/DerivedData/WebDriverAgent-<random string>/Build/Products/Debug-iphoneos/WebDriverAgentRunner-Runner.app
```

You can then set your Appium capabilities as follows:

```ruby
# Ruby
capabilities: {
  "platformName": "ios",
  "appium:automationName": "xcuitest",
  "appium:udid": "<udid>",
  "appium:usePreinstalledWDA": true,
  "appium:prebuiltWDAPath": "/path/to/Library/Developer/Xcode/DerivedData/WebDriverAgent-<random string>/Build/Products/Debug-iphoneos/WebDriverAgentRunner-Runner.app"
}
@core = Appium::Core.for capabilities: capabilities
driver = @core.start_driver
# do something
driver.quit
```

!!! note

    As of iOS 17, the testmanagerd service name has changed from `com.apple.testmanagerd` to
    `com.apple.dt.testmanagerd.runner`. It causes an unexpected WDA process crash with embedded
    XCTest frameworks while running a single WebDriverAgent package on various OS environments
    without `xcodebuild`.

    Since WDA v5.10.0, the module can refer to the device's local XCTest frameworks. It lets the
    Appium/WebDriverAgent package use proper dependencies for the device with a single prebuilt
    WebDriverAgent package. To set this up, you should remove the package internal frameworks from
    `WebDriverAgentRunner-Runner.app` with `rm -rf WebDriverAgentRunner-Runner.app/Frameworks/XC*.framework`.
    The WDA package itself is available from <https://github.com/appium/appium-ios/tree/main/packages/webdriveragent>.
