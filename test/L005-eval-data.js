// L005-eval: Extent and merge of base data with virtual documents, the base conflict check, variable segments
// over data, dataAt, evalArgs and calls. Run with `node test/L005-eval-data.js`. Values and modules are built by
// hand; a rule set's value is still a stub in this seed, so a ref that reaches a rule throws
// spec_rego_not_implemented, as designed. OPA's answers were probed with the v1.23.0 binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileProgram } from '../src/core/compile.js';
import { Context, Env } from '../src/core/env.js';
import { evaluate } from '../src/core/eval.js';
import { num } from '../src/core/number.js';
import { arrayOf, objectOf } from '../src/core/value.js';
import { jsonOf } from '../src/result.js';
import { checkBaseConflicts, dataAt, evalArgs } from '../src/eval/eval.js';
import '../src/modules.js';

const S = (value) => ({ kind: 'Scalar', value });
const V = (name) => ({ kind: 'Var', name });
const R = (head, path = []) => ({ kind: 'Ref', head, path });
const termOf = (s) => (s !== null && typeof s === 'object' && typeof s.kind === 'string' ? s : S(s));
const dataRef = (...segments) => R(V('data'), segments.map(termOf));
const inputRef = (...segments) => R(V('input'), segments.map(termOf));
const call = (fn, args, target = null) => ({ kind: 'Call', fn, args, target, infix: null });

function rule(name, kind, opts = {}) {
  return {
    kind,
    default: opts.default ?? false,
    ref: R(V(name), opts.segments ?? []),
    args: opts.args ?? null,
    key: opts.key ?? null,
    value: opts.value ?? null,
    assign: true,
    body: opts.body ?? [],
    else: opts.else ?? null,
    module: opts.module ?? 0,
  };
}

function moduleNode(pkg, rules, index = 0) {
  return { kind: 'Module', package: dataRef(...pkg), imports: [], rules, logic: [], comments: [], index };
}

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

test('extent: a package alone is an empty object, nested as its parents', () => {
  const { env } = makeCtx({ modules: [moduleNode(['test'], [])] });
  assert.deepEqual(pairsOf(dataRef('test'), env), [{ value: '{}', bindings: {} }]);
  const nested = makeCtx({ modules: [moduleNode(['a', 'b'], []), moduleNode(['other'], [])] });
  assert.deepEqual(pairsOf(dataRef('a'), nested.env), [{ value: '{"b":{}}', bindings: {} }]);
  assert.deepEqual(pairsOf(dataRef(), nested.env), [{ value: '{"a":{"b":{}},"other":{}}', bindings: {} }]);
  const none = makeCtx({});
  assert.deepEqual(pairsOf(dataRef(), none.env), [{ value: '{}', bindings: {} }]);
});

test('merge: base data and a package extent merge, base winning on a key', () => {
  const { env } = makeCtx({
    modules: [moduleNode(['a', 'b'], [])],
    data: objectOf([['a', objectOf([['x', num('1')]])]]),
  });
  assert.deepEqual(pairsOf(dataRef('a'), env), [{ value: '{"b":{},"x":1}', bindings: {} }]);
  const scalar = makeCtx({
    modules: [moduleNode(['a', 'b'], [])],
    data: objectOf([['a', num('1')]]),
  });
  assert.deepEqual(pairsOf(dataRef('a'), scalar.env), [{ value: '1', bindings: {} }]);
  const array = makeCtx({
    modules: [moduleNode(['a', 'b'], [])],
    data: objectOf([['a', arrayOf([num('1'), num('2')])]]),
  });
  assert.deepEqual(pairsOf(dataRef('a'), array.env), [{ value: '[1,2]', bindings: {} }]);
  const perKey = makeCtx({
    modules: [moduleNode(['a', 'b'], [])],
    data: objectOf([['a', objectOf([['b', num('1')], ['c', num('2')]])]]),
  });
  assert.deepEqual(pairsOf(dataRef('a'), perKey.env), [{ value: '{"b":1,"c":2}', bindings: {} }]);
});

test('conflict: a rule set over a base value is a compile error, every one of them', () => {
  const program = compileProgram([moduleNode(['a'], [rule('x', 'complete', { value: S(num('1')) }), rule('y', 'complete', { value: S(num('2')) })])], []);
  assert.throws(
    () => checkBaseConflicts(program, objectOf([['a', objectOf([['x', num('9')], ['y', num('8')]])]])),
    (e) => e.code === 'rego_compile_error'
      && e.errors.length === 2
      && e.errors[0].message === 'conflicting rule for data path a/x found'
      && e.errors[1].message === 'conflicting rule for data path a/y found',
  );
});

test('conflict: blocked by a scalar, and an object rule with a variable key', () => {
  const blocked = compileProgram([moduleNode(['a'], [rule('b', 'complete', { value: S(num('1')) })])], []);
  assert.throws(
    () => checkBaseConflicts(blocked, objectOf([['a', num('5')]])),
    (e) => e.errors[0].message === 'conflicting rule for data path a/b found',
  );
  const objectRule = compileProgram([moduleNode(['a'], [rule('p', 'object', { segments: [V('k')], value: S(num('1')) })])], []);
  assert.throws(
    () => checkBaseConflicts(objectRule, objectOf([['a', objectOf([['p', objectOf([['z', num('1')]])]])]])),
    (e) => e.errors[0].message === 'conflicting rule for data path a/p found',
  );
});

test('conflict: a number segment is never checked', () => {
  const program = compileProgram([
    moduleNode(['a'], [
      rule('p', 'complete', { segments: [S(num('1'))], value: S('one') }),
      rule('p', 'complete', { segments: [S(num('1')), S('q')], value: S(num('2')) }),
    ]),
  ], []);
  checkBaseConflicts(program, objectOf([['a', objectOf([['p', objectOf([['1', 'x'], ['q', num('5')]])]])]]));
});

test('conflict: the lazy check runs on a data ref, not on an input-only query', () => {
  const { env } = makeCtx({
    modules: [moduleNode(['a'], [rule('x', 'complete', { value: S(num('1')) })])],
    data: objectOf([['a', objectOf([['x', num('9')]])]]),
    input: num('1'),
  });
  assert.throws(
    () => pairsOf(dataRef('nosuch'), env),
    (e) => e.code === 'rego_compile_error' && e.errors[0].message === 'conflicting rule for data path a/x found',
  );
  assert.deepEqual(pairsOf(inputRef(), env), [{ value: '1', bindings: {} }]);
});

test('ref: a variable segment over data gives store keys first, then tree children', () => {
  const { env } = makeCtx({
    modules: [moduleNode(['a', 'm'], [])],
    data: objectOf([['a', objectOf([['z', num('1')]])]]),
  });
  assert.deepEqual(pairsOf(dataRef('a', V('k')), env), [
    { value: '1', bindings: { k: '"z"' } },
    { value: '{}', bindings: { k: '"m"' } },
  ]);
  const merged = makeCtx({
    modules: [moduleNode(['a', 'b'], [])],
    data: objectOf([['a', objectOf([['b', objectOf([['x', num('1')]])]])]]),
  });
  assert.deepEqual(pairsOf(dataRef('a', V('k')), merged.env), [
    { value: '{"x":1}', bindings: { k: '"b"' } },
  ]);
  const array = makeCtx({ data: objectOf([['a', arrayOf([num('10'), num('20')])]]) });
  assert.deepEqual(pairsOf(dataRef('a', V('i')), array.env), [
    { value: '10', bindings: { i: '0' } },
    { value: '20', bindings: { i: '1' } },
  ]);
});

test('ref: after a base array, a variable segment keeps store semantics', () => {
  const { env } = makeCtx({
    data: objectOf([['a', objectOf([['b', arrayOf([num('10'), num('20')])]])]]),
  });
  assert.deepEqual(pairsOf(R(V('data'), [S('a'), V('x'), S('0')]), env), [
    { value: '10', bindings: { x: '"b"' } },
  ]);
});

test('dataAt: a ground data path, rules evaluated, missing is undefined', () => {
  const { env } = makeCtx({ data: objectOf([['a', objectOf([['b', num('5')]])]]) });
  assert.equal(jsonOf(dataAt(['a', 'b'], env)), '5');
  assert.equal(dataAt(['a', 'nosuch'], env), undefined);
  assert.equal(dataAt(['nosuch'], env), undefined);
  const withRule = makeCtx({
    modules: [moduleNode(['test'], [rule('p', 'complete', { value: S(num('1')) })])],
  });
  assert.throws(
    () => dataAt(['test', 'p'], withRule.env),
    (e) => e.code === 'spec_rego_not_implemented',
  );
});

test('evalArgs: arguments left to right, every combination backtracked', () => {
  const { env } = makeCtx({ input: arrayOf([num('10'), num('20')]) });
  const out = [...evalArgs([R(V('input'), [V('i')]), S(num('1'))], env)];
  assert.deepEqual(out.map(([values, e]) => [values.map((v) => jsonOf(v)), jsonOf(e.lookup('i'))]), [
    [['10', '1'], '0'],
    [['20', '1'], '1'],
  ]);
  assert.deepEqual([...evalArgs([], env)].map(([values]) => values), [[]]);
});

test('call: a stub builtin error propagates, it is not a builtin error', () => {
  // Only a builtin's own errors (eval_type_error, eval_builtin_error) are set aside in builtinErrors;
  // a stub's not-implemented error propagates in both modes and is never recorded there.
  const plain = makeCtx({});
  const equalCall = call(R(V('equal')), [S(num('1')), S(num('1'))], { kind: 'builtin', name: 'equal' });
  assert.throws(() => pairsOf(equalCall, plain.env), (e) => e.code === 'spec_rego_not_implemented');
  assert.equal(plain.ctx.builtinErrors.length, 0);
  const strict = makeCtx({ strict: true });
  assert.throws(
    () => pairsOf(equalCall, strict.env),
    (e) => e.code === 'spec_rego_not_implemented' && strict.ctx.builtinErrors.length === 0,
  );
});

test('call: an output argument is matched, and a stub error still propagates', () => {
  const { ctx, env } = makeCtx({});
  const withOutput = call(R(V('equal')), [S(num('1')), S(num('1')), V('x')], { kind: 'builtin', name: 'equal' });
  assert.throws(() => pairsOf(withOutput, env), (e) => e.code === 'spec_rego_not_implemented');
  assert.equal(ctx.builtinErrors.length, 0);
});

test('call: a special is called directly, its error is not set aside', () => {
  const { ctx, env } = makeCtx({});
  const assignCall = call(R(V('assign')), [V('x'), S(num('1'))], { kind: 'builtin', name: 'assign' });
  assert.throws(() => pairsOf(assignCall, env), (e) => e.code === 'spec_rego_not_implemented');
  assert.equal(ctx.builtinErrors.length, 0);
});

test('call: a function rule is a stub, and a call with no target is a wiring error', () => {
  const { env } = makeCtx({ modules: [moduleNode(['test'], [rule('f', 'function', { args: [V('x')], value: V('x') })])] });
  const fnCall = call(R(V('data'), [S('test'), S('f')]), [S(num('1'))], { kind: 'function', path: ['test', 'f'] });
  assert.throws(() => pairsOf(fnCall, env), (e) => e.code === 'spec_rego_not_implemented');
  const noTarget = call(R(V('nosuch')), [S(num('1'))], null);
  assert.throws(() => pairsOf(noTarget, env), (e) => e.name === 'InternalError');
});

test('call: a function rule used as a ref is undefined, not an error', () => {
  const { env } = makeCtx({ modules: [moduleNode(['test'], [rule('f', 'function', { args: [V('x')], value: V('x') })])] });
  assert.deepEqual(pairsOf(dataRef('test', 'f'), env), []);
});

test('ref: a rule set is a stub, so reaching one throws not-implemented', () => {
  const { env } = makeCtx({ modules: [moduleNode(['test'], [rule('p', 'complete', { value: S(num('1')) })])] });
  assert.throws(() => pairsOf(dataRef('test', 'p'), env), (e) => e.code === 'spec_rego_not_implemented');
  assert.throws(() => pairsOf(dataRef('test', 'p', V('k')), env), (e) => e.code === 'spec_rego_not_implemented');
});

test('extent: two children with equal key values make it undefined, base showing through', () => {
  const modules = [moduleNode(['a'], [
    rule('p', 'complete', { segments: [S(num('1'))], value: S('one') }),
    rule('p', 'complete', { segments: [S(num('1.0'))], value: S('uno') }),
    rule('q', 'complete', { value: S(num('2')) }),
  ])];
  const { env } = makeCtx({ modules });
  assert.deepEqual(pairsOf(dataRef('a', 'p'), env), []);
  const withBase = makeCtx({
    modules,
    data: objectOf([['a', objectOf([['p', objectOf([['1', 'x']])]])]]),
  });
  assert.deepEqual(pairsOf(dataRef('a', 'p'), withBase.env), [{ value: '{"1":"x"}', bindings: {} }]);
  const parent = makeCtx({ modules: [moduleNode(['a'], [
    rule('p', 'complete', { segments: [S(num('1'))], value: S('one') }),
    rule('p', 'complete', { segments: [S(num('1.0'))], value: S('uno') }),
  ]), moduleNode(['a', 'q'], [])] });
  assert.deepEqual(pairsOf(dataRef('a'), parent.env), [{ value: '{"q":{}}', bindings: {} }]);
});
