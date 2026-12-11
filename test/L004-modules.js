// L004-modules: The rule tree, placement, shadow errors, call resolution and ref rewriting. Run with
// `node test/L004-modules.js`. ASTs are built by hand: the parser is another leaf's, and these tests pin what the
// modules stage does with the shapes DESIGN.md fixes. OPA's answers were probed with the v1.23.0 binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileProgram } from '../src/core/compile.js';
import { num } from '../src/core/number.js';
import { treeNodeAt } from '../src/compiler/modules.js';

const S = (value) => ({ kind: 'Scalar', value });
const V = (name) => ({ kind: 'Var', name });
const R = (head, path = []) => ({ kind: 'Ref', head, path });
const dataRef = (...segments) => R(V('data'), segments.map(S));
const call = (fn, args) => ({ kind: 'Call', fn, args, target: null, infix: null });
const expr = (term) => ({ kind: 'Expr', term, negated: false, with: [] });
const assign = (lhs, rhs) => call(R(V('assign')), [lhs, rhs]);
const eq = (lhs, rhs) => call(R(V('eq')), [lhs, rhs]);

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

function compile(modules, query = []) {
  return compileProgram(modules, query);
}

function nodeAt(program, ...path) {
  return treeNodeAt(program.tree, path);
}

test('tree: a package with a rule, and a package alone is still a node', () => {
  const program = compile([moduleNode(['test'], [rule('p', 'complete', { value: S(num('1')) })])]);
  const root = program.tree;
  assert.equal(root.key, null);
  assert.deepEqual(root.path, []);
  assert.equal(nodeAt(program, 'test').rules, null);
  const set = nodeAt(program, 'test', 'p').rules;
  assert.equal(set.kind, 'complete');
  assert.equal(set.rules.length, 1);
  assert.equal(set.default, null);
  assert.deepEqual(set.path, ['test', 'p']);
  const alone = compile([moduleNode(['test'], [])]);
  assert.equal(nodeAt(alone, 'test').rules, null);
  assert.equal(nodeAt(alone, 'test').children.size, 0);
});

test('tree: placement is package path plus the head ref ground prefix', () => {
  const program = compile([
    moduleNode(['a', 'b'], [
      rule('p', 'object', { segments: [S('q'), V('x')], value: S(num('1')) }),
      rule('r', 'ref', { segments: [S('s'), V('x'), S('t')], value: S(num('2')) }),
      rule('f', 'function', { args: [V('x')], value: V('x') }),
    ]),
  ]);
  assert.equal(nodeAt(program, 'a', 'b', 'p', 'q').rules.kind, 'object');
  assert.equal(nodeAt(program, 'a', 'b', 'r', 's').rules.kind, 'ref');
  assert.equal(nodeAt(program, 'a', 'b', 'f').rules.kind, 'function');
  assert.equal(nodeAt(program, 'a', 'b', 'p', 'q', 'x'), undefined);
});

test('tree: numbers are children by their text, so 1 and 1.0 differ', () => {
  const program = compile([
    moduleNode(['a'], [
      rule('p', 'complete', { segments: [S(num('1'))], value: S('one') }),
      rule('p', 'complete', { segments: [S(num('1.0'))], value: S('uno') }),
    ]),
  ]);
  assert.equal(nodeAt(program, 'a', 'p', num('1')).rules.rules[0].value.value, 'one');
  assert.equal(nodeAt(program, 'a', 'p', num('1.0')).rules.rules[0].value.value, 'uno');
  assert.equal(nodeAt(program, 'a', 'p', num('1e0')), undefined);
  assert.equal(nodeAt(program, 'a', 'p').children.size, 2);
});

test('tree: a composite ground segment is one child', () => {
  const program = compile([
    moduleNode(['a'], [
      rule('p', 'complete', {
        segments: [{ kind: 'ArrayTerm', items: [S(num('1')), S(num('2'))] }],
        value: S('v'),
      }),
    ]),
  ]);
  const node = nodeAt(program, 'a', 'p');
  assert.equal(node.children.size, 1);
  assert.deepEqual([...node.children.values()][0].key, [num('1'), num('2')].map((n) => n));
});

test('tree: modules are taken in file-name order, module-10 before module-2', () => {
  const modules = [];
  for (let i = 0; i < 11; i++) modules.push(moduleNode(['test'], [], i));
  modules[2] = moduleNode(['test'], [rule('p', 'complete', { value: S(num('2')), module: 2 })], 2);
  modules[10] = moduleNode(['test'], [rule('p', 'complete', { value: S(num('10')), module: 10 })], 10);
  const program = compile(modules);
  const rules = nodeAt(program, 'test', 'p').rules.rules;
  assert.equal(rules[0].value.value.text, '10');
  assert.equal(rules[1].value.value.text, '2');
});

test('tree: two identical rules are one rule set with two rules', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('p', 'complete', { value: S(num('1')) }),
    ]),
  ]);
  assert.equal(nodeAt(program, 'test', 'p').rules.rules.length, 2);
});

test('tree: a default rule hangs off default, and stays in rules', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')), default: true }),
      rule('p', 'complete', { value: S(num('2')) }),
    ]),
  ]);
  const set = nodeAt(program, 'test', 'p').rules;
  assert.equal(set.rules.length, 2);
  assert.equal(set.default.value.value.text, '1');
});

test('errors: a rule named data or input is a modules-stage error', () => {
  assert.throws(
    () => compile([moduleNode(['test'], [rule('data', 'complete', { value: S(num('1')) })])]),
    (e) => e.code === 'rego_compile_error' && e.errors[0].message === 'rules must not shadow data (use a different rule name)',
  );
  assert.throws(
    () => compile([moduleNode(['test'], [rule('input', 'complete', { value: S(num('1')) })])]),
    (e) => e.code === 'rego_compile_error' && e.errors[0].message === 'rules must not shadow input (use a different rule name)',
  );
});

test('errors: several shadow errors are reported together, in source order', () => {
  assert.throws(
    () => compile([moduleNode(['test'], [rule('data', 'complete', { value: S(num('1')) }), rule('input', 'complete', { value: S(num('2')) })])]),
    (e) => e.errors.length === 2
      && e.errors[0].message.startsWith('rules must not shadow data')
      && e.errors[1].message.startsWith('rules must not shadow input'),
  );
});

test('errors: a rule named data in a later segment is fine', () => {
  const program = compile([moduleNode(['test'], [rule('p', 'complete', { segments: [S('data')], value: S(num('1')) })])]);
  assert.equal(nodeAt(program, 'test', 'p', 'data').rules.kind, 'complete');
});

test('calls: a builtin, a function winning over it, and a data-headed call in a body', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('count', 'function', { args: [V('x')], value: S(num('99')) }),
      rule('f', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', {
        value: call(R(V('count')), [S(num('1'))]),
        body: [expr(call(R(V('data'), [S('test'), S('f')]), [S(num('1'))]))],
      }),
    ]),
  ]);
  const rules = nodeAt(program, 'test', 'q').rules.rules[0];
  assert.deepEqual(rules.value.target, { kind: 'function', path: ['test', 'count'] });
  assert.deepEqual(rules.body[0].term.target, { kind: 'function', path: ['test', 'f'] });
});

test('calls: a plain builtin call resolves to the builtin', () => {
  const program = compile([
    moduleNode(['test'], [rule('q', 'complete', { value: call(R(V('count')), [S('x')]) })]),
  ]);
  assert.deepEqual(nodeAt(program, 'test', 'q').rules.rules[0].value.target, { kind: 'builtin', name: 'count' });
});

test('calls: a dotted builtin, and a same-named rule shadowing it', () => {
  const plain = compile([
    moduleNode(['test'], [rule('q', 'complete', { value: call(R(V('object'), [S('get')]), [S('o'), S('a'), S(num('1'))]) })]),
  ]);
  assert.deepEqual(nodeAt(plain, 'test', 'q').rules.rules[0].value.target, { kind: 'builtin', name: 'object.get' });
  const shadowed = compile([
    moduleNode(['test'], [
      rule('object', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', { value: call(R(V('object'), [S('get')]), [S('o'), S('a'), S(num('1'))]) }),
    ]),
  ]);
  const q = nodeAt(shadowed, 'test', 'q').rules.rules[0];
  assert.equal(q.value.target, null);
  assert.equal(q.value.fn.head.name, 'data');
  assert.deepEqual(q.value.fn.path.map((s) => s.value), ['test', 'object', 'get']);
});

test('calls: eq and assign resolve to their builtins', () => {
  const program = compile([
    moduleNode(['test'], [rule('q', 'complete', { value: S(num('2')), body: [expr(assign(V('x'), S(num('1')))), expr(eq(V('x'), S(num('1'))))] })]),
  ]);
  const body = nodeAt(program, 'test', 'q').rules.rules[0].body;
  assert.deepEqual(body[0].term.target, { kind: 'builtin', name: 'assign' });
  assert.deepEqual(body[1].term.target, { kind: 'builtin', name: 'eq' });
});

test('calls: a local shadows a rule and a builtin for calls', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('f', 'function', { args: [V('x')], value: V('x') }),
      rule('q', 'complete', {
        value: call(R(V('f')), [S(num('1'))]),
        body: [expr(assign(V('f'), S(num('5'))))],
      }),
      rule('r', 'complete', {
        value: call(R(V('count')), [S(num('1'))]),
        body: [expr(assign(V('count'), S(num('5'))))],
      }),
    ]),
  ]);
  assert.equal(nodeAt(program, 'test', 'q').rules.rules[0].value.target, null);
  assert.equal(nodeAt(program, 'test', 'r').rules.rules[0].value.target, null);
});

test('calls: in a query a bare call never reaches a package function', () => {
  const query = [expr(call(R(V('f')), [S(num('1'))])), expr(call(R(V('data'), [S('test'), S('f')]), [S(num('1'))]))];
  compile(
    [moduleNode(['test'], [rule('f', 'function', { args: [V('x')], value: V('x') })])],
    query,
  );
  assert.equal(query[0].term.target, null);
  assert.deepEqual(query[1].term.target, { kind: 'function', path: ['test', 'f'] });
});

test('calls: in a query a data-headed call to a complete rule is unresolved', () => {
  const query = [expr(call(R(V('data'), [S('test'), S('f')]), [S(num('1'))]))];
  compile([moduleNode(['test'], [rule('f', 'complete', { value: S(num('1')) })])], query);
  assert.equal(query[0].term.target, null);
});

test('calls: in a query a local shadows a builtin', () => {
  const query = [expr(assign(V('count'), S(num('5')))), expr(call(R(V('count')), [S(num('1'))]))];
  compile([moduleNode(['test'], [])], query);
  assert.equal(query[1].term.target, null);
});
