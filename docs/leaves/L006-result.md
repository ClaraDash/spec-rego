# L006-result — the result set

`src/result.js` exports `resultSet(rows)` and `jsonOf(value)`.

## The canonical text

`resultSet` returns the canonical JSON text of DESIGN.md "What a case compares": `JSON.stringify`'s
text, every object's keys in code point order, numbers as their exact text, the rows sorted by their
canonical texts in code point order, `[]` for no rows. A row is
`{"bindings": {...}, "expressions": [{"text": ..., "value": ...}]}`, with `bindings` left out when the
row has none; an expression keeps its place in the query's order, and `bindings` keys sort by code
point like every other key.

That text is the same text `tools/canon.mjs` writes for OPA's side (`canonicalText` over OPA's JSON),
so this file matches `canon.mjs`, not Go's `encoding/json`: Go escapes `<`, `>` and `&` (`\u003c` and
friends) and U+2028 in its raw output, but the canonical encoding decodes them back, and
`JSON.stringify` leaves them as they are. A lone surrogate is written as its `\uXXXX` escape, as
`JSON.stringify` writes it.

## Values as JSON (`jsonOf`)

- `null`, booleans as themselves; a `RegoNumber` as its exact `text` (`1.0`, `1e3`, a 30-digit integer);
  a string as `JSON.stringify` writes it.
- An array in order; a set as an array of its elements in `compare()` order (`RegoSet.values()`).
- An object: each key is written under its JSON text — a string key as itself, any other value as
  `jsonOf` of it (a number keeps its exact text, so `1.0` stays `"1.0"`; an array or a set key is its
  JSON array, `true` is `"true"`, `null` is `"null"`, an object key is its JSON object). The key texts
  sort by code point (U+FFFF before U+1F600, where UTF-16 code units would order them the other way).
  Of two keys with one JSON text, the later in `compare()` order stands, as OPA's `ast.JSON` writes
  the object into a map keyed by the JSON text (`{"1": "s", 1: "n"}` is `{"1": "s"}`, and
  `{[1,2]: "arr", "[1,2]": "str"}` is `{"[1,2]": "arr"}`).

## Tests

- `test/L006-result.js` (10 tests): scalars and exact numbers, string escaping, array and set order,
  object key order including the U+FFFF/U+1F600 case, non-string keys, the one-JSON-text collision,
  and `resultSet` (empty, bindings omitted, rows sorted, expressions in query order).
- `/tmp/opa-compare.mjs` (not committed): 34 cases run against the OPA v1.23.0 binary and compared
  letter for letter through `tools/canon.mjs`'s `resultSetText` — all 34 pass.

## Known issue found while testing (not this leaf's)

`core/value.js` `objectOf` keeps the **last** spelling of two equal keys (`objectOf([[1.0, "a"], [1,
"b"]])` is `{1: "b"}`), but DESIGN.md says an object keeps the **first** key's spelling with the last
value (`{1.0: "a", 1: "b"}` is `{1.0: "b"}`), its own doc comment says "of two equal keys the later
pair's value stands", `setOf` keeps the first spelling, and OPA itself writes `{"1.0": "b"}`.
`src/core/**` is not this leaf's to change; the fix belongs to a core pull request. `jsonOf` itself
renders whatever spelling the object holds, and is verified against OPA on values built the way OPA
produces them.
