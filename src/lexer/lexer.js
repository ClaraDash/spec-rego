// L002-lexer: The lexer: every token of Rego v1, strings and raw strings with their escapes, numbers, comments kept
// aside, the newline flag. Its row is in DESIGN.md "Leaves". tokenize(text) returns {tokens, comments}; a text OPA
// cannot scan is a rego_parse_error. A token is {type, value, text, start, end, line, col, nl}: start/end are
// character offsets into the source, line/col are 1-based, nl is true when a newline comes between the token and
// the one before it. Template strings are L036-interpolation's: a '$' is handed to the registry's lexeme table.

import { CODES, regoError } from '../core/errors.js';
import { num } from '../core/number.js';
import { KEYWORDS, PUNCTUATION } from '../core/syntax.js';
import { lexemeOf } from '../core/registry.js';

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

function fail(message) {
  throw regoError(CODES.parse, message);
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentChar(ch) {
  return isIdentStart(ch) || isDigit(ch);
}

function isHex(ch) {
  return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

// The scanner state: src the source, i the offset, line/col 1-based, nl whether a newline was seen since the
// previous token, tokens and comments the outputs so far.
function bump(st) {
  const ch = st.src[st.i];
  st.i += 1;
  if (ch === '\r') {
    st.line += 1;
    st.col = 1;
    st.nl = true;
    if (st.src[st.i] === '\n') st.i += 1;
    return;
  }
  if (ch === '\n') {
    st.line += 1;
    st.col = 1;
    st.nl = true;
    return;
  }
  st.col += 1;
}

function pushToken(st, type, value, start, line, col) {
  st.tokens.push({ type, value, text: st.src.slice(start, st.i), start, end: st.i, line, col, nl: st.nl });
  st.nl = false;
}

function skipSpace(st) {
  for (;;) {
    const ch = st.src[st.i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return;
    bump(st);
  }
}

// A comment runs from '#' to the end of the line; its text keeps the '#' and drops the newline.
function readComment(st) {
  const start = st.i;
  const line = st.line;
  const col = st.col;
  while (st.i < st.src.length && st.src[st.i] !== '\n' && st.src[st.i] !== '\r') bump(st);
  st.comments.push({ text: st.src.slice(start, st.i), line, col });
}

function scanWord(st) {
  const start = st.i;
  const line = st.line;
  const col = st.col;
  while (isIdentChar(st.src[st.i])) bump(st);
  const word = st.src.slice(start, st.i);
  const type = KEYWORDS.includes(word) ? 'keyword' : 'ident';
  pushToken(st, type, word, start, line, col);
}

// A number is an integer part, an optional fraction and an optional exponent, as OPA's scanner reads them: a
// leading zero is refused, a '.' needs a digit after it, an 'e' needs digits after it, and a letter, digit or '_'
// right after the number is an illegal number format (so 01, 1., 1e, 1x and 0x10 all fail here).
function scanNumber(st) {
  const start = st.i;
  const line = st.line;
  const col = st.col;
  while (isDigit(st.src[st.i])) bump(st);
  if (st.src[start] === '0' && st.i - start > 1) fail('a number cannot have a leading zero');
  if (st.src[st.i] === '.') {
    if (!isDigit(st.src[st.i + 1])) fail('expected a fraction after .');
    bump(st);
    while (isDigit(st.src[st.i])) bump(st);
  }
  const e = st.src[st.i];
  if (e === 'e' || e === 'E') {
    let j = st.i + 1;
    if (st.src[j] === '+' || st.src[j] === '-') j += 1;
    if (!isDigit(st.src[j])) fail('expected an exponent');
    bump(st);
    if (st.src[st.i] === '+' || st.src[st.i] === '-') bump(st);
    while (isDigit(st.src[st.i])) bump(st);
  }
  if (st.src[st.i] !== undefined && isIdentChar(st.src[st.i])) fail('illegal number format');
  pushToken(st, 'number', num(st.src.slice(start, st.i)), start, line, col);
}

function scanString(st) {
  const start = st.i;
  const line = st.line;
  const col = st.col;
  bump(st);
  let out = '';
  for (;;) {
    if (st.i >= st.src.length) fail('non-terminated string');
    const ch = st.src[st.i];
    if (ch === '"') {
      bump(st);
      break;
    }
    if (ch === '\n' || ch === '\r') fail('non-terminated string');
    if (ch < ' ') fail('a control character in a string');
    if (ch !== '\\') {
      out += ch;
      bump(st);
      continue;
    }
    bump(st);
    const esc = st.src[st.i];
    if (esc === 'u') {
      const hex = st.src.slice(st.i + 1, st.i + 5);
      if (hex.length < 4 || ![...hex].every(isHex)) fail('a bad \\u escape');
      out += String.fromCharCode(parseInt(hex, 16));
      bump(st);
      for (let k = 0; k < 4; k += 1) bump(st);
      continue;
    }
    if (esc === undefined || !Object.hasOwn(ESCAPES, esc)) fail('illegal escape sequence');
    out += ESCAPES[esc];
    bump(st);
  }
  pushToken(st, 'string', out, start, line, col);
}

// A raw string runs from one backtick to the next, with no escapes and newlines allowed.
function scanRaw(st) {
  const start = st.i;
  const line = st.line;
  const col = st.col;
  bump(st);
  for (;;) {
    if (st.i >= st.src.length) fail('non-terminated string');
    if (st.src[st.i] === '`') {
      bump(st);
      break;
    }
    bump(st);
  }
  pushToken(st, 'string', st.src.slice(start + 1, st.i - 1), start, line, col);
}

// A lexeme's token must end past the character that started it; the scanner is advanced to its end (recomputing
// line and column on the way) and the token is kept with this lexer's own text slice.
function scanLexeme(st, lex) {
  const start = st.i;
  const line = st.line;
  const col = st.col;
  const scanner = { text: st.src, pos: start, line, col, nl: st.nl };
  const tok = lex(scanner);
  if (tok === null || typeof tok !== 'object' || typeof tok.end !== 'number' || tok.end <= start) {
    fail('a lexeme returned no token');
  }
  while (st.i < tok.end) bump(st);
  pushToken(st, tok.type, tok.value, start, line, col);
  return true;
}

function readToken(st) {
  const ch = st.src[st.i];
  if (ch === '"') {
    scanString(st);
    return;
  }
  if (ch === '`') {
    scanRaw(st);
    return;
  }
  if (isDigit(ch)) {
    scanNumber(st);
    return;
  }
  if (isIdentStart(ch)) {
    scanWord(st);
    return;
  }
  // OPA's scanner reads '$' as a template string only when '"' or '`' follows it; any other '$' is a parse
  // error, not L036-interpolation's lexeme (whose stub would answer not-implemented instead).
  if (ch === '$' && st.src[st.i + 1] !== '"' && st.src[st.i + 1] !== '`') fail('unexpected character "$"');
  const lex = lexemeOf(ch);
  if (lex !== undefined) {
    scanLexeme(st, lex);
    return;
  }
  for (const p of PUNCTUATION) {
    if (st.src.startsWith(p, st.i)) {
      const start = st.i;
      const line = st.line;
      const col = st.col;
      for (let k = 0; k < p.length; k += 1) bump(st);
      pushToken(st, 'punct', p, start, line, col);
      return;
    }
  }
  fail(`unexpected character ${JSON.stringify(ch)}`);
}

// tokenize(text): the tokens of `text`, ending with one `eof` token, and its comments: {tokens, comments}; a text OPA
// cannot scan is a rego_parse_error.
export function tokenize(text) {
  if (typeof text !== 'string') fail('tokenize reads a string');
  const st = { src: text, i: 0, line: 1, col: 1, nl: false, tokens: [], comments: [] };
  while (st.i < text.length) {
    skipSpace(st);
    if (st.i >= text.length) break;
    if (text[st.i] === '#') {
      readComment(st);
      continue;
    }
    readToken(st);
  }
  st.tokens.push({
    type: 'eof',
    value: null,
    text: '',
    start: text.length,
    end: text.length,
    line: st.line,
    col: st.col,
    nl: st.nl,
  });
  return { tokens: st.tokens, comments: st.comments };
}
