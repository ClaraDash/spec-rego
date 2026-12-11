// L004-modules: Resolving a call's target. A function wins over a builtin when a rule of that name is defined
// in the current package; a local of that name wins over both, so the call is left unresolved (the functions stage
// reports it). A bare call in a query never reaches a package function: the query's package path is empty. A
// data-headed call reaches any rule set in a module body, but only a function rule set in a query.

import { catalogueEntry } from '../../core/catalogue.js';
import { treeNodeAt } from './tree.js';

/** The segments of a ref as plain values, or null when a segment is not a ground scalar. */
function refSegments(ref) {
  const out = [];
  for (const segment of ref?.path ?? []) {
    if (segment?.kind !== 'Scalar') return null;
    out.push(segment.value);
  }
  return out;
}

/** The rule set at `path` in `tree`, or null. */
function ruleSetAt(tree, path) {
  const node = tree === null || tree === undefined ? undefined : treeNodeAt(tree, path);
  return node?.rules ?? null;
}

/**
 * The target of `call` (whose function ref is already rewritten): {kind: 'builtin', name}, {kind: 'function',
 * path}, or null when neither a rule set nor a builtin answers the name. `pkgPath` is the package path of the
 * module holding the call (empty for a query); `inQuery` narrows data-headed calls to function rule sets.
 */
export function resolveCallTarget(call, pkgPath, scope, tree, inQuery) {
  const fn = call?.fn;
  if (fn?.kind !== 'Ref') return null;
  const head = fn.head;
  if (head?.kind !== 'Var') return null;
  if (head.name === 'input') return null;
  if (head.name === 'data') {
    const segments = refSegments(fn);
    if (segments === null) return null;
    const ruleSet = ruleSetAt(tree, segments);
    if (ruleSet === null) return null;
    if (inQuery && ruleSet.kind !== 'function') return null;
    return { kind: 'function', path: segments };
  }
  if (scope.has(head.name)) return null;
  const segments = refSegments(fn);
  if (segments === null) return null;
  const path = [...pkgPath, head.name, ...segments];
  if (ruleSetAt(tree, path) !== null) return { kind: 'function', path };
  if (ruleSetAt(tree, [...pkgPath, head.name]) !== null) return null;
  if (segments.every((s) => typeof s === 'string')) {
    const name = [head.name, ...segments].join('.');
    if (catalogueEntry(name) !== undefined) return { kind: 'builtin', name };
  }
  return null;
}
