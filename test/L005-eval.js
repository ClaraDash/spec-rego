// L005-eval: Scalars, variables, refs into input, base data and rules, calls, builtin errors strict and not,
// plain expressions. Run with `node test/L005-eval.js`. Values and modules are built by hand; a rule set's value
// is still a stub in this seed, so a ref that reaches a rule throws spec_rego_not_implemented, as designed. OPA's
// answers were probed with the v1.23.0 binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileProgram } from '../src/core/compile.js';
import { Context, Env } from '../src/core/env.js';
import { evaluate, match } from '../src/core/eval.js';
import { num } from '../src/core/number.js';
import { arrayOf, objectOf, setOf } from '../src/core/value.js';
import { jsonOf } from '../src/result.js';
import '../src/modules.js';

const S = (value) => ({ kind: 'Scalar', value });
const V = (name) => ({ kind: 'Var', name });
const R = (head, path = []) => ({ kind: 'Ref', head, path });
const termOf = (s) => (s !== null && typeof s === 'object' && typeof s.kind === 'string' ? s : S(s));
const dataRef = (...segments) => R(V('data'), segments.map(termOf));
const inputRef = (...segments) => R(V('input'), segments.map(termOf));
const expr = (term) => ({ kind: 'Expr', term, negated: false, with: [] });

function makeCtx({ modules = [], query = [], data, input, strict = false }) {
  const program = compileProgram(modules, query);
  const ctx = new Context({ program, data, input, strict });
  return { program, ctx, env: Env.of(ctx) };
}

function pairsOf(term, env) {
  return [...evaluate(term, env)].map(([value, e]) => ({
    value: jsonOf(value),
    bindings: Object.fromEntries(e.names().map((n) => [n, jsonOf(e.lookup(n))])),
  }));
}

test('scalar and var: a scalar yields its value, an unbound var nothing', () => {
  const { env } = makeCtx({ input: num('1') });
  assert.deepEqual(pairsOf(S(num('1.0')), env), [{ value: '1.0', bindings: {} }]);
  assert.deepEqual(pairsOf(V('x'), env), []);
  assert.deepEqual(pairsOf(V('x'), env.bind('x', num('7'))), [{ value: '7', bindings: { x: '7' } }]);
});

test('match var: unbound binds, bound compares', () => {
  const { env } = makeCtx({});
  assert.deepEqual([...match(V('x'), num('3'), env)].map((e) => jsonOf(e.lookup('x'))), ['3']);
  assert.deepEqual([...match(V('x'), num('3'), env.bind('x', num('3')))].length, 1);
  assert.deepEqual([...match(V('x'), num('3'), env.bind('x', num('4')))].length, 0);
});

test('expr: holds for every value but false', () => {
  const { env } = makeCtx({ input: objectOf([['t', true], ['f', false], ['n', num('1')]]) });
  assert.equal([...evaluate(expr(S(true)), env)].length, 1);
  assert.equal([...evaluate(expr(S(false)), env)].length, 0);
  assert.equal([...evaluate(expr(S(num('0'))), env)].length, 1);
  assert.equal([...evaluate(expr(inputRef('t')), env)].length, 1);
  assert.equal([...evaluate(expr(inputRef('f')), env)].length, 0);
});

test('ref: input, missing keys, and no input', () => {
  const { env } = makeCtx({
    input: objectOf([['a', arrayOf([num('10'), num('20')])], ['o', objectOf([['k', 'v']])]]),
  });
  assert.deepEqual(pairsOf(inputRef(), env), [{ value: '{"a":[10,20],"o":{"k":"v"}}', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('a'), env), [{ value: '[10,20]', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('a', num('1')), env), [{ value: '20', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('o', 'k'), env), [{ value: '"v"', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('nosuch'), env), []);
  assert.deepEqual(pairsOf(inputRef('a', num('5')), env), []);
  assert.deepEqual(pairsOf(inputRef('a', 'k', 'x'), env), []);
  const noInput = makeCtx({});
  assert.deepEqual(pairsOf(inputRef(), noInput.env), []);
  assert.deepEqual(pairsOf(inputRef('a'), noInput.env), []);
});

test('ref: a variable segment iterates input keys in compare() order', () => {
  const { env } = makeCtx({
    input: objectOf([
      ['o', objectOf([['b', num('1')], ['a', num('2')]])],
      ['arr', arrayOf([num('10'), num('20')])],
      ['s', setOf([num('3'), num('1'), num('2')])],
    ]),
  });
  assert.deepEqual(pairsOf(inputRef('o', V('k')), env), [
    { value: '2', bindings: { k: '"a"' } },
    { value: '1', bindings: { k: '"b"' } },
  ]);
  assert.deepEqual(pairsOf(inputRef('arr', V('i')), env), [
    { value: '10', bindings: { i: '0' } },
    { value: '20', bindings: { i: '1' } },
  ]);
  assert.deepEqual(pairsOf(inputRef('s', V('e')), env), [
    { value: '1', bindings: { e: '1' } },
    { value: '2', bindings: { e: '2' } },
    { value: '3', bindings: { e: '3' } },
  ]);
  assert.deepEqual(pairsOf(R(V('input'), [V('x'), V('y')]), env), [
    { value: '10', bindings: { x: '"arr"', y: '0' } },
    { value: '20', bindings: { x: '"arr"', y: '1' } },
    { value: '2', bindings: { x: '"o"', y: '"a"' } },
    { value: '1', bindings: { x: '"o"', y: '"b"' } },
    { value: '1', bindings: { x: '"s"', y: '1' } },
    { value: '2', bindings: { x: '"s"', y: '2' } },
    { value: '3', bindings: { x: '"s"', y: '3' } },
  ]);
});

test('lookup: a program value is indexed by value, never by a string on an array', () => {
  const { env } = makeCtx({
    input: objectOf([
      ['arr', arrayOf([num('10'), num('20'), num('30')])],
      ['o', objectOf([['1', 'a']])],
      ['s', setOf([num('1.0')])],
    ]),
  });
  assert.deepEqual(pairsOf(inputRef('arr', num('1.0')), env), [{ value: '20', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('arr', num('1e0')), env), []);
  assert.deepEqual(pairsOf(inputRef('arr', num('-1')), env), []);
  assert.deepEqual(pairsOf(inputRef('arr', num('1.5')), env), []);
  assert.deepEqual(pairsOf(inputRef('arr', '1'), env), []);
  assert.deepEqual(pairsOf(inputRef('o', num('1')), env), []);
  assert.deepEqual(pairsOf(inputRef('o', '1'), env), [{ value: '"a"', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('s', num('1')), env), [{ value: '1', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('s', num('1.0')), env), [{ value: '1.0', bindings: {} }]);
  assert.deepEqual(pairsOf(inputRef('s', num('2')), env), []);
});

test('lookup: a base document is indexed by the key text', () => {
  const { env } = makeCtx({
    data: objectOf([
      ['a', arrayOf([num('10'), num('20')])],
      ['b', objectOf([['1', 'x'], ['1.0', 'y']])],
    ]),
  });
  assert.deepEqual(pairsOf(dataRef('a', '1'), env), [{ value: '20', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('a', '01'), env), [{ value: '20', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('a', '1.0'), env), [{ value: '20', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('a', '1e0'), env), []);
  assert.deepEqual(pairsOf(dataRef('a', '1.5'), env), []);
  assert.deepEqual(pairsOf(dataRef('a', '-1'), env), []);
  assert.deepEqual(pairsOf(dataRef('a', '10'), env), []);
  assert.deepEqual(pairsOf(dataRef('a', num('1.0')), env), [{ value: '20', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('a', num('1e0')), env), []);
  assert.deepEqual(pairsOf(dataRef('b', num('1')), env), [{ value: '"x"', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('b', num('1.0')), env), [{ value: '"y"', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('b', num('1e0')), env), []);
  assert.deepEqual(pairsOf(dataRef('b', '1.0'), env), [{ value: '"y"', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef('b', true), env), []);
  assert.deepEqual(pairsOf(dataRef('b', null), env), []);
});
