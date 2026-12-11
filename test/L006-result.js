// L006-result: rows of expressions and bindings, values as JSON, the canonical text, rows sorted. Run with
// `node test/L006-result.js`. These tests need no other leaf: they build Rego values by hand and check jsonOf and
// resultSet against the canonical text of DESIGN.md "What a case compares" (and against OPA v1.23.0's own answers,
// compared in /tmp/opa-compare.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { num } from '../src/core/number.js';
import { arrayOf, objectOf, setOf } from '../src/core/value.js';
import { jsonOf, resultSet } from '../src/result.js';

test('jsonOf: scalars keep their exact text', () => {
  assert.equal(jsonOf(null), 'null');
  assert.equal(jsonOf(true), 'true');
  assert.equal(jsonOf(false), 'false');
  assert.equal(jsonOf(num('1')), '1');
  assert.equal(jsonOf(num('1.0')), '1.0');
  assert.equal(jsonOf(num('1e3')), '1e3');
  assert.equal(jsonOf(num('-0.5')), '-0.5');
  assert.equal(jsonOf(num('123456789012345678901234567890.5')), '123456789012345678901234567890.5');
});

test('jsonOf: strings as JSON.stringify writes them', () => {
  assert.equal(jsonOf('a<b>&"c"\n'), '"a<b>&\\"c\\"\\n"');
  assert.equal(jsonOf(''), '""');
  // U+2028 is left as it is by JSON.stringify (Go would escape it, but the canonical encoding decodes it back).
  assert.equal(jsonOf('a b'), '"a b"');
  assert.equal(jsonOf('a\ud800b'), '"a\\ud800b"');
});

test('jsonOf: arrays in order, nested', () => {
  assert.equal(jsonOf(arrayOf([])), '[]');
  assert.equal(jsonOf(arrayOf([num('1'), 'a', null])), '[1,"a",null]');
  assert.equal(jsonOf(arrayOf([arrayOf([num('1')]), objectOf([['k', num('2')]] )])), '[[1],{"k":2}]');
});

test('jsonOf: sets as arrays in compare() order', () => {
  assert.equal(jsonOf(setOf([])), '[]');
  assert.equal(jsonOf(setOf([num('3'), num('1'), num('2'), 'b', 'a', true, null])), '[null,true,1,2,3,"a","b"]');
  assert.equal(jsonOf(setOf([num('1'), num('1.0'), num('1e0')])), '[1]');
});

test('jsonOf: object keys in code point order, not UTF-16 order', () => {
  assert.equal(jsonOf(objectOf([])), '{}');
  assert.equal(jsonOf(objectOf([['b', num('1')], ['a', num('2')]])), '{"a":2,"b":1}');
  assert.equal(
    jsonOf(objectOf([['a', objectOf([['d', num('4')], ['c', num('3')]])], ['b', num('1')]])),
    '{"a":{"c":3,"d":4},"b":1}',
  );
  // U+FFFF (0xFFFF) sorts before U+1F600 (0x1F600) by code point; UTF-16 code units would put it after.
  const expected = `{${JSON.stringify('￿')}:1,${JSON.stringify('😀')}:2}`;
  assert.equal(jsonOf(objectOf([['😀', num('2')], ['￿', num('1')]])), expected);
});

test('jsonOf: non-string keys as their JSON text', () => {
  assert.equal(jsonOf(objectOf([[num('1'), 'a']])), '{"1":"a"}');
  assert.equal(jsonOf(objectOf([[num('1.0'), 'a']])), '{"1.0":"a"}');
  assert.equal(jsonOf(objectOf([[num('1e0'), 'a']])), '{"1e0":"a"}');
  assert.equal(jsonOf(objectOf([[arrayOf([num('1'), num('2')]), 'a']])), '{"[1,2]":"a"}');
  assert.equal(jsonOf(objectOf([[setOf([num('1'), num('2')]), 'a']])), '{"[1,2]":"a"}');
  assert.equal(jsonOf(objectOf([[true, 'a'], [null, 'b']])), '{"null":"b","true":"a"}');
  assert.equal(jsonOf(objectOf([[objectOf([['a', num('1')]]), 'v']])), '{"{\\"a\\":1}":"v"}');
});

test('jsonOf: two keys with one JSON text, the later in compare() order stands', () => {
  assert.equal(jsonOf(objectOf([[num('1'), 'n'], ['1', 's']])), '{"1":"s"}');
  assert.equal(jsonOf(objectOf([[arrayOf([num('1'), num('2')]), 'arr'], ['[1,2]', 'str']])), '{"[1,2]":"arr"}');
});

test('resultSet: empty, one row, bindings omitted when none bound', () => {
  assert.equal(resultSet([]), '[]');
  assert.equal(
    resultSet([{ expressions: [{ text: 'false', value: false }] }]),
    '[{"expressions":[{"text":"false","value":false}]}]',
  );
  assert.equal(
    resultSet([{ expressions: [{ text: '1', value: num('1') }], bindings: { x: num('1') } }]),
    '[{"bindings":{"x":1},"expressions":[{"text":"1","value":1}]}]',
  );
});

test('resultSet: rows sorted by canonical text, expressions keep query order', () => {
  const rows = [
    { expressions: [{ text: 'b', value: num('2') }], bindings: { i: 'b' } },
    { expressions: [{ text: 'a', value: num('10') }], bindings: { i: 'a' } },
    { expressions: [{ text: 'c', value: num('1') }], bindings: { i: 'c' } },
  ];
  assert.equal(
    resultSet(rows),
    '[{"bindings":{"i":"a"},"expressions":[{"text":"a","value":10}]},'
      + '{"bindings":{"i":"b"},"expressions":[{"text":"b","value":2}]},'
      + '{"bindings":{"i":"c"},"expressions":[{"text":"c","value":1}]}]',
  );
  const multi = [{ expressions: [{ text: 'second', value: true }, { text: 'first', value: num('1') }] }];
  assert.equal(
    resultSet(multi),
    '[{"expressions":[{"text":"second","value":true},{"text":"first","value":1}]}]',
  );
});

test('resultSet: bindings keys sorted by code point, numbers exact', () => {
  const rows = [{
    expressions: [{ text: 'x', value: num('123456789012345678901234567890') }],
    bindings: { b: num('2'), a: num('1.0') },
  }];
  assert.equal(
    resultSet(rows),
    '[{"bindings":{"a":1.0,"b":2},"expressions":[{"text":"x","value":123456789012345678901234567890}]}]',
  );
});
