---
title: Scripts
---

Appium drivers can include scripts for executing specific actions. The scripts included in the
XCUITest driver can be run as follows:

```
appium driver run xcuitest <script-name>
```

For more information about the `appium driver run` command, refer to [the Appium docs](https://appium.io/docs/en/latest/reference/cli/extensions/#run).

!!! note "Notes"

    * Script arguments should be provided after an additional double dash (`--`), to ensure they
      are passed to the script itself, instead of the `appium driver run` command
    * Option values that begin with a dash (`-`) must be specified in the `--option=value` form,
      e.g., `--id=-123`

## `build-wda`

Builds the WebDriverAgent (WDA) project of the installed XCUITest driver for a simulator device.

### Usage

```
appium driver run xcuitest build-wda
```

#### Optional Arguments

|<div style="width:6em">Argument</div>|Description|Type|Default|
|--|--|--|--|
|`--name`|Name of the simulator device for which WDA should be built. By default, the first available iPhone simulator is used.|string|`iPhone`|
|`--sdk`|iOS/tvOS/watchOS version for which WDA should be built. By default, the latest installed iPhone SDK is used (note that this may be different from the latest installed simulator OS version).|string|Result of `xcrun --sdk iphonesimulator --show-sdk-version`|
|`--help`, `-h`|Return help text and exit|||

### Examples

- Build WebDriverAgentRunner for the first iPhone simulator using the latest installed SDK:

    ```
    appium driver run xcuitest build-wda
    ```

- Build WebDriverAgentRunner for an iPhone 15 simulator with iOS 17.5:

    ```
    appium driver run xcuitest build-wda -- --sdk=17.5 --name="iPhone 15"
    ```

## `cleanup-videos`

Deletes old video recording files created via [`mobile: startXCTestScreenRecording`](./execute-methods.md#mobile-startxctestscreenrecording).
Only supported for real devices running iOS 18+.

While [`mobile: stopXCTestScreenRecording`](./execute-methods.md#mobile-stopxctestscreenrecording)
does support automatic deletion of the recorded video for iOS 18+, this script is complementary and
can be used to delete previously recorded videos, or if automatic deletion failed for any reason.

!!! note

    This script requires a running RemoteXPC tunnel (which can be created using the
    [`tunnel-creation`](#tunnel-creation) script)

### Usage

```
appium driver run xcuitest cleanup-videos -- --udid=<udid>
```

|Argument|Description|Type|
|--|--|--|
|`--udid`|Identifier of the target device|string|

#### Optional Arguments

|Argument|Description|Type|Default|
|--|--|--|--|
|`--dry-run`|List the discovered video recording file UUIDs without deletion|boolean|`false`|

### Examples

- Delete all XCTest recording files for the device with UDID `00000000-1111-2222-3333-444444444444`:

    ```
    appium driver run xcuitest cleanup-videos -- --udid=00000000-1111-2222-3333-444444444444
    ```

- List all XCTest recording file UUIDs for the device with UDID `00000000-1111-2222-3333-444444444444`:

    ```
    appium driver run xcuitest cleanup-videos -- --udid=00000000-1111-2222-3333-444444444444 --dry-run
    ```

## `download-wda`

Downloads a prebuilt WebDriverAgent (WDA) application matching the `appium-webdriveragent`
version installed with the XCUITest driver, for use with real devices or simulators.
The source of the downloaded WDA app depends on the WDA version:

|WDA version|Repository|Release tag|
|--|--|--|
|>= 16.16.0|[appium/appium-ios](https://github.com/appium/appium-ios/releases)|`appium-webdriveragent@<version>`|
|< 16.16.0|[appium/WebDriverAgent](https://github.com/appium/WebDriverAgent/releases)|`v<version>`|


The matching release must include an archive for the requested platform, device kind, and
simulator architecture. By default, the download fails if such an asset does not exist. Set
`--fallback-queue-max-len` to a positive integer to try lower WDA versions when the archive
returns HTTP 404. The script tries up to that many published versions allowed by the driver's
`package.json`, starting with the newest.

In order to run tests with a prebuilt WDA application, refer to the [Run Prebuilt WDA guide](../guides/run-prebuilt-wda.md).

### Usage

```
appium driver run xcuitest download-wda -- --outdir=<outdir> --platform=<platform> --kind=<real|sim> --fallback-queue-max-len=<number>
```

|<div style="width:6em">Argument</div>|Description|Type|Default|
|--|--|--|--|
|`--outdir`|Target directory where the WDA app should be downloaded. The directory must not exist. Relative paths are resolved starting from the XCUITest driver install directory.|string| - |
|`--platform`|Target platform of the WDA app. Supported values are `ios`, `tvos` and `watchos` (case-insensitive)|string| - |
|`--kind`|Kind of the WDA app to download. Supported values are `real` and `sim`. Note that watchOS only supports `sim`, since real watchOS device testing is not supported.|string|`real`|
|`--fallback-queue-max-len`|Maximum number of lower, allowed WDA versions to try if the requested archive returns HTTP 404. Must be a non-negative integer; `0` disables fallback.|integer|`0`|

#### Optional Arguments

|Argument|Description|
|--|--|
|`--help`, `-h`|Return help text and exit|

### Examples

- Download the iOS real device version of the WDA app (`WebDriverAgentRunner-Runner.app`) into the
  `wda` subdirectory of the XCUITest driver's install directory:

    ```
    appium driver run xcuitest download-wda -- --platform=ios --outdir=wda
    ```

- Download the tvOS simulator version of the WDA app (`WebDriverAgentRunner_tvOS-Runner.app`) into
  `/path/to/dir`:

    ```
    appium driver run xcuitest download-wda -- --platform=tvos --outdir=/path/to/dir --kind=sim
    ```

- Download the iOS real device version, trying up to 10 lower allowed WDA versions if the
  installed version's archive returns HTTP 404:

    ```
    appium driver run xcuitest download-wda -- --platform=ios --outdir=wda --fallback-queue-max-len=10
    ```

## `download-wda-sim`

!!! warning "Deprecated"

    Use the `download-wda` script with the `--kind=sim` flag instead

Downloads a prebuilt WebDriverAgent (WDA) application for a simulator using the same
version selection and release locations as [`download-wda`](#download-wda).

In order to run tests with a prebuilt WDA application, refer to the [Run Prebuilt WDA guide](../guides/run-prebuilt-wda.md).

### Usage

```
appium driver run xcuitest download-wda-sim -- --outdir=<outdir> --platform=<platform>
```

|<div style="width:6em">Argument</div>|Description|Type|
|--|--|--|
|`--outdir`|Target directory where the WDA app should be downloaded. The directory must not exist. Relative paths are resolved starting from the XCUITest driver install directory.|string|
|`--platform`|Target platform of the WDA app. Supported values are `ios` and `tvos` (case-insensitive)|string|

#### Optional Arguments

|Argument|Description|
|--|--|
|`--help`, `-h`|Return help text and exit|

### Examples

- Download the iOS version of the WDA app (`WebDriverAgentRunner-Runner.app`) into the `wda`
  subdirectory of the XCUITest driver's install directory:

    ```
    appium driver run xcuitest download-wda-sim -- --platform=ios --outdir=wda
    ```

- Download the tvOS version of the WDA app (`WebDriverAgentRunner_tvOS-Runner.app`) into `/path/to/dir`:

    ```
    appium driver run xcuitest download-wda-sim -- --platform=tvos --outdir=/path/to/dir
    ```

## `image-mounter`

Mounts or unmounts a Developer Disk Image (DDI) on an iOS device to unlock additional development
features. The script provides the `mount` and `unmount` sub-commands, and returns help text when
run with no subcommand.

### Usage (no subcommand)

```
appium driver run xcuitest image-mounter
```

#### Optional Arguments

|Argument|Description|
|--|--|
|`--version`, `-V`|Return the script version and exit|
|`--help`, `-h`|Return help text and exit|

### Usage (`mount` subcommand)

```
appium driver run xcuitest image-mounter mount -- --image=<image> --manifest=<manifest> --trustcache=<trustcache>
```

|Argument|Description|Type|
|--|--|--|
|`--image`, `-i`|Path to the developer disk image `.dmg` file|string|
|`--manifest`, `-m`|Path to the `BuildManifest.plist` file|string|
|`--trustcache`, `-t`|Path to the `.trustcache` file|string|

#### Optional Arguments

|<div style="width:6em">Argument</div>|Description|Type|Default|
|--|--|--|--|
|`--udid`, `-u`|Identifier of the target device to mount the image to. By default, the first connected iOS device is used.|string|UDID of the first connected device|

### Usage (`unmount` subcommand)

```
appium driver run xcuitest image-mounter unmount
```

#### Optional Arguments

|<div style="width:9em">Argument</div>|Description|Type|<div style="width:7em">Default</div>|
|--|--|--|--|
|`--mount-path`, `-p`|Path to unmount|string|`/System/Developer`|
|`--udid`, `-u`|Identifier of the target device to unmount the image from. By default, the first connected iOS device is used.|string|UDID of the first connected device|

### Examples

- Mount a given image on the first connected device:

    ```
    appium driver run xcuitest image-mounter mount -- --image DeveloperDiskImage.dmg --manifest BuildManifest.plist --trustcache DeveloperDiskImage.trustcache
    ```

- Unmount the image at the default mount path of the device with UDID `00000000-1111-2222-3333-444444444444`:

    ```
    appium driver run xcuitest image-mounter unmount -- --udid 00000000-1111-2222-3333-444444444444
    ```

## `list-real-devices`

Lists all connected real devices. By default, devices are discovered using `usbmuxd`, which finds
both wired _and_ wireless devices, with the exception of wireless tvOS devices, which require using
the `--devicectl` flag.

### Usage

```
appium driver run xcuitest list-real-devices
```

#### Optional Arguments

|<div style="width:7em">Argument</div>|Description|Type|Default|
|--|--|--|--|
|`--devicectl`|Whether to use the `devicectl` service instead of `usbmuxd` for device discovery. Primarily used for tvOS devices.|boolean|`false`|
|`--connection`|Filter returned devices by connection type. Supported values are `all`, `wired`, and `wireless`|string|`all`|

### Examples

- List connected devices using `devicectl` (such as tvOS devices):

    ```
    appium driver run xcuitest list-real-devices -- --devicectl
    ```

- List all devices connected over a wired connection:

    ```
    appium driver run xcuitest list-real-devices -- --connection wired
    ```

## `open-wda`

Opens the WebDriverAgent (WDA) project of the installed XCUITest driver in Xcode.

### Usage

```
appium driver run xcuitest open-wda
```

## `pair-appletv`

Pairs wireless Apple TV devices for use in Remote XPC tunneling, which is used by the driver to
communicate with the device. See [the Remote XPC Tunnels](../guides/remotexpc-tunnels-real-devices.md)
and [tvOS automation](../guides/tvos.md) guides for more details.

!!! note

    This script must be run in `sudo` mode (as root), like [`tunnel-creation`](#tunnel-creation).

### Usage

```
sudo appium driver run xcuitest pair-appletv
```

#### Optional Arguments

|<div style="width:12em">Argument</div>|Description|Type|
|--|--|--|
|`--device`, `-d`|Selector of the Apple TV device. Can be the device name (`"Living Room"`), UDID (`AA:BB:CC:DD:EE:FF`), or index (`0`). If not provided, a prompt for device selection is shown.|string or integer|
|`--discovery-timeout-ms`|Apple TV pairing discovery timeout, in milliseconds. Defaults to the `APPLETV_DISCOVERY_TIMEOUT` environment variable value, or `10000` if unset.|integer|
|`--help`, `-h`|Return help text and exit||

### Examples

- Select a device to pair from a list of discovered devices:

    ```
    sudo appium driver run xcuitest pair-appletv
    ```

- Pair the device with the name "Conference Room":

    ```
    sudo appium driver run xcuitest pair-appletv -- --device "Conference Room"
    ```

- Pair with a longer discovery timeout:

    ```
    sudo appium driver run xcuitest pair-appletv -- --discovery-timeout-ms 30000
    ```

## `sign-wda`

Signs or inspects a downloaded WebDriverAgent (WDA) app bundle using the
[`resigner`](https://github.com/appium/resigner) tool. The tool must be available on your `PATH`.

The script supports three modes of operation:

1. Sign the app using provided `.cer` and `.key` files. This will automatically generate a temporary
 `.p12` file with an auto-generated password
2. Sign the app using a provided `.p12` certificate file, along with its password specified in the
  `P12_PASSWORD` environment variable
3. Inspect the app's bundle/signing details without making any modifications

For Mode 1, the `.cer` and `.key` files can be downloaded from the [Apple Developer portal](https://developer.apple.com/account/resources/certificates/list).

In contrast, for Mode 2, the `.p12` certificate file can be extracted from the macOS Keychain. Find your
certificate in _Keychain Access → My Certificates_ (it should be named _Apple Development: ..._),
then right-click → _Export_ -> _Personal Information Exchange (.p12)_. You will be prompted to
enter a password, which you should use as the value for the `P12_PASSWORD` environment variable.

You can also manually generate the `.p12` file from `.cer` and `.key` files, though this approach
still requires you to specify a password:

```bash
# Convert Apple-issued .cer to .pem
openssl x509 -in certificate.cer -inform DER -out certificate.pem

# Combine certificate and private key into a .p12
openssl pkcs12 -export \
  -in certificate.pem \
  -inkey private.key \
  -out sign.p12 \
  -passout pass:mypassword
```

### Usage (Mode 1 - `.cer` and `.key` files)

```
appium driver run xcuitest sign-wda -- --wda-path=<path> --p12-cert=<path> --p12-key=<path>
```

#### Required Arguments

|Argument|Description|Type|
|--|--|--|
|`--p12-cert`|Path to the `.cer` certificate file from Apple Developer portal|string|
|`--p12-key`|Path to the `.key` private key file from Apple Developer portal|string|
|`--wda-path`|Path to the `WebDriverAgentRunner-Runner.app` bundle to sign|string|

#### Optional Arguments

|<div style="width:8em">Argument</div>|Description|Type|
|--|--|--|
|`--profile-dir`|Directory containing provisioning profiles (`.mobileprovision` files). Default is auto-discovered from default locations `~/Library/Developer/Xcode/UserData/Provisioning Profiles` and `~/Library/MobileDevice/Provisioning Profiles`.|string|
|`--bundle-id`|Remap the default WebDriverAgent bundle IDs with the specified bundle ID. It is useful when your provisioning profile is tied to a specific bundle ID.|string|

### Usage (Mode 2 - `.p12` file)

```
P12_PASSWORD=<password> appium driver run xcuitest sign-wda -- --wda-path=<path> --p12-file=<path>
```

#### Environment Variables

|Variable|Description|
|--|--|
|`P12_PASSWORD`|Password for the `.p12` signing certificate file|

#### Required Arguments

|<Argument|Description|Type|
|--|--|--|
|`--p12-file`|Path to the `.p12` signing certificate file|string|
|`--wda-path`|Path to the `WebDriverAgentRunner-Runner.app` bundle to sign|string|

#### Optional Arguments

|<div style="width:8em">Argument</div>|Description|Type|
|--|--|--|
|`--profile-dir`|Directory containing provisioning profiles (`.mobileprovision` files). Default is auto-discovered from default locations `~/Library/Developer/Xcode/UserData/Provisioning Profiles` and `~/Library/MobileDevice/Provisioning Profiles`.|string|
|`--bundle-id`|Remap the default WebDriverAgent bundle IDs with the specified bundle ID. It is useful when your provisioning profile is tied to a specific bundle ID.|string|

### Usage (Mode 3 - inspect)

```
appium driver run xcuitest sign-wda -- --wda-path=<path> --inspect
```

#### Required Arguments

|Argument|Description|Type|
|--|--|--|
|`--inspect`|Instruct the `resigner` tool to run `--inspect` only|boolean|
|`--wda-path`|Path to the `WebDriverAgentRunner-Runner.app` bundle to sign|string|

#### Optional Arguments

|<div style="width:8em">Argument</div>|Description|Type|
|--|--|--|
|`--profile-dir`|Directory containing provisioning profiles (`.mobileprovision` files). Default is auto-discovered from default locations `~/Library/Developer/Xcode/UserData/Provisioning Profiles` and `~/Library/MobileDevice/Provisioning Profiles`.|string|

### Examples

- Sign WDA with `.cer` and `.key` files:

    ```
    appium driver run xcuitest sign-wda -- \
      --wda-path=./wda/WebDriverAgentRunner-Runner.app \
      --p12-cert=~/certificate.cer \
      --p12-key=~/private.key
    ```

- Sign WDA with `.cer` and `.key` files and remap bundle ID:

    ```
    appium driver run xcuitest sign-wda -- \
      --wda-path=./wda/WebDriverAgentRunner-Runner.app \
      --p12-cert=~/certificate.cer \
      --p12-key=~/private.key \
      --bundle-id=com.example.wda
    ```

- Sign WDA with specified provisioning profile directory (cert+key approach):

    ```
    appium driver run xcuitest sign-wda -- \
      --wda-path=./wda/WebDriverAgentRunner-Runner.app \
      --p12-cert=~/certificate.cer \
      --p12-key=~/private.key \
      --profile-dir=/path/to/provisioning/profiles
    ```

- Sign WDA with `.p12` certificate file (requires `P12_PASSWORD`):

    ```
    P12_PASSWORD=mypassword appium driver run xcuitest sign-wda -- \
      --wda-path=./wda/WebDriverAgentRunner-Runner.app \
      --p12-file=~/sign.p12 \
      --bundle-id=com.example.wda
    ```

- Inspect a WDA app without signing:

    ```
    appium driver run xcuitest sign-wda -- \
        --wda-path=./wda/WebDriverAgentRunner-Runner.app \
        --inspect
    ```

## `tunnel-creation`

Creates tunnels for communication with real iOS/tvOS 18+ devices. Apple TV devices must first be
paired using the [`pair-appletv`](#pair-appletv) script.

!!! note

    This script must be run in `sudo` mode. This is because tunnel creation relies on TUN/TAP
    interfaces (via [`appium-ios-tuntap`](https://github.com/appium/appium-ios/tree/main/packages/tuntap)),
    and macOS does not allow adding/removing TUN interfaces for non-root users. Xcode/devicectl do
    not require such privileges, because they interact with trusted system services.

### Usage

```
sudo appium driver run xcuitest tunnel-creation
```

#### Optional Arguments

|<div style="width:12em">Argument</div>|Description|Type|Default|
|--|--|--|--|
|`--appletv-device-id`|Identifier of a paired Apple TV device (returned by [`pair-appletv`](#pair-appletv)) to create the tunnel for. Repeat this argument to target multiple paired Apple TV devices. If omitted, the script creates one tunnel per discovered paired Apple TV device. If this is provided without `--udid`, setup of non-Apple TV devices is skipped.|string (repeatable)||
|`--appletv-discovery-timeout-ms`|Apple TV wireless discovery timeout, in milliseconds. Applies to initial discovery and Apple TV tunnel creation/reconnection.|integer|10000|
|`--disconnect-retry-max-attempts`|Maximum number of tunnel recreation attempts after an unexpected disconnect. Set to `0` for unlimited retries. If omitted, retries are disabled and the tunnel is removed from registry.|integer||
|`--disconnect-retry-strategy`|Delay strategy between tunnel recreation attempts. Supported values are `fixed` (same delay every attempt) or `exponential` (delay grows on each attempt, up to a cap).|string|`fixed`|
|`--disconnect-retry-interval-ms`|Delay between tunnel recreation attempts in milliseconds. With `--disconnect-retry-strategy exponential`, this is the initial delay, before it starts growing.|integer|1000|
|`--disconnect-retry-backoff-multiplier`|Factor the delay grows by on each attempt when `--disconnect-retry-strategy` is `exponential`. Must be greater than `1`.|number|2|
|`--disconnect-retry-backoff-max-interval-ms`|Upper bound on the delay between tunnel recreation attempts when `--disconnect-retry-strategy` is `exponential`.|integer|30000|
|`--disconnect-retry-backoff-jitter`|Fraction of the delay to randomize away on each attempt when `--disconnect-retry-strategy` is `exponential`, between `0` (no jitter) and `1` (full jitter). Spreads out devices that dropped together instead of having them retry in lockstep.|number|0.5|
|`--tunnel-registry-port`|Port of the tunnel registry server, hosted at `http://localhost:<port>/remotexpc/tunnels`|integer|42314|
|`--udid`|Identifier of a specific non-Apple TV device to create the tunnel for. Repeat this argument to target multiple specific devices. By default, the tunnel is created for all connected devices. If this is provided without `--appletv-device-id`, Apple TV discovery/setup is skipped.|string (repeatable)||

### Examples

- Create a tunnel for all connected devices:

    ```
    sudo appium driver run xcuitest tunnel-creation
    ```

- Create a tunnel for all connected devices using a custom registry port:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --tunnel-registry-port 43000
    ```

- Create a tunnel for a device with the UDID `00000000-1111-2222-3333-444444444444`:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --udid 00000000-1111-2222-3333-444444444444
    ```

- Create tunnels for multiple usbmux and AppleTV devices:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --udid 00000000-1111-2222-3333-444444444444 --udid 55555555-6666-7777-8888-999999999999 --appletv-device-id 00000000-5555-9999-7777-444444444444 --appletv-device-id 00000000-2222-9999-1111-444444444444
    ```

- Recreate tunnel up to 10 times on disconnect with 2s interval:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --disconnect-retry-max-attempts 10 --disconnect-retry-interval-ms 2000
    ```

- Recreate tunnel on disconnect indefinitely, starting at 1s and backing off exponentially up to 30s:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --disconnect-retry-max-attempts 0 --disconnect-retry-strategy exponential --disconnect-retry-backoff-max-interval-ms 30000
    ```

- Same as above, but with full jitter (delay is uniformly random between 0 and the computed value) instead of the default:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --disconnect-retry-max-attempts 0 --disconnect-retry-strategy exponential --disconnect-retry-backoff-max-interval-ms 30000 --disconnect-retry-backoff-jitter 1
    ```

- Create Apple TV tunnels with a longer wireless discovery timeout:

    ```
    sudo appium driver run xcuitest tunnel-creation -- --appletv-discovery-timeout-ms 30000
    ```
