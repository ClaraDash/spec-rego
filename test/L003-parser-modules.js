// L003-parser tests, modules part: parseModule() over package, imports, rule heads, bodies, `default`
// and `else` chains. Companion to test/L003-parser.js (queries and terms).
// Run: node test/L003-parser-modules.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/modules.js';
import { parseModule } from '../src/parser/parser.js';

function parseError(fn) {
  assert.throws(fn, (e) => e !== null && typeof e === 'object' && e.code === 'rego_parse_error');
}

function notImplemented(fn, leaf) {
  assert.throws(
    fn,
    (e) => e !== null && typeof e === 'object' && e.code === 'spec_rego_not_implemented' && e.message.includes(leaf),
  );
}

function refText(ref) {
  return [ref.head.name, ...ref.path.map((s) => (s.kind === 'Scalar' ? s.value : '?'))].join('.');
}

test('modules: package and imports, with the logic words they enable', () => {
  const m = parseModule('package a.b\nimport data.x as y\nimport input.z\np := 1\n', 3);
  assert.equal(m.kind, 'Module');
  assert.equal(refText(m.package), 'data.a.b');
  assert.equal(m.package.text, 'a.b');
  assert.equal(m.imports.length, 2);
  assert.equal(refText(m.imports[0].path), 'data.x');
  assert.equal(m.imports[0].alias, 'y');
  assert.equal(m.imports[1].alias, null);
  assert.deepEqual(m.logic, []);
  assert.equal(m.rules[0].module, 3);
  const dataPkg = parseModule('package data.test\np := 1\n', 0);
  assert.equal(refText(dataPkg.package), 'data.data.test');
  for (const [src, want] of [
    ['import rego.v2', ['and', 'or']],
    ['import future.keywords', ['and', 'or']],
    ['import future.keywords.and', ['and']],
    ['import future.keywords.or', ['or']],
    ['import future.keywords.in', []],
    ['import rego.v1', []],
  ]) {
    const mod = parseModule(`package test\n${src}\np := 1\n`, 0);
    assert.deepEqual(mod.logic, want, src);
  }
  parseError(() => parseModule('p := 1\n', 0));
  parseError(() => parseModule('package test\nimport data.a[0]\np := 1\n', 0));
  parseError(() => parseModule('package test\nimport data.f(x)\np := 1\n', 0));
  parseError(() => parseModule('package test\nimport data.a as if\np := 1\n', 0));
  const comments = parseModule('# lead\npackage test # tail\np := 1\n', 0);
  assert.equal(comments.comments.length, 2);
  assert.equal(comments.comments[0].text, '# lead');
});

test('rule kinds from the head', () => {
  const rules = (src) => parseModule(`package test\n${src}\n`, 0).rules;
  const complete = rules('p := 1')[0];
  assert.equal(complete.kind, 'complete');
  assert.equal(complete.assign, true);
  assert.equal(complete.value.value.text, '1');
  assert.equal(complete.key, null);
  assert.equal(complete.args, null);
  assert.deepEqual(complete.body, []);
  const eq = rules('p = 1')[0];
  assert.equal(eq.kind, 'complete');
  assert.equal(eq.assign, false);
  const ground = rules('p.q.r if {}')[0];
  assert.equal(ground.kind, 'complete');
  assert.equal(ground.value, null);
  const fn = rules('f(x, y) := x')[0];
  assert.equal(fn.kind, 'function');
  assert.equal(fn.args.length, 2);
  const set = rules('p contains x if { x := 1 }')[0];
  assert.equal(set.kind, 'set');
  assert.equal(set.key.name, 'x');
  assert.equal(set.value, null);
  const obj = rules('p[k] := v')[0];
  assert.equal(obj.kind, 'object');
  assert.equal(obj.ref.path[0].name, 'k');
  const objIf = rules('p.q[k] if { k := 1 }')[0];
  assert.equal(objIf.kind, 'object');
  assert.equal(objIf.value, null);
  const ref = rules('p[x].q := 1')[0];
  assert.equal(ref.kind, 'ref');
  const ref2 = rules('p[x][y] := 1')[0];
  assert.equal(ref2.kind, 'ref');
  assert.equal(rules('p["a"] := 1')[0].kind, 'complete');
  assert.equal(rules('p[1+2] := 1')[0].kind, 'object');
  assert.equal(rules('p[f(1)] := 1')[0].kind, 'object');
  assert.equal(rules('p.if := 1')[0].kind, 'complete');
});

test('rules may follow one another on a line', () => {
  const m = parseModule('package test\np := 1 q := 2\n', 0);
  assert.equal(m.rules.length, 2);
  assert.equal(m.rules[0].text, 'p := 1');
  assert.equal(m.rules[1].text, 'q := 2');
});

test('default rules', () => {
  const rules = (src) => parseModule(`package test\n${src}\n`, 0).rules;
  const d = rules('default p := 1')[0];
  assert.equal(d.kind, 'complete');
  assert.equal(d.default, true);
  assert.equal(rules('default f(x) := 1')[0].kind, 'function');
  assert.equal(rules('default p')[0].default, true);
  assert.equal(rules('default p')[0].value, null);
  assert.equal(rules('default p[x] := 1')[0].kind, 'object');
  parseError(() => parseModule('package test\ndefault p.q\n', 0));
  parseError(() => parseModule('package test\ndefault p[x]\n', 0));
  parseError(() => parseModule('package test\ndefault p if {}\n', 0));
  parseError(() => parseModule('package test\ndefault p := 1 if {}\n', 0));
  parseError(() => parseModule('package test\ndefault p contains x if { x := 1 }\n', 0));
});

test('bare heads need a value, a body, args, or default with a bare name', () => {
  parseError(() => parseModule('package test\np\n', 0));
  parseError(() => parseModule('package test\np.q\n', 0));
  parseError(() => parseModule('package test\np[x]\n', 0));
  parseError(() => parseModule('package test\np[x].q\n', 0));
  parseError(() => parseModule('package test\np()\n', 0));
  const m = parseModule('package test\nf(x)\n', 0);
  assert.equal(m.rules[0].kind, 'function');
  assert.equal(m.rules[0].value, null);
  assert.equal(parseModule('package test\np contains x\n', 0).rules[0].kind, 'set');
});

test('bodies: if, separators, and the single-literal form', () => {
  const rules = (src) => parseModule(`package test\n${src}\n`, 0).rules;
  assert.deepEqual(rules('p if {}')[0].body, []);
  assert.equal(rules('p if { x := 1 }')[0].body.length, 1);
  assert.equal(rules('p if x := 1')[0].body.length, 1);
  assert.equal(rules('p if { x := 1; y := 2 }')[0].body.length, 2);
  assert.equal(rules('p if { x := 1\n y := 2 }')[0].body.length, 2);
  assert.equal(parseModule('package test\np if x := 1 q := 2\n', 0).rules.length, 2);
  parseError(() => parseModule('package test\np := 1 { x := 1 }\n', 0));
  parseError(() => parseModule('package test\np[x] { x := 1 }\n', 0));
  parseError(() => parseModule('package test\np if { x := 1 y := 2 }\n', 0));
  parseError(() => parseModule('package test\np if { x := 1; }\n', 0));
  parseError(() => parseModule('package test\np if { ; x := 1 }\n', 0));
  parseError(() => parseModule('package test\np if { x := 1;; y := 2 }\n', 0));
  parseError(() => parseModule('package test\nf(x) contains y if { y := 1 }\n', 0));
  parseError(() => parseModule('package test\nf(x).y := 1\n', 0));
  parseError(() => parseModule('package test\nif := 1\n', 0));
});

test('else chains hang off a complete or function rule that has a body', () => {
  const rules = (src) => parseModule(`package test\n${src}\n`, 0).rules;
  const head = rules('p := 1 if { x := 1 } else := 2 if { y := 2 } else := 3')[0];
  assert.equal(head.kind, 'complete');
  assert.equal(head.else.value.value.text, '2');
  assert.equal(head.else.assign, true);
  assert.equal(head.else.body.length, 1);
  assert.equal(head.else.else.value.value.text, '3');
  assert.deepEqual(head.else.else.body, []);
  assert.equal(head.else.default, false);
  assert.equal(head.else.ref, head.ref);
  assert.equal(head.text, 'p := 1 if { x := 1 } else := 2 if { y := 2 } else := 3');
  const fn = rules('f(x) := x if { x > 0 }\nelse := 0')[0];
  assert.equal(fn.else.value.value.text, '0');
  const eq = rules('p := 1 if { x := 1 } else = 2')[0];
  assert.equal(eq.else.assign, false);
  const single = rules('p := 1 if { x := 1 } else := 2 if x := 1')[0];
  assert.equal(single.else.body.length, 1);
  const noValue = rules('p if { x := 1 } else if { y := 2 }')[0];
  assert.equal(noValue.else.value, null);
  parseError(() => parseModule('package test\np := 1 else := 2\n', 0));
  parseError(() => parseModule('package test\np[x] if { x := 1 } else := 2\n', 0));
  parseError(() => parseModule('package test\np contains x if { x := 1 } else := 2\n', 0));
  parseError(() => parseModule('package test\np := 1 if { x := 1 } else := 2 else := 3\n', 0));
  parseError(() => parseModule('package test\np := 1 if { x := 1 } else { y := 2 }\n', 0));
});

test('and/or in a body need the import, and then belong to the logic leaf', () => {
  notImplemented(
    () => parseModule('package test\nimport future.keywords\np if { true and false }\n', 0),
    'L037-logic-ops',
  );
  parseError(() => parseModule('package test\np if { true and false }\n', 0));
  parseError(() => parseModule('package test\nimport future.keywords.and\np if { true or false }\n', 0));
  parseError(() => parseModule('package test\nimport future.keywords.or\np if { true and false }\n', 0));
});
