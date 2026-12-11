# L005-eval — scalars, variables, refs, calls, plain expressions

`src/eval/eval.js` registers the node evaluators `Scalar`, `Var`, `Ref`, `Call`, `Expr` and the
`Var` matcher, and exports `evalArgs(terms, env)`, `dataAt(path, env)` and `checkBaseConflicts`.
Helpers live in `src/eval/eval/`: `lookup.js` (the two lookups), `conflicts.js` (the base conflict
check), `refs.js` (the Ref evaluator, the three walkers, extent and merge), `calls.js` (the Call
evaluator and `evalArgs`).

## Terms

- A `Scalar` yields its value; a `Var` yields its bound value and nothing when unbound. `match`
  on a `Var` binds when unbound and compares with `equal` when bound. An `Expr` holds for each
  value of its term that `holds` (every value but `false`).
- `evalArgs` evaluates argument terms left to right, every combination of their values backtracked,
  yielding `[values, env]` pairs. It is lazy, as every evaluator here is: a consumer may stop early.

## Refs: three walkers

A ref walks from the tree's root, segment by segment (`walkData`), from a program value
(`walkValue`: the input, a rule's value, a local) or from a base document value (`walkStore`).
A node holding rules gives its rule set's value through `ruleOf(kind)` (cached in `ctx.cache` by
the rule set's path: numbers by their text, anything else by `keyOf`), and the rest of the ref
walks into that value; a function rule used as a ref is undefined. A node holding no rules follows
its child for a ground segment, or falls to the base document; a ref ending at such a node gives
the base merged with the node's extent. A variable segment iterates the keys in `compare()` order
(object keys, array indices ascending, set elements); after a rule value the walk continues in the
value, after a base value it continues under store semantics.

An object rule set with a ground segment after it is asked for that key alone
(`ruleOf('object').lookup`, when the entry carries one): a conflict on another key raises nothing
there, while the whole value and a variable segment raise it; a key the rule set leaves undefined
is looked for among the node's children. In this seed the `object` entry is still a stub with no
`lookup`, so the whole-value path runs and throws `spec_rego_not_implemented`, as designed.

`dataAt(path, env)` is the value at a ground `data` path (keys), rules evaluated, or `undefined`.

## The two lookups

A program value is indexed as OPA's `ast.Value` Get: an array takes an integer-valued number with
no exponent in its text (`1.0` and `-0` index, `1e0` and `1.5` do not), never a string; an object
takes a key by value; a set takes an element and answers the key asked for (`{1.0}[1]` is `1`).
A base document is read as OPA's store reads a path: an array takes a string or a number whose
text is integer-valued (`"1"`, `"01"`, `1.0` index; `1e0`, `1.5`, `" 1"`, `"-1"` do not), an object
takes the key of the asked text (`1` finds `"1"`, `1.0` finds `"1.0"` but not `"1"`), and a boolean
or null key finds nothing.

## Extent, merge, base conflicts

- A node's extent is an object of every child's value (a function rule contributes nothing, an
  undefined child is omitted); two children with equal key values make the extent undefined, and
  the parent omits such a child. The extent hook (`hookOf('extent')`) is used when it is landed;
  until then the extent is built from the tree (the hook is still a stub, recognised by its
  `spec_rego_not_implemented` throw).
- Base and virtual documents merge recursively, the base winning on a key and when not both
  objects. The merge hook (`hookOf('merge')(base, node, ctx)`) is used when landed, else the local
  merge. A ref ending at (or walking through) a rule-set node takes the rule value outright, with
  no merge and no base fallback.
- `checkBaseConflicts(program, data)`: a rule set whose path is all strings conflicts with the
  base when the base has a value at that path, or when the walk there is blocked by a non-object;
  every conflicting rule set is reported (`rego_compile_error: conflicting rule for data path
  <a/b> found`), in file-name module order then rule order. Paths with a number segment are never
  checked. L001-api should call it after compiling, before evaluating; the evaluation core also
  runs it lazily, once per context, on the first data ref — which covers data-touching queries
  only. A query that never touches `data` (for example `input`) does not trigger the lazy check,
  although OPA reports the conflict for it too.

## Calls

A special (`eq`, `assign`, `internal.member_2`, `internal.member_3`) gets the call itself and
yields envs; its errors propagate (they are not builtin errors). A builtin is called once per
tuple of argument values (`fn(args, {name, ctx})`, or `relation(args, {name, ctx})` iterated). With
one argument more than the catalogue's arity, the last argument is an output: it is **not**
evaluated, the result is matched against it. A function goes to the `function` rule entry, its
output argument matched alike; the function's arity is its first rule's argument count. A builtin
call returning `undefined` is undefined; a result of `false` does not hold, as any `false` value.

A builtin's own error (`eval_type_error` or `eval_builtin_error`) is set aside in
`ctx.builtinErrors` and the call is undefined, so evaluation continues and other rows are still
produced. Any other `RegoError` a builtin throws (a stub's `spec_rego_not_implemented` included)
is not a builtin error and propagates. In strict mode the first such error is
the whole answer, so it is thrown at once: a lazily-detected conflict error after it must not
win, and OPA's `--strict-builtin-errors` probes confirm the builtin error is the answer either
way round. A call with no resolved target is a wiring error (`InternalError`).

## Tests

- `test/L005-eval.js` (7 tests): scalar and var, var matching, expressions, refs over input
  (including variable segments in `compare()` order), the two lookups.
- `test/L005-eval-data.js` (17 tests): extent, merge, the base conflict check (including the
  lazy check and the number-segment skip), variable segments over data (store keys first, then
  tree children, a tree child whose key value the base already has skipped), `dataAt`, `evalArgs`,
  calls (stub builtin errors strict and not, output arguments, specials, function calls, a call
  with no target), and the colliding-extent cases.
- `/tmp/e2e-check.mjs` (not committed): 8 end-to-end cases through L003's real parser — package
  extent, input iteration, base+package merge, a rule ref (not-implemented in the seed, as
  designed), the shadow error, the base conflict, store index `"01"`, value index `1e0` — all
  agreeing with OPA v1.23.0.

## Known deviations and open items

- Two tree children with equal key values but different texts (`p[1]` and `p[1.0]`): OPA's
  variable iteration over them yields two rows with the first child's key and value both times; this
  implementation yields each child's own key and value. Direct refs, the whole extent (undefined)
  and the base merge all agree with OPA.
- Rule evaluation is other leaves': any ref reaching a rule set throws `spec_rego_not_implemented`
  in this seed (the rule entries are stubs), including a rule set's whole value and its extent.
  Rule values are cached in `ctx.cache`; `with` derives a fresh context with a fresh cache.
- The lazy base check does not run for queries that never touch `data`; L001-api must call
  `checkBaseConflicts` eagerly (see above).
- Conflict detection inside a rule set is its own leaf's (L007): a builtin error recorded in
  non-strict mode is reported by L001 after evaluation, and a conflict error thrown while a
  builtin error is already set aside propagates first, as OPA's strict probes show.
