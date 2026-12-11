// L004-modules: The rule tree: nodes, placement, the ground prefix of a head ref, the package path. A node is
// {key, path, children, rules}: `key` the Rego value of its segment (null at the root), `path` the keys from the
// root, `children` a Map from the key as written (a number by its text, so p[1] and p[1.0] are different children;
// any other key by keyOf), `rules` the node's rule set or null. A rule set is {path, kind, rules, default}.

import { CODES } from '../../core/errors.js';
import { arrayOf, isNumber, keyOf, objectOf, setOf } from '../../core/value.js';

/** The key of `value` in a node's `children` map: a number by its text, anything else by keyOf. */
export function childKeyOf(value) {
  if (isNumber(value)) return `n:${value.text}`;
  return keyOf(value);
}

/** A fresh tree node: `key` the Rego value of its segment (null at the root), `path` the keys from the root. */
export function newNode(key, path) {
  return { key, path, children: new Map(), rules: null };
}

/** The Rego value of a ground term, or undefined when the term is not ground. */
export function staticValue(term) {
  if (term === null || typeof term !== 'object') return undefined;
  switch (term.kind) {
    case 'Scalar':
      return term.value;
    case 'ArrayTerm': {
      const items = [];
      for (const item of term.items ?? []) {
        const value = staticValue(item);
        if (value === undefined) return undefined;
        items.push(value);
      }
      return arrayOf(items);
    }
    case 'SetTerm': {
      const items = [];
      for (const item of term.items ?? []) {
        const value = staticValue(item);
        if (value === undefined) return undefined;
        items.push(value);
      }
      return setOf(items);
    }
    case 'ObjectTerm': {
      const pairs = [];
      for (const [k, v] of term.entries ?? []) {
        const key = staticValue(k);
        const value = staticValue(v);
        if (key === undefined || value === undefined) return undefined;
        pairs.push([key, value]);
      }
      return objectOf(pairs);
    }
    default:
      return undefined;
  }
}

/** The values of the leading ground segments of `ref`'s path. */
export function groundPrefix(ref) {
  const out = [];
  for (const segment of ref?.path ?? []) {
    const value = staticValue(segment);
    if (value === undefined) break;
    out.push(value);
  }
  return out;
}

/** The package path of `module`: the segments of its package ref, as Rego values. */
export function packagePath(module) {
  const ref = module?.package;
  if (ref === undefined || ref === null || !Array.isArray(ref.path)) return [];
  const out = [];
  for (const segment of ref.path) {
    const value = staticValue(segment);
    if (value === undefined) return [];
    out.push(value);
  }
  return out;
}

/** The node at `path` under `root`, creating nodes along the way. */
export function nodeAt(root, path) {
  let node = root;
  for (const key of path) {
    const childKey = childKeyOf(key);
    let child = node.children.get(childKey);
    if (child === undefined) {
      child = newNode(key, [...node.path, key]);
      node.children.set(childKey, child);
    }
    node = child;
  }
  return node;
}

/**
 * Places `rule` in the tree under `pkgPath`: its place is the package path, its head name, then its head ref's
 * ground prefix. A rule named `data` or `input` is a modules-stage error, collected into `errors`.
 */
export function placeRule(root, pkgPath, rule, errors) {
  const head = rule?.ref?.head;
  const name = head?.kind === 'Var' ? head.name : null;
  if (name === null) return null;
  if (name === 'data' || name === 'input') {
    errors.push({ code: CODES.compile, message: `rules must not shadow ${name} (use a different rule name)` });
  }
  const path = [...pkgPath, name, ...groundPrefix(rule.ref)];
  const node = nodeAt(root, path);
  if (node.rules === null) node.rules = { path, kind: rule.kind, rules: [], default: null };
  node.rules.rules.push(rule);
  if (rule.default && node.rules.default === null) node.rules.default = rule;
  return node.rules;
}

/** Every rule set of the tree, depth-first, children in insertion order. */
export function collectRuleSets(root) {
  const out = [];
  const visit = (node) => {
    if (node.rules !== null) out.push(node.rules);
    for (const child of node.children.values()) visit(child);
  };
  visit(root);
  return out;
}

/** The tree node at `path` (an array of key values), or undefined when there is none. */
export function treeNodeAt(tree, path) {
  if (tree === null || tree === undefined) return undefined;
  let node = tree;
  for (const key of path ?? []) {
    const child = node.children.get(childKeyOf(key));
    if (child === undefined) return undefined;
    node = child;
  }
  return node;
}
