// L001-api: rego({modules, data, input, query, strict}) and its pieces. Run with `node test/L001-api.js`.
// The lexer, parser and evaluation core are still stubs (parallel work), so rego() itself is only reachable as far
// as an undefined query; the query flow is tested here through queryRows over hand-built programs, with small test
// evaluators registered for synthetic term kinds (TestNum, TestMulti, TestCall, TestEmpty, TestExpr). The same flow
// over real-shaped Ref/Var/Call/Expr ASTs is test/L001-api-rows.js, which registers its own evaluators for those
// kinds instead of loading the stubs through src/index.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Context, Env } from '../src/core/env.js';
import { InternalError, RegoError, regoError } from '../src/core/errors.js';
import { evaluate, match } from '../src/core/eval.js';
import { num } from '../src/core/number.js';
import { defineNode } from '../src/core/registry.js';
import { EMPTY_OBJECT, equal, holds } from '../src/core/value.js';
import { readData, readInput, readJSON } from '../src/api/documents.js';
import { checkStrict, expressionValue, queryRows, queryVariables, termIterates } from '../src/api/query.js';
import { jsonOf } from '../src/result.js';
import { rego } from '../src/index.js';

// --- test evaluators for synthetic term kinds (no other leaf's kind, so no clash with the stubs) ---------------

defineNode('TestNum', function* (term, env) {
  yield [term.value, env];
});
defineNode('TestEmpty', function* () {
  // A term that is undefined: no pair at all.
});
defineNode('TestMulti', function* (term, env) {
  for (const [value, key] of term.pairs) yield [value, env.bind(term.variable.name, key)];
});
defineNode('TestCall', function* (term, env) {
  yield [true, env.bind(term.out.name, term.result)];
});
defineNode('TestExpr', function* (literal, env) {
  // An Expr literal's evaluator: the envs under which its term's value holds.
  for (const [value, e] of evaluate(literal.term, env)) if (holds(value)) yield e;
});

const scalar = (value) => ({ kind: 'Scalar', value, text: String(value) });
const varTerm = (name) => ({ kind: 'Var', name, text: name });
const ref = (head, path) => ({ kind: 'Ref', head, path, text: 'ref' });
const expr = (term, text) => ({ kind: 'Expr', term, text, negated: false, with: [] });
const programOf = (body, data = EMPTY_OBJECT, input = undefined, strict = false) => {
  const program = { modules: [], query: body, tree: null };
  return { program, ctx: new Context({ program, data, input, strict }) };
};

test('rego: an undefined query is []', () => {
  assert.equal(rego({ query: undefined }), '[]');
  assert.equal(rego(), '[]');
  assert.equal(rego({ query: undefined, data: '{bad' }), '[]');
  assert.equal(typeof rego, 'function');
  assert.equal(RegoError.name, 'RegoError');
});

test('readData and readInput: JSON texts, defaults, errors', () => {
  assert.equal(jsonOf(readData(undefined)), '{}');
  assert.equal(jsonOf(readData('{"a": 1}')), '{"a":1}');
  assert.equal(jsonOf(readData('{}')), '{}');
  assert.equal(readInput(undefined), undefined);
  assert.equal(jsonOf(readInput('42')), '42');
  assert.equal(jsonOf(readInput('"hi"')), '"hi"');
  assert.equal(jsonOf(readJSON('null')), 'null');
  assert.throws(() => readData('[1]'), (e) => e instanceof RegoError && e.code === 'rego_compile_error'
    && e.message === 'document must be of type object');
  assert.throws(() => readData('{bad'), (e) => e instanceof RegoError && e.code === 'rego_parse_error');
  assert.throws(() => readData(''), (e) => e instanceof RegoError && e.code === 'rego_parse_error');
  assert.throws(() => readInput('not json'), (e) => e instanceof RegoError && e.code === 'rego_parse_error');
  assert.throws(() => readJSON('{bad'), (e) => e instanceof RegoError && e.code === 'rego_parse_error');
});

test('queryVariables: the names a query names, generated and function names left out', () => {
  const body = [
    expr(ref(varTerm('data'), [scalar('users'), varTerm('i')]), 'data.users[i]'),
    expr({
      kind: 'Call',
      fn: ref(varTerm('count'), []),
      args: [varTerm('xs'), varTerm('n')],
      target: null,
      infix: null,
      text: 'count(xs, n)',
    }, 'count(xs, n)'),
    expr(varTerm('_$1'), '_'),
  ];
  assert.deepEqual(queryVariables(body), ['data', 'i', 'xs', 'n']);
  assert.deepEqual(queryVariables([]), []);
  assert.deepEqual(queryVariables([expr(varTerm('_$2'), '_')]), []);
});

test('termIterates: a ref with an unbound variable in its path, and nothing else', () => {
  const { ctx } = programOf([]);
  const start = Env.of(ctx);
  assert.equal(termIterates(ref(varTerm('data'), [scalar('users'), varTerm('i')]), start), true);
  assert.equal(termIterates(ref(varTerm('data'), [scalar('users'), scalar('a')]), start), false);
  assert.equal(termIterates(ref(varTerm('input'), [ref(varTerm('input'), [scalar('a')])]), start), false);
  assert.equal(
    termIterates(ref(varTerm('data'), [scalar('users'), ref(varTerm('data'), [scalar('keys'), varTerm('k')])]), start),
    true,
  );
  assert.equal(termIterates({ kind: 'Call', fn: ref(varTerm('count'), []), args: [varTerm('n')], text: 'c' }, start), false);
  assert.equal(
    termIterates({ kind: 'Call', fn: ref(varTerm('f'), []), args: [ref(varTerm('data'), [scalar('users'), varTerm('i')])], text: 'c' }, start),
    true,
  );
  assert.equal(termIterates(scalar(false), start), false);
  const bound = start.bind('i', 'a');
  assert.equal(termIterates(ref(varTerm('data'), [scalar('users'), varTerm('i')]), bound), false);
});

test('expressionValue: an Expr term first, any other literal true', () => {
  const { ctx } = programOf([]);
  const env = Env.of(ctx);
  assert.equal(expressionValue(expr({ kind: 'TestNum', value: num('1') }, '1'), env).text, '1');
  assert.equal(expressionValue(expr({ kind: 'TestNum', value: false }, 'false'), env), false);
  assert.equal(expressionValue({ kind: 'Some', vars: [], text: 'some x', negated: false, with: [] }, env), true);
  assert.throws(
    () => expressionValue(expr({ kind: 'TestEmpty' }, 'missing'), env),
    (e) => e instanceof InternalError,
  );
});

test('checkStrict: the first set-aside builtin error, strict only', () => {
  const first = regoError('eval_builtin_error', 'div: divide by zero');
  const second = regoError('eval_builtin_error', 'rem: modulo by zero');
  const strict = new Context({ program: null, data: EMPTY_OBJECT, input: undefined, strict: true, builtinErrors: [first, second] });
  assert.throws(() => checkStrict(strict), (e) => e === first);
  const lax = new Context({ program: null, data: EMPTY_OBJECT, input: undefined, strict: false, builtinErrors: [first] });
  assert.doesNotThrow(() => checkStrict(lax));
  const clean = new Context({ program: null, data: EMPTY_OBJECT, input: undefined, strict: true });
  assert.doesNotThrow(() => checkStrict(clean));
});

test('queryRows: an empty body yields one row with no expressions', () => {
  const { program, ctx } = programOf([]);
  assert.deepEqual(queryRows(program, ctx), [{ expressions: [] }]);
});

test('queryRows: a single ground expression keeps a false value', () => {
  const { program, ctx } = programOf([expr({ kind: 'TestNum', value: false }, 'false')]);
  assert.deepEqual(queryRows(program, ctx), [{ expressions: [{ text: 'false', value: false }] }]);
  const { program: p2, ctx: c2 } = programOf([expr({ kind: 'TestNum', value: num('1') }, '1')]);
  assert.deepEqual(queryRows(p2, c2), [{ expressions: [{ text: '1', value: num('1') }] }]);
});

test('queryRows: a single iterating term drops its false pairs', () => {
  const pairs = [[false, 'a'], [num('1'), 'b']];
  const { program, ctx } = programOf([expr({ kind: 'TestMulti', variable: varTerm('i'), pairs }, 't')]);
  assert.deepEqual(queryRows(program, ctx), [
    { expressions: [{ text: 't', value: num('1') }], bindings: { i: 'b' } },
  ]);
});

test('queryRows: a single call with an output argument, value true', () => {
  const { program, ctx } = programOf([expr({ kind: 'TestCall', out: varTerm('n'), result: num('2') }, 'count([1,2], n)')]);
  assert.deepEqual(queryRows(program, ctx), [
    { expressions: [{ text: 'count([1,2], n)', value: true }], bindings: { n: num('2') } },
  ]);
});

test('queryRows: a single undefined term yields no rows', () => {
  const { program, ctx } = programOf([expr({ kind: 'TestEmpty' }, 'missing')]);
  assert.deepEqual(queryRows(program, ctx), []);
});

test('queryRows: several literals run through evalBody, values true for non-Expr kinds', () => {
  const pairs = [[false, 'a'], [num('1'), 'b']];
  const body = [
    { kind: 'TestExpr', term: { kind: 'TestMulti', variable: varTerm('i'), pairs }, text: 't', negated: false, with: [] },
    { kind: 'TestExpr', term: { kind: 'TestNum', value: true }, text: 'true', negated: false, with: [] },
  ];
  const { program, ctx } = programOf(body);
  assert.deepEqual(queryRows(program, ctx), [
    { expressions: [{ text: 't', value: true }, { text: 'true', value: true }], bindings: { i: 'b' } },
  ]);
});

test('core/eval.js match(): a term evaluated and compared (used by the call evaluators)', () => {
  const { ctx } = programOf([]);
  assert.equal(equal(num('1'), num('1.0')), true);
  assert.equal([...match({ kind: 'TestNum', value: num('1') }, num('1'), Env.of(ctx))].length, 1);
  assert.equal([...match({ kind: 'TestNum', value: num('1') }, num('2'), Env.of(ctx))].length, 0);
});
