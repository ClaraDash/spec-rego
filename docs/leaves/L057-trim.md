# L057-trim — trim, trim_left, trim_right, trim_prefix, trim_suffix, trim_space

`src/builtins/trim.js` implements the six string-trimming builtins with Go's semantics, as OPA
v1.23.0 calls them (topdown/builtins.go). The catalogue declares them `(string, string) => string`,
except `trim_space`, which is `(string) => string`; `src/modules.js` already imports this file, so no
wiring changes.

## Semantics

- `trim(s, cutset)`, `trim_left`, `trim_right` cut a set of Unicode code points (runes) from the
  ends of `s`. The cutset is a set, not a substring, and an empty cutset cuts nothing. Code points are
  read with `codePointAt`, never by UTF-16 code unit, so an astral character (an emoji) is one member
  of the set.
- `trim_prefix(s, prefix)` / `trim_suffix(s, suffix)` drop the affix once when it is there and leave
  `s` alone otherwise; an empty affix, or one longer than `s`, leaves `s` alone.
- `trim_space(s)` cuts Go's `unicode.IsSpace`: `'\t'`, `'\n'`, `'\v'`, `'\f'`, `'\r'`, `' '`,
  U+0085, U+00A0, and the Unicode White_Space code points U+1680, U+2000–U+200A, U+2028, U+2029,
  U+202F, U+205F, U+3000. The set is written out as code points, not taken from JavaScript's `\s`:
  `\s` also matches U+FEFF (Go does not) and misses U+0085 (Go matches it).
- A lone surrogate (a U+D800–U+DFFF code unit with no partner) cannot come out of Go: Go's JSON and
  string parsing read it as U+FFFD, so `codePoints` reads one as U+FFFD too, and a cutset holding
  U+FFFD cuts it, as Go's does.

## Errors

A non-string operand is OPA's runtime error, through `src/core/operands.js` (`operandOf`):
`eval_type_error: <name>: operand <pos> must be string but got <type>`. In non-strict mode the
evaluator sets it aside and the call is undefined; in strict mode it is thrown. A literal of the
wrong type, or the wrong number of arguments, is refused earlier by the modules stage's static
check (`rego_type_error: <name>: invalid argument(s)` / `<name>: arity mismatch`), which is the
framework's existing short form: OPA's compile error adds `have:` / `want:` detail lines, and an
array or object literal takes the runtime path instead because the static check has no type
evidence for composite terms. Both are pre-existing framework behaviour shared by every builtin
leaf, not this leaf's code.

## Tests

- `test/L057-trim.js` (15 tests): both-ends and one-end cuts, empty string and empty cutset,
  astral/emoji and combining characters, Chinese, prefix/suffix hit and miss, every one of the 25
  Go whitespace code points cut singly, U+200B and U+FEFF not cut, output-argument unification,
  literal type errors, arity errors, input-driven type errors in both modes, and the lone-surrogate
  case.
- `/tmp/l057-compare.mjs` (not committed): 126 cases run against the OPA v1.23.0 binary and
  compared letter for letter through `tools/canon.mjs` — 124 pass exactly; the other 14 are the
  framework's static-check gaps above (12 same code, message without OPA's `have:`/`want:` lines;
  2 composite literals reported at runtime instead of compile time).
- `node --test test/*.js`: 26/26 pass (15 L057 + 11 L012, no regression).
- Quality gate (`tools/gate/gate.mjs`, run locally over the three submitted files): `ok=true`,
  ESLint 0 errors 0 warnings, depcruise 0 violations, duplication under the 3% limit.
