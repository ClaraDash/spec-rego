// L057-trim: trim, trim_left, trim_right, trim_prefix, trim_suffix, trim_space (Go's unicode.IsSpace).
// Expected outcomes are OPA v1.23.0's, checked against the OPA binary (see /tmp/l057-probe*.mjs runs).
// The whitespace set is Go's unicode.IsSpace, not JavaScript's \s: U+0085 is space, U+200B and U+FEFF are not.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const input = '{"n":1,"f":1.5,"b":true,"z":null,"a":[1,2],"o":{"x":1},"s":"\\ud800x\\ud800"}';
const run = (query, extra = {}) => rego({ query, input, ...extra });
const value = (query, extra = {}) => JSON.parse(run(query, extra))[0].expressions[0].value;

/** A query whose literal argument types OPA's compiler refuses (the modules stage's static check). */
function literalTypeError(query) {
  assert.throws(() => run(query), (err) => {
    assert.deepEqual([err.name, err.code], ['RegoError', 'rego_type_error']);
    assert.match(err.message, /^[a-z_]+: invalid argument\(s\)$/);
    return true;
  });
}

test('trim cuts a rune set from both ends', () => {
  assert.equal(value('trim("xxhelloxx", "x")'), 'hello');
  assert.equal(value('trim("ababa", "ab")'), '');
  assert.equal(value('trim("aabbaa", "ab")'), '');
  assert.equal(value('trim("abc", "def")'), 'abc');
  assert.equal(value('trim("xyx", "yx")'), '');
  assert.equal(value('trim("hello", "")'), 'hello');
  assert.equal(value('trim("", "x")'), '');
  assert.equal(value('trim("", "")'), '');
  assert.equal(value('trim("aaa", "a")'), '');
  assert.equal(value('trim("a", "a")'), '');
});

test('trim_left and trim_right cut one end only', () => {
  assert.equal(value('trim_left("xxhelloxx", "x")'), 'helloxx');
  assert.equal(value('trim_right("xxhelloxx", "x")'), 'xxhello');
  assert.equal(value('trim_left("hello", "")'), 'hello');
  assert.equal(value('trim_right("hello", "")'), 'hello');
  assert.equal(value('trim_left("aaa", "a")'), '');
  assert.equal(value('trim_right("aaa", "a")'), '');
  assert.equal(value('trim_left("ababa", "ab")'), '');
  assert.equal(value('trim_right("ababa", "ab")'), '');
});

test('trim cuts by code point, not by UTF-16 code unit', () => {
  assert.equal(value('trim("😀😀hi😀", "😀")'), 'hi');
  assert.equal(value('trim("😀hi😀", "😀x")'), 'hi');
  assert.equal(value('trim("a😀b😀", "😀")'), 'a😀b');
  assert.equal(value('trim_left("😀😀hi", "😀")'), 'hi');
  assert.equal(value('trim_right("hi😀😀", "😀")'), 'hi');
  assert.equal(value('trim("你好你好", "你")'), '好你好');
  assert.equal(value('trim("ééxé", "é")'), 'x');
  // A combining mark is its own code point: the base letter stays, the mark goes.
  assert.equal(value('trim("e\\u0301", "\\u0301")'), 'e');
  assert.equal(value('trim("e\\u0301x\\u0301", "x")'), 'e\u0301x\u0301');
});

test('trim_prefix drops the prefix once, only when it is there', () => {
  assert.equal(value('trim_prefix("foobar", "foo")'), 'bar');
  assert.equal(value('trim_prefix("foobar", "bar")'), 'foobar');
  assert.equal(value('trim_prefix("foobar", "")'), 'foobar');
  assert.equal(value('trim_prefix("", "foo")'), '');
  assert.equal(value('trim_prefix("foo", "foobar")'), 'foo');
  assert.equal(value('trim_prefix("foo", "foo")'), '');
  assert.equal(value('trim_prefix("foofoo", "foo")'), 'foo');
  assert.equal(value('trim_prefix("😀abc", "😀")'), 'abc');
  assert.equal(value('trim_prefix("😀abc", "😃")'), '😀abc');
});

test('trim_suffix drops the suffix once, only when it is there', () => {
  assert.equal(value('trim_suffix("foobar", "bar")'), 'foo');
  assert.equal(value('trim_suffix("foobar", "foo")'), 'foobar');
  assert.equal(value('trim_suffix("foobar", "")'), 'foobar');
  assert.equal(value('trim_suffix("", "bar")'), '');
  assert.equal(value('trim_suffix("bar", "foobar")'), 'bar');
  assert.equal(value('trim_suffix("foo", "foo")'), '');
  assert.equal(value('trim_suffix("barbar", "bar")'), 'bar');
  assert.equal(value('trim_suffix("abc😀", "😀")'), 'abc');
  assert.equal(value('trim_suffix("abc😀", "😃")'), 'abc😀');
});

test('trim_space cuts Go whitespace from both ends and keeps the inside', () => {
  assert.equal(value('trim_space("  hello  ")'), 'hello');
  assert.equal(value('trim_space("\\u0009\\u000a\\u000b\\u000c\\u000d hello \\u0009\\u000a")'), 'hello');
  assert.equal(value('trim_space("")'), '');
  assert.equal(value('trim_space("   ")'), '');
  assert.equal(value('trim_space("a b")'), 'a b');
  assert.equal(value('trim_space("a\\u00a0b")'), 'a\u00a0b');
});

test('trim_space cuts every Go unicode.IsSpace code point, one by one', () => {
  const spaces = [
    0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680,
    0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
    0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
  ];
  assert.equal(spaces.length, 25);
  for (const cp of spaces) {
    const hex = cp.toString(16).padStart(4, '0');
    assert.equal(value(`trim_space("\\u${hex}x\\u${hex}")`), 'x', `U+${hex.toUpperCase()}`);
    assert.equal(value(`trim_space("\\u${hex}\\u${hex}")`), '', `U+${hex.toUpperCase()} only`);
  }
});

test('trim_space does not cut what Go does not call space', () => {
  // U+200B zero width space and U+FEFF byte order mark are in JavaScript's \s but not in Go's IsSpace.
  assert.equal(value('trim_space("\\u200bhello\\u200b")'), '\u200bhello\u200b');
  assert.equal(value('trim_space("\\ufeffhello\\ufeff")'), '\ufeffhello\ufeff');
  assert.equal(value('trim_space("x\\u200by")'), 'x\u200by');
});

test('a lone surrogate reads as U+FFFD, as Go reads it', () => {
  // input.s is "\ud800x\ud800" as JSON text; Go's JSON reads each lone surrogate as U+FFFD.
  assert.equal(value('trim(input.s, "\\ufffd")'), 'x');
  assert.equal(value('trim_space(input.s)'), '\ufffdx\ufffd');
});

test('the result unifies with an output argument', () => {
  assert.equal(run('trim("a", "x", "a")'), '[{"expressions":[{"text":"trim(\\"a\\", \\"x\\", \\"a\\")","value":true}]}]');
  assert.equal(run('trim("a", "x", "y")'), '[]');
  assert.equal(run('x := trim("a", "x")'), '[{"bindings":{"x":"a"},"expressions":[{"text":"x := trim(\\"a\\", \\"x\\")","value":true}]}]');
  assert.equal(run('trim("a", "x")'), '[{"expressions":[{"text":"trim(\\"a\\", \\"x\\")","value":"a"}]}]');
  // Two arguments to a one-argument builtin is a call with an output argument, not an arity error.
  assert.equal(run('trim_space("a", "b")'), '[]');
  assert.equal(run('trim_space("a", "a")'), '[{"expressions":[{"text":"trim_space(\\"a\\", \\"a\\")","value":true}]}]');
});

test('a literal of the wrong type is a compile error', () => {
  literalTypeError('trim(1, "x")');
  literalTypeError('trim("a", 1)');
  literalTypeError('trim(null, "x")');
  literalTypeError('trim("a", null)');
  literalTypeError('trim(true, "x")');
  literalTypeError('trim_left(1.5, "x")');
  literalTypeError('trim_right("a", true)');
  literalTypeError('trim_prefix(1, "x")');
  literalTypeError('trim_suffix("a", 1)');
  literalTypeError('trim_space(1)');
  literalTypeError('trim_space(null)');
  literalTypeError('trim_space(true)');
});

test('the wrong number of arguments is an arity error', () => {
  for (const query of ['trim("a")', 'trim("a", "x", "y", "z")', 'trim_space()']) {
    assert.throws(() => run(query), (err) => {
      assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'rego_type_error', `${query.slice(0, query.indexOf('('))}: arity mismatch`]);
      return true;
    });
  }
});

test('a wrong-typed input is undefined, and strict mode reports OPA\'s operand error', () => {
  const cases = [
    ['trim(input.n, "x")', 'trim: operand 1 must be string but got number'],
    ['trim("a", input.a)', 'trim: operand 2 must be string but got array'],
    ['trim(input.z, "x")', 'trim: operand 1 must be string but got null'],
    ['trim(input.o, "x")', 'trim: operand 1 must be string but got object'],
    ['trim_left(input.b, "x")', 'trim_left: operand 1 must be string but got boolean'],
    ['trim_right("a", input.f)', 'trim_right: operand 2 must be string but got number'],
    ['trim_prefix(input.n, "x")', 'trim_prefix: operand 1 must be string but got number'],
    ['trim_prefix("a", input.a)', 'trim_prefix: operand 2 must be string but got array'],
    ['trim_suffix(input.z, input.z)', 'trim_suffix: operand 1 must be string but got null'],
    ['trim_space(input.n)', 'trim_space: operand 1 must be string but got number'],
    ['trim_space(input.f)', 'trim_space: operand 1 must be string but got number'],
    ['trim_space(input.b)', 'trim_space: operand 1 must be string but got boolean'],
    ['trim_space(input.z)', 'trim_space: operand 1 must be string but got null'],
    ['trim_space(input.a)', 'trim_space: operand 1 must be string but got array'],
    ['trim_space(input.o)', 'trim_space: operand 1 must be string but got object'],
  ];
  for (const [query, message] of cases) {
    assert.equal(run(query), '[]', query);
    assert.throws(() => run(query, { strict: true }), (err) => {
      assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'eval_type_error', message]);
      return true;
    }, query);
  }
});

test('both operands are checked in order', () => {
  assert.throws(() => run('trim(input.n, input.a)', { strict: true }), (err) => {
    assert.deepEqual([err.code, err.message], ['eval_type_error', 'trim: operand 1 must be string but got number']);
    return true;
  });
});

test('a composite literal takes the runtime path, not the static check', () => {
  // An array or object term gives the static check no type evidence, so the builtin itself refuses it.
  assert.equal(run('trim([1], "x")'), '[]');
  assert.equal(run('trim_space([1])'), '[]');
  assert.throws(() => run('trim([1], "x")', { strict: true }), (err) => {
    assert.deepEqual([err.code, err.message], ['eval_type_error', 'trim: operand 1 must be string but got array']);
    return true;
  });
  assert.throws(() => run('trim("a", [1])', { strict: true }), (err) => {
    assert.deepEqual([err.code, err.message], ['eval_type_error', 'trim: operand 2 must be string but got array']);
    return true;
  });
});
