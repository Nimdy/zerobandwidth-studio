/**
 * EVALUATING THE NUMBERS A GRAPH COMPUTES FOR ITSELF (pure, client-safe).
 *
 * The two-stage LTX graphs do not carry their latent size as literals: node
 * 1016 (`EmptyLTXVLatentVideo`) reads its width from `a/2` of a PrimitiveInt,
 * and its length from `1 + floor(a*b/8)*8` of the fps and the seconds. The
 * Visualize tab draws exactly as many points as the Run denoised, so it has to
 * evaluate those nodes the way ComfyUI v0.34.0 does, and must refuse anything
 * it cannot evaluate rather than guess.
 *
 * `ComfyMathExpression` (comfy_extras/nodes_math.py) runs `simple_eval` and
 * returns three outputs: FLOAT (`float(result)`), INT (`int(result)`, which
 * truncates toward zero) and BOOL. This evaluator accepts the arithmetic that
 * node allows and this repo's graphs use: numbers, the single-letter inputs,
 * + - * / // % **, unary minus, parentheses and the functions floor, ceil,
 * round (Python's, half to even), abs, min, max, int, float. Anything else,
 * and any node that is not a primitive or that expression, evaluates to null:
 * the value is then "not resolvable from the graph", never an estimate.
 *
 * No `eval`, no `Function`: a small recursive-descent parser over a closed
 * grammar, so an expression in a receipt can never run as code.
 */

export type GraphLink = readonly [string, number];

export interface GraphNodeLike {
  readonly class_type?: unknown;
  readonly inputs?: unknown;
}

export type GraphLike = Readonly<Record<string, unknown>>;

export function isGraphLink(value: unknown): value is GraphLink {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "number";
}

function nodeOf(graph: GraphLike, id: string): { classType: string; inputs: Record<string, unknown> } | null {
  const node = graph[id] as GraphNodeLike | undefined;
  if (!node || typeof node !== "object" || typeof node.class_type !== "string") return null;
  const inputs = node.inputs && typeof node.inputs === "object" && !Array.isArray(node.inputs) ? node.inputs as Record<string, unknown> : {};
  return { classType: node.class_type, inputs };
}

type Token = { kind: "num"; value: number } | { kind: "name"; value: string } | { kind: "op"; value: string };

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) { index += 1; continue; }
    const number = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(text.slice(index));
    if (number) { tokens.push({ kind: "num", value: Number(number[0]) }); index += number[0].length; continue; }
    const name = /^[A-Za-z_][A-Za-z_0-9]*/.exec(text.slice(index));
    if (name) { tokens.push({ kind: "name", value: name[0] }); index += name[0].length; continue; }
    const op = /^(\*\*|\/\/|[-+*/%(),])/.exec(text.slice(index));
    if (op) { tokens.push({ kind: "op", value: op[0] }); index += op[0].length; continue; }
    return null;
  }
  return tokens;
}

/** Python's round(): half to even, which differs from Math.round at .5. */
function pythonRound(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

const FUNCTIONS: Readonly<Record<string, (...args: number[]) => number>> = Object.freeze({
  floor: (value: number) => Math.floor(value),
  ceil: (value: number) => Math.ceil(value),
  round: (value: number) => pythonRound(value),
  abs: (value: number) => Math.abs(value),
  min: (...values: number[]) => Math.min(...values),
  max: (...values: number[]) => Math.max(...values),
  int: (value: number) => Math.trunc(value),
  float: (value: number) => value,
});

/** Evaluate one ComfyMathExpression body against its named inputs; null for anything outside the grammar. */
export function evaluateMathExpression(expression: string, names: Readonly<Record<string, number>>): number | null {
  const tokens = tokenize(expression);
  if (!tokens || tokens.length === 0) return null;
  let position = 0;
  const peek = () => tokens[position];
  const takeOp = (value: string) => {
    const token = peek();
    if (token?.kind === "op" && token.value === value) { position += 1; return true; }
    return false;
  };
  const fail = (): never => { throw new Error("unsupported"); };

  function primary(): number {
    const token = peek();
    if (!token) return fail();
    if (token.kind === "num") { position += 1; return token.value; }
    if (token.kind === "name") {
      position += 1;
      if (takeOp("(")) {
        const fn = FUNCTIONS[token.value] ?? fail();
        const args: number[] = [];
        if (!takeOp(")")) {
          do { args.push(sum()); } while (takeOp(","));
          if (!takeOp(")")) fail();
        }
        if (args.length === 0) fail();
        return fn(...args);
      }
      const value = names[token.value];
      return typeof value === "number" && Number.isFinite(value) ? value : fail();
    }
    if (takeOp("(")) {
      const value = sum();
      if (!takeOp(")")) fail();
      return value;
    }
    return fail();
  }
  function unary(): number {
    if (takeOp("-")) return -unary();
    if (takeOp("+")) return unary();
    return power();
  }
  function power(): number {
    const base = primary();
    /* Python's ** is right-associative and binds tighter than unary minus on its left. */
    if (takeOp("**")) return base ** unary();
    return base;
  }
  function product(): number {
    let value = unary();
    for (;;) {
      if (takeOp("*")) value *= unary();
      else if (takeOp("//")) { const divisor = unary(); if (divisor === 0) fail(); value = Math.floor(value / divisor); }
      else if (takeOp("/")) { const divisor = unary(); if (divisor === 0) fail(); value /= divisor; }
      else if (takeOp("%")) { const divisor = unary(); if (divisor === 0) fail(); value = value - divisor * Math.floor(value / divisor); }
      else return value;
    }
  }
  function sum(): number {
    let value = product();
    for (;;) {
      if (takeOp("+")) value += product();
      else if (takeOp("-")) value -= product();
      else return value;
    }
  }
  try {
    const value = sum();
    return position === tokens.length && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

const PRIMITIVES = new Set(["PrimitiveInt", "PrimitiveFloat", "PrimitiveNode", "PrimitiveBoolean"]);

/**
 * The number an input carries: a literal, or the output `slot` of the node it
 * links to, followed through primitives and math expressions. Null when any
 * link on the way leads somewhere this cannot evaluate (a runtime size, a
 * loaded file), or when a cycle is met.
 */
export function evaluateGraphInput(graph: GraphLike, value: unknown, seen: ReadonlySet<string> = new Set()): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (!isGraphLink(value)) return null;
  const [id, slot] = value;
  if (seen.has(id)) return null;
  const node = nodeOf(graph, id);
  if (!node) return null;
  const next = new Set(seen).add(id);
  if (PRIMITIVES.has(node.classType)) {
    if (slot !== 0) return null;
    const inner = evaluateGraphInput(graph, node.inputs.value, next);
    if (inner === null) return null;
    return node.classType === "PrimitiveInt" ? Math.trunc(inner) : inner;
  }
  if (node.classType === "ComfyMathExpression") {
    const expression = node.inputs.expression;
    if (typeof expression !== "string") return null;
    const names: Record<string, number> = {};
    for (const [key, raw] of Object.entries(node.inputs)) {
      const match = /^values\.([a-z])$/.exec(key);
      if (!match) continue;
      const resolved = evaluateGraphInput(graph, raw, next);
      if (resolved === null) return null;
      names[match[1]] = resolved;
    }
    const result = evaluateMathExpression(expression, names);
    if (result === null) return null;
    if (slot === 0) return result;
    if (slot === 1) return Math.trunc(result);
    if (slot === 2) return result !== 0 ? 1 : 0;
    return null;
  }
  return null;
}
