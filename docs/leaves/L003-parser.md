# L003-parser

`src/parser/parser.js` exports `parseModule(text, index) -> Module` and `parseQuery(text) -> body`
(an array of literals). The files:

- `src/parser/parser.js` — the parser object `p`, `parseModule`/`parseQuery`, `package` and
  `import` (including which imports enable `and`/`or`).
- `src/parser/terms.js` — terms, literals, bodies and refs (`parseTerm`, `parseLiteral`,
  `parseBody`, `parseRef`, and the `k, v in xs` probe).
- `src/parser/rules.js` — rule heads, kinds, `default` and `else` chains.
- `src/parser/nodes.js` — the Scalar/Var/Ref/Call builders and `isGround`.

## The parser object

`p` (DESIGN.md "The parser") has `peek/next/at/accept/expect/fail`, `parseTerm(minPower = 0)` /
`parseLiteral()` / `parseBody(close)` / `parseRef(head)`, `text(fromToken)` (the source slice
from `fromToken` to the last consumed token — every node's `text`), and `mark()`/`reset(mark)`.
Three helpers of its own: `setStart`/`startOf` remember a node's first token (so a node built
later can still take its text from its start), and `wildName()` hands out the next `_` name
(`_$0`, `_$1`, …).

## Calling conventions for registry parse functions

The core calls a registered parse function with its token still unconsumed:

- `term` and `literal` entries get `(p, token)`;
- an `infix` entry gets `(p, left, token)` with `token` the operator;
- the `in` entry for `k, v in xs` gets `(p, left, token)` with `token` the comma, and answers
  `null` when no `in` follows (after returning to its own mark);
- a `logic` entry gets `(p, left, token)` with `left` the literal before the word.

The core builds each `INFIX` operator's `Call` itself (fn the builtin's Ref, `infix` the operator
text), except an operator with an `infix` entry, which the core calls at the operator's power.
`=`/`:=` in a literal build the `Call` of `eq`/`assign` with `infix` `'='`/`':='`.

## What the core decides

- **Terms.** Precedence climbing over `INFIX`, loosest first, all left-associative (`in` 10,
  relations 20, `|` 30, `&` 40, `+ -` 50, `* / %` 60). `-` before a number is a negative
  number; before a name it is `minus(0, <ref>)`; before anything else it is a parse error.
  `(term)` keeps its parens in `text`. A keyword followed by `.` is a ref head (`as.foo`,
  `data.foo.if.bar`). A Scalar head takes no ref suffix (`"a"[0]`, `1[0]` fail). A ref suffix
  on the next line does not continue the ref: `[` and `(` there start a new literal, while an
  infix operator on the next line continues the term (`x := 1\n- 2` is one literal). The empty
  set is the three tokens `set ( )` and goes to the `term` table's `set()` entry.
- **`k, v in xs`.** The core probes first: it reads the value term (stopping before `in`, the
  loosest operator) and, when no `in` follows, backs out to the comma and leaves the term as it
  was — so `x := 1, y := 2` fails as a parse error. Only when `in` follows is the `in` entry
  called. The probe runs at a literal's first term, an `=`/`:=` right-hand side, a rule head
  value, a `contains` element, a `with` value and a parenthesised term — never inside a list,
  where the comma is a separator (`f(k, v in xs)` stays two arguments).
- **Bodies.** Literals are separated by `;` or a newline inside `{ }`; a query's literals need
  no separator, but neither a body nor a query may end in `;`. A `with` target is a ref only
  (`with f(1) as 2` fails). `and`/`or` after a literal go to the `logic` table only when the
  module enabled that word.
- **Rules.** `[default] <ref>[(<args>)] [contains <term> | := <term> | = <term>] [if]
  [{ <body> } | <literal>] [else ...]...`. Kinds from the head: function (has args), set
  (`contains`), object (only the last segment non-ground), ref (a segment before the last
  non-ground), complete (ground throughout). A head with no value, no `contains` and no body
  stands on its own only as a function, or as `default <name>`; any other bare head is a parse
  error. A `default` rule must have a value and no body (but OPA's parser accepts
  `default p[x] := 1`, so kind is not checked for defaults). A rule head's argument list must
  take at least one argument (`p()` fails). An `else` chain hangs off a complete or function
  rule that has a body; an `else` step is `else [= | := <term>] [if] { <body> }` (or a single
  literal after `if`), and only a step with a body may be followed by another `else`.
- **Imports and logic.** An import path is `.`-separated names only (no `[term]`, no call);
  the alias is one ident. `import rego.v2` and bare `import future.keywords` enable both `and`
  and `or`; `import future.keywords.and`/`.or` enable one word each (verified against OPA).
- **Queries.** `parseQuery` returns the body; an empty body is a parse result (whether an
  empty query compiles is the compile stages', not the parser's).

## Known divergences and stub-era behaviour

- `.5` is not a number here (see `docs/leaves/L002-lexer.md`); OPA accepts it.
- `x in xs`, `k, v in xs`, `[...]`, `{...}`, `set()`, `not`/`some`/`every` literals and
  `and`/`or` bodies reach other leaves' stubs, which throw `spec_rego_not_implemented` — that
  is the stub speaking, not a parse error, and those leaves' landings replace it.

## Tests

- `test/L003-parser.js` (`node test/L003-parser.js`): queries and terms — calls, precedence,
  unary minus, refs, wildcards, body separators, `with`, `and`/`or` as idents, stub throws.
- `test/L003-parser-modules.js` (`node test/L003-parser-modules.js`): modules — package,
  imports and logic words, rule kinds, `default`, bare heads, bodies, `else` chains.
- `/tmp/xcheck.mjs` (not in the repo) cross-checked 189 accept/reject cases and 15 expression
  texts against OPA v1.23.0; the only disagreements are the `.5` divergence, the stub-era
  throws above, and OPA's CLI refusing a literally empty query string before compiling.
