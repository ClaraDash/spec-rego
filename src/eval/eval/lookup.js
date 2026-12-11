// L005-eval: The two lookups. A value of the program (the input, a rule's value, a local) is indexed as OPA's
// ast.Value Get: an array takes an integer-valued number with no exponent in its text, an object takes a key by
// value, a set takes an element and answers the key asked for. A base document under `data` is read as OPA's store
// reads a path: an array takes a string or a number whose text is integer-valued (so "1", "01" and 1.0 index, 1e0
// and 1.5 do not), an object takes the key of the asked text, and a boolean or null key finds nothing.

import { isInteger, num, toBigInt } from '../../core/number.js';
import { isArray, isNumber, isObject, isSet, isString } from '../../core/value.js';

/** The index of `text` in an array under store semantics, or undefined when the text is not an integer index. */
function storeIndex(text, length) {
  if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(text)) return undefined;
  const dot = text.indexOf('.');
  if (dot !== -1) {
    const fraction = text.slice(dot + 1);
    if (fraction !== '' && !/^0+$/.test(fraction)) return undefined;
  }
  const digits = text.slice(0, dot === -1 ? text.length : dot).replace(/^[+-]?/, '').replace(/^0+/, '');
  const value = BigInt(digits === '' ? '0' : digits);
  if (value >= BigInt(length)) return undefined;
  if (text.startsWith('-') && value !== 0n) return undefined;
  return Number(value);
}

/** The index of `key` in an array under value semantics, or undefined. */
function valueIndex(key, length) {
  if (!isNumber(key) || !isInteger(key)) return undefined;
  if (/[eE]/.test(key.text)) return undefined;
  const value = toBigInt(key);
  if (value === null || value < 0n || value >= BigInt(length)) return undefined;
  return Number(value);
}

/** The value of `value` at `key` under value semantics (a program value), or undefined. */
export function valueGet(value, key) {
  if (isArray(value)) {
    const index = valueIndex(key, value.length);
    return index === undefined ? undefined : value[index];
  }
  if (isObject(value)) return value.get(key);
  if (isSet(value)) return value.has(key) ? key : undefined;
  return undefined;
}

/** The value of `value` at `key` under store semantics (a base document), or undefined. */
export function storeGet(value, key) {
  if (value === undefined || value === null) return undefined;
  let text;
  if (isNumber(key)) text = key.text;
  else if (isString(key)) text = key;
  else return undefined;
  if (isArray(value)) {
    const index = storeIndex(text, value.length);
    return index === undefined ? undefined : value[index];
  }
  if (isObject(value)) return value.get(text);
  return undefined;
}

/** The keys a variable segment iterates over a program value, in compare() order. */
export function valueKeys(value) {
  if (isObject(value)) return value.keys();
  if (isArray(value)) return value.map((_, i) => num(i));
  if (isSet(value)) return value.values();
  return [];
}

/** The keys a variable segment iterates over a base document, in compare() order. */
export function storeKeys(value) {
  return valueKeys(value);
}
