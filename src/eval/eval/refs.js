// L005-eval: Refs into input, base data and rules. A ref walks from the tree's root, segment by segment: a node
// holding rules gives its rule set's value (a function rule used as a ref is undefined); a node holding no rules
// follows its child, or falls to the base document; a ref that ends at a node with no rules gives the base merged
// with the node's extent. A variable segment iterates the keys: the base's keys first, then the tree's, a tree
// child whose key value the base already has skipped. After a rule value the walk continues in the value; after a
// base value it continues under store semantics.

import { CODES, InternalError, RegoError } from '../../core/errors.js';
import { evaluate } from '../../core/eval.js';
import { hookOf, ruleOf } from '../../core/registry.js';
import { compare, isObject, keyOf, objectOf } from '../../core/value.js';
import { childKeyOf } from '../../compiler/modules/tree.js';
import { cacheKey, ensureBaseChecked } from './conflicts.js';
import { storeGet, storeKeys, valueGet, valueKeys } from './lookup.js';

/** The registered evaluator of rule sets of `kind`, or an internal error when there is none. */
function ruleEntry(kind) {
  const entry = ruleOf(kind);
  if (entry === undefined) throw new InternalError(`no evaluator for ${kind} rules`);
  return entry;
}

/** The whole value of a rule set, cached in the context (a fresh context has a fresh cache). */
function ruleValue(ruleSet, ctx) {
  const key = cacheKey(ruleSet.path);
  if (ctx.cache.has(key)) return ctx.cache.get(key);
  const entry = ruleEntry(ruleSet.kind);
  const run = typeof entry === 'function' ? entry : entry.value;
  if (typeof run !== 'function') throw new InternalError(`no value evaluator for ${ruleSet.kind} rules`);
  const value = run(ruleSet, ctx);
  ctx.cache.set(key, value);
  return value;
}

/** The lookup entry of a rule kind (the object rule's lookup), or undefined when there is none. */
function lookupOf(kind) {
  const entry = ruleOf(kind);
  if (entry === undefined) return undefined;
  const lookup = entry.lookup;
  return typeof lookup === 'function' ? lookup : undefined;
}

/** A child's value inside an extent: a rule's value, a child node's extent, nothing for a function rule. */
function childDocument(child, ctx) {
  if (child.rules !== null) {
    if (child.rules.kind === 'function') return undefined;
    return ruleValue(child.rules, ctx);
  }
  return localExtent(child, ctx);
}

/** The extent of a node from the tree alone: an object of every child's value, undefined on a key collision. */
function localExtent(node, ctx) {
  const seen = new Set();
  for (const child of node.children.values()) {
    if (seen.has(keyOf(child.key))) return undefined;
    seen.add(keyOf(child.key));
  }
  const pairs = [];
  for (const child of node.children.values()) {
    const value = childDocument(child, ctx);
    if (value !== undefined) pairs.push([child.key, value]);
  }
  return objectOf(pairs);
}

/** The extent hook's value, or the extent built from the tree when the hook is still a stub. */
function extentOf(node, ctx) {
  const hook = hookOf('extent');
  if (hook !== undefined) {
    try {
      return hook(node, ctx);
    } catch (err) {
      if (!(err instanceof RegoError) || err.code !== CODES.notImplemented) throw err;
    }
  }
  return localExtent(node, ctx);
}

/** The recursive merge of a base document with a virtual one: the base wins on a key, and when not both objects. */
function mergeValues(base, virtual) {
  if (base === undefined) return virtual;
  if (virtual === undefined) return base;
  if (isObject(base) && isObject(virtual)) {
    const merged = new Map();
    for (const [k, v] of base.entries()) merged.set(keyOf(k), [k, v]);
    for (const [k, v] of virtual.entries()) {
      const existing = merged.get(keyOf(k));
      merged.set(keyOf(k), existing === undefined ? [k, v] : [existing[0], mergeValues(existing[1], v)]);
    }
    return objectOf([...merged.values()]);
  }
  return base;
}

/** The document at a node with no rules: the merge hook's value, or the base merged with the node's extent. */
function documentOf(base, node, ctx) {
  const hook = hookOf('merge');
  if (hook !== undefined && base !== undefined) {
    try {
      return hook(base, node, ctx);
    } catch (err) {
      if (!(err instanceof RegoError) || err.code !== CODES.notImplemented) throw err;
    }
  }
  return mergeValues(base, extentOf(node, ctx));
}

/** The keys a variable segment iterates over at a node with no rules: the base's keys, then the tree's. */
function dataKeys(node, base) {
  const seen = new Set();
  const out = [];
  for (const key of storeKeys(base)) {
    seen.add(keyOf(key));
    out.push(key);
  }
  const childKeys = [...node.children.values()].map((child) => child.key).sort(compare);
  for (const key of childKeys) {
    if (!seen.has(keyOf(key))) out.push(key);
  }
  return out;
}

/** Consumes the ground `key` at a node with no rules, then walks on with the remaining segments. */
function* walkDataKey(segments, i, node, base, key, env) {
  const child = node.children.get(childKeyOf(key));
  if (child !== undefined) {
    yield* walkData(segments, i, child, storeGet(base, key), env);
    return;
  }
  const value = storeGet(base, key);
  if (value === undefined) return;
  yield* walkStore(segments, i, value, env);
}

/** Walks a ref from a tree node, `segments[i...]` remaining, `base` the base value at the node's path. */
function* walkData(segments, i, node, base, env) {
  const ctx = env.ctx;
  if (i === segments.length) {
    if (node.rules !== null) {
      if (node.rules.kind === 'function') return;
      const value = ruleValue(node.rules, ctx);
      if (value !== undefined) yield [value, env];
      return;
    }
    const value = documentOf(base, node, ctx);
    if (value !== undefined) yield [value, env];
    return;
  }
  if (node.rules !== null) {
    if (node.rules.kind === 'function') return;
    const segment = segments[i];
    if (segment.kind === 'Var' && !env.isBound(segment.name)) {
      const value = ruleValue(node.rules, ctx);
      if (value !== undefined) yield* walkValue(segments, i, value, env);
      return;
    }
    for (const [segValue, e] of evaluate(segment, env)) {
      const lookup = node.rules.kind === 'object' ? lookupOf('object') : undefined;
      if (lookup !== undefined) {
        const found = lookup(node.rules, segValue, ctx);
        if (found !== undefined) yield* walkValue(segments, i + 1, found, e);
        else yield* walkDataKey(segments, i + 1, node, base, segValue, e);
      } else {
        const value = ruleValue(node.rules, ctx);
        if (value !== undefined) yield* walkValue(segments, i + 1, value, e);
      }
    }
    return;
  }
  const segment = segments[i];
  if (segment.kind === 'Var' && !env.isBound(segment.name)) {
    for (const key of dataKeys(node, base)) {
      yield* walkDataKey(segments, i + 1, node, base, key, env.bind(segment.name, key));
    }
    return;
  }
  for (const [segValue, e] of evaluate(segment, env)) {
    yield* walkDataKey(segments, i + 1, node, base, segValue, e);
  }
}

/**
 * Consumes one segment of a value: a variable iterates the keys, anything else is evaluated and indexed. `keysOf`
 * lists the keys, `get` reads one, `walk` continues with the rest of the ref.
 */
function* walkSegment(segments, i, value, env, keysOf, get, walk) {
  if (i === segments.length) {
    yield [value, env];
    return;
  }
  const segment = segments[i];
  if (segment.kind === 'Var' && !env.isBound(segment.name)) {
    for (const key of keysOf(value)) {
      const next = get(value, key);
      if (next !== undefined) yield* walk(segments, i + 1, next, env.bind(segment.name, key));
    }
    return;
  }
  for (const [segValue, e] of evaluate(segment, env)) {
    const next = get(value, segValue);
    if (next !== undefined) yield* walk(segments, i + 1, next, e);
  }
}

/** Walks a ref from a program value (the input, a rule's value, a local), `segments[i...]` remaining. */
function* walkValue(segments, i, value, env) {
  yield* walkSegment(segments, i, value, env, valueKeys, valueGet, walkValue);
}

/** Walks a ref from a base document value, `segments[i...]` remaining. */
function* walkStore(segments, i, value, env) {
  yield* walkSegment(segments, i, value, env, storeKeys, storeGet, walkStore);
}

/** The Ref evaluator: the head decides the walk (data, input, a local, any other term). */
export function* evalRef(ref, env) {
  const segments = ref.path ?? [];
  const head = ref.head;
  if (head?.kind === 'Var' && head.name === 'data') {
    ensureBaseChecked(env.ctx);
    const tree = env.ctx.program?.tree ?? null;
    if (tree === null) {
      if (env.ctx.data !== undefined) yield* walkStore(segments, 0, env.ctx.data, env);
      return;
    }
    yield* walkData(segments, 0, tree, env.ctx.data, env);
    return;
  }
  if (head?.kind === 'Var' && head.name === 'input') {
    if (env.ctx.input !== undefined) yield* walkValue(segments, 0, env.ctx.input, env);
    return;
  }
  if (head?.kind === 'Var') {
    const value = env.lookup(head.name);
    if (value !== undefined) yield* walkValue(segments, 0, value, env);
    return;
  }
  for (const [value, e] of evaluate(head, env)) {
    yield* walkValue(segments, 0, value, e);
  }
}

/** The value at the ground `data` path `path` (keys), rules evaluated, or undefined. */
export function dataAt(path, env) {
  const ref = {
    kind: 'Ref',
    head: { kind: 'Var', name: 'data' },
    path: (path ?? []).map((value) => ({ kind: 'Scalar', value })),
  };
  const it = evalRef(ref, env)[Symbol.iterator]();
  const step = it.next();
  if (step.done) return undefined;
  it.return?.();
  return step.value[0];
}
