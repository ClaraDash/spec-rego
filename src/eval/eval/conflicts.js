// L005-eval: Base data against virtual documents. A rule set whose path is all strings conflicts with the base
// document when the base has a value at that path, or when the walk there is blocked by a non-object: OPA reports
// every such rule set, in file-name module order then rule order. Paths with a number segment are never checked:
// the store's paths are strings, so a number segment cannot be expressed there. L001-api calls this after
// compiling, before evaluating; the evaluation core also runs it lazily, once per context, on the first data ref.

import { CODES, compileErrors } from '../../core/errors.js';
import { isArray, isNumber, isObject, keyOf } from '../../core/value.js';
import { collectRuleSets } from '../../compiler/modules/tree.js';

/** Whether walking `data` along `path` meets a value or is blocked by a non-object. */
function conflictsWithBase(path, data) {
  let current = data;
  for (const segment of path) {
    if (isArray(current)) return false;
    if (!isObject(current)) return true;
    const next = current.get(segment);
    if (next === undefined) return false;
    current = next;
  }
  return true;
}

/** The rank of `module-<index>.rego` among the modules, by file-name string order. */
function fileNameRank(index, count) {
  const name = `module-${index}.rego`;
  let rank = 0;
  for (let i = 0; i < count; i++) if (`module-${i}.rego` < name) rank++;
  return rank;
}

/** The place of a rule set in compilation order: its first rule's module rank, then its position in that module. */
function ruleSetOrder(ruleSet, program) {
  const first = ruleSet.rules[0];
  if (first === undefined) return [0, 0];
  const moduleIndex = first.module ?? 0;
  const count = program.modules?.length ?? 0;
  const position = program.modules?.[moduleIndex]?.rules?.indexOf(first) ?? 0;
  return [fileNameRank(moduleIndex, count), position];
}

/**
 * Throws a RegoError holding every rule set of `program` that conflicts with the base document `data`, in
 * compilation order; throws nothing when there is no conflict.
 */
export function checkBaseConflicts(program, data) {
  const tree = program?.tree ?? null;
  if (tree === null || data === undefined) return;
  const ruleSets = collectRuleSets(tree);
  ruleSets.sort((a, b) => {
    const [ar, ap] = ruleSetOrder(a, program);
    const [br, bp] = ruleSetOrder(b, program);
    return ar - br || ap - bp;
  });
  const errors = [];
  for (const ruleSet of ruleSets) {
    if (!ruleSet.path.every((k) => typeof k === 'string')) continue;
    if (conflictsWithBase(ruleSet.path, data)) {
      errors.push({
        code: CODES.compile,
        message: `conflicting rule for data path ${ruleSet.path.join('/')} found`,
      });
    }
  }
  if (errors.length > 0) throw compileErrors(errors);
}

/** The cache key marking a context as already checked against the base document. */
const CHECKED_KEY = '\0base-checked';

/** Runs the base check for `ctx` once (a derived context checks again: `with` may change the data). */
export function ensureBaseChecked(ctx) {
  if (ctx.cache.has(CHECKED_KEY)) return;
  checkBaseConflicts(ctx.program, ctx.data);
  ctx.cache.set(CHECKED_KEY, true);
}

/** The cache key of a rule set's path: numbers by their text, anything else by keyOf. */
export function cacheKey(path) {
  return path.map((k) => (isNumber(k) ? `n:${k.text}` : keyOf(k))).join('\n');
}
