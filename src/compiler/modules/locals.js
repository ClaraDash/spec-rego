// L004-modules: The names a rule, a body or a term declares. A rule's own scope holds its function arguments,
// its head variables that do not name a rule, its `:=` targets, its `some` variables and its `some`/`every` key
// and value variables. Nothing is collected from inside a comprehension, an `every` body or a negated literal:
// those have scopes of their own, and a name declared there is not visible outside.

/** Whether `call` is an assign call: its function is the bare name `assign`. */
export function isAssignCall(call) {
  const fn = call?.fn;
  return fn?.kind === 'Ref' && fn.head?.kind === 'Var' && fn.head.name === 'assign' && (fn.path?.length ?? 0) === 0;
}

/** The child terms of `term` (a comprehension has none here: its variables are its own scope's). */
function childTerms(term) {
  switch (term.kind) {
    case 'Ref':
      return [term.head, ...(term.path ?? [])];
    case 'Call':
      return [term.fn, ...(term.args ?? [])];
    case 'ArrayTerm':
    case 'SetTerm':
      return term.items ?? [];
    case 'ObjectTerm':
      return (term.entries ?? []).flatMap(([k, v]) => [k, v]);
    case 'Template':
      return (term.parts ?? []).filter((p) => p !== null && typeof p === 'object');
    default:
      return [];
  }
}

/** Every Var name in `term`, not descending into a comprehension (its variables are its own scope's). */
export function varNamesIn(term, into = new Set()) {
  if (term === null || typeof term !== 'object') return into;
  if (term.kind === 'Var') {
    into.add(term.name);
    return into;
  }
  for (const child of childTerms(term)) varNamesIn(child, into);
  return into;
}

/** The names `:=` declares inside `term`, not descending into a comprehension. */
export function collectTermLocals(term, into = new Set()) {
  if (term === null || typeof term !== 'object') return into;
  if (term.kind === 'Call' && isAssignCall(term)) {
    varNamesIn(term.args[0], into);
    collectTermLocals(term.args[1], into);
    return into;
  }
  for (const child of childTerms(term)) collectTermLocals(child, into);
  return into;
}

/** The names a `some` or `some ... in ...` literal declares. */
function collectSomeLocals(literal, into) {
  if (literal.kind === 'Some') {
    for (const v of literal.vars ?? []) if (v?.kind === 'Var') into.add(v.name);
  } else {
    varNamesIn(literal.key, into);
    varNamesIn(literal.value, into);
  }
  return into;
}

/**
 * The names one literal declares; `every` declares only when `own` (its own scope, or a negated literal's scope).
 * A negated literal's declarations are collected with `own` set, a body literal's with it clear.
 */
export function collectLiteralLocals(literal, own, into = new Set()) {
  switch (literal.kind) {
    case 'Expr':
      collectTermLocals(literal.term, into);
      break;
    case 'Some':
    case 'SomeIn':
      collectSomeLocals(literal, into);
      break;
    case 'Every':
      if (own) {
        varNamesIn(literal.key, into);
        varNamesIn(literal.value, into);
        collectBodyLocals(literal.body, into);
      }
      break;
    case 'And':
    case 'Or':
      collectBodyLocals(literal.left, into);
      collectBodyLocals(literal.right, into);
      break;
    default:
      break;
  }
  return into;
}

/** The names a body (a list of literals) declares in its own scope, not descending into nested scopes. */
export function collectBodyLocals(body, into = new Set()) {
  for (const literal of body ?? []) {
    if (literal === null || typeof literal !== 'object') continue;
    if (literal.negated === true) continue;
    collectLiteralLocals(literal, false, into);
  }
  return into;
}

/** The names a negated literal declares in its own scope. */
export function negatedLocals(literal) {
  return collectLiteralLocals(literal, true, new Set());
}

/** The names an `every` literal declares in its own scope: its key and value variables and its body's. */
export function everyLocals(literal) {
  const into = new Set();
  varNamesIn(literal.key, into);
  varNamesIn(literal.value, into);
  collectBodyLocals(literal.body, into);
  return into;
}

/**
 * The names `rule` declares in its own scope: its function arguments, its head variables that do not name a rule
 * in `ruleNames`, its key variable when it does not name a rule, and its body's declarations.
 */
export function collectRuleLocals(rule, ruleNames, into = new Set()) {
  for (const arg of rule?.args ?? []) varNamesIn(arg, into);
  for (const segment of rule?.ref?.path ?? []) {
    if (segment?.kind === 'Var' && !ruleNames.has(segment.name)) into.add(segment.name);
  }
  const key = rule?.key;
  if (key?.kind === 'Var' && !ruleNames.has(key.name)) into.add(key.name);
  collectBodyLocals(rule?.body, into);
  return into;
}

/** A scope: a chain of sets of declared names; `has` looks through every enclosing scope. */
export class Scope {
  constructor(names, parent = null) {
    this.names = names;
    this.parent = parent;
  }

  has(name) {
    for (let scope = this; scope !== null; scope = scope.parent) {
      if (scope.names.has(name)) return true;
    }
    return false;
  }

  /** This scope with `names` declared on top of it. */
  child(names) {
    return new Scope(names, this);
  }
}
