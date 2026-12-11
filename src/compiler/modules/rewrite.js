// L004-modules: Rewriting a program after the tree is built: every ref whose head names a rule of its package
// becomes the full data ref of that rule, every bare variable that names a rule becomes that ref, and every call
// gets its target. A name is only rewritten when it is not a local of an enclosing scope: function arguments,
// head variables, `:=` targets, `some` variables and `some`/`every` key and value variables all shadow rule
// names (and builtins, for calls). Comprehensions, `every` bodies and negated literals have scopes of their own.

import { ROOT_DOCUMENTS } from '../../core/syntax.js';
import { resolveCallTarget } from './calls.js';
import {
  Scope,
  collectBodyLocals,
  collectRuleLocals,
  everyLocals,
  isAssignCall,
  negatedLocals,
} from './locals.js';

/** Whether the variable `name` is a rule of the package that no enclosing scope shadows. */
function isRuleName(name, scope, ctx) {
  return typeof name === 'string' && ctx.ruleNames.has(name) && !scope.has(name) && !ROOT_DOCUMENTS.includes(name);
}

/** The Scalar terms of the package path, for prepending to a rewritten ref. */
function packageScalars(pkgPath) {
  return pkgPath.map((s) => ({ kind: 'Scalar', value: s, text: String(s) }));
}

/** The data ref of the rule `name` in the current package. */
function ruleRef(name, term, ctx) {
  return {
    kind: 'Ref',
    head: { kind: 'Var', name: 'data', text: 'data' },
    path: [...packageScalars(ctx.pkgPath), { kind: 'Scalar', value: name, text: name }],
    text: term.text,
  };
}

/** Rewrites a ref in place: its head, when it names a rule, becomes `data` with the package path prepended. */
function rewriteRef(ref, scope, ctx) {
  const head = ref.head;
  if (head?.kind === 'Var' && isRuleName(head.name, scope, ctx)) {
    ref.head = { kind: 'Var', name: 'data', text: 'data' };
    ref.path = [
      ...packageScalars(ctx.pkgPath),
      { kind: 'Scalar', value: head.name, text: head.name },
      ...(ref.path ?? []),
    ];
  } else if (head !== null && typeof head === 'object') {
    ref.head = rewriteTerm(head, scope, ctx);
  }
  for (let i = 0; i < (ref.path?.length ?? 0); i++) ref.path[i] = rewriteTerm(ref.path[i], scope, ctx);
  return ref;
}

/** Rewrites a call: its function, its arguments (an assign left-hand side as a pattern), its target. */
function rewriteCall(term, scope, ctx) {
  const assign = isAssignCall(term);
  term.fn = rewriteTerm(term.fn, scope, ctx);
  if (assign) {
    term.args[0] = rewritePattern(term.args[0], scope, ctx);
    term.args[1] = rewriteTerm(term.args[1], scope, ctx);
  } else {
    for (let i = 0; i < (term.args?.length ?? 0); i++) term.args[i] = rewriteTerm(term.args[i], scope, ctx);
  }
  term.target = resolveCallTarget(term, ctx.pkgPath, scope, ctx.tree, ctx.inQuery);
  return term;
}

/** Rewrites a comprehension: its term in the scope of its body's declarations, then its body. */
function rewriteComprehension(term, scope, ctx) {
  const inner = scope.child(collectBodyLocals(term.body));
  if (term.kind === 'ObjectCompr') {
    term.key = rewriteTerm(term.key, inner, ctx);
    term.value = rewriteTerm(term.value, inner, ctx);
  } else {
    term.term = rewriteTerm(term.term, inner, ctx);
  }
  rewriteBody(term.body, inner, ctx);
  return term;
}

/** Rewrites a composite term's items with `rewrite`. */
function rewriteItems(items, scope, ctx, rewrite) {
  for (let i = 0; i < (items?.length ?? 0); i++) items[i] = rewrite(items[i], scope, ctx);
}

/** Rewrites an object term's entries with `rewrite`. */
function rewriteEntries(entries, scope, ctx, rewrite) {
  for (let i = 0; i < (entries?.length ?? 0); i++) {
    entries[i] = [rewrite(entries[i][0], scope, ctx), rewrite(entries[i][1], scope, ctx)];
  }
}

/** Rewrites a composite term: its elements, in use positions. */
function rewriteComposite(term, scope, ctx) {
  switch (term.kind) {
    case 'ArrayTerm':
    case 'SetTerm':
      rewriteItems(term.items, scope, ctx, rewriteTerm);
      return term;
    case 'ObjectTerm':
      rewriteEntries(term.entries, scope, ctx, rewriteTerm);
      return term;
    case 'Template':
      for (let i = 0; i < (term.parts?.length ?? 0); i++) {
        if (term.parts[i] !== null && typeof term.parts[i] === 'object') {
          term.parts[i] = rewriteTerm(term.parts[i], scope, ctx);
        }
      }
      return term;
    default:
      return term;
  }
}

/** Rewrites a term in a use position, returning the term (a new ref when a variable names a rule). */
export function rewriteTerm(term, scope, ctx) {
  if (term === null || typeof term !== 'object') return term;
  switch (term.kind) {
    case 'Var':
      return isRuleName(term.name, scope, ctx) ? ruleRef(term.name, term, ctx) : term;
    case 'Ref':
      return rewriteRef(term, scope, ctx);
    case 'Call':
      return rewriteCall(term, scope, ctx);
    case 'ArrayCompr':
    case 'SetCompr':
    case 'ObjectCompr':
      return rewriteComprehension(term, scope, ctx);
    default:
      return rewriteComposite(term, scope, ctx);
  }
}

/**
 * Rewrites a term in a declaration position (an assign left-hand side, a function argument, a `some`/`every` key
 * or value): bare variables are declarations and stay, refs inside are uses.
 */
export function rewritePattern(term, scope, ctx) {
  if (term === null || typeof term !== 'object') return term;
  switch (term.kind) {
    case 'Var':
      return term;
    case 'Ref':
      return rewriteRef(term, scope, ctx);
    case 'ArrayTerm':
    case 'SetTerm':
      rewriteItems(term.items, scope, ctx, rewritePattern);
      return term;
    case 'ObjectTerm':
      rewriteEntries(term.entries, scope, ctx, rewritePattern);
      return term;
    default:
      return rewriteTerm(term, scope, ctx);
  }
}

/** Rewrites a literal's `with` values (its targets are data or input refs and stay). */
function rewriteWith(withList, scope, ctx) {
  for (const item of withList ?? []) {
    if (item?.value !== null && typeof item?.value === 'object') item.value = rewriteTerm(item.value, scope, ctx);
  }
}

/** Rewrites one literal in `scope` (a negated literal's own scope is already pushed). */
function rewriteLiteralRest(literal, scope, ctx) {
  switch (literal.kind) {
    case 'Expr':
      literal.term = rewriteTerm(literal.term, scope, ctx);
      break;
    case 'Some':
      break;
    case 'SomeIn':
      literal.key = literal.key === null ? null : rewritePattern(literal.key, scope, ctx);
      literal.value = rewritePattern(literal.value, scope, ctx);
      literal.domain = rewriteTerm(literal.domain, scope, ctx);
      break;
    case 'Every': {
      const inner = scope.child(everyLocals(literal));
      literal.key = literal.key === null ? null : rewritePattern(literal.key, inner, ctx);
      literal.value = rewritePattern(literal.value, inner, ctx);
      literal.domain = rewriteTerm(literal.domain, scope, ctx);
      rewriteBody(literal.body, inner, ctx);
      break;
    }
    case 'And':
    case 'Or':
      rewriteBody(literal.left, scope, ctx);
      rewriteBody(literal.right, scope, ctx);
      break;
    default:
      break;
  }
}

/** Rewrites one literal: a negated literal gets a scope of its own for the names it declares. */
function rewriteLiteral(literal, scope, ctx) {
  if (literal === null || typeof literal !== 'object') return;
  rewriteWith(literal.with, scope, ctx);
  if (literal.negated === true) {
    rewriteLiteralRest(literal, scope.child(negatedLocals(literal)), ctx);
    return;
  }
  rewriteLiteralRest(literal, scope, ctx);
}

/** Rewrites a body (a list of literals) in `scope`. */
export function rewriteBody(body, scope, ctx) {
  for (const literal of body ?? []) rewriteLiteral(literal, scope, ctx);
}

/**
 * Rewrites one rule: its head variables that name a rule, its key, its arguments (as patterns), its value, its
 * body and its `else` chain, each `else` rule with a scope of its own.
 */
export function rewriteRule(rule, pkgPath, ruleNames, tree) {
  if (rule === null || typeof rule !== 'object') return;
  const scope = new Scope(collectRuleLocals(rule, ruleNames));
  const ctx = { pkgPath, ruleNames, tree, inQuery: false };
  for (let i = 0; i < (rule.ref?.path?.length ?? 0); i++) rule.ref.path[i] = rewriteTerm(rule.ref.path[i], scope, ctx);
  if (rule.key !== null && rule.key !== undefined) rule.key = rewriteTerm(rule.key, scope, ctx);
  for (let i = 0; i < (rule.args?.length ?? 0); i++) rule.args[i] = rewritePattern(rule.args[i], scope, ctx);
  if (rule.value !== null && rule.value !== undefined) rule.value = rewriteTerm(rule.value, scope, ctx);
  rewriteBody(rule.body, scope, ctx);
  if (rule.else !== null && rule.else !== undefined) rewriteRule(rule.else, pkgPath, ruleNames, tree);
}

/** Resolves the calls of the query: its package path is empty, so no bare call reaches a package function. */
export function rewriteQuery(query, tree) {
  if (query === null || query === undefined) return;
  const scope = new Scope(collectBodyLocals(query));
  const ctx = { pkgPath: [], ruleNames: new Set(), tree, inQuery: true };
  rewriteBody(query, scope, ctx);
}
