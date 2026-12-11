// L006-result: The result set: rows of expressions and bindings, values as JSON, the canonical text, rows sorted.
// Its row is in DESIGN.md "Leaves". The canonical text is DESIGN.md "What a case compares": JSON.stringify's text,
// every object's keys in code point order, numbers as their exact text, the rows sorted by their canonical texts in
// code point order. That is the same text tools/canon.mjs writes for OPA's side (canonicalText over OPA's JSON, with
// strings as JSON.stringify writes them and numbers as their exact text), so this file must match canon.mjs, not
// Go's encoding/json: Go escapes <, > and & and U+2028 in its raw output, but the canonical encoding decodes them
// back, and JSON.stringify leaves them as they are.

import { InternalError } from './core/errors.js';
import { RegoNumber } from './core/number.js';
import { RegoObject, RegoSet, compareStrings } from './core/value.js';

// The object key a Rego key is written under: a string key as itself, any other value as its JSON text, as OPA's
// ast.JSON writes it (a number keeps its exact text, an array or a set its JSON array, true "true", null "null").
function keyText(key) {
  return typeof key === 'string' ? key : jsonOf(key);
}

// The canonical JSON text of the RegoObject `value`: its entries' key texts in code point order. OPA's ast.JSON
// writes an object into a map keyed by the JSON text of each key, so of two keys with one JSON text the later in
// compare() order stands; entries() already iterates in that order, so the later set overwrites the earlier.
function objectText(value) {
  const byText = new Map();
  for (const [key, v] of value.entries()) byText.set(keyText(key), jsonOf(v));
  const parts = [...byText.entries()].sort((a, b) => compareStrings(a[0], b[0]));
  return `{${parts.map(([k, v]) => `${JSON.stringify(k)}:${v}`).join(',')}}`;
}

// jsonOf(value): the canonical JSON text of the Rego value `value`.
export function jsonOf(value) {
  if (value === null) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (value instanceof RegoNumber) return value.text;
  if (Array.isArray(value)) return `[${value.map(jsonOf).join(',')}]`;
  if (value instanceof RegoObject) return objectText(value);
  if (value instanceof RegoSet) return `[${value.values().map(jsonOf).join(',')}]`;
  throw new InternalError(`not a Rego value: ${String(value)}`);
}

// One row's canonical text: {"bindings": {...}, "expressions": [{"text": ..., "value": ...}]}, the bindings key left
// out when the row has none. The keys are already in code point order (bindings before expressions, text before
// value); a bindings object sorts its names the same way, and an expression keeps its place in the query's order.
function rowText(row) {
  const expressions = row.expressions.map((e) => `{"text":${JSON.stringify(e.text)},"value":${jsonOf(e.value)}}`).join(',');
  if (row.bindings === undefined) return `{"expressions":[${expressions}]}`;
  const bindings = Object.keys(row.bindings)
    .sort(compareStrings)
    .map((name) => `${JSON.stringify(name)}:${jsonOf(row.bindings[name])}`)
    .join(',');
  return `{"bindings":{${bindings}},"expressions":[${expressions}]}`;
}

// resultSet(rows): the canonical JSON text of the result set of `rows`, each {expressions: [{text, value}],
// bindings}. `[]` for no rows.
export function resultSet(rows) {
  return `[${rows.map(rowText).sort(compareStrings).join(',')}]`;
}
