---
title: XPath Extension Functions
---

The XCUITest driver's [XPath locator strategy](./locator-strategies.md#xpath) supports XPath 2–style
string extension functions on top of the existing XPath 1.0 evaluator. They are evaluated inside
WebDriverAgent (`libxml2`), and work in both standalone expressions and predicates inside element
queries.

Note that these functions do not make XPath locators more performant - it is still recommended to
use [predicate string](../guides/ios-predicate.md) or [class chain](../guides/ios-class-chain.md)
locators if possible.

!!! warning "XPath 1.0 Baseline"

    Only the functions listed below are implemented - full XPath 2.0 syntax is not supported.

## Supported Extensions

### `lower-case`

| Signature | Returns |
| --- | --- |
| `lower-case(input)` | `string` |

Converts `input` to lowercase using the system locale rules.

#### Examples

```
//XCUIElementTypeButton[lower-case(@label) = 'alerts']
```

### `upper-case`

| Signature | Returns |
| --- | --- |
| `upper-case(input)` | `string` |

Converts `input` to uppercase using the system locale rules.

#### Examples

```
//XCUIElementTypeButton[upper-case(@label) = 'TOUCH']
```

### `ends-with`

| Signature | Returns |
| --- | --- |
| `ends-with(input, suffix)` | `boolean` |

Tests whether `input` ends with `suffix`.

The value of `suffix` only supports literal strings, not regex.

#### Examples

```
//XCUIElementTypeButton[ends-with(@label, 'ing')]
```

### `matches`

| Signature | Returns |
| --- | --- |
| `matches(input, pattern, flags?)` | `boolean` |

Tests whether `input` matches a regular expression specified by `pattern`. Optional
[flags](#regular-expression-flags) can be provided in `flags`.

The value of `pattern` is based on [`NSRegularExpression`](https://developer.apple.com/documentation/foundation/nsregularexpression).

#### Examples

```
//XCUIElementTypeButton[matches(@label, '^Alerts$')]
//XCUIElementTypeButton[matches(@label, '^alerts$', 'i')]
```

### `replace`

| Signature | Returns |
| --- | --- |
| `replace(input, pattern, replacement, flags?)` | `string` |

Finds substrings in `input` that match a regular expression specified by `pattern`, and replaces
them using a template specified by `replacement`. Optional [flags](#regular-expression-flags) can
be provided in `flags`.

The value of `pattern` is based on [`NSRegularExpression`](https://developer.apple.com/documentation/foundation/nsregularexpression),
while `replacement` follows the [`NSRegularExpression` replacement syntax](https://developer.apple.com/documentation/foundation/nsregularexpression?language=objc#Template-Matching-Format).

#### Examples

```
//XCUIElementTypeButton[replace(@label, ' ', '') = 'Deadlockapp']
replace(//XCUIElementTypeOther/@value, '-', '_')
```

### `tokenize`

| Signature | Returns |
| --- | --- |
| `tokenize(input, pattern?)` | sequence |

Splits `input` into a sequence of tokens. By default, `input` is split on whitespace, but this can
optionally be changed by specifying a regular expression in `pattern`.

The result must be consumed by [`string-join`](#string-join) and cannot be used elsewhere - this
avoids temporary XML node-sets in the XPath 1.0 engine.

The value of `pattern` is based on [`NSRegularExpression`](https://developer.apple.com/documentation/foundation/nsregularexpression).

#### Examples

```
tokenize(//XCUIElementTypeOther/@value, '-')
```

### `string-join`

| Signature | Returns |
| --- | --- |
| `string-join(sequence, separator)` | `string` |

Joins the tokens in `sequence` (returned by [`tokenize`](#tokenize)) using `separator`.

#### Examples

```
string-join(tokenize(//XCUIElementTypeOther/@value, '-'), '|')
//XCUIElementTypeButton[string-join(tokenize(@label, ' '), '-') = 'Deadlock-app']
```

## Regular Expression Flags

The following regular expression flags are supported in the [`matches`](#matches) and [`replace`](#replace)
functions. They are based on the [flags supported in `NSRegularExpression`](https://developer.apple.com/documentation/foundation/nsregularexpression?language=objc#Flag-Options).

| Flag | `matches` | `replace` | Meaning |
| --- | --- | --- | --- |
| `i` | :white_check_mark: | :white_check_mark: | Case-insensitive |
| `m` | :white_check_mark: | :white_check_mark: | Multiline (`^` / `$` match line boundaries) |
| `s` | :white_check_mark: | :white_check_mark: | Dot matches newlines |
| `x` | :white_check_mark: | :white_check_mark: | Ignore whitespace in the pattern |
| `q` | :x: | :white_check_mark: | Quote metacharacters (literal pattern) |

Invalid flag combinations cause the XPath expression to fail evaluation.

## Error Handling

- **Invalid arity** (wrong number of arguments) fails the XPath evaluation.
- **Invalid regular expressions** or **invalid flags** fail the XPath evaluation.
- When used for element lookup, failures surface as an invalid XPath error from WebDriverAgent
  (`FBInvalidXPathException`).

## More Information

- [WebDriverAgent PR #1144](https://github.com/appium/WebDriverAgent/pull/1144) — implementation and tests
- [Locator Strategies](./locator-strategies.md) — strategy overview and performance notes
- [Element Attributes](./element-attributes.md) — attribute names available in XPath (`@label`, `@name`, etc.)
