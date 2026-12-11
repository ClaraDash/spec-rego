// The parser core's term, literal, body and ref readers (L003-parser, DESIGN.md "The parser"). These functions
// work on the parser object `p` that parser.js builds, so a parse function the registry hands `p` can call them
// back through p.parseTerm, p.parseLiteral, p.parseBody and p.parseRef.
//
// Calling conventions for registry parse functions (the parser core calls them with the token still unconsumed):
// term and literal entries get (p, token); an infix entry gets (p, left, token) with token the operator; the `in`
// entry for `k, v in xs` gets (p, left, token) with token the comma, and answers null when no `in` follows (after
// returning to its own mark). A logic entry gets (p, left, token) with left the literal before the word.

import { CODES, regoError } from '../core/errors.js';
import { num } from '../core/number.js';
import { ASSIGN, INFIX, ROOT_DOCUMENTS, UNIFY, tokenKey } from '../core/syntax.js';
import { syntaxOf } from '../core/registry.js';
import { callNode, fnRef, refNode, scalarNode, varNode } from './nodes.js';

function fail(message) {
  throw regoError(CODES.parse, message);
}

// `k, v in xs` where a comma may follow a term that is not inside a list. The core first probes whether `in`
// follows: it reads the value term (stopping before `in`, the loosest operator) and, when no `in` follows,
// backs out to the comma and leaves the term as it was. Only when `in` does follow is the `in` entry called
// with the term and the comma, to read `v in xs` itself (it answers null when no `in` follows, having backed
// out itself). Inside a list the comma is a separator and this is never called, so `f(k, v in xs)` stays two
// arguments.
export function tryCommaIn(p, term) {
  if (!p.at(',')) return term;
  const entry = syntaxOf('infix', 'in');
  if (entry === undefined) return term;
  const mark = p.mark();
  p.next();
  parseTermImpl(p, INFIX.in.power);
  if (!p.at('in')) {
    p.reset(mark);
    return term;
  }
  p.reset(mark);
  const out = entry(p, term, p.peek());
  return out === null || out === undefined ? term : out;
}

function isEmptySetStart(p, tok) {
  if (tok.type !== 'ident' || tok.value !== 'set') return false;
  const open = p.peek(1);
  const close = p.peek(2);
  return tokenKey(open) === '(' && tokenKey(close) === ')' && !open.nl && !close.nl;
}

// `-` before a number is a negative number; before a name it is the call minus(0, <ref>); anything else fails,
// as OPA does for `-(1+2)`, `-"a"` and `-[1][0]`.
function parseMinus(p) {
  const minus = p.next();
  const tok = p.peek();
  if (tok.type === 'number') {
    p.next();
    const node = scalarNode(p, tok, num(`-${tok.text}`));
    node.text = p.text(minus);
    p.setStart(node, minus);
    return node;
  }
  if (tok.type === 'ident' || (tok.type === 'keyword' && tokenKey(p.peek(1)) === '.')) {
    p.next();
    const head = varNode(p, tok);
    let target = p.parseRef(head);
    if (target.kind === 'Var' && ROOT_DOCUMENTS.includes(target.name)) target = refNode(p, tok, target, []);
    const zero = { kind: 'Scalar', value: num('0'), text: '0' };
    return callNode(p, minus, fnRef('minus'), [zero, target], null);
  }
  return fail('expected a number or a name after -');
}

// A parenthesised term: the inner term, whose text grows to cover the parens, then any ref suffixes.
function parseParen(p) {
  const open = p.expect('(');
  let inner = parseTermImpl(p, 0);
  inner = tryCommaIn(p, inner);
  p.expect(')');
  inner.text = p.text(open);
  p.setStart(inner, open);
  return p.parseRef(inner);
}

function parseOperand(p) {
  const tok = p.peek();
  if (tok.type === 'punct' && tok.value === '-') return parseMinus(p);
  if (isEmptySetStart(p, tok)) {
    const entry = syntaxOf('term', 'set()');
    if (entry !== undefined) return entry(p, tok);
    return fail('an empty set needs the collections leaf');
  }
  if (tok.type === 'number') {
    p.next();
    return p.parseRef(scalarNode(p, tok, num(tok.text)));
  }
  if (tok.type === 'string') {
    p.next();
    return p.parseRef(scalarNode(p, tok, tok.value));
  }
  if (tok.type === 'keyword') {
    if (tok.value === 'true' || tok.value === 'false') {
      p.next();
      return p.parseRef(scalarNode(p, tok, tok.value === 'true'));
    }
    if (tok.value === 'null') {
      p.next();
      return p.parseRef(scalarNode(p, tok, null));
    }
    if (tokenKey(p.peek(1)) === '.') {
      p.next();
      return p.parseRef(varNode(p, tok));
    }
    return fail(`unexpected ${tok.value} keyword`);
  }
  if (tok.type === 'ident') {
    p.next();
    const head = varNode(p, tok);
    if (ROOT_DOCUMENTS.includes(head.name)) {
      const ref = p.parseRef(head);
      if (ref.kind === 'Var') return refNode(p, tok, head, []);
      return ref;
    }
    return p.parseRef(head);
  }
  if (tok.type === 'punct' && tok.value === '(') return parseParen(p);
  const entry = syntaxOf('term', tokenKey(tok));
  if (entry !== undefined) {
    const node = entry(p, tok);
    p.setStart(node, tok);
    return p.parseRef(node);
  }
  return fail(`unexpected ${tok.type} token`);
}

// Precedence climbing over INFIX, loosest first, all left-associative; an operator with an entry in the `infix`
// table is read by that entry at the operator's power instead of building the Call here.
export function parseTermImpl(p, minPower = 0) {
  const start = p.peek();
  let left = parseOperand(p);
  for (;;) {
    const tok = p.peek();
    const key = tokenKey(tok);
    const info = Object.hasOwn(INFIX, key) ? INFIX[key] : undefined;
    if (info === undefined || info.power <= minPower) break;
    if (key === 'in') {
      const entry = syntaxOf('infix', 'in');
      if (entry === undefined) {
        p.next();
        const right = parseTermImpl(p, info.power);
        left = callNode(p, start, fnRef(info.builtin), [left, right], key);
      } else {
        left = entry(p, left, tok);
      }
      continue;
    }
    p.next();
    const right = parseTermImpl(p, info.power);
    left = callNode(p, start, fnRef(info.builtin), [left, right], key);
  }
  return left;
}

// The ref suffixes after `head`: `.name` (a keyword is a field name), `[term]` and, for a call, `(args)`; a suffix
// on the next line does not continue the ref (`[` and `(` there start a new literal instead). A Scalar head takes
// no suffix: `"a"[0]` and `1[0]` are parse errors.
export function parseRefImpl(p, head) {
  const start = p.startOf(head) === undefined ? p.peek() : p.startOf(head);
  let base = head;
  let path = [];
  const scalarHead = head.kind === 'Scalar';
  for (;;) {
    const tok = p.peek();
    if (tok.nl) break;
    const key = tokenKey(tok);
    if (key === '.') {
      if (scalarHead) return fail('a scalar cannot be the head of a ref');
      p.next();
      const field = p.peek();
      if (field.type !== 'ident' && field.type !== 'keyword') return fail('expected a field name after .');
      p.next();
      path.push(scalarNode(p, field, field.value));
      continue;
    }
    if (key === '[') {
      if (scalarHead) return fail('a scalar cannot be the head of a ref');
      p.next();
      path.push(parseTermImpl(p, 0));
      p.expect(']');
      continue;
    }
    if (key === '(') {
      if (scalarHead) return fail('a scalar cannot be the head of a ref');
      const fn = refNode(p, start, base, path);
      p.next();
      const args = [];
      if (!p.at(')')) {
        for (;;) {
          args.push(parseTermImpl(p, 0));
          if (p.accept(',')) continue;
          break;
        }
      }
      p.expect(')');
      base = callNode(p, start, fn, args, null);
      path = [];
      continue;
    }
    break;
  }
  if (path.length === 0) return base;
  return refNode(p, start, base, path);
}

// A `with` target is a ref only: `with f(1) as 2` fails, as OPA reports `expected with target path`.
function parseWithTarget(p) {
  const tok = p.peek();
  if (tok.type !== 'ident' && !(tok.type === 'keyword' && tokenKey(p.peek(1)) === '.')) {
    return fail('expected a with target');
  }
  p.next();
  const head = varNode(p, tok);
  const path = [];
  for (;;) {
    const next = p.peek();
    if (next.nl) break;
    if (tokenKey(next) === '.') {
      p.next();
      const field = p.peek();
      if (field.type !== 'ident' && field.type !== 'keyword') return fail('expected a field name after .');
      p.next();
      path.push(scalarNode(p, field, field.value));
      continue;
    }
    if (tokenKey(next) === '[') {
      p.next();
      path.push(parseTermImpl(p, 0));
      p.expect(']');
      continue;
    }
    break;
  }
  return refNode(p, tok, head, path);
}

// One body literal: a keyword literal from the `literal` table; else an expression: a term, optionally `=` or
// `:=` and a second term (the Call of eq or assign), then any `with` modifiers, then `and`/`or` in a module that
// enables them (the `logic` table reads the rest).
export function parseLiteralImpl(p) {
  const start = p.peek();
  const key = tokenKey(start);
  const entry = syntaxOf('literal', key);
  if (entry !== undefined) return entry(p, start);
  let term = parseTermImpl(p, 0);
  term = tryCommaIn(p, term);
  if (p.at('=') || p.at(':=')) {
    const op = p.next();
    const right = tryCommaIn(p, parseTermImpl(p, 0));
    const name = op.value === ':=' ? ASSIGN : UNIFY;
    term = callNode(p, start, fnRef(name), [term, right], op.value);
  }
  const withMods = [];
  while (p.at('with')) {
    p.next();
    const target = parseWithTarget(p);
    p.expect('as');
    const value = tryCommaIn(p, parseTermImpl(p, 0));
    withMods.push({ target, value });
  }
  const node = { kind: 'Expr', text: p.text(start), term, negated: false, with: withMods };
  const word = p.peek();
  if (word.type === 'ident' && (word.value === 'and' || word.value === 'or') && p.logic.includes(word.value)) {
    const logicEntry = syntaxOf('logic', word.value);
    if (logicEntry !== undefined) return logicEntry(p, node, word);
  }
  return node;
}

// Literals up to the token `close` (consumed), separated by `;` or by a newline; a query's literals need no
// separator, but a body or a query may not end in `;` (a `;` must be followed by a literal).
export function parseBodyImpl(p, close) {
  const body = [];
  while (!p.at(close)) {
    body.push(parseLiteralImpl(p));
    if (p.at(';')) {
      p.next();
      if (p.at(close)) return fail(`unexpected ${close}`);
    } else if (p.at(close)) {
      break;
    } else if (p.peek().nl) {
      // A newline separates the literals.
    } else if (p.isQuery) {
      // A query's literals need no separator.
    } else {
      return fail(`expected a newline or ; or ${close}`);
    }
  }
  p.expect(close);
  return body;
}
