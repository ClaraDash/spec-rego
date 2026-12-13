// L057-trim: trim, trim_left, trim_right, trim_prefix, trim_suffix, trim_space (Go's unicode.IsSpace). Its row is
// in DESIGN.md "Leaves".
//
// Go's strings package, as OPA v1.23.0 calls it (topdown/builtins.go: builtinTrim, builtinTrimLeft,
// builtinTrimRight, builtinTrimPrefix, builtinTrimSuffix, builtinTrimSpace):
//
//   - trim(s, cutset) / trim_left / trim_right cut a set of Unicode code points (runes) from the ends of s.
//     An empty cutset cuts nothing. A code point is one rune, never a UTF-16 code unit, so an astral character
//     (an emoji) is one member of the set.
//   - trim_prefix / trim_suffix drop the affix once when it is there, and leave s alone otherwise; an empty
//     affix, or an affix longer than s, leaves s alone.
//   - trim_space cuts Go's unicode.IsSpace: '\t', '\n', '\v', '\f', '\r', ' ', U+0085, U+00A0, and the
//     Unicode White_Space code points U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000. It is
//     written out here, not taken from JavaScript's \s: \s also matches U+FEFF (Go does not) and misses U+0085
//     (Go matches it), and it would hide the set this leaf owns.
//   - A non-string operand is the runtime error OPA reports in strict mode (topdown/handleBuiltinErr):
//     eval_type_error `<name>: operand <pos> must be string but got <type>`, through src/core/operands.js.
//
// Everything here runs on arrays of code points. A lone surrogate (a \uD800-\uDFFF code unit with no partner)
// cannot come out of Go: Go's JSON and string parsing read it as U+FFFD, so codePoints reads one as U+FFFD too
// and a cutset holding U+FFFD cuts it, as Go's does.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

/** Go's unicode.IsSpace, as code points (unicode.IsSpace: Latin-1 set plus White_Space). */
const GO_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

/** `s` as code points; a lone surrogate reads as U+FFFD, as Go reads it. */
function codePoints(s) {
  const points = [];
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i);
    if (cp > 0xffff) i++;
    points.push(cp >= 0xd800 && cp <= 0xdfff ? 0xfffd : cp);
  }
  return points;
}

/** Code points back to a string. */
function fromPoints(points) {
  let out = '';
  for (const cp of points) out += String.fromCodePoint(cp);
  return out;
}

/** The points of `s` with a leading run of `set` members and a trailing run of them dropped. */
function cutEnds(points, set, left, right) {
  let start = 0;
  let end = points.length;
  if (left) while (start < end && set.has(points[start])) start++;
  if (right) while (end > start && set.has(points[end - 1])) end--;
  return points.slice(start, end);
}

/** Whether `points` starts with `affix` (an empty affix always does). */
function hasPrefix(points, affix) {
  if (affix.length > points.length) return false;
  for (let i = 0; i < affix.length; i++) if (points[i] !== affix[i]) return false;
  return true;
}

/** Whether `points` ends with `affix` (an empty affix always does). */
function hasSuffix(points, affix) {
  if (affix.length > points.length) return false;
  for (let i = 0; i < affix.length; i++) if (points[points.length - affix.length + i] !== affix[i]) return false;
  return true;
}

/** The two string operands of a two-argument trim builtin, in order, or OPA's operand error. */
function twoStrings(name, args) {
  return [operandOf(name, 1, args[0], 'string'), operandOf(name, 2, args[1], 'string')];
}

defineBuiltin('trim', {
  fn: (args, bctx) => {
    const [s, cutset] = twoStrings(bctx.name, args);
    return fromPoints(cutEnds(codePoints(s), new Set(codePoints(cutset)), true, true));
  },
});

defineBuiltin('trim_left', {
  fn: (args, bctx) => {
    const [s, cutset] = twoStrings(bctx.name, args);
    return fromPoints(cutEnds(codePoints(s), new Set(codePoints(cutset)), true, false));
  },
});

defineBuiltin('trim_right', {
  fn: (args, bctx) => {
    const [s, cutset] = twoStrings(bctx.name, args);
    return fromPoints(cutEnds(codePoints(s), new Set(codePoints(cutset)), false, true));
  },
});

defineBuiltin('trim_prefix', {
  fn: (args, bctx) => {
    const [s, prefix] = twoStrings(bctx.name, args);
    const points = codePoints(s);
    const affix = codePoints(prefix);
    return fromPoints(hasPrefix(points, affix) ? points.slice(affix.length) : points);
  },
});

defineBuiltin('trim_suffix', {
  fn: (args, bctx) => {
    const [s, suffix] = twoStrings(bctx.name, args);
    const points = codePoints(s);
    const affix = codePoints(suffix);
    return fromPoints(hasSuffix(points, affix) ? points.slice(0, points.length - affix.length) : points);
  },
});

defineBuiltin('trim_space', {
  fn: (args, bctx) => {
    const s = operandOf(bctx.name, 1, args[0], 'string');
    return fromPoints(cutEnds(codePoints(s), GO_SPACE, true, true));
  },
});
