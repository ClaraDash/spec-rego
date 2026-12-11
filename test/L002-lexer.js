// L002-lexer tests: tokenize() over the token shapes, strings, numbers, comments and the newline flag.
// Run: node test/L002-lexer.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/modules.js';
import { tokenize } from '../src/lexer/lexer.js';

function parseError(fn) {
  assert.throws(fn, (e) => e !== null && typeof e === 'object' && e.code === 'rego_parse_error');
}

function notImplemented(fn, leaf) {
  assert.throws(
    fn,
    (e) => e !== null && typeof e === 'object' && e.code === 'spec_rego_not_implemented' && e.message.includes(leaf),
  );
}

test('a rule head tokenizes with offsets, lines, columns and nl', () => {
  const { tokens } = tokenize('p := 1');
  assert.deepEqual(
    tokens.map((t) => [t.type, t.type === 'number' ? t.value.text : t.value, t.text, t.start, t.end, t.line, t.col, t.nl]),
    [
      ['ident', 'p', 'p', 0, 1, 1, 1, false],
      ['punct', ':=', ':=', 2, 4, 1, 3, false],
      ['number', '1', '1', 5, 6, 1, 6, false],
      ['eof', null, '', 6, 6, 1, 7, false],
    ],
  );
  assert.equal(tokens[2].value.text, '1');
});

test('numbers keep their text: integers, fractions, exponents', () => {
  for (const [text, want] of [
    ['1', '1'],
    ['0', '0'],
    ['0.5', '0.5'],
    ['1.5', '1.5'],
    ['1e3', '1e3'],
    ['1E3', '1E3'],
    ['1.5E-2', '1.5E-2'],
    ['1e+3', '1e+3'],
    ['123456789012345678901234567890', '123456789012345678901234567890'],
  ]) {
    const { tokens } = tokenize(text);
    assert.equal(tokens.length, 2);
    assert.equal(tokens[0].type, 'number');
    assert.equal(tokens[0].value.text, want);
    assert.equal(tokens[0].text, want);
  }
});

test('bad numbers are parse errors', () => {
  for (const text of ['01', '00', '00.5', '1.', '1e', '1e+', '1.5e', '1x', '0x10', '1_000', '1.5e2x']) {
    parseError(() => tokenize(text));
  }
});

test('keywords, idents, and and/or as idents', () => {
  const { tokens } = tokenize('if and or in some every not with as contains default else import package true false null');
  assert.deepEqual(
    tokens.slice(0, -1).map((t) => [t.type, t.value]),
    [
      ['keyword', 'if'],
      ['ident', 'and'],
      ['ident', 'or'],
      ['keyword', 'in'],
      ['keyword', 'some'],
      ['keyword', 'every'],
      ['keyword', 'not'],
      ['keyword', 'with'],
      ['keyword', 'as'],
      ['keyword', 'contains'],
      ['keyword', 'default'],
      ['keyword', 'else'],
      ['keyword', 'import'],
      ['keyword', 'package'],
      ['keyword', 'true'],
      ['keyword', 'false'],
      ['keyword', 'null'],
    ],
  );
});

test('punctuation takes the longest match', () => {
  const { tokens } = tokenize(':= == != <= >= = < > + - * / % & | { } [ ] ( ) . , ; :');
  assert.deepEqual(
    tokens.slice(0, -1).map((t) => t.value),
    [':=', '==', '!=', '<=', '>=', '=', '<', '>', '+', '-', '*', '/', '%', '&', '|', '{', '}', '[', ']', '(', ')', '.', ',', ';', ':'],
  );
  assert.equal(tokenize('a:=1').tokens[1].value, ':=');
  assert.equal(tokenize('a==1').tokens[1].value, '==');
});

test('strings decode their escapes', () => {
  const cases = [
    ['"a\\nb"', 'a\nb'],
    ['"a\\tb"', 'a\tb'],
    ['"a\\rb"', 'a\rb'],
    ['"a\\bb"', 'a\bb'],
    ['"a\\fb"', 'a\fb'],
    ['"a\\"b"', 'a"b'],
    ['"a\\\\b"', 'a\\b'],
    ['"a\\/b"', 'a/b'],
    ['"\\u0041"', 'A'],
    ['"\\u00e9"', 'é'],
    ['"\\ud83d\\ude00"', '😀'],
    ['""', ''],
  ];
  for (const [text, want] of cases) {
    const { tokens } = tokenize(`x := ${text}`);
    assert.equal(tokens[2].type, 'string');
    assert.equal(tokens[2].value, want);
    assert.equal(tokens[2].text, text);
  }
});

test('raw strings keep newlines and take no escapes', () => {
  const { tokens } = tokenize('x := `a\\nb\nc`');
  assert.equal(tokens[2].type, 'string');
  assert.equal(tokens[2].value, 'a\\nb\nc');
  assert.equal(tokens[2].text, '`a\\nb\nc`');
});

test('bad strings are parse errors', () => {
  parseError(() => tokenize('x := "unterminated'));
  parseError(() => tokenize('x := `unterminated'));
  parseError(() => tokenize('x := "a\\qb"'));
  parseError(() => tokenize('x := "a\\u12"'));
  parseError(() => tokenize('x := "a\\u12zz"'));
  parseError(() => tokenize('"a\nb"'));
  parseError(() => tokenize('"a\u0001b"'));
});

test('comments are kept aside with their text, line and column', () => {
  const { tokens, comments } = tokenize('# top\npackage test # after\np := 1 # end');
  assert.deepEqual(comments, [
    { text: '# top', line: 1, col: 1 },
    { text: '# after', line: 2, col: 14 },
    { text: '# end', line: 3, col: 8 },
  ]);
  assert.deepEqual(
    tokens.map((t) => (t.type === 'number' ? t.value.text : t.value)),
    ['package', 'test', 'p', ':=', '1', null],
  );
  const hash = tokenize('x := "a#b"').tokens;
  assert.equal(hash[2].value, 'a#b');
});

test('nl is true only after a newline, and line/col track CR, LF and CRLF', () => {
  const { tokens } = tokenize('a\nb\rc\r\nd');
  assert.deepEqual(
    tokens.slice(0, -1).map((t) => [t.value, t.line, t.col, t.nl]),
    [
      ['a', 1, 1, false],
      ['b', 2, 1, true],
      ['c', 3, 1, true],
      ['d', 4, 1, true],
    ],
  );
  assert.equal(tokenize('a b').tokens[1].nl, false);
  assert.equal(tokenize('a # note\nb').tokens[1].nl, true);
  assert.equal(tokenize('a\tb').tokens[1].col, 3);
});

test('empty input is one eof token', () => {
  const { tokens, comments } = tokenize('');
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].type, 'eof');
  assert.equal(tokens[0].value, null);
  assert.equal(tokens[0].start, 0);
  assert.equal(tokens[0].end, 0);
  assert.deepEqual(comments, []);
});

test('unknown characters are parse errors; $ belongs to the template leaf', () => {
  parseError(() => tokenize('x := @'));
  // OPA's scanner reads '$' as a template string only when '"' or '`' follows it; any other '$' is a
  // parse error, not the template leaf's lexeme.
  parseError(() => tokenize('x := 1 $ 2'));
  parseError(() => tokenize('$x'));
  notImplemented(() => tokenize('$"x"'), 'L036-interpolation');
  notImplemented(() => tokenize('$`x`'), 'L036-interpolation');
});
