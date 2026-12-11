# L001-api — the public API

`src/index.js` exports `rego({modules, data, input, query, strict})` and `RegoError`.
`src/api/query.js` runs the query body and shapes its rows; `src/api/documents.js` reads the
`data` and `input` JSON texts. `src/modules.js` is unchanged: it already imports every module once,
so every leaf's registrations are in place before the first query runs.

## The pipeline

`rego()` follows DESIGN.md "The pipeline", in this order:

1. `parseModule(text, index)` for each module, `parseQuery(query)` for the query;
2. `compileProgram(modules, query)` — the stages the landed leaves registered, in `STAGES` order;
3. `readData(data)` (`'{}'` when absent) and `readInput(input)` (undefined when absent), both JSON
   texts read by `core/json.js` so numbers keep their exact text;
4. a fresh `Context{program, data, input, strict}` per call — no state carries between calls;
5. `queryRows(program, ctx)` — one row per env the query body yields;
6. `checkStrict(ctx)` — in strict mode the first builtin error set aside during evaluation is thrown;
7. `resultSet(rows)` — the canonical JSON text.

An undefined query is `[]` (OPA prints `{}`). A `RegoError` from any step propagates with OPA's code
and message; nothing else escapes `rego()` as a RegoError.

## The query's rows (`src/api/query.js`)

`queryRows` collects the variables the query names (`queryVariables`: every `Var` term's name except
the parser's `_$<n>` for `_` and a call's function name), then:

- **Several literals** — `evalBody` yields the envs; each literal's value is `expressionValue`: the
  first value of its term under the row env (an `Expr` whose term is a call with an output argument
  yields the call's value, `true`, with the output in bindings), or `true` for a literal that is no
  expression (`some`, `every`, `not`, ...), which holds by construction. A row with no binding carries
  no `bindings` key.
- **One expression** — OPA's capture rewrite, verified against OPA v1.23.0 (`termIterates`): a ground
  term's one value stands even when it is `false` (`false`, `1 == 2`, `data.users.a` over a false `a`,
  `input.a` over a false `a`, `object.get(data.users, "a", true)`); an iterating term's `false` values
  fail their rows (`data.users[i]` over `{a: false}` yields no row at all, over `{a: false, b: 1}`
  only the `b` row; `data.users[i] == 2`, `data.users[i] != 1`, `data.users[x] == x` and
  `plus(data.users[i], 1) == 2` behave the same way). "Iterating" means the term holds a ref whose path
  names a variable unbound in the start env — a call's output variable does not count, and neither does
  a bare variable. The deciding factor is iteration, not the number of pairs: a single-key object with
  a false value still drops the row, which the pair-count reading of the capture rule gets wrong.

## Error handling for the documents

- A `data` or `input` text that is not JSON throws a `RegoError` with code `rego_parse_error` (only the
  code is ever compared for a parse error). OPA's own load error for such a file carries no code at all,
  so no case can carry one either; the house generates no case with an illegal JSON text.
- A `data` text that parses to a non-object throws a `RegoError` with code `rego_compile_error` and
  message `document must be of type object` (OPA's message names the file, which this call has none of).
- OPA's CLI falls back to YAML and then to a raw string for an unparseable `-i` file; that is file
  loading, not the pipeline, and DESIGN.md's pipeline reads the input with `parseJSON`, so it is not
  reproduced here.

## Tests

- `test/L001-api.js` (13 tests): `rego()` with an undefined query, the document readers, variable
  collection, the iteration predicate, expression values, the strict check, and `queryRows` over
  hand-built programs with synthetic term kinds.
- `test/L001-api-rows.js` (7 tests): `queryRows` over real-shaped `Ref`/`Var`/`Scalar`/`Call`/`Expr`
  ASTs with small evaluators registered for those kinds (this file does not import `src/index.js`, so
  it does not load the L005 stubs). Expected texts are OPA v1.23.0's own answers.

## Still open

- End-to-end `rego()` over a real query needs the lexer, parser, program and evaluation core (L002–
  L005) to land; until then a real query throws their `notImplemented` error, as the seed intends.
- The strict-mode throw is unit-tested through `checkStrict`; its end-to-end path (a builtin error
  actually set aside during evaluation) needs a landed builtin and its call evaluator.
