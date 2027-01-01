---
title: Settings
---

The XCUITest driver exposes various settings through Appium's [Settings API](https://appium.io/docs/en/latest/guides/settings/).

## `acceptAlertButtonSelector`

| Type | Default |
| -- | -- |
| `string` | Not specified |

Custom selector for an alert button. This can be used to handle accept buttons with arbitrary text
when using the [standard Accept Alert endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#postacceptalert).

The selector should be a valid [class chain](../guides/ios-class-chain.md)
expression, where the search root is the alert element itself, for example, ```**/XCUIElementTypeButton[`label CONTAINS[c] 'accept'`]```.
If the provided selector is wrong or does not match any element, the default button location
algorithm is used.

## `accessibilityDeadline`

| Type | Default |
| -- | -- |
| `float` | `0` |

The maximum time in seconds to wait for the frontmost application to confirm its main run loop is
responsive before an accessibility snapshot request (element attribute lookups, active app
detection, etc). XCTest has no bounded timeout of its own for this, so an application whose main
thread stops responding (e.g. it deadlocks, or is kept constantly busy by video/animation
playback) could otherwise block WebDriverAgent forever.

Setting this value to `0` (the default) or a negative number disables the check, restoring the
unbounded behavior. Once the deadline is exceeded, the pending request is aborted with an error
instead of hanging indefinitely.

This is not a silver bullet: if the application under test genuinely has long-running animations
or transitions, a low deadline would make requests fail (or retry, and thus become much slower)
rather than simply waiting them out. Since this is a per-session setting, it is best applied
surgically, e.g. only around the specific steps of your test where an unresponsive app is a real
risk, rather than left enabled for the whole session. See the
[WebDriverAgent Slowness](../troubleshooting/wda-slowness.md#unresponsive-application) guide for
more details.

## `activeAppDetectionPoint`

| Type | Default |
| -- | -- |
| `string` | `MIN(w, h) * 0.2, MIN(w, h) * 0.2` |

The coordinates of a point on the device screen, used by WebDriverAgent to detect the currently
active application, if multiple active applications are identified. The format of this value is
a comma-separated list of the exact `x` and `y` coordinates (as integers or floats). By default,
it is set to 20% of the screen width and height.

Setting this value to a point outside of the physical device screen may cause undefined behavior.

## `animationCoolOffTimeout`

| Type | Default |
| -- | -- |
| `float` | `2` |

The amount of time in seconds to wait until the application under test does not have any active
animations. This check is usually applied after each automation action that is supposed to change
the state of the application under test (e.g. `click`), and blocks XCTest until the transition of
the tested application to a new state completes, or the cool off timeout occurs.

Setting this value to `0` disables animation checks completely.

## `autoClickAlertSelector`

| Type | Default |
| -- | -- |
| `string` | Not specified |

Custom selector for an alert button. This can be used to automatically locate an element inside an
alert hierarchy, and tap it as soon as a new alert is detected.

The selector should be a valid [class chain](../guides/ios-class-chain.md)
expression, where the search root is the alert element itself, for example, ```**/XCUIElementTypeButton[`label CONTAINS[c] 'click'`]```.
If two or more elements match the provided selector, then the very first matched element is tapped
on. If the provided selector does not match any element, no action is performed. An error is thrown
if the provided selector is invalid. 

This setting takes priority over the [`appium:autoAcceptAlerts`](./capabilities.md) and
`appium:autoDismissAlerts` capabilities, i.e. if both are enabled, the destination element to tap on
would be selected based on the `autoClickAlertSelector` selector value.

## `boundElementsByIndex`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to look up elements using XCTest's [`allElementsBoundByIndex`](https://developer.apple.com/documentation/xcuiautomation/xcuielementquery/allelementsboundbyindex),
as opposed to the default approach using XCTest's [`allElementsBoundByAccessibilityElement`](https://developer.apple.com/documentation/xcuiautomation/xcuielementquery/allelementsboundbyaccessibilityelement).
[This Stack Overflow topic](https://stackoverflow.com/questions/49307513/meaning-of-allelementsboundbyaccessibilityelement)
explains the difference.

## `currentDisplayId`

| Type | Default |
| -- | -- |
| `integer` or `null` | `null` (the main display) |

Identifier of the display that should be used for driver actions such as retrieving screenshots,
W3C actions, MJPEG streams, and new XCTest recordings. Available values can be retrieved using the
[`mobile: listDisplays`](./execute-methods.md#mobile-listdisplays) execute method.

If set to `null`, the display is reset to the default one.

This setting does not affect the page source and element lookup - the accessibility hierarchy
belongs to the application rather than to a display.

If using MJPEG streaming, the stream follows display changes and pauses if the display becomes
unavailable. After changing this setting, the MJPEG screenshot cache is bypassed for the rest of
the session, including after resetting the setting to `null`. MJPEG frames do not identify their
source display, so buffered frames cannot safely be reused after a display change.

If using XCTest recordings, they retain their initial display; restart the recording to change it.

On foldable devices such as the iPhone Duo, changing the hinge angle does not affect this setting.
See the [iPhone Duo Automation](../guides/duo.md) guide for more details.

## `defaultActiveApplication`

| Type | Default |
| -- | -- |
| `string` | `auto` |

The suggested active application. This is used by WebDriverAgent to automatically select the
currently active application if multiple such applications are found. The setting is particularly
useful for automating split-screen apps, but also applies when dealing with native system alerts
or overlays (see [Element Lookup Troubleshooting](../troubleshooting/element-lookup.md#select-the-correct-active-application)).

For system permission dialogs, use `com.apple.springboard` on iOS or `com.apple.PineBoard`
on tvOS. Set the value back to `auto` after handling the dialog. See
[System Dialog Troubleshooting](../troubleshooting/index.md#interact-with-dialogs-managed-by-comapplespringboard)
for examples and alternatives.

## `disableSpindumps`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to stop XCTest from collecting a spindump (a system-wide diagnostic report) when the
application under test is still busy after the idle wait, for example after
[`animationCoolOffTimeout`](#animationcoolofftimeout) runs out.

This setting can be useful because collecting a spindump can take a long time, which affects
command execution time. Disabling spindumps does not disable the idle checks themselves.

If spindumps are disabled for the whole simulator using `simctl`, changing this setting to
`false` does not turn them back on, and the setting is still reported as `true`.

## `dismissAlertButtonSelector`

| Type | Default |
| -- | -- |
| `string` | Not specified |

Custom selector for an alert button. This can be used to handle dismiss buttons with arbitrary text
when using the [standard Dismiss Alert endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#postdismissalert).

The selector should be a valid [class chain](../guides/ios-class-chain.md)
expression, where the search root is the alert element itself, for example, ```**/XCUIElementTypeButton[`label CONTAINS[c] 'dismiss'`]```.
If the provided selector is wrong or does not match any element, the default button location
algorithm is used.

## `elementResponseAttributes`

| Type | Default |
| -- | -- |
| string | `type,label` |

Element attribute names to be included into the response of an element search request, as a
comma-separated string. The following values are supported: `type`, `name`, `label`, `text`,
`rect`, `enabled`, `displayed`, `selected`, `attribute/<attribute_name>`.

This setting only has an effect if the [`shouldUseCompactResponses`](#shouldusecompactresponses)
setting is set to `false`.

## `elementsCacheOverflowPolicy`

| Type | Default |
| -- | -- |
| string | `'truncate'` |

The behavior of an element find request if it returns more matches than the size of the elements cache (`1024`).
Supported values are:

- `truncate`: logs a warning to the WebDriverAgent log and returns only the first 1024 matches.
- `throw`: fails the lookup with an `invalid argument` error that names the number of matches
  and this setting.

## `enforceCustomSnapshots`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to instruct WebDriverAgent to always use use a customized snapshotting mechanism using
private XCTest APIs, as opposed to the
[standard XCTest `snapshotWithError`](https://developer.apple.com/documentation/xcuiautomation/xcuielementsnapshotproviding/snapshot())
approach.

By default, WebDriverAgent only uses the custom approach for some particular cases where standard
snapshots may provide unreliable or distorted results, but this may not cover all cases, for
example, [with custom keyboards](https://github.com/appium/WebDriverAgent/issues/1085). Setting
this value may help with handling such edge cases, though it may also result in snapshots being
slower and less memory efficient.

## `excludeNonModalElements`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to omit elements located behind an accessibility modal in the same window from the page
source and element searches. For example, if both a sheet and the underlying screen have a *Save*
button, only the one on the sheet matches when this setting is enabled.

Enabling this setting can improve performance when a modal covers a large view hierarchy. However,
it may slow down searches on screens without a modal and introduce additional lookups when
searching within cached elements.

The default preserves XCTest's behavior. Enabling this setting changes which elements can be found
and may cause cached references to become stale. Some system views, such as color pickers and
Safari view controllers, may also lose accessible controls. On iPad, this can affect share sheets
and photo, document, or contact pickers.

## `includeCustomActionsInPageSource`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether the [`customActions`](./element-attributes.md#customactions) attribute should be included
in the page source XML tree.

## `includeHittableInPageSource`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether the [`hittable`](./element-attributes.md#hittable) attribute should be included in the page
source XML tree.

## `includeMinMaxValueInPageSource`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether the [`minValue`](./element-attributes.md#minvalue) and [`maxValue`](./element-attributes.md#maxvalue)
attributes should be included in the page source XML tree.

## `includeNativeAccessibilityElementInPageSource`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether the [`nativeAccessibilityElement`](./element-attributes.md#nativeaccessibilityelement)
attribute should be included in the page source XML tree.

## `keyboardAutocorrection`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Changes the system-wide "Auto-Correction" option (_Settings -> General -> Keyboard_).

## `keyboardPrediction`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Changes the system-wide "Predictive Text" option (_Settings -> General -> Keyboard_).

## `keyboardWaitTimeout`

| Type | Default |
| -- | -- |
| `float` | `0` |

The number of seconds to wait for a hittable key before typing on iOS. `0` (the default) disables
the wait, and `null` sets the value back to `0`. The text is typed immediately.

A positive value waits up to that many seconds for a key that is on screen and hittable, then types
the whole string once. The string is still typed once if no such key appears before the timeout.

A boolean, a negative number, or a non-finite number is rejected. The wait applies when typing into
an element and when sending keys.

## `limitXPathContextScope`

| Type | Default |
| -- | -- |
| `boolean` | `true` |

Whether to limit the page source to the parent element when using scoped element searches.

This ensures that a chained query like `findElement(By.xpath, "//XCUIElementTypeAlert").findElement(By.xpath, "//XCUIElementTypeButton")`
correctly applies the parent scoped context, however, a query like `findElement(By.xpath, "//XCUIElementTypeButton").findElement(By.xpath, "./..")`
will fail, because the first half of it will only return descendants of the target element.

Disabling this setting would cause the latter query to no longer fail, but it will also cause the
former query to ignore the parent scoped context. You can use the `.` notation to adjust the scope
of the former query like so: `findElement(By.xpath, "//XCUIElementTypeAlert").findElement(By.xpath, ".//XCUIElementTypeButton")`

## `maxTypingFrequency`

| Type | Default |
| -- | -- |
| `integer` | `60` |

Maximum frequency of keystrokes per minute, used for for typing and clearing text fields. Setting a
smaller value may help if your tests are failing due to typing errors.

## `mjpegFixOrientation`

| Type | Default |
| -- | -- |
| `boolean` | `true` |

Whether to automatically normalize the orientation of MJPEG frames so that they match the current
device orientation. See the [MJPEG guide](../guides/mjpeg.md) for more details.

When using [`appium:mjpegScreenshotUrl`](./capabilities.md#webdriveragent), explicitly setting
`mjpegFixOrientation` to `true` also applies JPEG EXIF orientation before the driver converts
cached frames to PNG screenshots. If the setting is omitted or explicitly `false`, conversion
preserves its previous behavior.

## `mjpegScalingFactor`

| Type | Default |
| -- | -- |
| `float` | `100` |

The scaling factor of screenshots generated by the MJPEG screenshots broadcaster, as a percentage.
Must be in the range `1..100`. See the [MJPEG guide](../guides/mjpeg.md) for more details.

## `mjpegServerFramerate`

| Type | Default |
| -- | -- |
| `integer` | `10` |

The maximum number of screenshots per second taken by the MJPEG screenshots broadcaster. Must be in
the range `1..60`. See the [MJPEG guide](../guides/mjpeg.md) for more details.

## `mjpegServerScreenshotQuality`

| Type | Default |
| -- | -- |
| `integer` | `25` |

The JPEG compression factor applied to the screenshots generated by the MJPEG screenshots
broadcaster, as a percentage. Must be in range `1..100`. See the [MJPEG guide](../guides/mjpeg.md)
for more details.

## `nativeWebTap`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to use native, non-JavaScript-based tap functionality in webview context. Coordinate
translation is calibrated automatically and transparently: the driver fits an empirical
offset/pixel-ratio transform against the current page (see
[`mobile: calibrateWebToRealCoordinatesTranslation`](./execute-methods.md#mobile-calibratewebtorealcoordinatestranslation)
for details) and refits it whenever the orientation, viewport size, or scroll position changes.

This setting has no effect once a
[`mobile: startAutomationSession`](./execute-methods.md#mobile-startautomationsession) is active -
clicks are then dispatched as real WebKit touch interactions against the element's own on-page
position, bypassing the native-tap/coordinate-calibration path entirely.

This property can also be set using the [`appium:nativeWebTap`](./capabilities.md) capability.

## `nativeWebTapStrict`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to skip the additional logic that tries to match webview elements to native ones before
falling back to coordinate-based tapping. Depending on the actual webview content, this
element-matching step might sometimes fail, which slows down the click since the driver then falls
back to the coordinate transformation flow anyway.

It is advised to use this setting with the [`mobile: calibrateWebToRealCoordinatesTranslation`](./execute-methods.md)
execute method.

This setting only has an effect if the [`nativeWebTap`](#nativewebtap) setting is set to `true`,
which itself has no effect once a
[`mobile: startAutomationSession`](./execute-methods.md#mobile-startautomationsession) is active.

This property can also be set using the [`appium:nativeWebTapStrict`](./capabilities.md) capability.

## `pageSourceExcludedAttributes`

| Type | Default |
| -- | -- |
| `string` | `""` |

One or more comma-separated [attribute names](./element-attributes.md) to be excluded from the
application source. Excluding certain expensive attributes (e.g. `visible`) may speed up page
source retrieval.

If used in combination with [`useJSONSource`](#usejsonsource), only the `frame`, `nativeFrame`,
`enabled`, `visible`, `accessible`, `nativeAccessibilityElement`, `focused`, `traits`,
`placeholderValue`, `minValue`, `maxValue` and `customActions` attributes can be excluded.

## `reduceMotion`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Changes the system-wide "Reduce Motion" option (_Settings -> Accessibility -> Motion_).

## `respectSystemAlerts`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to automatically switch the active application to the system application
(SpringBoard on iOS or PineBoard on tvOS) if a native alert element is detected. Decreases the
performance of the active app detection.

By default, the driver sets the app under test as active if XCTest identifies it as running in
foreground. The presence of a native alert element does not change the value returned by XCTest,
which results in the driver being blocked from interacting with the app. Changing this setting can
avoid such issues.

## `screenshotOrientation`

| Type | Default |
| -- | -- |
| `string` | `auto` |

Overriden value for the screenshot orientation. Appium tries to return a screenshot and adjust its
orientation properly using internal heuristics, but sometimes it does not work, especially in
landscape mode. The actual screenshot orientation depends on various factors such as OS versions,
model versions and whether this is a real or simulator device. 

The supported values are `auto`, `portrait`, `portraitUpsideDown`, `landscapeRight`, and 
`landscapeLeft`.

## `screenshotQuality`

| Type | Default |
| -- | -- |
| `integer` | `3` |

The quality of display screenshots. This value affects the screenshoting speed and the actual
quality of resulting screenshots.

The supported values are:

- `0` - lossless PNG
- `1` - high-quality JPEG
- `2` - low-quality JPEG
- `3` - lossless HEIC (fallbacks to PNG if hardware HEIC encoding is not supported)

This property can also be set using the [`appium:screenshotQuality`](./capabilities.md) capability.

## `shouldUseCompactResponses`

| Type | Default |
| -- | -- |
| `boolean` | `true` |

Whether responses to element search requests should exclude extra information. Changing this to
`false` will cause responses to include the attributes specified by the [`elementResponseAttributes`](#elementresponseattributes)
setting.

## `skipDocumentsContainerCheck`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to treat the `documents` container type during file management operations (pushing/pulling
to/from real devices) the same as other container types. For certain applications, having this
setting enabled helps to workaround documents upload issues if the `UIFileSharingEnabled` flag is
not active in the application manifest.

## `snapshotMaxChildren`

| Type | Default |
| -- | -- |
| `integer` | `INT_MAX` (effectively unlimited) |

The maximum retrieved number of children for each element of the application source tree. Lower
values can help speed up source retrieval and prevent out of memory or timeout errors.

## `snapshotMaxDepth`

| Type | Default |
| -- | -- |
| `integer` | `50` |

The maximum retrieved depth of the application source tree. Lower values can help speed up source
retrieval and prevent out of memory or timeout errors. Must be in range `1..62` (higher values are not
supported by XCTest).

Consider reducing this value in case of errors like _Timed out snapshotting com.apple.testmanagerd..._
or _Cannot get 'xml' source of the current application_ in your Appium log.

## `useClearTextShortcut`

| Type | Default |
| -- | -- |
| `boolean` | `true` |

Whether to clear text fields using `IOHIDEvent` operations. Disabling this setting may be useful
for simulators in headless mode, as the simulator keyboard may otherwise no longer appear
(see [this issue](https://github.com/appium/appium/issues/20727) for more details).

## `useFirstMatch`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Enabling this setting can speed up lookup of single element, though nested element lookups may be
subject to a [known issue](https://github.com/appium/appium/issues/10101).

## `useJSONSource`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to retrieve the application source from WebDriverAgent in JSON format, and transform it to
XML on the Appium server side, as opposed to retrieving the source from WebDriverAgent directly in
XML format.

This property can also be set using the [`appium:useJSONSource`](./capabilities.md) capability.

## `verifyClearText`

| Type | Default |
| -- | -- |
| `boolean` | `false` |

Whether to verify that a text field is empty or shows its placeholder after fully clearing it.

Enable this if the action of clearing text fields sometimes leaves trailing text that gets
combined with the next input. WebDriverAgent polls for up to 500 ms and takes one last
snapshot on timeout. If text remains, the command fails with an `invalid element state` error.

Leave this disabled for fields that always retain a prefix or a formatted value such as `$0.00`.

## `waitForIdleTimeout`

| Type | Default |
| -- | -- |
| `float` | `10` |

The amount of time in seconds to wait until the application under test is idling. XCTest requires
the app's main thread to be idling in order to execute any action on it, so WebDriverAgent might
not even start/freeze if the app under test is constantly hogging the main thread.

Setting this value to `0` disables idling checks completely (not recommended).

This property can also be set using the [`appium:waitForIdleTimeout`](./capabilities.md) capability.

## `webActionsCoordinateSystem`

| Type | Default |
| -- | -- |
| `string` | `legacy` |

Controls how the driver interprets W3C `pointerMove` coordinates in a web context
when it sends actions through WebDriverAgent (WDA). Set
`"appium:settings[webActionsCoordinateSystem]": "web"` at session creation or change
the setting between requests using the Settings API.

| Origin | `legacy` | `web` |
| -- | -- | -- |
| `viewport` or omitted | Absolute native screen coordinates | CSS pixels in the current frame's viewport |
| `pointer` | Native displacement from the previous position | CSS pixel displacement from the previous position |
| Web element | CSS pixel offsets from the visible center | Same as `legacy` |

Start each pointer sequence with a viewport or element position. For a page displayed
at half scale, a relative move of 80 CSS pixels in `web` mode sends a displacement of
40 native points. The driver applies the screen and frame offsets only to absolute
positions. Keep `legacy` if your client already converts coordinates to native points.

The driver automatically [calibrates the coordinate mapping](./execute-methods.md#mobile-calibratewebtorealcoordinatestranslation).
The first request or a changed viewport may require two native taps on a temporary
overlay. Positions are resolved before dispatch. If the viewport changes during a
gesture, split the interaction into separate, complete gestures to remeasure it.
A calibration failure or inaccessible cross-origin frame fails the request.

On a real iPhone or iPad, the driver uses WDA's batched attributes endpoint
to recheck a unique Safari WebView when available. Older WDA versions keep
using individual rect requests. On windowed iPadOS 26 or later, a compatible
WDA also lets the driver check the Safari window position before reusing a
calibration. Once both element IDs are known, the driver requests the WebView
rect and Safari window attributes together. WDA reads them sequentially.
Versions supporting only single-element batches use two requests.
Returning to the same visible Safari tab can reuse the last calibration if its
viewport, WebView, foreground scene and window bounds still match. Selecting a
Web context does not make a hidden tab visible. Bring the tab to the foreground
before dispatching actions. Keep the target window in front and close overlapping menus.
If the driver cannot identify a single foreground Safari window, the request
can fail before dispatch. A window check cannot detect every overlay.

This setting is independent of [nativeWebTap](#nativewebtap). It does not change
native element origins, wheel input, `NATIVE_APP`, or an active
[WebKit automation session](./execute-methods.md#mobile-startautomationsession).

## `webInspectorSettings`

| Type | Default |
| -- | -- |
| `object` | `{}` |

Overrides Web Inspector page settings, CSS preferences, and the User-Agent for Safari and
inspectable webviews. The configuration applies throughout the entire session to all tracked
pages, newly attached targets, and subsequent debugger connections; switching webviews does not
require setting it again.

While this setting only affects webview contexts, it can be changed in native context: an existing
debugger is updated immediately, while a debugger created later in the session is updated upon its
creation.

The value of this setting is an object with the following keys (case-sensitive), all of which are
optional. Note that updating the setting fully replaces its current value, as opposed to merging
both values. Changing the setting to `{}` resets it to default.

| <div style="width:9em">Key</div> | Type | Description |
| -- | -- | -- |
| `pageSettings` | `object` | The page settings group (see below) |
| `userPreferences` | `object` | The user preferences group (see below) |
| `userAgent` | `string` | Overrides the page's User-Agent; does not emulate another browser engine. |

The `pageSettings` object supports the following keys (case-sensitive):

| <div style="width:19em">Key</div> | Type | Description |
| -- | -- | -- |
| `AuthorAndUserStylesEnabled` | `boolean` | Whether to enable author and user CSS, leaving browser default styles when disabled |
| `ImagesEnabled` | `boolean` | Whether to enable loading of images |
| `ScriptEnabled` | `boolean` | Whether to enable JavaScript. Disabling this can affect JavaScript-based Appium commands |
| `WebSecurityEnabled` | `boolean` | Whether to enable web security. Disabling this relaxes web security checks, allowing cross-origin iframe automation |
| `MediaCaptureRequiresSecureConnection` | `boolean` | Whether to require a secure connection for media capture, without granting capture permissions |
| `ICECandidateFilteringEnabled` | `boolean` | Whether to enable WebRTC ICE candidate filtering. Disabling this may expose additional network addresses |

The `userPreferences` object supports the following keys (case-sensitive):

| <div style="width:11em">Key</div> | Type | Description |
| -- | -- | -- |
| `PrefersReducedMotion` | `string` | Preferred value for the `prefers-reduced-motion` media query. Supported values are `Reduce` and `NoPreference`. |
| `PrefersContrast` | `string` | Preferred value for the `prefers-contrast` media query. Supported values are `More` and `NoPreference`. |
| `PrefersColorScheme` | `string` | Preferred value for the `prefers-color-scheme` media query. Supported values are `Light` and `Dark`. |

Reload or navigate after document/resource-dependent changes; CSS preferences update immediately.
Updates do not reload pages automatically. Device support varies, and a saved policy does not
guarantee that every target accepted it.

See the remote debugger's [Web Inspector settings guide](https://github.com/appium/appium-ios/blob/main/packages/remote-debugger/docs/web-inspector-settings.md)
for input rules, reset and reload semantics, User-Agent interactions, device support, and error
recovery.

## `webScreenshotMode`

| Type | Default |
| -- | -- |
| `string` | `native` |

The screenshoting logic in web context. The following values are supported:

- `native` - screenshots are taken using WDA and capture the full device screen (including status
  bars)
- `full-page` - screenshots include the whole top-level web page, even if a frame is selected. The
  page is scrolled to its top for the capture and then back. Content of inner scroll containers stays
  clipped, and content which is only loaded on scroll is not triggered. Not supported while a
  [`mobile: startAutomationSession`](./execute-methods.md#mobile-startautomationsession) is active
- `page` - screenshots include a viewport-sized area at the top of the web page
- `viewport` - screenshots only include the visible viewport
