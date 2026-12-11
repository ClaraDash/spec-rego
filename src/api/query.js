// L001-api: running the query body of a compiled program and shaping its rows (DESIGN.md "The pipeline", "The
// public API"). A row is one env the query body yields: the value of each top-level query expression and the binding
// of each variable the query names (never a `_` or a name the program made up).

import { InternalError } from '../core/errors.js';
import { Env } from '../core/env.js';
import { evalBody, evaluate, first } from '../core/eval.js';
import { holds } from '../core/value.js';

// The prefix of the names the parser gives each `_` (`_$<n>`).
const GENERATED = '_$';

// The variables the query body `body` names, in first-seen order: every Var term's name but a generated `_$<n>` (or
// a bare `_`), and but a call's function name, which is no variable.
export function queryVariables(body) {
  const names = [];
  const seen = new Set();
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    if (node.kind === 'Var') {
      if (node.name !== '_' && !node.name.startsWith(GENERATED) && !seen.has(node.name)) {
        seen.add(node.name);
        names.push(node.name);
      }
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (node.kind === 'Call' && key === 'fn') continue;
      walk(value);
    }
  };
  walk(body);
  return names;
}

// Whether evaluating `term` under `env` can iterate: it holds a ref whose path names a variable unbound in `env`.
// A ref's keys are walked in compare() order, one pair per key; a call's output variable is matched, not evaluated,
// so it does not count, and neither does a bare variable, which takes no value of its own.
export function termIterates(term, env) {
  if (Array.isArray(term)) return term.some((item) => termIterates(item, env));
  if (term === null || typeof term !== 'object') return false;
  if (term.kind === 'Ref') {
    if (term.path.some((segment) => segment.kind === 'Var' && !env.isBound(segment.name))) return true;
    return termIterates(term.head, env) || term.path.some((segment) => termIterates(segment, env));
  }
  for (const [key, value] of Object.entries(term)) {
    if (term.kind === 'Call' && key === 'fn') continue;
    if (termIterates(value, env)) return true;
  }
  return false;
}

// The value of the top-level literal `literal` under `env`: the value of its term, or true for a literal that is no
// expression (some, every, not, ...), which holds by construction under an env its evaluation yielded.
export function expressionValue(literal, env) {
  if (literal.kind !== 'Expr') return true;
  const pair = first(literal.term, env);
  if (pair === undefined) throw new InternalError(`no value for ${literal.text}`);
  return pair[0];
}

// One row of the query body `body` under `env`, its expressions the `values` in order and its bindings the named
// variables bound in `env`; a row with no binding carries no bindings key.
function rowOf(body, names, env, values) {
  const expressions = body.map((literal, index) => ({ text: literal.text, value: values[index] }));
  const bindings = {};
  let bound = false;
  for (const name of names) {
    const value = env.lookup(name);
    if (value !== undefined) {
      bindings[name] = value;
      bound = true;
    }
  }
  return bound ? { expressions, bindings } : { expressions };
}

// Whether the query body `body` is the one expression OPA's capture rewrite keeps whole: a single Expr literal,
// neither negated nor with modifiers.
function isSingleExpression(body) {
  return body.length === 1 && body[0].kind === 'Expr' && !body[0].negated && body[0].with.length === 0;
}

// In strict mode a builtin error set aside during evaluation stops the whole query with the first such error;
// out of strict mode the set-aside errors are ignored and the rows stand.
export function checkStrict(ctx) {
  if (ctx.strict && ctx.builtinErrors.length > 0) throw ctx.builtinErrors[0];
}

// The rows of the query body of `program` under `ctx`, in the order the body yields them (resultSet sorts them).
// A single ground expression keeps its one value even when it is false (`false`, `1 == 2`, `data.users.a` over a
// false `a`); an iterating expression's false values fail their rows, as every expression's do in a longer query
// (`data.users[i]` over `{a: false}` yields no row at all, over `{a: false, b: 1}` only the `b` row). Verified
// against OPA v1.23.0; see docs/leaves/L001-api.md.
export function queryRows(program, ctx) {
  const body = program.query;
  const names = queryVariables(body);
  const start = Env.of(ctx);
  const rows = [];
  if (isSingleExpression(body)) {
    const pairs = [...evaluate(body[0].term, start)];
    const keep = termIterates(body[0].term, start) || pairs.length !== 1
      ? pairs.filter(([value]) => holds(value))
      : pairs;
    for (const [value, env] of keep) rows.push(rowOf(body, names, env, [value]));
    return rows;
  }
  for (const env of evalBody(body, start)) {
    rows.push(rowOf(body, names, env, body.map((literal) => expressionValue(literal, env))));
  }
  return rows;
}
