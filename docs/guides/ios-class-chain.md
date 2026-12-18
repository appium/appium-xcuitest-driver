---
title: Class Chain Locator Strategy
---

The XCUITest driver supports element lookup using the [class chain locator strategy](../reference/locator-strategies.md#class-chain).
Like the [predicate string strategy](../reference/locator-strategies.md#predicate-string), it is
also powered by XCTest and is much faster than XPath.

Class chains can be used to find elements using their own properties, as well as those of other
elements, such as parents, siblings and/or children. The strategy aims to fit the majority of
usecases where an XPath would otherwise be the only option.

The strategy can be referenced using the name `-ios class chain`.

!!! tip

    Use [predicate string](./ios-predicate.md) locators for elements that can be identified only by
    their own attributes. Class chain is the right choice when the element can be found only
    in relation to other elements, like its parent, descendants or siblings.

## General Syntax

The class chain is a layer over Apple's [`XCUIElementQuery`](https://developer.apple.com/documentation/xctest/xcuielementquery)
lookup calls with some additional features, and takes a form similar to a standard XPath. However,
unlike XPaths, class chains do not require retrieving the full application page source, resulting
in greater performance.

The general syntax rules are as follows:

* A class chain selector consists of one or more _steps_, separated by a forward slash (`/`)
* Each step matches against the children of all elements found in the previous step
* Each step must specify the type of element to match against
* Each step can optionally narrow down the selection using a positional index and/or predicate
  (using [the predicate string selector syntax](./ios-predicate.md#general-syntax))
* Each step can optionally begin with an axis indicator to specify traversal across ancestors or
  siblings, as opposed to children

Here are a few simple examples with their equivalent XPaths:

|Class chain|XPath equivalent|
|---|---|
|`XCUIElementTypeWindow`|`/*/XCUIElementTypeWindow`|
|`**/XCUIElementTypeWindow`|`//XCUIElementTypeWindow`|
|``**/XCUIElementTypeWindow[`label == 'hello'`]``|`//XCUIElementTypeWindow[@label = 'hello']`|
|``**/XCUIElementTypeWindow[2]``|`(//XCUIElementTypeWindow)[2]`|

## Step Basics

Every step must specify the type of element to match against. This type must match the string form
of a supported [`XCUIElementType`](https://developer.apple.com/documentation/xcuiautomation/xcuielement/elementtype)
value, e.g. `XCUIElementTypeButton`.

It is also possible to match against any element type using the asterisk (`*`), which is an alias
for `XCUIElementTypeAny`.

## Children and Descendants

Multiple steps can be separated by `/`. Each next step matches against the _direct children_ of all
elements matched by the previous step. It is also possible to match all _descendants_ instead, by
using the `**/` step (equivalent to `//` in XPath).

Unlike XPath, the first step in a class chain _cannot_ match the root application element
(`XCUIElementTypeApplication`), but is _relative to it_ instead, thereby only matching against its
children or descendants.

|Class chain|XPath equivalent|
|---|---|
|`XCUIElementTypeWindow/XCUIElementTypeButton`|`/*/XCUIElementTypeWindow/XCUIElementTypeButton`|
|`**/XCUIElementTypeButton`|`//XCUIElementTypeButton`|
|`**/XCUIElementTypeGroup/**/XCUIElementTypeCell`|`//XCUIElementTypeGroup//XCUIElementTypeCell`|
|`**/XCUIElementTypeGroup/*/XCUIElementTypeCell`|`//XCUIElementTypeGroup/*/XCUIElementTypeCell`|

## Positions

A position index can be optionally specified after the element type, in order to select a single
element among the resulting matches. The position must be enclosed in square brackets.

Position values must be integers written with ASCII digits. They begin at `1` (and cannot be `0`),
while negative values can also be used to count from the end of the list.

Avoid using positions in intermediate steps, as this decreases lookup performance.

!!! warning

    Unlike XPath, class chain positions match against _the entire preceding chain_, not just the
    previous step. XPath equivalents to such class chains must therefore be enclosed in round
    brackets.

|Class chain|XPath equivalent|
|---|---|
|`**/XCUIElementTypeWindow[2]`|`(//XCUIElementTypeWindow)[2]`|
|`**/XCUIElementTypeWindow[-1]`|`(//XCUIElementTypeWindow)[last()]`|
|`**/XCUIElementTypeGroup/XCUIElementTypeCell[2]`|`(//XCUIElementTypeGroup/XCUIElementTypeCell)[2]`|
|`XCUIElementTypeWindow[2]/*[-2]`|`/*/XCUIElementTypeWindow[2]/*[last() - 1]`|

## Predicates

Predicates can be optionally specified after the element type (but _before_ the position), in
order to further narrow down the selection. They follow the same syntax as
[the predicate string selector](./ios-predicate.md#general-syntax). Both single and compound
predicates are supported, and multiple predicates can also be specified one after another.

Like positions, each predicate must also be enclosed in square brackets, but additionally require a
second pair of enclosing symbols within the brackets, which can be either backticks (`` ` ``) or
dollar signs (`$`):

- ``[`predicate`]`` - the predicate is applied to the matched elements themselves, using the native
  XCTest [`matchingPredicate:`](https://developer.apple.com/documentation/xctest/xcuielementquery/1500471-matchingpredicate?language=objc)
  selector
- `[$predicate$]` - the predicate is applied to all _descendants_ of the matched elements, using
  the native XCTest [`containingPredicate:`](https://developer.apple.com/documentation/xctest/xcuielementquery/1500956-containingpredicate?language=objc)
  selector. An element is selected if at least one of its descendants satisfies the predicate.

If the predicate itself uses backticks or dollar signs, they must be escaped by doubling, but this
is only required for the symbols that match the enclosing pair, e.g. `name == 'a$b'` can be used
verbatim as a matching predicate (``[`name == 'a$b'`]``), but requires escaping in order to work as
a containing predicate (`[$name == 'a$$b'$]`).

A predicate must not be empty, and its text is never used as a format string, so it must not
contain format specifiers like `%@`.

|Class chain|XPath equivalent|
|---|---|
|``**/XCUIElementTypeButton[`value == 'OK'`]``|`//XCUIElementTypeButton[@value='OK']`|
|``**/*[`value == 'OK' AND label CONTAINS 'done'`]``|`//*[@value='OK' and contains(@label, 'done')]`|
|``**/*[`value == 'OK'`][`label CONTAINS 'done'`]``|`//*[@value='OK' and contains(@label, 'done')]`|
|``**/XCUIElementTypeCell[$value == 'OK'$]``|`//XCUIElementTypeCell[.//*[@value='OK']]`|
|``**/*[`name BEGINSWITH 'A'`][-1]``|`(//*[starts-with(@name, 'A')])[last()]`|

## Axis Indicators

!!! info "Availability"

    Axis indicators are available since driver version 13.7.0 (WebDriverAgent 17.1.0). Older
    versions return parsing errors for such locators.

An axis indicator can be optionally specified _before_ the element type in order to change the
direction of the matcher. These indicators are equivalent to XPath axes:

|Axis indicator|Selects|XPath equivalent|
|---|---|---|
|None|Children or descendants|None/`child::` or `descendant::`|
|`..`[^parent]|Direct parent|`..` or `parent::*`|
|`^`|Ancestors|`ancestor::`|
|`>`|Following siblings|`following-sibling::`|
|`<`|Preceding siblings|`preceding-sibling::`|
|`~`|All siblings|Union of `following-sibling::` and `preceding-sibling::`|

When using an axis indicator, all element types, predicates and positions can still be used. The
only exception is `..`, which has neither a type nor a position, but may have predicates.

An axis indicator may follow any step (except for `**/`), and may also start the chain, in which
case it is relative to the element the search is made from, for example, when querying an element
within another element.

Using axis indicators may cause element lookups to leave the subtree of the element the search is
made from. This works fine as long as the element belongs to the application, but it does require
the driver to take a full accessibility snapshot of the application. Such lookups have been
measured to be around 2x faster than the equivalent XPath across several apps.

|<div style="width:22em">Class chain</div>|XPath equivalent|
|---|---|
|``**/*[`label == 'A'`]/../XCUIElementTypeKey``|`//*[@label='A']/../XCUIElementTypeKey`|
|``**/*[`label == 'A'`]/..[`name == 'B'`]``|`//*[@label='A']/parent::*[@name='B']`|
|``**/*[`label == 'A'`]/^XCUIElementTypeKey``|`//*[@label='A']/ancestor::XCUIElementTypeKey`|
|``**/*[`label == 'A'`]/<*[`name == 'B'`]``|`//*[@label='A']/preceding-sibling::*[@name='B']`|
|``**/*[`label == 'A'`]/>*[`name == 'B'`]``|`//*[@label='A']/following-sibling::*[@name='B']`|
|``**/*[`label == 'A'`]/~*[`name == 'B'`]``|`//*[@label='A']/preceding-sibling::*[@name='B'] | //*[@label='A']/following-sibling::*[@name='B']`|

If using axis indicators with positions, the positional order takes the axis into account, the same
way as for XPaths:

* Indices begin from the nearest element for `^` (ancestor) and `<` (preceding sibling)
* Indices follow the document order for `>` (following sibling) and `~` (all siblings)
* Negative indices start from the opposite end

Since class chain positions match against the entire preceding chain (see [Positions](#positions)),
if a search using an axis indicator returns multiple results, any added position applies to the
full merged and deduplicated set of these results.

|Class chain|XPath equivalent|
|---|---|
|`^XCUIElementTypeGroup[1]`|`ancestor::XCUIElementTypeGroup[1]`|
|`^*[-1]`|`ancestor::*[last()]`|
|`<XCUIElementTypeButton[1]`|`preceding-sibling::XCUIElementTypeButton[1]`|
|`>XCUIElementTypeButton[-1]`|`following-sibling::XCUIElementTypeButton[last()]`|

## More Examples

### Direct Children

|Class chain|XPath equivalent|
|---|---|
|`XCUIElementTypeWindow[2]`|`/*/XCUIElementTypeWindow[2]`|
|`XCUIElementTypeWindow/XCUIElementTypeButton[3]`|`(/*/XCUIElementTypeWindow/XCUIElementTypeButton)[3]`|
|`XCUIElementTypeWindow[2]/*`|`/*/XCUIElementTypeWindow[2]/*`|
|`XCUIElementTypeWindow[2]/*[3]`|`/*/XCUIElementTypeWindow[2]/*[3]`|
|`XCUIElementTypeWindow[2]/*[-2]`|`/*/XCUIElementTypeWindow[2]/*[last() - 1]`|
|``XCUIElementTypeWindow[`name CONTAINS[cd] 'blabla'`]``|`/*/XCUIElementTypeWindow[contains(lower-case(@name), 'blabla')]` (diacritics are not ignored)|
|``XCUIElementTypeWindow[`label BEGINSWITH 'blabla'`][-1]``|`(/*/XCUIElementTypeWindow[starts-with(@label, 'blabla')])[last()]`|
|``XCUIElementTypeWindow/*[`value == 'bla1' OR label == 'bla2'`]``|`/*/XCUIElementTypeWindow/*[@value='bla1' or @label='bla2']`|
|``XCUIElementTypeWindow[`name == "you're the winner"`]/*[`visible == 1`]``|`/*/XCUIElementTypeWindow[@name="you're the winner"]/*[@visible='true']`|
|``XCUIElementTypeWindow/XCUIElementTypeTable/XCUIElementTypeCell[`visible == 1`][$type == 'XCUIElementTypeImage' AND name == 'bla'$]/XCUIElementTypeTextField``|`/*/XCUIElementTypeWindow/XCUIElementTypeTable/XCUIElementTypeCell[@visible='true' and .//XCUIElementTypeImage[@name='bla']]/XCUIElementTypeTextField`|

### Descendants

|Class chain|XPath equivalent|
|---|---|
|``**/XCUIElementTypeCell[`name BEGINSWITH 'B'`]``|`//XCUIElementTypeCell[starts-with(@name, 'B')]`|
|``**/XCUIElementTypeCell[`name BEGINSWITH 'A'`][-1]/XCUIElementTypeButton[10]``|`(//XCUIElementTypeCell[starts-with(@name, 'A')])[last()]/XCUIElementTypeButton[10]`|
|``**/XCUIElementTypeCell[`name BEGINSWITH 'C'`][1]/XCUIElementTypeButton[10]``|`(//XCUIElementTypeCell[starts-with(@name, 'C')])[1]/XCUIElementTypeButton[10]`|
|``**/XCUIElementTypeCell[`name BEGINSWITH 'C'`]/XCUIElementTypeButton[10]``|`(//XCUIElementTypeCell[starts-with(@name, 'C')]/XCUIElementTypeButton)[10]`|
|``**/XCUIElementTypeCell[`name BEGINSWITH 'D'`]/**/XCUIElementTypeButton``|`//XCUIElementTypeCell[starts-with(@name, 'D')]//XCUIElementTypeButton`|

[^parent]: The element type is omitted for this axis, same as for its XPath equivalent