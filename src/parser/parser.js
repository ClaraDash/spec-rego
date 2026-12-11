// L003-parser: The parser core: modules (package, imports, every rule head form, `default`, `else` chains), bodies
// and their separators, terms and the operator precedence, refs, calls, `=` and `:=`, `with`, keywords as ref
// segments, parse errors. Its row is in DESIGN.md "Leaves". The term, literal, body and ref readers live in
// terms.js; the rule head reader in rules.js. Every parse failure is a rego_parse_error.
//
// The parser object `p` (DESIGN.md "The parser") carries the tokens, the source and the place in them, and the
// methods every parse function uses: peek/next/at/accept/expect/fail, parseTerm/parseLiteral/parseBody/parseRef,
// text/mark/reset. Three helpers of its own: setStart/startOf remember the first token of a node (so a node built
// later can still take its source text), and wildName hands out the next `_` name. A node's `text` is the source
// slice from its first token to its last consumed token.

import { CODES, regoError } from '../core/errors.js';
import { tokenize } from '../lexer/lexer.js';
import { tokenKey } from '../core/syntax.js';
import { parseBodyImpl, parseLiteralImpl, parseRefImpl, parseTermImpl } from './terms.js';
import { refNode, scalarNode } from './nodes.js';
import { parseRule } from './rules.js';

function makeParser(tokens, source, options) {
  let pos = 0;
  let last = -1;
  let wild = 0;
  const starts = new WeakMap();
  const p = {
    source,
    tokens,
    isQuery: options.query === true,
    logic: [],
    index: options.index === undefined ? 0 : options.index,
    peek(n = 0) {
      const at = pos + n;
      return tokens[at >= tokens.length ? tokens.length - 1 : at];
    },
    next() {
      const tok = tokens[pos];
      last = pos;
      if (pos < tokens.length - 1) pos += 1;
      return tok;
    },
    at(key) {
      return tokenKey(p.peek()) === key;
    },
    accept(key) {
      return p.at(key) ? p.next() : null;
    },
    expect(key) {
      const tok = p.accept(key);
      if (tok === null) p.fail(`expected ${key}`);
      return tok;
    },
    fail(message) {
      throw regoError(CODES.parse, message);
    },
    mark() {
      return { pos, last };
    },
    reset(m) {
      pos = m.pos;
      last = m.last;
    },
    text(fromToken) {
      const lastTok = last >= 0 ? tokens[last] : null;
      const end = lastTok !== null && lastTok.end > fromToken.start ? lastTok.end : fromToken.end;
      return source.slice(fromToken.start, end);
    },
    setStart(node, tok) {
      starts.set(node, tok);
      return node;
    },
    startOf(node) {
      return starts.get(node);
    },
    wildName() {
      const name = `_$${wild}`;
      wild += 1;
      return name;
    },
    parseTerm(minPower = 0) {
      return parseTermImpl(p, minPower);
    },
    parseLiteral() {
      return parseLiteralImpl(p);
    },
    parseBody(close) {
      return parseBodyImpl(p, close);
    },
    parseRef(head) {
      return parseRefImpl(p, head);
    },
  };
  return p;
}

// `package <name>` (`.`-separated, a keyword is a name after the first dot): a Ref of `data` whose path is the
// name as written, so `package data.test` is data.data.test.
function parsePackage(p) {
  const first = p.peek();
  if (first.type !== 'ident') p.fail('expected a package name');
  p.next();
  const path = [scalarNode(p, first, first.value)];
  while (!p.peek().nl && p.at('.')) {
    p.next();
    const seg = p.peek();
    if (seg.type !== 'ident' && seg.type !== 'keyword') p.fail('expected a package name');
    p.next();
    path.push(scalarNode(p, seg, seg.value));
  }
  const head = { kind: 'Var', name: 'data', text: 'data' };
  return refNode(p, first, head, path);
}

function enableLogic(p, ref) {
  const segs = [ref.head.name];
  for (const s of ref.path) segs.push(s.kind === 'Scalar' ? s.value : null);
  const add = (word) => {
    if (!p.logic.includes(word)) p.logic.push(word);
  };
  if (segs.length === 2 && segs[0] === 'rego' && segs[1] === 'v2') {
    add('and');
    add('or');
    return;
  }
  if (segs.length === 2 && segs[0] === 'future' && segs[1] === 'keywords') {
    add('and');
    add('or');
    return;
  }
  if (segs.length === 3 && segs[0] === 'future' && segs[1] === 'keywords' && segs[2] === 'and') add('and');
  if (segs.length === 3 && segs[0] === 'future' && segs[1] === 'keywords' && segs[2] === 'or') add('or');
}

// `import <ref> [as <name>]`: the path is `.`-separated names only (no `[term]` or call, as OPA rejects those);
// the alias, when present, is one ident. The import may enable `and`/`or` for the module (see enableLogic).
function parseImport(p) {
  const start = p.expect('import');
  const first = p.peek();
  if (first.type !== 'ident') p.fail('expected an import path');
  p.next();
  const path = [];
  while (!p.peek().nl && p.at('.')) {
    p.next();
    const seg = p.peek();
    if (seg.type !== 'ident' && seg.type !== 'keyword') p.fail('expected an import path');
    p.next();
    path.push(scalarNode(p, seg, seg.value));
  }
  let alias = null;
  const head = { kind: 'Var', name: first.value, text: first.value };
  const ref = refNode(p, first, head, path);
  if (p.accept('as')) {
    const name = p.peek();
    if (name.type !== 'ident') p.fail('expected an import alias');
    alias = name.value;
    p.next();
  }
  const node = { kind: 'Import', text: p.text(start), path: ref, alias };
  enableLogic(p, ref);
  return node;
}

// parseModule(text, index): the Module node of the Rego source `text`, the module at `index` of `modules` (its rules
// carry it as `module`); a text OPA refuses is a rego_parse_error.
export function parseModule(text, index) {
  const { tokens, comments } = tokenize(text);
  const p = makeParser(tokens, text, { index });
  const first = p.peek();
  p.expect('package');
  const pkg = parsePackage(p);
  const imports = [];
  while (p.at('import')) imports.push(parseImport(p));
  const rules = [];
  while (!p.at('eof')) rules.push(parseRule(p, p.index));
  const moduleText = p.text(first);
  p.expect('eof');
  return { kind: 'Module', text: moduleText, package: pkg, imports, rules, logic: p.logic, comments };
}

// parseQuery(text): the body (an array of literals) of the query `text`. An empty body is a parse result:
// whether an empty query compiles is the compile stages' to say, not the parser's.
export function parseQuery(text) {
  const { tokens } = tokenize(text);
  const p = makeParser(tokens, text, { query: true });
  return p.parseBody('eof');
}
