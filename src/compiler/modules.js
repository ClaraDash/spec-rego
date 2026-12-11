// L004-modules: Modules into a program: packages, the rule tree, rule names resolved to their refs, calls resolved to
// builtins and functions, the module-level compile errors. Its row is in DESIGN.md "Leaves".

import { compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { rewriteQuery, rewriteRule } from './modules/rewrite.js';
import { newNode, nodeAt, packagePath, placeRule, treeNodeAt } from './modules/tree.js';

export { treeNodeAt };

/** The file name of the module at `index` in the program's modules: `module-<index>.rego`. */
function fileName(index) {
  return `module-${index}.rego`;
}

/** Whether `a` sorts before `b` as a plain string (code units, so module-10 sorts before module-2). */
function before(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The key of a package path, for grouping rule names by package. */
function packageKey(pkgPath) {
  return pkgPath.map((s) => String(s)).join('\n');
}

/**
 * The `modules` stage: modules are taken in file-name order; the tree is built (a package with no rules is still
 * a node); every rule name in a package is resolved to its data ref and every call to its builtin or function;
 * the stage's errors (a rule named `data` or `input`) are thrown together, in source order.
 */
export function modulesStage(program) {
  const errors = [];
  const root = newNode(null, []);
  const ordered = (program.modules ?? [])
    .map((module, index) => ({ module, index }))
    .sort((a, b) => before(fileName(a.index), fileName(b.index)));
  const ruleNames = new Map();
  for (const { module } of ordered) {
    const key = packageKey(packagePath(module));
    let names = ruleNames.get(key);
    if (names === undefined) {
      names = new Set();
      ruleNames.set(key, names);
    }
    for (const rule of module.rules ?? []) {
      const head = rule?.ref?.head;
      if (head?.kind === 'Var') names.add(head.name);
    }
  }
  for (const { module } of ordered) {
    const pkgPath = packagePath(module);
    nodeAt(root, pkgPath);
    for (const rule of module.rules ?? []) placeRule(root, pkgPath, rule, errors);
  }
  for (const { module } of ordered) {
    const pkgPath = packagePath(module);
    const names = ruleNames.get(packageKey(pkgPath)) ?? new Set();
    for (const rule of module.rules ?? []) rewriteRule(rule, pkgPath, names, root);
  }
  rewriteQuery(program.query, root);
  program.tree = root;
  if (errors.length > 0) throw compileErrors(errors);
}

defineStage('modules', modulesStage);
