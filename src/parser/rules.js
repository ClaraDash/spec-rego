// Rule heads for L003-parser (DESIGN.md "The parser" and "The AST"): every rule head form, `default`, `else`
// chains, and the kind the parser reads from the head. A rule's `ref` is the head as a Ref whose head is the
// rule's name; an `else` rule shares its head rule's ref and args.

import { tokenKey } from '../core/syntax.js';
import { isGround, refNode, scalarNode } from './nodes.js';
import { tryCommaIn } from './terms.js';

// The kind from the head: a function has args; a set uses `contains`; an object has only its last segment
// non-ground; a ref has a non-ground segment before the last; a complete rule is ground throughout.
function kindOf(ref, args) {
  if (args !== null) return 'function';
  const segs = ref.path;
  let bad = -1;
  let badCount = 0;
  for (let i = 0; i < segs.length; i += 1) {
    if (!isGround(segs[i])) {
      bad = i;
      badCount += 1;
    }
  }
  if (badCount === 0) return 'complete';
  if (badCount === 1 && bad === segs.length - 1) return 'object';
  return 'ref';
}

// The head: a name, then `.name` and `[term]` segments, then optionally `(args)`. Nothing follows the args:
// `f(x).y` is an invalid rule head.
function parseHead(p) {
  const nameTok = p.peek();
  if (nameTok.type !== 'ident') p.fail('expected a rule name');
  p.next();
  const name = { kind: 'Var', name: nameTok.value, text: nameTok.text };
  p.setStart(name, nameTok);
  const segments = [];
  let args = null;
  for (;;) {
    const tok = p.peek();
    if (tok.nl) break;
    const key = tokenKey(tok);
    if (key === '.') {
      if (args !== null) p.fail('invalid rule head');
      p.next();
      const field = p.peek();
      if (field.type !== 'ident' && field.type !== 'keyword') p.fail('expected a field name');
      p.next();
      segments.push(scalarNode(p, field, field.value));
      continue;
    }
    if (key === '[') {
      if (args !== null) p.fail('invalid rule head');
      p.next();
      segments.push(p.parseTerm(0));
      p.expect(']');
      continue;
    }
    if (key === '(') {
      if (args !== null) p.fail('invalid rule head');
      p.next();
      args = [];
      if (!p.at(')')) {
        for (;;) {
          args.push(p.parseTerm(0));
          if (p.accept(',')) continue;
          break;
        }
      }
      p.expect(')');
      if (args.length === 0) p.fail('a rule argument list must take at least one argument');
      continue;
    }
    break;
  }
  return { ref: refNode(p, nameTok, name, segments), args };
}

// A rule body after `if`: `{ <body> }`, or a single literal.
function parseRuleBody(p) {
  if (p.accept('{')) return p.parseBody('}');
  return [p.parseLiteral()];
}

// One `else` step: an optional `=`/`:=` value, an optional `if` body (braces, or a single literal). The rule
// shares its head rule's ref and args. The pair says whether the step has a body: only then may another `else`
// follow it.
function parseElse(p, head, kind, index) {
  const start = p.expect('else');
  let value = null;
  let assign = false;
  if (p.at(':=') || p.at('=')) {
    const op = p.next();
    assign = op.value === ':=';
    value = tryCommaIn(p, p.parseTerm(0));
  }
  let body = [];
  let hasBody = false;
  if (p.accept('if')) {
    hasBody = true;
    body = parseRuleBody(p);
  } else if (p.at('{')) {
    p.fail('`if` keyword is required before rule body');
  }
  const node = {
    kind,
    default: false,
    ref: head.ref,
    args: head.args,
    key: null,
    value,
    assign,
    body,
    else: null,
    module: index,
    text: p.text(start),
  };
  return { rule: node, hasBody };
}

// The value after the head: `contains <term>`, `:= <term>` / `= <term>`, or nothing (a body follows, or a
// bare head). Returns the kind, the contains key, the value and whether it used `:=`.
function parseHeadValue(p, head, isDefault) {
  if (p.at('contains')) {
    if (head.args !== null) p.fail('contains cannot be used with functions');
    p.next();
    return { kind: 'set', key: tryCommaIn(p, p.parseTerm(0)), value: null, assign: false };
  }
  if (p.at(':=') || p.at('=')) {
    const op = p.next();
    return { kind: kindOf(head.ref, head.args), key: null, value: tryCommaIn(p, p.parseTerm(0)), assign: op.value === ':=' };
  }
  const kind = kindOf(head.ref, head.args);
  if (p.at('if')) {
    // A body follows; a `default` rule cannot have one (checked below).
  } else if (p.at('{')) {
    p.fail('`if` keyword is required before rule body');
  } else if (head.args === null && !(isDefault && head.ref.path.length === 0)) {
    // A bare head with no value and no body: only a function, or `default <name>`, stands on its own.
    p.fail('a rule must have a value assignment or a body');
  }
  return { kind, key: null, value: null, assign: false };
}

// An `else` chain off a rule with a body: only complete and function rules take one, and only a step with a
// body may be followed by another `else`.
function attachElseChain(p, rule, head, index) {
  if (rule.kind !== 'complete' && rule.kind !== 'function') p.fail('else cannot be used here');
  let tail = rule;
  while (p.at('else')) {
    const next = parseElse(p, head, rule.kind, index);
    tail.else = next.rule;
    tail = next.rule;
    if (!next.hasBody) break;
  }
}

// A rule: [default] <ref>[(<args>)] [contains <term> | := <term> | = <term>] [if] [{ <body> } | <literal>]
// [else ...].... In v1 a rule with a body needs `if`. A head with no value, no `contains` and no body stands
// on its own only as a function, or as `default <name>`; any other bare head is a parse error (OPA reads a
// valueless `p[x]` or `p.q` as a partial set rule and requires `contains`, and a bare `p` is no rule at all).
// A `default` rule must have a value and no body. An `else` chain hangs off a complete or function rule that
// has a body.
export function parseRule(p, index) {
  const start = p.peek();
  const isDefault = p.accept('default') !== null;
  const head = parseHead(p);
  const { kind, key, value, assign } = parseHeadValue(p, head, isDefault);
  if (isDefault && key !== null) p.fail('a default rule must have a value');
  let body = [];
  let hasBody = false;
  if (p.accept('if')) {
    if (isDefault) p.fail('a default rule cannot have a body');
    hasBody = true;
    body = parseRuleBody(p);
  } else if (p.at('{')) {
    p.fail('`if` keyword is required before rule body');
  }
  const rule = {
    kind,
    default: isDefault,
    ref: head.ref,
    args: head.args,
    key,
    value,
    assign,
    body,
    else: null,
    module: index,
    text: '',
  };
  if (hasBody && p.at('else')) attachElseChain(p, rule, head, index);
  rule.text = p.text(start);
  return rule;
}
