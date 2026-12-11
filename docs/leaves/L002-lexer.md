# L002-lexer

`src/lexer/lexer.js` exports `tokenize(text) -> {tokens, comments}`.

## Tokens

A token is `{type, value, text, start, end, line, col, nl}`:

- `start`/`end` are character offsets into the source (`end` exclusive); `line`/`col` are
  1-based; `nl` is true when a newline comes between the token and the one before it. A lone
  CR counts as a newline, and CRLF counts once.
- `punct`: `value` is the punctuation text, matched longest-first from `PUNCTUATION`.
- `keyword`: one of `KEYWORDS` (`as contains default else every false if import in not null package
  some true with`). `and` and `or` are idents here.
- `ident`: `[a-zA-Z_][a-zA-Z0-9_]*`.
- `number`: `value` is a `RegoNumber` of the literal text (`1`, `1.5`, `1e3`, `1.5E-2`); a leading
  `-` belongs to the `-` token. A leading zero (`01`, `00.5`), a `.` with no digit after it (`1.`),
  an `e` with no digits after it (`1e`, `1e+`), and a letter, digit or `_` right after the number
  (`1x`, `0x10`, `1_000`) are all `rego_parse_error`, as OPA's scanner reports them.
- `string`: the decoded string. `"..."` takes the escapes `\" \\ \/ \b \f \n \r \t \uXXXX` (a
  surrogate pair is two `\u` escapes, as in JS); a raw `` `...` `` takes no escapes and may span
  lines. An unterminated string, a raw newline inside `"..."`, a control character, or a bad
  escape is a `rego_parse_error`. The token's `text` is the source slice including the quotes.
- `template`: not lexed here. A `$` is handed to the registry's `lexeme` table (L036-interpolation),
  but only when `"` or `` ` `` follows it, as OPA's scanner reads it; any other `$` is a
  `rego_parse_error`. See below.
- `eof`: `value` null, the last token, `start === end === text.length`.

Whitespace is space, tab, CR and LF. A comment runs from `#` to the end of the line; `comments`
keeps each as `{text, line, col}` with the text including the `#` and excluding the newline.

## Lexemes

A character no rule above takes is looked up in the registry's `lexeme` table; with no entry it
is a `rego_parse_error`. The lexeme is called as `lex(scanner)` with

```js
{ text, pos, line, col, nl } // the source, the offset/line/col of the character, the newline flag
```

and must return a token whose `end` is past the character; the lexer advances to that `end`
(recomputing line and column) and keeps the token with its own source slice as `text`.

## Known divergence

OPA v1.23.0 accepts `.5` as a number (its own `opa eval` then fails to marshal the value as
JSON: `cannot parse ".5" as JSON number`). This lexer does not: `.5` is a `.` token followed by
a number, and `src/core/number.js` cannot hold `.5` as a number text. A case that needs `.5`
would need a core change first.

## Tests

`test/L002-lexer.js` (`node test/L002-lexer.js`): token shapes and offsets, number texts and
rejections, string escapes and raw strings, comments, `nl`/line/col over LF, CR and CRLF, and
the `$`/`@` edges.
