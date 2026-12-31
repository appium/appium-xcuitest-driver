---
title: Endpoints
---

The XCUITest driver comes with a set of many available endpoints, which are primarily inherited
from the Appium base driver, and can be found in [their Appium docs reference pages](https://appium.io/docs/en/latest/reference/api/).
Refer to the documentation of your Appium client for how to call specific endpoints.

The driver also defines several additional endpoints listed below. Please note that most of the
driver-specific functionality is available using [Execute Methods](./execute-methods.md) instead.

## JSON Wire Protocol

### getWindowSize

```
GET /session/:sessionId/window/:windowhandle/size
```

> JSONWP documentation: [/session/:sessionId/window/:windowhandle/size](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidwindowwindowhandlesize)

!!! warning "Deprecated"

    Please use the standard [Get Window Rect](https://appium.io/docs/en/latest/reference/api/webdriver/#getwindowrect)
    endpoint instead

Retrieves the size of the current window. Calls the standard [Get Window Rect](https://appium.io/docs/en/latest/reference/api/webdriver/#getwindowrect)
endpoint under the hood. The `:windowhandle` property is ignored. 

#### Response

`Record<string, number>` - object containing the `width` and `height` properties of the current
window

### keys

```
POST /session/:sessionId/keys
```

> JSONWP documentation: [/session/:sessionId/keys](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidkeys)

!!! warning "Deprecated"

    Please use the `keyUp` and `keyDown` W3C Actions instead

Sends a sequence of key strokes to the active element.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`value`|`string`|Keys to be sent|

#### Response

`null`

### getLocation

```
GET /session/:sessionId/element/:elementId/location
```

> JSONWP documentation: [/session/:sessionId/element/:elementId/location](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidelementidlocation)

!!! warning "Deprecated"

    Please use the standard [Get Element Rect](https://appium.io/docs/en/latest/reference/api/webdriver/#getelementrect)
    endpoint instead

Returns the element's location on the page.

#### Response

`Record<string, number>` - object containing the `x` and `y` values of the element's top-left
coordinates

### getLocationInView

```
GET /session/:sessionId/element/:elementId/location_in_view
```

> JSONWP documentation: [/session/:sessionId/element/:elementId/location_in_view](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidelementidlocation_in_view)

!!! warning "Deprecated"

    Please use the standard [Get Element Rect](https://appium.io/docs/en/latest/reference/api/webdriver/#getelementrect)
    endpoint instead

Returns the element's location on the page. Calls [getLocation](#getlocation) under the hood.

#### Response

`Record<string, number>` - object containing the `x` and `y` values of the element's top-left
coordinates

### submit

```
POST /session/:sessionId/element/:elementId/submit
```

> JSONWP documentation: [/session/:sessionId/element/:elementId/submit](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidelementidsubmit)

!!! warning "Deprecated"

    Please click the submit button directly

Submits the form that the specified element belongs to.

Only supported in a webview context.

#### Response

`null`

### getSize

```
GET /session/:sessionId/element/:elementId/size
```

> JSONWP documentation: [/session/:sessionId/element/:elementId/size](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidelementidsize)

!!! warning "Deprecated"

    Please use the standard [Get Element Rect](https://appium.io/docs/en/latest/reference/api/webdriver/#getelementrect)
    endpoint instead

Returns the element's size. Native context size is reported in points, while web context size is
reported in CSS pixels.

#### Response

`Record<string, number>` - object containing the `width` and `height` properties of the element

### getGeoLocation

```
GET /session/:sessionId/location
```

> JSONWP documentation: [/session/:sessionId/location](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidlocation)

!!! warning "Deprecated"

    Please use the [`mobile: getSimulatedLocation`](./execute-methods.md#mobile-getsimulatedlocation)
    execute method to retrieve a previously simulated location

Returns the current location of the device under test.

Location Services for WebDriverAgent must be set to 'Always' to get the location data correctly.
The returned values could be zero even if the Location Services are set to 'Always', because the
device may need some time to update the location data.

For iOS 17+ simulators and real devices, this method will return the result of
[`mobile: getSimulatedLocation`](./execute-methods.md#mobile-getsimulatedlocation) if the location
was previously set by [`mobile: setSimulatedLocation`](./execute-methods.md#mobile-setsimulatedlocation).

An error is thrown if the platform under test is not supported.

#### Response

`Record<string, float>` - object with the `latitude`, `longitude` and `altitude` float values

### setGeoLocation

```
POST /session/:sessionId/location
```

> JSONWP documentation: [/session/:sessionId/location](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidlocation)

!!! warning "Deprecated"

    Please use the [`mobile: setSimulatedLocation`](./execute-methods.md#mobile-setsimulatedlocation)
    execute method instead

Sets the current location of the device under test.

For real devices, only iOS 17+ is supported, and the request is forwarded to the
[`mobile: setSimulatedLocation`](./execute-methods.md#mobile-setsimulatedlocation) execute method.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`location`|`Record<string, float>`|New device latitude, longitude and optional altitude|

The `location` parameter is an object with the following properties:

|Name|Type|Description|
|--|--|--|
|`altitude`|`float`|Altitude of the device location. Only applied on simulators and ignored on real devices|
|`latitude`|`float`|Latitude of the device location|
|`longitude`|`float`|Longitude of the device location|

#### Response

`Record<string, float>` - object with the `latitude`, `longitude` and `altitude` float values

### getLog

```
POST /session/:sessionId/log
```

> JSONWP documentation: [/session/:sessionId/log](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidlog)

Retrieves the logs for a given log type. Supported log types can be retrieved using the
[getLogTypes](#getlogtypes) endpoint.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`type`|`string`|Log type to retrieve the logs for|

#### Response

`GetLogEntry[]` - an array of log entries.

Typically a log entry is an object with the following properties:

|Name|Description|Type|
|--|--|--|
|`level`|Level at which the message was logged|string|
|`message`|Contents of the actual log message|string|
|`timestamp`|Message timestamp (in milliseconds) in Unix format|number|

### getLogTypes

```
GET /session/:sessionId/log/types
```

> JSONWP documentation: [/session/:sessionId/log/types](https://www.selenium.dev/documentation/legacy/json_wire_protocol/#sessionsessionidlogtypes)

Retrieves the available log types that can be used to call the [getLog](#getlog) endpoint.

#### Response

`string[]` - an array of log types

## Appium Protocol

### startRecordingScreen

```
POST /session/:sessionId/appium/start_recording_screen
```

Starts recording the device screen using `ffmpeg`. The recording can be stopped either using the
[stopRecordingScreen](#stoprecordingscreen) endpoint, or by stopping the session itself.

Screen activity is recorded to an MPEG-4 file. Note that audio is not recorded with the video file.
If the screen recording has already been started, this command will force stop it and start a new
recording. The previously recorded video file will also be deleted.

An error is thrown if the recording fails to start.

!!! info

    This command requires the `ffmpeg` utility to be installed (`brew install ffmpeg`)

#### Parameters

| Name | Type | Description |
| --- | --- | --- |
| `options?` | `Record<string, any>` | Options for starting the screen recording (see below) |

The following keys are supported:

|<div style="width:12em">Name</div>|Type|Description|
|--|--|--|
|`videoType?`|`string`|The video codec to use. Passed to `ffmpeg` as the `-vcodec` flag. Set to `mjpeg` by default.|
|`timeLimit?`|`integer`|The time limit of the recording, in seconds. The recording is automatically stopped once this limit is reached. Passed to `ffmpeg` as the `-reconnect_delay_max` flag. Must be in range `[1..4200]`. Set to `180` by default.|
|`videoQuality?`|`string` or `integer`|The recording quality. Overrides the [`mjpegServerScreenshotQuality`](./settings.md#mjpegserverscreenshotquality) setting. Must be either an integer in range `[1..100]`, or one of the following preset strings: `low` (`10`), `medium` (`25`), `high` (`75`), `photo` (`100`). Set to `medium` by default.|
|`videoFps?`|`integer`|The framerate of the recording. Passed to `ffmpeg` as the `-r` flag. Overrides the [`mjpegServerFramerate`](./settings.md#mjpegserverframerate) setting. Must be in the range `[1..60]`. Set to `10` by default.|
|`videoFilters?`|`string`|Video filters to use. Passed to `ffmpeg` as the `-vf` flag. Only a subset of `ffmpeg` filters are supported - see [`mobile: startScreenRecording`](./execute-methods.md#mobile-startscreenrecording). By default, a single frame is recorded and its canvas is used to scale and pad the video.|
|`videoScale?`|`string`|Video scale to use. Passed to `ffmpeg` as the `scale=` parameter of the `-vf` flag. Ignored if `videoFilters` is specified. Only a subset of `ffmpeg` filters are supported - see [`mobile: startScreenRecording`](./execute-methods.md#mobile-startscreenrecording). By default, a single frame is recorded and its canvas is used as the video scale.|
|`forceRestart?`|`boolean`|Whether to skip returning the results of any currently running screenrecording process, and start a new one right away. Unset by default.|
|`pixelFormat?`|`string`|Pixel format to use. Passed to `ffmpeg` as the `-pix_fmt` flag. Unset by default.|
|`hardwareAcceleration?`|`string`|Hardware acceleration preset to apply. Supported values are `videoToolbox`, `cuda`, `amf_dx11`, `qsv`, and `vaapi`. Sets values for the `-hwaccel` and `-hwaccel_output_format` flags of `ffmpeg`, and overrides the value of `videoType` and the scale parameter name of `videoScale`. Unset by default.|

If `forceRestart` is `false` or unset (the default value), all the keys supported by the
[stopRecordingScreen](#stoprecordingscreen) endpoint can also be used, in order to handle the
upload of the result from the currently running screenrecord process.

#### Response

`string` - the Base64-encoded string of a previous screen recording, if one existed and
`forceRestart` and `remotePath` were not set, otherwise an empty string

### stopRecordingScreen

```
POST /session/:sessionId/appium/stop_recording_screen
```

Stops the active screen recording process started by [startRecordingScreen](#startrecordingscreen),
either returning its payload or uploading it to a remote location.

If no screen recording process is running, the command will attempt to retrieve the most recently
recorded file. If no previously recorded file is found, the method will return an empty string.

An error is thrown if the name of the media file could not be retrieved, or the file content cannot
be uploaded to the remote location.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`options?`|`Record<string, any>`|Options for stopping the screen recording (see below)|

The following keys are supported:

|<div style="width:8em">Name</div>|<div style="width:8em">Type</div>|Description|
|--|--|--|
|`remotePath?`|`string`|Path to a remote location where the resulting video file should be uploaded. Supported path protocols are HTTP and HTTPS.|
|`user?`|`string`|Username used for authentication to `remotePath`|
|`pass?`|`string`|Password used for authentication to `remotePath`|
|`method?`|`string`|Name of the HTTP(S) multipart upload method. Set to `PUT` by default.|
|`headers?`|`Record<string, any>`|Additional headers to use for the HTTP(S) multipart upload|
|`fileFieldName?`|`string`|Name of the form field for storing the file content blob for HTTP(S) uploads. Set to `file` by default.|
|`formFields?`|`Record<string, any>` or `Array<[string, any]>`|Additional form fields to use for the HTTP(S) multipart upload|

#### Response

`string` - the Base64-encoded string of the screen recording, or an empty string if `remotePath` is
set

### queryAppState

```
POST /session/:sessionId/appium/device/app_state
```

!!! warning "Deprecated"

    Please use the [`mobile: queryAppState`](./execute-methods.md#mobile-queryappstate) execute
    method instead

Retrieves the state of the specified app. Calls [`mobile: queryAppState`](./execute-methods.md#mobile-queryappstate)
under the hood.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`bundleId` or `appId`|`string`|Bundle identifier of the app|

#### Response

`integer` - a number indicating the app state:

|Number|Description|
|--|--|
|`0`|Not installed|
|`1`|Not running|
|`2`|Running in background suspended|
|`3`|Running in background|
|`4`|Running in foreground|

### background

```
POST /session/:sessionId/appium/app/background
```

!!! warning "Deprecated"

    Please use the [`mobile: backgroundApp`](./execute-methods.md#mobile-backgroundapp) execute
    method instead

Moves the active app to the background by simulating a press of the Home button, and optionally
restores it into the foreground after a specified duration.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`seconds`|`float` or `string` or `object`|Number of seconds after which to restore the app to foreground. If provided as an object, it must contain the `timeout` property in milliseconds (not seconds). If set to a negative value, automatic restoration is skipped.|

#### Response

`null`

### getStrings

```
POST /session/:sessionId/appium/app/strings
```

!!! warning "Deprecated"

    Please use the [`mobile: getAppStrings`](./execute-methods.md#mobile-getappstrings) execute
    method instead

Retrieves string resources for the specified app language from the application specified using the
[`appium:app`](./capabilities.md#app) capability. An error is thrown if `appium:app` is missing,
strings cannot be fetched, or no strings exist for the specified language.

#### Parameters

|<div style="width:7em">Name</div>|Type|Description|
|--|--|--|
|`language?`|`string`|Language whose strings should be retrieved. Set to `en` by default.|
|`stringFile?`|`string`|File in the language's `.lproj` directory inside the application bundle, from which the strings should be retrieved. If not specified, all `.strings` and `.stringsdict` files in the `.lproj` directory are used.|

#### Response

`Record<string, string>` - mapping of resource identifiers to localized strings

### getClipboard

```
POST /session/:sessionId/appium/device/get_clipboard
```

!!! warning "Deprecated"

    Please use the [`mobile: getClipboard`](./execute-methods.md#mobile-getclipboard) execute
    method instead

Retrieves the content of the primary clipboard on the device under test. Refer to the
[Get/Set Clipboard](../guides/clipboard.md) guide for more details.

#### Parameters

| <div style="width:7em">Name</div> | Type | Description |
| --- | --- | --- |
| `contentType?` | `string` | The type to retrieve the content as. Supported values are `plaintext`, `image`, and `url`. Set to `plaintext` by default. |

#### Response

`string` - the clipboard content as a Base64 string. An empty string is returned if the clipboard
contains no data.

### setClipboard

```
POST /session/:sessionId/appium/device/set_clipboard
```

!!! warning "Deprecated"

    Please use the [`mobile: setClipboard`](./execute-methods.md#mobile-setclipboard) execute
    method instead

Sets the primary clipboard's content on the device under test. Refer to the
[Get/Set Clipboard](../guides/clipboard.md) guide for more details.

#### Parameters

| <div style="width:7em">Name</div> | Type | Description |
| --- | --- | --- |
| `content` | `string` | Base64-encoded payload to place in the clipboard |
| `contentType?` | `string` | The type to set the content as. Supported values are `plaintext`, `image`, and `url`. Set to `plaintext` by default. |

#### Response

`null`

### lock

```
POST /session/:sessionId/appium/device/lock
```

!!! warning "Deprecated"

    Please use the [`mobile: lock`](./execute-methods.md#mobile-lock) execute method instead

Locks the device and optionally unlocks it after a specified duration. Only simple (e.g. without a
password) locks are supported.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`seconds?`|`float`|Number of seconds after which to unlock the device. If omitted or set to `0`, automatic unlock is skipped. Unset by default.|

#### Response

`null`

### unlock

```
POST /session/:sessionId/appium/device/unlock
```

!!! warning "Deprecated"

    Please use the [`mobile: unlock`](./execute-methods.md#mobile-unlock) execute method instead

Unlocks the device if it is locked. Only simple (e.g. without a password) locks are supported.

#### Response

`null`

### isLocked

```
POST /session/:sessionId/appium/device/is_locked
```

!!! warning "Deprecated"

    Please use the [`mobile: isLocked`](./execute-methods.md#mobile-islocked) execute method
    instead

Determines whether the device is locked.

#### Response

`boolean` - `true` if the device is locked, otherwise `false`

### mobileShake

```
POST /session/:sessionId/appium/device/shake
```

!!! warning "Deprecated"

    Please use the [`mobile: shake`](./execute-methods.md#mobile-shake) execute method instead

Shakes the device. Only supported on simulators.

#### Response

`null`

### setValueImmediate

```
POST /session/:sessionId/appium/element/:elementId/value
```

!!! warning "Deprecated"

    Please use the standard [Element Send Keys](https://appium.io/docs/en/latest/reference/api/webdriver/#setvalue)
    endpoint instead

Sets the value of an element. Calls the standard [Element Send Keys](https://appium.io/docs/en/latest/reference/api/webdriver/#setvalue)
endpoint under the hood.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`text`|`string`|Text to send to an element|

#### Response

`null`

### toggleEnrollTouchId

```
POST /session/:sessionId/appium/simulator/toggle_touch_id_enrollment
```

!!! warning "Deprecated"

    Please use the [`mobile: enrollBiometric`](./execute-methods.md#mobile-enrollbiometric) execute
    method instead

Toggles Touch ID enrolment on the device under test. Only supported on simulators.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`enabled?`|`boolean`|Whether to enable or disable Touch ID. Set to `true` by default.|

#### Response

`null`


### touchId

```
POST /session/:sessionId/appium/simulator/touch_id
```

!!! warning "Deprecated"

    Please use the [`mobile: sendBiometricMatch`](./execute-methods.md#mobile-sendbiometricmatch)
    execute method instead

Triggers a successful or unsuccessful Touch ID input.

#### Parameters

|Name|Type|Description|
|--|--|--|
|`match`|`boolean`|Whether the input should be successful (`true`) or unsuccessful (`false`)|

#### Response

`null`
