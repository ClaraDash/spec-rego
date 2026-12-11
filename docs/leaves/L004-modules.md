# L004-modules — packages, the rule tree, resolved names and calls

`src/compiler/modules.js` registers the `modules` stage (`defineStage('modules', modulesStage)`) and
exports `treeNodeAt(tree, path)`. Helpers live in `src/compiler/modules/`: `tree.js` (nodes, placement,
the ground prefix, the package path), `locals.js` (the names a rule, a body or a term declares),
`calls.js` (call target resolution), `rewrite.js` (scope-aware ref rewriting and call resolution).

## The stage

Modules are taken in file-name order (`module-10.rego` before `module-2.rego`, plain string order):
that order decides conflict-message order and which definition comes first. The tree is built first
(a package with no rules is still a node, so `data.test` over `package test` alone is `{}`), then
every rule name and every call is resolved, and only then are the stage's errors thrown together.

A node is `{key, path, children, rules}`: `key` the Rego value of its segment (`null` at the root),
`path` the keys from the root, `children` a `Map` from the key as written (a number by its text, so
`p[1]` and `p[1.0]` are different children; any other key by `keyOf`), `rules` the node's rule set
or `null`. A rule set is `{path, kind, rules, default}`: the rules at that path (a default rule stays
in `rules` and the first of them hangs off `default`), their kind (the first rule's), and their
`default` rule or `null`. A rule's place is its package path, its head name, then its head ref's
ground prefix: `package a.b` with `p.q[x] := 1` puts an `object` rule set at `a.b.p.q`.

`treeNodeAt(tree, path)` walks the children with the same key function (a number by its text);
missing is `undefined`.

## The stage's errors

Only the errors OPA's compiler reports at this stage, verified against the v1.23.0 binary: a rule
named `data` or `input` — `rules must not shadow data (use a different rule name)` (and likewise
for `input`), `rego_compile_error`, every one of them, in source order. A name in a later segment
(`p.data := 1`) is fine. Kind mixes, several defaults, arity differences, a rule clashing with a
sub-package, undefined functions and arity mismatches are later stages' (L034, L035) and are not
reported here; two identical rules are no error at all.

## Ref rewriting

A ref whose head names a rule of its package becomes the full data ref of that rule
(`p.q` in `package test` becomes `data.test.p.q`), and a bare variable naming a rule becomes that
ref (`q := p` becomes `q := data.test.p`). A head variable naming a rule is rewritten the same way
(`p[x] := 2` with a rule `x` keys by the rule's value). A name is only rewritten when no enclosing
scope shadows it: function arguments, head variables, `:=` targets, `some` variables and
`some`/`every` key and value variables all shadow rule names. `=` operands are uses (a variable
naming a rule there is rewritten); an assign left-hand side is a declaration (never rewritten).
Comprehensions, `every` bodies and negated literals have scopes of their own, chained to the
rule's: `[p | p := 2]` keeps `p` a local, `[x | x := p]` reads the rule `p`. Imports are not
rewritten; neither is the query (it has no package).

## Call resolution

A call's `target` is `{kind: 'builtin', name}` for a catalogue name, `{kind: 'function', path}` for
a rule set in the tree, or `null` (the functions stage reports it). A function wins over a builtin
when a rule of that name is defined in the current package (`count(x) := 99` makes `count([1,2,3])`
a function call); a local of that name wins over both, so the call is left unresolved. A dotted
name is resolved by its head name only: `object.get(...)` with a rule `object` becomes a call to
`data.test.object.get` (unresolved — the builtin does not win), and `f.g(1)` with a rule `f` a call
to `data.test.f.g`. A data-headed call reaches any rule set in a module body, but only a function
rule set in a query; a bare call in a query never reaches a package function (its package path is
empty). `eq`, `assign` and `internal.member_2`/`internal.member_3` resolve to their builtins; the
evaluation side tells specials apart with `specialOf`.

## Tests

- `test/L004-modules.js` (18 tests): tree building and placement, numbers by their text, module
  file-name order, identical rules, default rules, shadow errors, call resolution (builtin, function
  over builtin, data-headed in body and query, locals shadowing, dotted names, `eq`/`assign`).
- `test/L004-modules-refs.js` (10 tests): ref rewriting (bare variables, ref heads, `=` operands,
  assign left-hand sides), locals shadowing, comprehension scopes, function arguments, head
  variables naming rules, `else` chains.

## Known issues and open items

- A program with both a shadow error and a base conflict: OPA reports both (shadow first);
  this pipeline reports only the shadow error, because the stage throws and the base check (which
  needs the tree and the data) never runs. The base check is L005's `checkBaseConflicts`, for L001
  to call after compiling.
- A rule named `assign` (or `eq`, `internal.member_2`): the uniform function-first resolution
  would make `x := 1` a call to that rule. OPA's treatment of a same-named rule for an operator
  call was not probed; no G01 case defines such a rule.
- `package data` and `package data.test` put the rule at `data.data.p` / `data.data.test.p`
  (the package path is the written ref's segments under `data`); that is the parser's reading of
  the package ref, taken here as given.
