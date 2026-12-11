// L001-api: reading `data` and `input`, the JSON texts of the base and input documents (DESIGN.md "The public API").
// Both are texts, not JavaScript values, so a number keeps its exact text; core/json.js reads them. A text that is
// not JSON is a rego_parse_error: only its code is ever compared (OPA's own load error for such a file carries no
// code at all, so no case can carry one either), and nothing but a RegoError ever escapes rego().

import { CODES, regoError } from '../core/errors.js';
import { JsonSyntaxError, parseJSON } from '../core/json.js';
import { RegoObject } from '../core/value.js';

// The Rego value of the JSON text `text`.
export function readJSON(text) {
  try {
    return parseJSON(text);
  } catch (err) {
    if (err instanceof JsonSyntaxError) throw regoError(CODES.parse, err.message);
    throw err;
  }
}

// The base document of the JSON text `text` ('{}' when absent): a RegoObject, as OPA's store requires of a document
// ("document must be of type object" for anything else; OPA's own message names the file, which this call has none
// of, so no case can compare it either).
export function readData(text) {
  const value = readJSON(text === undefined ? '{}' : text);
  if (!(value instanceof RegoObject)) throw regoError(CODES.compile, 'document must be of type object');
  return value;
}

// The input document of the JSON text `text`, or undefined when there is none.
export function readInput(text) {
  return text === undefined ? undefined : readJSON(text);
}
