// The public API (leaf L001-api, DESIGN.md "The public API"). rego({modules, data, input, query, strict}) answers
// what `opa eval --format json` answers for OPA v1.23.0: the result set as its canonical JSON text, or a thrown
// RegoError with OPA's code and message. The pipeline is DESIGN.md "The pipeline": parse each module and the query,
// compile the program, read the data and input documents, evaluate the query body, shape its rows and render the
// result set. An undefined query (OPA prints `{}`) is `[]`. In strict mode a builtin error set aside during
// evaluation stops the whole query with the first such error; a conflict or any other thrown error stops it at once.

import './modules.js';
import { Context } from './core/env.js';
import { compileProgram } from './core/compile.js';
import { CODES, regoError } from './core/errors.js';
import { checkBaseConflicts } from './eval/eval.js';
import { parseModule, parseQuery } from './parser/parser.js';
import { readData, readInput } from './api/documents.js';
import { checkStrict, queryRows } from './api/query.js';
import { resultSet } from './result.js';

export { RegoError } from './core/errors.js';

// rego({modules, data, input, query, strict}): the canonical JSON text of the result set of `query`.
export function rego(opts = {}) {
  const { modules = [], query, strict = false } = opts ?? {};
  if (query === undefined) return '[]';
  const parsed = modules.map((text, index) => parseModule(text, index));
  const body = parseQuery(query);
  const program = compileProgram(parsed, body);
  const data = readData(opts.data);
  // A rule set over base data conflicts at compile time, even when the query never touches data (OPA reports
  // it before anything the query itself would raise); an empty query body is the compiler's error after it.
  checkBaseConflicts(program, data);
  if (body.length === 0) throw regoError(CODES.compile, 'empty query cannot be compiled');
  const ctx = new Context({ program, data, input: readInput(opts.input), strict: strict === true });
  const rows = queryRows(program, ctx);
  checkStrict(ctx);
  return resultSet(rows);
}
