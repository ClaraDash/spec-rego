// The AST node builders for L003-parser (DESIGN.md "The AST"): Scalar, Var, Ref and Call nodes, the Ref of a
// builtin name, and whether a term is ground. Every node takes its `text` from the source slice the parser object
// `p` reads; a node's first token is remembered on `p` so a node built later (a Call around a term, a Ref around
// a head) can still take its text from its start.

/** A Scalar node of `value`, starting at `tok`. */
export function scalarNode(p, tok, value) {
  const node = { kind: 'Scalar', value, text: tok.text };
  p.setStart(node, tok);
  return node;
}

/** A Var node of `tok`'s name; each `_` gets its own name `_$<n>`. */
export function varNode(p, tok) {
  const name = tok.value === '_' ? p.wildName() : tok.value;
  const node = { kind: 'Var', name, text: tok.text };
  p.setStart(node, tok);
  return node;
}

/** A Ref node of `head` and `path`, starting at `startTok`. */
export function refNode(p, startTok, head, path) {
  const node = { kind: 'Ref', head, path, text: startTok === undefined ? '' : p.text(startTok) };
  if (startTok !== undefined) p.setStart(node, startTok);
  return node;
}

/** A Call node, starting at `startTok`; `infix` is the operator's text, or null. */
export function callNode(p, startTok, fn, args, infix) {
  const node = {
    kind: 'Call',
    fn,
    args,
    target: null,
    infix: infix === undefined ? null : infix,
    text: startTok === undefined ? '' : p.text(startTok),
  };
  if (startTok !== undefined) p.setStart(node, startTok);
  return node;
}

/** The Ref of the builtin name `name` (`count`, `object.get`, `internal.member_2`). */
export function fnRef(name) {
  const parts = name.split('.');
  const head = { kind: 'Var', name: parts[0], text: parts[0] };
  const path = parts.slice(1).map((s) => ({ kind: 'Scalar', value: s, text: s }));
  return { kind: 'Ref', head, path, text: name };
}

/** Whether `term` holds no variable: a Scalar, or a composite of ground parts; a Call is never ground. */
export function isGround(term) {
  if (term === null || typeof term !== 'object') return true;
  switch (term.kind) {
    case 'Scalar':
      return true;
    case 'Var':
      return false;
    case 'Ref':
      return isGround(term.head) && term.path.every(isGround);
    case 'ArrayTerm':
    case 'SetTerm':
      return term.items.every(isGround);
    case 'ObjectTerm':
      return term.entries.every(([k, v]) => isGround(k) && isGround(v));
    default:
      return false;
  }
}
