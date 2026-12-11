// L005-eval: The evaluation core: scalars, variables, refs into input, base data and rules, calls with their output
// argument, builtin errors strict and not, plain expressions. Its row is in DESIGN.md "Leaves".

import { evaluate } from '../core/eval.js';
import { defineMatch, defineNode } from '../core/registry.js';
import { equal, holds } from '../core/value.js';
import { evalArgs as evalArgsImpl, evalCall } from './eval/calls.js';
import { checkBaseConflicts } from './eval/conflicts.js';
import { dataAt as dataAtImpl, evalRef } from './eval/refs.js';

export { checkBaseConflicts };

/** A Scalar yields its value. */
function* evalScalar(term, env) {
  yield [term.value, env];
}

/** A Var yields its bound value, and nothing when it is unbound. */
function* evalVar(term, env) {
  const value = env.lookup(term.name);
  if (value !== undefined) yield [value, env];
}

/** A Var matches by binding when unbound, and by comparing when bound. */
function* matchVar(term, value, env) {
  const bound = env.lookup(term.name);
  if (bound !== undefined) {
    if (equal(bound, value)) yield env;
  } else {
    yield env.bind(term.name, value);
  }
}

/** An Expr holds for each value of its term that holds (every value but `false`). */
function* evalExpr(expr, env) {
  for (const [value, e] of evaluate(expr.term, env)) {
    if (holds(value)) yield e;
  }
}

defineNode('Scalar', evalScalar);
defineNode('Var', evalVar);
defineNode('Ref', evalRef);
defineNode('Call', evalCall);
defineNode('Expr', evalExpr);
defineMatch('Var', matchVar);

// evalArgs(terms, env): every [values, env] of the argument terms, left to right.
export function evalArgs(terms, env) {
  return evalArgsImpl(terms, env);
}

// dataAt(path, env): the value at the ground `data` path `path` (keys), rules evaluated, or undefined.
export function dataAt(path, env) {
  return dataAtImpl(path, env);
}
