// L004-modules: Ref rewriting: rule names resolved to their data refs, locals shadowing them, scopes of
// comprehensions and `else` chains. Run with `node test/L004-modules-refs.js`. ASTs are built by hand: the parser
// is another leaf's, and these tests pin what the modules stage does with the shapes DESIGN.md fixes. OPA's answers
// were probed with the v1.23.0 binary.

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

test('refs: a bare variable naming a rule becomes its data ref', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', { value: V('p') }),
    ]),
  ]);
  const value = nodeAt(program, 'test', 'q').rules.rules[0].value;
  assert.equal(value.kind, 'Ref');
  assert.equal(value.head.name, 'data');
  assert.deepEqual(value.path.map((s) => s.value), ['test', 'p']);
});

test('refs: a ref head naming a rule is rewritten the same way', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', { value: R(V('p'), [S('x')]) }),
    ]),
  ]);
  const value = nodeAt(program, 'test', 'q').rules.rules[0].value;
  assert.equal(value.head.name, 'data');
  assert.deepEqual(value.path.map((s) => s.value), ['test', 'p', 'x']);
});

test('refs: a local shadows a rule name for refs', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', { value: V('p'), body: [expr(assign(V('p'), S(num('2'))))] }),
    ]),
  ]);
  const q = nodeAt(program, 'test', 'q').rules.rules[0];
  assert.equal(q.value.kind, 'Var');
  assert.equal(q.body[0].term.args[0].kind, 'Var');
});

test('refs: an assign left-hand side is a declaration, its right-hand side a use', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', { value: S(num('2')), body: [expr(assign(V('y'), V('p')))] }),
    ]),
  ]);
  const literal = nodeAt(program, 'test', 'q').rules.rules[0].body[0].term;
  assert.equal(literal.args[0].kind, 'Var');
  assert.equal(literal.args[0].name, 'y');
  assert.equal(literal.args[1].kind, 'Ref');
  assert.deepEqual(literal.args[1].path.map((s) => s.value), ['test', 'p']);
});

test('refs: an = operand naming a rule is a use', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('5')) }),
      rule('q', 'complete', { value: S(num('2')), body: [expr(eq(V('p'), S(num('1'))))] }),
    ]),
  ]);
  const operand = nodeAt(program, 'test', 'q').rules.rules[0].body[0].term.args[0];
  assert.equal(operand.kind, 'Ref');
  assert.deepEqual(operand.path.map((s) => s.value), ['test', 'p']);
});

test('refs: a comprehension has a scope of its own', () => {
  const compr = (term, body) => ({ kind: 'ArrayCompr', term, body });
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', { value: compr(V('p'), [expr(assign(V('p'), S(num('2'))))]) }),
      rule('r', 'complete', { value: compr(V('x'), [expr(assign(V('x'), V('p')))]) }),
    ]),
  ]);
  const q = nodeAt(program, 'test', 'q').rules.rules[0].value;
  assert.equal(q.term.kind, 'Var');
  const r = nodeAt(program, 'test', 'r').rules.rules[0].value;
  assert.equal(r.term.kind, 'Var');
  assert.equal(r.body[0].term.args[1].kind, 'Ref');
});

test('refs: a function argument shadows a rule name', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('f', 'function', { args: [V('p')], value: V('p') }),
    ]),
  ]);
  assert.equal(nodeAt(program, 'test', 'f').rules.rules[0].value.kind, 'Var');
});

test('refs: a head variable naming a rule is rewritten to its data ref', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('x', 'complete', { value: S(num('1')) }),
      rule('p', 'complete', { segments: [V('x')], value: S(num('2')) }),
    ]),
  ]);
  const segment = nodeAt(program, 'test', 'p').rules.rules[0].ref.path[0];
  assert.equal(segment.kind, 'Ref');
  assert.deepEqual(segment.path.map((s) => s.value), ['test', 'x']);
});

test('refs: a head variable that does not name a rule stays a local', () => {
  const program = compile([
    moduleNode(['test'], [rule('p', 'complete', { segments: [V('k')], value: S(num('2')) })]),
  ]);
  const segment = nodeAt(program, 'test', 'p').rules.rules[0].ref.path[0];
  assert.equal(segment.kind, 'Var');
  assert.equal(segment.name, 'k');
});

test('refs: an else chain is rewritten with a scope of its own', () => {
  const program = compile([
    moduleNode(['test'], [
      rule('p', 'complete', { value: S(num('1')) }),
      rule('q', 'complete', {
        value: V('p'),
        else: rule('q', 'complete', { value: V('p'), body: [expr(assign(V('p'), S(num('2'))))] }),
      }),
    ]),
  ]);
  const q = nodeAt(program, 'test', 'q').rules.rules[0];
  assert.equal(q.value.kind, 'Ref');
  assert.equal(q.else.value.kind, 'Var');
});
