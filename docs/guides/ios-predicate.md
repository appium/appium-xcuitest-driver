---
title: Predicate Locator Strategy
---

The XCUITest driver supports element lookup using the [predicate string locator strategy](../reference/locator-strategies.md#predicate-string).
It is powered by XCTest and is much faster than XPath.

Predicate strings can be used to find elements only using one or more of their _own_ properties.
Properties of _other_ elements (parents/siblings/children) cannot be used in such selectors - if
those are required, prefer using the [Class Chain locator strategy](./ios-class-chain.md) instead.

The strategy can be referenced using the name `-ios predicate string`.

## General Syntax

The syntax of a predicate string selector is based on the syntax defined in Apple's [Predicate Programming Guide](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/Predicates/AdditionalChapters/Introduction.html),
though the driver aims to only support a subset of the full syntax.

A single predicate string must therefore consist of three parts:

* Left-hand expression: typically one of the supported [element attributes](../reference/element-attributes.md)
* Right-hand expression: typically one or more possible values for an element attribute
* Operator: how to compare the expressions, e.g., equality, regex match, inclusion, etc.

The order of the two expressions can also be swapped, and multiple predicate strings can also be
combined into a compound predicate.

Here are a few simple examples with their equivalent XPaths:

|Predicate string|XPath equivalent|
|---|---|
|`enabled == true`|`//*[@enabled = 'true']`|
|`label CONTAINS 'yolo'`|`//*[contains(@label, 'yolo')]`|
|`enabled == true AND label CONTAINS 'yolo'`|`//*[@enabled = 'true' and contains(@label, 'yolo')]`|

## Expression Rules

### Supported Element Attributes

Most available [element attributes](../reference/element-attributes.md) are supported in for
element lookups, except for the following:

|Attribute|Suggested substitute|
|---|---|
|`x`, `y`, `width`, `height`|[`rect`](../reference/element-attributes.md#rect)|

### Value Syntax

The driver supports multiple value types in predicate string expressions:

|<div style="width:7em">Type of value</div> |Description|
|---|---|
|Null|`NULL` or `NIL`|
|Boolean|`FALSE` or `NO` for a logical false, `TRUE` or `YES` for a logical true|
|Decimal numbers|Can be standard integer, fixed-point notation, or floating point notation with exponential (e.g. `1`, `27`, `2.71828`, `19.75`, `9.2e-5`) |
|Binary numbers|Must be prefixed with `0b` (e.g. `0b1010`)|
|Octal numbers|Can be prefixed with `0o` (e.g. `0o357`). Sequences of 3 digits can alternatively be escaped with `\` (e.g. `\123`)|
|Hexadecimal numbers|Can be prefixed with `0x` (e.g. `0xABCD`). Sequences of 2 digits can alternatively be escaped with `\x`/`\X` (e.g. `\xAB`), while Unicode numbers (4 digits) can be escaped with `\u`/`\U` (e.g. `\uABCD`)|
|Strings|Must be wrapped in single or double quotes. Both quote types are equivalent, e.g. (`"text"` is the same as `'text'`), however, they do not terminate each other  (e.g. `"a'b'c"` is equivalent to a space-separated concatenation of `a, 'b', c`)|
|Arrays|Items must be comma-separated and wrapped with curly braces (e.g. `{ 'comma', 'separated', 'literal', 'array' }`)|
|Self|Must be `SELF`. Can be used to reference the object being evaluated|

## Operator Rules

The driver supports multiple categories of predicate operators.

### Basic Comparisons

* `=` , `==` - the left-hand and right-hand expressions are equal

* `!=` , `<>` - the left-hand and right-hand expressions are not equal

* `>` - the left-hand expression is greater than the right-hand expression

* `<` - the left-hand expression is lesser than the right-hand expression

* `>=` , `=>` - the left-hand expression is greater than or equal to the right-hand expression

* `<=` , `=<` - the left-hand expression is lesser than or equal to the right-hand expression

* `BETWEEN` - the left-hand expression is between, or equal to either of, the values specified in
  the right-hand expression. The right-hand expression must be an array consisting of two items -
  the upper and lower bound (e.g. `1 BETWEEN { 0 , 33 }`).

### String Comparisons

String comparisons are by default case and diacritic sensitive, but this can be changed using a
postfix. The postfix must include both square braces, and contain the `c` character to specify
case insensitivity, and/or the `d` character to specify diacritic insensitivity:

|Default|Case insensitive|Diacritic insensitive|Fully insensitive|
|---|---|---|---|
|`value LIKE '*bar'`|`value LIKE[c] '*bar'`|`value LIKE[d] '*bar'`|`value LIKE[cd] '*bar'`|

The following string comparison operators are supported:

* `BEGINSWITH` - the left-hand expression begins with the right-hand expression:

    === "Predicate String"

        ```
        name BEGINSWITH '_XCUI:'
        ```

    === "XPath"

        ```
        //*[starts-with(@name, '_XCUI:')]
        ```

* `CONTAINS` - the left-hand expression contains the right-hand expression:

    === "Predicate String"

        ```
        label CONTAINS 'opera'
        ```

    === "XPath"

        ```
        //*[contains(@label, 'opera')]
        ```

* `ENDSWITH` - the left-hand expression ends with the right-hand expression:

    === "Predicate String"

        ```
        label ENDSWITH 'opera'
        ```

    === "XPath"

        ```
        //*[ends-with(@label, 'opera')]
        ```

* `LIKE` - the left hand expression equals the right-hand expression using a limited
  regex-style comparison - `?` and `*` are allowed as wildcard characters, where `?` matches 1
  character and `*` matches 0 or more characters:

    === "Predicate String"

        ```
        label LIKE '*Total: $*'
        ```

    === "XPath"

        ```
        //*[matches(@label, '.*Total: \$.*')]
        ```

* `MATCHES` - the left hand expression equals the right hand expression using a regex-style
  comparison according to ICU v3 (for more details see the ICU User Guide for
  [Regular Expressions](https://unicode-org.github.io/icu/userguide/strings/regexp.html)):

    === "Predicate String"

        ```
        value MATCHES '.*of [1-9]'
        ```

    === "XPath"

        ```
        //*[matches(@value, '.*of [1-9]')]
        ```

### Aggregate Operations

* `IN` - equivalent to an SQL `IN` operation, the left-hand side must appear in the collection
  specified by the right-hand side (e.g. `name IN { 'Ben', 'Melissa', 'Matthew' }`).
  The collection may be an array, set, or dictionary (for a dictionary, its values are used).

## Compound Predicate Rules

Compound predicates are created by combining two or more predicates using one of the following
operators:

* `AND` or `&&` - logical AND

* `OR` or `||` - logical OR

* `NOT` or `!` - logical NOT

The following keywords can also be used to substitute any predicate:

* `TRUEPREDICATE` - a predicate that always evaluates to `TRUE`

* `FALSEPREDICATE` - a predicate that always evaluates to `FALSE`

## Reserved Keywords

The following keywords are reserved:

`AND, OR, IN, NOT, ALL, ANY, SOME, NONE, LIKE, CASEINSENSITIVE, CI, MATCHES, CONTAINS, BEGINSWITH,
ENDSWITH, BETWEEN, NULL, NIL, SELF, TRUE, YES, FALSE, NO, FIRST, LAST, SIZE, ANYKEY, SUBQUERY,
CAST, TRUEPREDICATE, FALSEPREDICATE`

In order to use any of these keywords as a user identifier, they must be escaped using a hash
(`#`), e.g. `#CONTAINS`.
