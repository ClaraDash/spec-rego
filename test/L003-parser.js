// L003-parser tests, queries part: parseQuery() over terms, refs, calls, `with`, bodies and the OPA-verified
// edges (see docs/leaves/L003-parser.md). Constructs of other leaves throw that leaf's not-implemented error
// when their syntax table is reached; those throws are asserted as such. Companion file
// test/L003-parser-modules.js covers parseModule().
// Run: node test/L003-parser.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/modules.js';
import { parseQuery } from '../src/parser/parser.js';

function parseError(fn) {
  assert.throws(fn, (e) => e !== null && typeof e === 'object' && e.code === 'rego_parse_error');
}

function notImplemented(fn, leaf) {
  assert.throws(
    fn,
    (e) => e !== null && typeof e === 'object' && e.code === 'spec_rego_not_implemented' && e.message.includes(leaf),
  );
}

const expr = (q) => parseQuery(q)[0];
const termOf = (q) => expr(q).term;

function fnName(call) {
  return [call.fn.head.name, ...call.fn.path.map((s) => s.value)].join('.');
}

function refText(ref) {
  return [ref.head.name, ...ref.path.map((s) => (s.kind === 'Scalar' ? s.value : '?'))].join('.');
}

test('assign and unify build eq/assign calls with their text', () => {
  const a = termOf('x := 1');
  assert.equal(a.kind, 'Call');
  assert.equal(fnName(a), 'assign');
  assert.equal(a.infix, ':=');
  assert.equal(a.target, null);
  assert.equal(a.args[0].kind, 'Var');
  assert.equal(a.args[0].name, 'x');
  assert.equal(a.args[1].value.text, '1');
  assert.equal(expr('x := 1').text, 'x := 1');
  assert.equal(expr('x := 1').negated, false);
  assert.deepEqual(expr('x := 1').with, []);
  const e = termOf('x = 1');
  assert.equal(fnName(e), 'eq');
  assert.equal(e.infix, '=');
  assert.equal(expr('x = 1').text, 'x = 1');
});

test('precedence climbing is left-associative with the loosest first', () => {
  const plus = termOf('1 + 2 * 3');
  assert.equal(fnName(plus), 'plus');
  assert.equal(fnName(plus.args[1]), 'mul');
  assert.equal(termOf('1 * 2 + 3').args[0].kind, 'Call');
  assert.equal(fnName(termOf('1 * 2 + 3').args[0]), 'mul');
  const sub = termOf('1 - 2 - 3');
  assert.equal(fnName(sub), 'minus');
  assert.equal(fnName(sub.args[0]), 'minus');
  const rel = termOf('a < b == c');
  assert.equal(fnName(rel), 'equal');
  assert.equal(fnName(rel.args[0]), 'lt');
  const set = termOf('a | b & c');
  assert.equal(fnName(set), 'or');
  assert.equal(fnName(set.args[1]), 'and');
  assert.equal(fnName(termOf('a & b | c').args[0]), 'and');
  assert.equal(termOf('x := (1 + 2) * 3').text, 'x := (1 + 2) * 3');
  assert.equal(termOf('(1+2)').text, '(1+2)');
  assert.equal(termOf('1 == 2').infix, '==');
  assert.equal(termOf('a != b').infix, '!=');
  assert.equal(termOf('a <= b').infix, '<=');
  assert.equal(termOf('a >= b').infix, '>=');
  assert.equal(termOf('a > b').infix, '>');
  assert.equal(termOf('a % b').infix, '%');
  assert.equal(termOf('a / b').infix, '/');
});

test('unary minus: a negative number, or minus(0, ref)', () => {
  const neg = termOf('x := -1');
  assert.equal(neg.args[1].kind, 'Scalar');
  assert.equal(neg.args[1].value.text, '-1');
  assert.equal(neg.args[1].text, '-1');
  assert.equal(expr('x := - 1').text, 'x := - 1');
  const call = termOf('x := -y.z').args[1];
  assert.equal(fnName(call), 'minus');
  assert.equal(call.infix, null);
  assert.equal(call.args[0].value.text, '0');
  assert.equal(call.args[1].kind, 'Ref');
  assert.equal(refText(call.args[1]), 'y.z');
  parseError(() => parseQuery('x := -"a"'));
  parseError(() => parseQuery('x := -(1+2)'));
  parseError(() => parseQuery('x := -[1][0]'));
});

test('refs: root documents, segments, calls, keywords as field names', () => {
  const data = termOf('data');
  assert.equal(data.kind, 'Ref');
  assert.equal(data.head.name, 'data');
  assert.deepEqual(data.path, []);
  const ref = termOf('data.foo.if.bar');
  assert.equal(refText(ref), 'data.foo.if.bar');
  const idx = termOf('input.a.b[0]');
  assert.equal(idx.path.length, 3);
  assert.equal(idx.path[2].value.text, '0');
  const str = termOf('input["a"]');
  assert.equal(str.path[0].value, 'a');
  const call = termOf('object.get(x, y, z)');
  assert.equal(fnName(call), 'object.get');
  assert.equal(call.args.length, 3);
  assert.equal(termOf('f(x)[0]').kind, 'Ref');
  assert.equal(termOf('f(x)[0]').head.kind, 'Call');
  assert.equal(termOf('(f)(x)').kind, 'Call');
  const kw = termOf('as.foo := 1').args[0];
  assert.equal(kw.kind, 'Ref');
  assert.equal(kw.head.name, 'as');
  parseError(() => parseQuery('x := "a"[0]'));
  parseError(() => parseQuery('x := 1[0]'));
  parseError(() => parseQuery('x := true[0]'));
  parseError(() => parseQuery('x := null.a'));
});

test('each _ gets its own name', () => {
  const body = parseQuery('_ := 1\n_ := 2');
  const names = body.map((lit) => lit.term.args[0].name);
  assert.equal(names.length, 2);
  assert.notEqual(names[0], names[1]);
  assert.ok(names.every((n) => n.startsWith('_$')));
});

test('query bodies: newline, semicolon, no separator; never a trailing semicolon', () => {
  assert.equal(parseQuery('x := 1\ny := 2').length, 2);
  assert.equal(parseQuery('x := 1; y := 2').length, 2);
  assert.equal(parseQuery('x := 1 y := 2').length, 2);
  assert.equal(parseQuery('input input').length, 2);
  assert.equal(parseQuery('x := 1\n- 2')[0].text, 'x := 1\n- 2');
  assert.equal(parseQuery('1\n+ 2')[0].text, '1\n+ 2');
  assert.equal(parseQuery('x := 1\ny\nz').length, 3);
  // A `[` on the next line starts a new literal instead of continuing the ref: it reaches the collections
  // leaf as its own term, rather than failing as a suffix of the scalar.
  notImplemented(() => parseQuery('x := 1\n[0]'), 'L014-collections');
  parseError(() => parseQuery('x := 1;'));
  parseError(() => parseQuery('x := 1;; y := 2'));
  parseError(() => parseQuery('x := 1, y := 2'));
  assert.deepEqual(parseQuery(''), []);
  assert.deepEqual(parseQuery('   '), []);
  assert.deepEqual(parseQuery('# only a comment'), []);
});

test('with modifiers stay on the literal, with their text', () => {
  const lit = expr('x := 1 with input as 2 with data.a as 3');
  assert.equal(lit.with.length, 2);
  assert.equal(lit.with[0].target.kind, 'Ref');
  assert.equal(refText(lit.with[0].target), 'input');
  assert.equal(lit.with[0].value.value.text, '2');
  assert.equal(refText(lit.with[1].target), 'data.a');
  assert.equal(lit.text, 'x := 1 with input as 2 with data.a as 3');
  parseError(() => parseQuery('x := 1 with f(1) as 2'));
});

test('and/or are plain idents in a query', () => {
  const body = parseQuery('x and y');
  assert.equal(body.length, 3);
  assert.equal(body[1].term.name, 'and');
});

test('other leaves throw their not-implemented error when reached', () => {
  notImplemented(() => parseQuery('x := [1, 2]'), 'L014-collections');
  notImplemented(() => parseQuery('x := {"a": 1}'), 'L014-collections');
  notImplemented(() => parseQuery('x := set()'), 'L014-collections');
  notImplemented(() => parseQuery('x in xs'), 'L023-in');
  notImplemented(() => parseQuery('x := k, v in [1]'), 'L023-in');
  notImplemented(() => parseQuery('x := (k, v in [1])'), 'L023-in');
  notImplemented(() => parseQuery('not x'), 'L021-not');
  notImplemented(() => parseQuery('some x'), 'L022-some');
  notImplemented(() => parseQuery('every x in xs'), 'L025-every');
  const setCall = termOf('set(1)');
  assert.equal(setCall.kind, 'Call');
  assert.equal(fnName(setCall), 'set');
});

