---
title: Element Attributes
---

The XCUITest driver supports various native and custom element attributes.

## `accessible`

> Example: `false`

Whether the element is accessible. Based on the element's [`isAccessibilityElement`](https://developer.apple.com/documentation/objectivec/nsobject-swift.class/isaccessibilityelement)
value, with additional post-processing.

The [`nativeAccessibilityElement`](#nativeaccessibilityelement) attribute can also be used to
retrieve the raw `isAccessibilityElement` value without the extra processing.

## `accessibilityContainer`

> Example: `false`

Whether the element is an accessibility container. This is calculated by checking whether at least
one of its children has [`nativeAccessibilityElement`](#nativeaccessibilityelement) set to `true`,
or is an accessibility container itself.

This attribute is not included in the default page source, but it can be retrieved using
[the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).
It also cannot be used in element lookups using [XPath](./locator-strategies.md#xpath), but can be
used in [predicate strings](./locator-strategies.md#predicate-string) or [class chains](./locator-strategies.md#class-chain).

## `customActions`

> Example: `Action 1,Action 2`

Comma-separated string of custom accessibility actions attached to the element. Based on
the element's [`accessibilityAction`](https://developer.apple.com/documentation/swiftui/view/accessibilityaction(_:_:))
and [`UIAccessibilityCustomAction`](https://developer.apple.com/documentation/uikit/uiaccessibilitycustomaction)
values.

This attribute is not included in the default page source due to performance reasons, but it
can be added by changing the [`includeCustomActionsInPageSource`](./settings.md#includecustomactionsinpagesource)
setting to `true`, or retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

## `enabled`

> Example: `false`

Whether the element is enabled. Corresponds to the element's XCTest [`enabled`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/isenabled)
value.

## `focused`

> Example: `true`

Whether the element is focused. Corresponds to the element's XCTest [`hasFocus`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/hasfocus)
value.

Only supported in tvOS sessions.

## `height`

> Example: `100`

Matches the `height` property of [`rect`](#rect). Cannot be retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

This attribute is supported in element lookups using [XPath](./locator-strategies.md#xpath), but
not [predicate string](./locator-strategies.md#predicate-string) or [class chain](./locator-strategies.md#class-chain)
- use [`rect.height`](#rect) instead.

## `hittable`

> Example: `true`

Whether the element is hittable. Corresponds to the element's XCTest [`isHittable`](https://developer.apple.com/documentation/xcuiautomation/xcuielement/ishittable)
value.

This attribute is not included in the default page source due to performance reasons, but it can be
added by changing the [`includeHittableInPageSource`](./settings.md#includehittableinpagesource)
setting to `true`, or retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

Note that the `isHittable` XCTest property requires an element to have the [`isAccessibilityElement`](https://developer.apple.com/documentation/objectivec/nsobject-swift.class/isaccessibilityelement)
property enabled. This means that if the element is on screen, but it sets [`accessibilityElementsHidden`](https://developer.apple.com/documentation/objectivec/nsobject-swift.class/accessibilityelementshidden)
to `false`, then `hittable` will be set to `false`.

## `index`

> Example: `2`

Index of the element under its parent, relative to its siblings. Indexing starts from `0`.

## `label`

> Examples: `hello`, `hello\nworld`

The element's label. Corresponds to the element's XCTest [`label`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/label)
value. Can be `null`.

## `maxValue`

> Examples: `100`, `1.0`

The element's maximum allowed value, typically for controls like sliders or progress indicators.

This attribute is not included in the default page source due to performance reasons, but it
can be added by changing the [`includeMinMaxValueInPageSource`](./settings.md#includeminmaxvalueinpagesource)
setting to `true`, or retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

## `minValue`

> Examples: `0`, `0.0`, `1`

The element's minimum allowed value, typically for controls like sliders or progress indicators.

This attribute is not included in the default page source due to performance reasons, but it
can be added by changing the [`includeMinMaxValueInPageSource`](./settings.md#includeminmaxvalueinpagesource)
setting to `true`, or retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

## `name`

> Example: `hello`

The element's name. Corresponds to the element's XCTest [`identifier`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/identifier)
or [`label`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/label)
value, depending on which one is available first. Can be `null`.

In applications written using [React Native](https://reactnative.dev/), this attribute corresponds
to the `testID` property.

For developers, it is recommended to use [`accessibilityIdentifier`](https://developer.apple.com/documentation/uikit/uiaccessibilityidentification/accessibilityidentifier)
over [`accessibilityLabel`](https://developer.apple.com/documentation/objectivec/nsobject-swift.class/accessibilitylabel)
for automation purposes, since the `identifier` property is supposed to stay constant under
different locales, and does not affect accessibility services such as VoiceOver.

## `nativeAccessibilityElement`

> Example: `false`

Whether the element is accessible. Corresponds to the element's [`isAccessibilityElement`](https://developer.apple.com/documentation/objectivec/nsobject-swift.class/isaccessibilityelement)
value. Unlike [`accessible`](#accessible), which processes this value further, this attribute
returns the raw value.

This attribute is not included in the default page source due to performance reasons, but it can be
added by changing the [`includeNativeAccessibilityElementInPageSource`](./settings.md#includenativeaccessibilityelementinpagesource)
setting to `true`, or retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

## `placeholderValue`

> Example: `Placeholder text`

The placeholder value of the element. Corresponds to the element's XCTest [`placeholderValue`](https://developer.apple.com/documentation/xctest/xcuielementattributes/placeholdervalue)
value.

## `rect`

> Example: `{"x": 0,"y": 0,"width": 100,"height": 100}`

Bounds of the element's frame as a combination of its top-left corner point, plus its width and
height. Based on the element's XCTest [`frame`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/frame)
value.

This attribute is not included in the default page source, but it can be retrieved using
[the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).
It also cannot be used in element lookups using [XPath](./locator-strategies.md#xpath), but each of
its constituent properties is included as its own attribute ([`x`](#x), [`y`](#y), [`width`](#width) and [`height`](#height)). Element lookups using [predicate string](./locator-strategies.md#predicate-string) or
[class chain](./locator-strategies.md#class-chain) must use nested paths (e.g. `rect.x`).

## `selected`

> Example: `false`

Whether the element is selected. Corresponds to the element's XCTest [`selected`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/isselected)
value.

## `traits`

> Examples: `Button, Adjustable`, `Button`

Comma-separated string of the element's XCTest [`UIAccessibilityTraits`](https://developer.apple.com/documentation/uikit/uiaccessibilitytraits)
constants.

## `type`

> Example: `XCUIElementTypeButton`

The element type. Corresponds to the element's XCTest [`elementType`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/elementtype)
value.

## `value`

> Example: `hello`

The element value. Generally corresponds to the element's XCTest [`value`](https://developer.apple.com/documentation/xcuiautomation/xcuielementattributes/value?language=objc)
value, though for `XCUIElementTypeSwitch` elements, this value is converted to a numerical boolean
(`1` if the retrieved value is truthy, otherwise `0`).

For other element types, if the retrieved value is `null`, the returned value is also adjusted:

* `XCUIElementTypeStaticText`: set to match [`label`](#label)
* `XCUIElementTypeButton`: set to `true` if [`selected`](#selected) is `true`
* `XCUIElementTypeTextView`, `XCUIElementTypeTextField`, `XCUIElementTypeSearchField`,
  `XCUIElementTypeSecureTextField`: set to match [`placeholderValue`](#placeholdervalue)
* Any other element type: unchanged

Note that the above adjustments do not prevent the returned value from still being `null`.

## `visible`

> Example: `false`

Whether the element is visible. This is a custom attribute and is calculated using the
accessibility layer.

## `width`

> Example: `100`

Matches the `width` property of [`rect`](#rect). Cannot be retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

This attribute is supported in element lookups using [XPath](./locator-strategies.md#xpath), but
not [predicate string](./locator-strategies.md#predicate-string) or [class chain](./locator-strategies.md#class-chain)
- use [`rect.width`](#rect) instead.

## `x`

> Example: `0`

Matches the `x` property of [`rect`](#rect). Cannot be retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

This attribute is supported in element lookups using [XPath](./locator-strategies.md#xpath), but
not [predicate string](./locator-strategies.md#predicate-string) or [class chain](./locator-strategies.md#class-chain)
- use [`rect.x`](#rect) instead.

## `y`

> Example: `0`

Matches the `y` property of [`rect`](#rect). Cannot be retrieved using [the standard Get Element Attribute endpoint](https://appium.io/docs/en/latest/reference/api/webdriver/#getattribute).

This attribute is supported in element lookups using [XPath](./locator-strategies.md#xpath), but
not [predicate string](./locator-strategies.md#predicate-string) or [class chain](./locator-strategies.md#class-chain)
- use [`rect.y`](#rect) instead.
