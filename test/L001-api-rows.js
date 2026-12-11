// L001-api: queryRows over real-shaped Ref/Var/Scalar/Call/Expr ASTs. Run with `node test/L001-api-rows.js`.
// This file does NOT import src/index.js: that would load the L005-eval stubs, which already register Scalar, Var,
// Ref, Call and Expr, so instead it registers its own small evaluators for those kinds, mimicking the evaluation
// core's intended semantics for the subset these tests need (scalars, variables, refs into data and input with
// unbound variables iterating keys in compare() order, the eq/neq/assign/count/object.get/plus calls, array and
// object terms). The capture logic under test is src/api/query.js's; the expected texts are OPA v1.23.0's own
// answers, recorded in /tmp/opa-probe during implementation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '../src/core/env.js';
import { InternalError } from '../src/core/errors.js';
import { evaluate, match } from '../src/core/eval.js';
import { parseJSON } from '../src/core/json.js';
import { isInteger, num, toBigInt } from '../src/core/number.js';
import { defineMatch, defineNode } from '../src/core/registry.js';
import { arrayOf, equal, holds, objectOf } from '../src/core/value.js';
import { queryRows } from '../src/api/query.js';
import { resultSet } from '../src/result.js';
// --- the test evaluators ---
function lookup(value, key) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') return value.get(key);
  if (Array.isArray(value) && key instanceof Object && key.text !== undefined && isInteger(key)) {
    const at = toBigInt(key);
    if (at !== null && at >= 0n && at < BigInt(value.length)) return value[Number(at)];
  }
  if (value !== null && typeof value === 'object' && typeof value.has === 'function' && value.has(key)) return key;
  return undefined;
}
function keysOf(value) {
  if (value !== null && typeof value === 'object' && typeof value.keys === 'function') return value.keys();
  if (Array.isArray(value)) return value.map((_, i) => num(String(i)));
  if (value !== null && typeof value === 'object' && typeof value.values === 'function') return value.values();
  return [];
}
function* walkPath(value, path, at, env) {
  if (at === path.length) {
    yield [value, env];
    return;
  }
  const segment = path[at];
  if (segment.kind === 'Var') {
    if (env.isBound(segment.name)) {
      const next = lookup(value, env.lookup(segment.name));
      if (next !== undefined) yield* walkPath(next, path, at + 1, env);
      return;
    }
    for (const key of keysOf(value)) {
      const next = lookup(value, key);
      if (next !== undefined) yield* walkPath(next, path, at + 1, env.bind(segment.name, key));
    }
    return;
  }
  for (const [key, e] of evaluate(segment, env)) {
    const next = lookup(value, key);
    if (next !== undefined) yield* walkPath(next, path, at + 1, e);
  }
}
defineNode('Scalar', function* (term, env) {
  yield [term.value, env];
});
defineNode('Var', function* (term, env) {
  const value = env.lookup(term.name);
  if (value !== undefined) yield [value, env];
});
defineNode('Ref', function* (term, env) {
  const heads = term.head.kind === 'Var' && (term.head.name === 'data' || term.head.name === 'input')
    ? [[term.head.name === 'data' ? env.ctx.data : env.ctx.input, env]]
    : [...evaluate(term.head, env)];
  for (const [head, e] of heads) if (head !== undefined) yield* walkPath(head, term.path, 0, e);
});
defineNode('ArrayTerm', function* (term, env) {
  function* build(items, at, acc, e) {
    if (at === items.length) {
      yield [arrayOf(acc), e];
      return;
    }
    for (const [v, e2] of evaluate(items[at], e)) yield* build(items, at + 1, [...acc, v], e2);
  }
  yield* build(term.items, 0, [], env);
});
defineNode('ObjectTerm', function* (term, env) {
  function* build(entries, at, acc, e) {
    if (at === entries.length) {
      yield [objectOf(acc), e];
      return;
    }
    const [k, v] = entries[at];
    for (const [kv, e2] of evaluate(k, e)) {
      for (const [vv, e3] of evaluate(v, e2)) yield* build(entries, at + 1, [...acc, [kv, vv]], e3);
    }
  }
  yield* build(term.entries, 0, [], env);
});
defineMatch('Var', function* (term, value, env) {
  const bound = env.lookup(term.name);
  if (bound === undefined) yield env.bind(term.name, value);
  else if (equal(bound, value)) yield env;
});
function callName(call) {
  return [call.fn.head.name, ...call.fn.path.map((s) => s.value)].join('.');
}
function* evalCompare(call, env, negate) {
  const [a, b] = call.args;
  const aPairs = [...evaluate(a, env)];
  if (aPairs.length === 0) {
    for (const [bv, be] of evaluate(b, env)) {
      for (const e of match(a, bv, be)) yield [true, e];
    }
    return;
  }
  const bPairs = [...evaluate(b, env)];
  if (bPairs.length === 0) {
    for (const [av, ae] of aPairs) {
      for (const e of match(b, av, ae)) yield [true, e];
    }
    return;
  }
  for (const [av, ae] of aPairs) {
    for (const [bv, be] of bPairs) yield [negate ? !equal(av, bv) : equal(av, bv), ae === env ? be : ae];
  }
}
function* evalAssign(call, env) {
  const [target, value] = call.args;
  for (const [v, e] of evaluate(value, env)) {
    for (const e2 of match(target, v, e)) yield [true, e2];
  }
}
function countOf(value) {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'string') return [...value].length;
  if (value !== null && typeof value === 'object' && typeof value.size === 'number') return value.size;
  throw new InternalError('test evaluator: count of a scalar');
}
function* evalCount(call, env) {
  const [coll, out] = call.args;
  for (const [value, e] of evaluate(coll, env)) {
    const n = num(String(countOf(value)));
    if (out === undefined) yield [n, e];
    else for (const e2 of match(out, n, e)) yield [true, e2];
  }
}
function* evalObjectGet(call, env) {
  const [obj, key, fallback] = call.args;
  for (const [o, e] of evaluate(obj, env)) {
    for (const [k, e2] of evaluate(key, e)) {
      const found = lookup(o, k);
      if (found !== undefined) yield [found, e2];
      else for (const [d, e3] of evaluate(fallback, e2)) yield [d, e3];
    }
  }
}
function* evalPlus(call, env) {
  const [a, b] = call.args;
  for (const [av, ae] of evaluate(a, env)) {
    for (const [bv, be] of evaluate(b, ae)) yield [num(String(BigInt(av.text) + BigInt(bv.text))), be];
  }
}
defineNode('Call', function* (call, env) {
  const name = callName(call);
  if (name === 'equal') yield* evalCompare(call, env, false);
  else if (name === 'neq') yield* evalCompare(call, env, true);
  else if (name === 'assign') yield* evalAssign(call, env);
  else if (name === 'count') yield* evalCount(call, env);
  else if (name === 'object.get') yield* evalObjectGet(call, env);
  else if (name === 'plus') yield* evalPlus(call, env);
  else throw new InternalError(`test evaluator: no builtin ${name}`);
});
defineNode('Expr', function* (literal, env) {
  for (const [value, e] of evaluate(literal.term, env)) if (holds(value)) yield e;
});
// --- AST factories and the check ---
const scalar = (value) => ({ kind: 'Scalar', value, text: String(value?.text ?? value) });
const varTerm = (name) => ({ kind: 'Var', name, text: name });
const ref = (head, path) => ({ kind: 'Ref', head, path, text: 'ref' });
const dataRef = (...segments) => ref(varTerm('data'), segments.map((s) => (typeof s === 'string' ? scalar(s) : s)));
const call = (name, args, infix = null) => {
  const parts = name.split('.');
  return { kind: 'Call', fn: ref(varTerm(parts[0]), parts.slice(1).map((s) => scalar(s))), args, target: null, infix, text: name };
};
const expr = (term, text) => ({ kind: 'Expr', term, text, negated: false, with: [] });
// The result set text of the query body `body` over `dataText`/`inputText` (JSON texts).
function run(body, dataText = '{}', inputText = undefined) {
  const program = { modules: [], query: body, tree: null };
  const ctx = new Context({ program, data: parseJSON(dataText), input: inputText === undefined ? undefined : parseJSON(inputText), strict: false });
  return resultSet(queryRows(program, ctx));
}
const usersAB = '{"users": {"a": false, "b": 1}}';
const usersAFalse = '{"users": {"a": false}}';
const users12 = '{"users": {"a": 1, "b": 2}}';
test('single ground expressions keep a false value', () => {
  assert.equal(run([expr(scalar(false), 'false')]), '[{"expressions":[{"text":"false","value":false}]}]');
  assert.equal(run([expr(call('equal', [scalar(num('1')), scalar(num('2'))], '=='), '1 == 2')]), '[{"expressions":[{"text":"1 == 2","value":false}]}]');
  assert.equal(run([expr(dataRef('users', 'a'), 'data.users.a')], usersAFalse), '[{"expressions":[{"text":"data.users.a","value":false}]}]');
  assert.equal(run([expr(ref(varTerm('input'), [scalar('a')]), 'input.a')], '{}', '{"a": false}'), '[{"expressions":[{"text":"input.a","value":false}]}]');
  assert.equal(run([expr(call('object.get', [dataRef('users'), scalar('a'), scalar(true)]), 'object.get(data.users, "a", true)')], usersAFalse), '[{"expressions":[{"text":"object.get(data.users, \\"a\\", true)","value":false}]}]');
});
test('single iterating expressions drop their false rows', () => {
  assert.equal(run([expr(dataRef('users', varTerm('i')), 'data.users[i]')], usersAB), '[{"bindings":{"i":"b"},"expressions":[{"text":"data.users[i]","value":1}]}]');
  assert.equal(run([expr(dataRef('users', varTerm('i')), 'data.users[i]')], usersAFalse), '[]');
  assert.equal(run([expr(dataRef('users', varTerm('i')), 'data.users[i]')], '{"users": {"a": false, "b": false}}'), '[]');
  assert.equal(run([expr(call('equal', [dataRef('users', varTerm('i')), scalar(num('2'))], '=='), 'data.users[i] == 2')], '{"users": {"a": 1}}'), '[]');
  assert.equal(run([expr(call('neq', [dataRef('users', varTerm('i')), scalar(num('1'))], '!='), 'data.users[i] != 1')], users12), '[{"bindings":{"i":"b"},"expressions":[{"text":"data.users[i] != 1","value":true}]}]');
  assert.equal(run([expr(call('equal', [dataRef('users', varTerm('x')), varTerm('x')], '=='), 'data.users[x] == x')], users12), '[]');
  assert.equal(run([expr(call('equal', [call('plus', [dataRef('users', varTerm('i')), scalar(num('1'))]), scalar(num('2'))], '=='), 'plus(data.users[i], 1) == 2')], users12), '[{"bindings":{"i":"a"},"expressions":[{"text":"plus(data.users[i], 1) == 2","value":true}]}]');
});
test('single iterating expressions keep their true rows, with bindings', () => {
  assert.equal(run([expr(call('equal', [dataRef('users', varTerm('i')), scalar(false)], '=='), 'data.users[i] == false')], usersAFalse), '[{"bindings":{"i":"a"},"expressions":[{"text":"data.users[i] == false","value":true}]}]');
  assert.equal(run([expr(call('equal', [dataRef('users', varTerm('i')), scalar(num('1'))], '=='), 'data.users[i] == 1')], users12), '[{"bindings":{"i":"a"},"expressions":[{"text":"data.users[i] == 1","value":true}]}]');
});
test('single assign and count calls', () => {
  assert.equal(run([expr(call('assign', [varTerm('x'), scalar(num('1'))], ':='), 'x := 1')]), '[{"bindings":{"x":1},"expressions":[{"text":"x := 1","value":true}]}]');
  assert.equal(run([expr(call('assign', [varTerm('x'), dataRef('users', varTerm('i'))], ':='), 'x := data.users[i]')], usersAB), '[{"bindings":{"i":"a","x":false},"expressions":[{"text":"x := data.users[i]","value":true}]},{"bindings":{"i":"b","x":1},"expressions":[{"text":"x := data.users[i]","value":true}]}]');
  const arrayTerm = { kind: 'ArrayTerm', items: [scalar(num('1')), scalar(num('2'))], text: '[1,2]' };
  assert.equal(run([expr(call('count', [arrayTerm, varTerm('n')]), 'count([1,2], n)')]), '[{"bindings":{"n":2},"expressions":[{"text":"count([1,2], n)","value":true}]}]');
});
test('single undefined terms yield no rows', () => {
  assert.equal(run([expr(ref(varTerm('input'), []), 'input')]), '[]');
  assert.equal(run([expr(dataRef('missing'), 'data.missing')], usersAB), '[]');
  assert.equal(run([expr(ref(varTerm('input'), [scalar('f')]), 'input.f')]), '[]');
});
test('several literals: a false expression fails the row', () => {
  const body = [expr(dataRef('users', varTerm('i')), 'data.users[i]'), expr(call('equal', [varTerm('i'), scalar('b')], '=='), 'i == "b"')];
  assert.equal(run(body, usersAB), '[{"bindings":{"i":"b"},"expressions":[{"text":"data.users[i]","value":1},{"text":"i == \\"b\\"","value":true}]}]');
  const falseBody = [expr(call('assign', [varTerm('x'), scalar(num('1'))], ':='), 'x := 1'), expr(scalar(false), 'false'), expr(call('assign', [varTerm('y'), scalar(num('2'))], ':='), 'y := 2')];
  assert.equal(run(falseBody), '[]');
});
test('a whole document as one expression', () => {
  assert.equal(run([expr(dataRef('users'), 'data.users')], '{"users": {"b": 2, "a": 10, "c": 1}}'), '[{"expressions":[{"text":"data.users","value":{"a":10,"b":2,"c":1}}]}]');
});
