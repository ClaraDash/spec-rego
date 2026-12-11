// L005-eval: Calls. Arguments are evaluated left to right, every combination of their values backtracked. A
// special gets the call itself and yields envs; a builtin is called once per tuple of argument values, its result
// matched against an output argument when the call has one more argument than the catalogue's arity; a function
// goes to the `function` rule entry, its output argument matched alike. A builtin's RegoError is set aside in the
// context's builtin errors and the call is undefined; in strict mode the first such error is the whole answer, so
// it is thrown at once. Anything else a builtin throws is not a builtin error and propagates.

import { CODES, InternalError, RegoError } from '../../core/errors.js';
import { catalogueEntry } from '../../core/catalogue.js';
import { evaluate, match } from '../../core/eval.js';
import { builtinOf, ruleOf, specialOf } from '../../core/registry.js';
import { treeNodeAt } from '../../compiler/modules/tree.js';

/** Every [values, env] of the argument terms, left to right, each combination backtracked. */
export function* evalArgs(terms, env) {
  if (terms.length === 0) {
    yield [[], env];
    return;
  }
  const [first, ...rest] = terms;
  for (const [value, e] of evaluate(first, env)) {
    for (const [values, e2] of evalArgs(rest, e)) {
      yield [[value, ...values], e2];
    }
  }
}

/** The results of one builtin call: a value, or nothing when it is undefined; its errors are set aside or thrown. */
function* callBuiltin(impl, args, ctx, name) {
  const bctx = { name, ctx };
  try {
    if (impl.fn !== undefined) {
      const result = impl.fn(args, bctx);
      if (result !== undefined) yield result;
    } else if (impl.relation !== undefined) {
      yield* impl.relation(args, bctx);
    } else {
      throw new InternalError(`builtin ${name} has neither fn nor relation`);
    }
  } catch (err) {
    // Only a builtin's own errors are set aside: a stub's not-implemented error (or anything else a builtin
    // throws that is not one of OPA's builtin errors) is not a builtin error and propagates.
    if (err instanceof RegoError && (err.code === CODES.evalType || err.code === CODES.evalBuiltin)) {
      if (ctx.strict) throw err;
      ctx.builtinErrors.push(err);
      return;
    }
    throw err;
  }
}

/** The values of a function call: the rule entry's values on the argument values, each matched against an output. */
function* callFunction(ruleSet, args, env, outTerm) {
  const entry = ruleOf('function');
  if (entry === undefined) throw new InternalError('no evaluator for function rules');
  const run = typeof entry === 'function' ? entry : entry.call;
  if (typeof run !== 'function') throw new InternalError('no call evaluator for function rules');
  for (const result of run(ruleSet, args, env)) {
    if (result === undefined) continue;
    if (outTerm === null) {
      yield [result, env];
    } else {
      for (const e of match(outTerm, result, env)) yield [result, e];
    }
  }
}

/** The values of a builtin call: a special's envs, or a builtin's results matched against an output. */
function* evalBuiltinCall(call, env) {
  const target = call.target;
  const special = specialOf(target.name);
  if (special !== undefined) {
    for (const e of special(call, env)) yield [true, e];
    return;
  }
  const impl = builtinOf(target.name);
  if (impl === undefined) throw new InternalError(`no implementation for builtin ${target.name}`);
  const arity = catalogueEntry(target.name)?.arity;
  const output = arity !== undefined && call.args.length === arity + 1;
  const inputTerms = output ? call.args.slice(0, arity) : call.args;
  for (const [args, e] of evalArgs(inputTerms, env)) {
    if (output) {
      const outTerm = call.args[call.args.length - 1];
      for (const result of callBuiltin(impl, args, env.ctx, target.name)) {
        if (result === undefined) continue;
        for (const e2 of match(outTerm, result, e)) yield [result, e2];
      }
    } else {
      for (const result of callBuiltin(impl, args, env.ctx, target.name)) {
        if (result === undefined) continue;
        yield [result, e];
      }
    }
  }
}

/** The values of a function call: the rule entry's values on the argument values, matched against an output. */
function* evalFunctionCall(call, env) {
  const target = call.target;
  const node = treeNodeAt(env.ctx.program?.tree ?? null, target.path);
  const ruleSet = node?.rules ?? null;
  if (ruleSet === null) throw new InternalError(`no function rule set at ${target.path.join('.')}`);
  const arity = (ruleSet.rules[0] ?? ruleSet.default)?.args?.length ?? 0;
  const output = call.args.length === arity + 1;
  const inputTerms = output ? call.args.slice(0, arity) : call.args;
  for (const [args, e] of evalArgs(inputTerms, env)) {
    yield* callFunction(ruleSet, args, e, output ? call.args[call.args.length - 1] : null);
  }
}

/** The Call evaluator: a special, a builtin or a function, by the target the modules stage resolved. */
export function* evalCall(call, env) {
  const target = call.target;
  if (target === null || target === undefined) throw new InternalError('a call with no resolved target reached evaluation');
  if (target.kind === 'builtin') {
    yield* evalBuiltinCall(call, env);
    return;
  }
  if (target.kind === 'function') {
    yield* evalFunctionCall(call, env);
    return;
  }
  throw new InternalError(`call target kind ${target.kind} is not known`);
}
