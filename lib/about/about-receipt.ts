/**
 * ONE REAL RECEIPT, READ FOR THE ABOUT PAGE (owner, 2026-11-16: "showing how the magic works without black boxes").
 *
 * The page reads a finished take's receipt from the existing Glass Box route (GET /api/receipts/<runId>, a pure read)
 * and shows a few lines of it: the graph that ran (its node count and its kinds), the seeds, the model files, the
 * words the model received, how long it took, and the bytes it started from and made. Every line is read off the
 * receipt the route returns; a line the receipt does not carry is left out, never filled in. The whole receipt is one
 * link away (/runs/<runId>). Pure and client-safe.
 */

type Json = Record<string, unknown>;
const record = (value: unknown): Json | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value : null;
/** A ComfyUI API-format link: [source node id, output slot]. */
const isLink = (value: unknown): value is [string | number, number] => Array.isArray(value) && value.length === 2 && (typeof value[0] === "string" || typeof value[0] === "number") && typeof value[1] === "number";

export interface AboutReceiptExcerpt {
  readonly runId: string;
  readonly status: string | null;
  readonly stage: string | null;
  readonly packageId: string | null;
  readonly nodes: number;
  /** Distinct node types (class_type) in the graph. */
  readonly kinds: number;
  readonly graphSha256: string | null;
  readonly seeds: readonly number[];
  readonly models: readonly string[];
  /** The positive words the sampler was guided by, traced through the graph's links. */
  readonly words: string | null;
  /** From started to finished, in seconds. */
  readonly seconds: number | null;
  readonly input: { readonly mediaKind: string; readonly sha256: string } | null;
  readonly output: { readonly mediaKind: string; readonly bytes: number | null; readonly sha256: string } | null;
}

const MODEL_FILE = /\.(safetensors|sft|gguf|ckpt|pt|pth|bin|onnx)$/i;
const SEED_KEYS = new Set(["noise_seed", "seed"]);

function linkPayload(links: Json | null, link: string): Json | null {
  return record(record(record(links?.[link])?.latestEvent)?.payload);
}

function byNodeId(graph: Json): [string, Json][] {
  return Object.entries(graph)
    .map(([id, node]) => [id, record(node)] as const)
    .filter((entry): entry is [string, Json] => entry[1] !== null)
    .sort(([a], [b]) => (Number(a) - Number(b)) || a.localeCompare(b));
}

/** The words a conditioning input comes from: a text encoder's `text` or `prompt`, through any node between. */
function wordsFrom(graph: Json, id: string, seen: Set<string>): string | null {
  if (seen.has(id) || seen.size > 12) return null;
  seen.add(id);
  const inputs = record(record(graph[id])?.inputs);
  if (!inputs) return null;
  for (const key of ["text", "prompt", "value", "string"]) {
    const direct = text(inputs[key]);
    if (direct) return direct;
  }
  for (const key of ["text", "prompt", "positive", "conditioning", "conditioning_1", "conditioning_to"]) {
    const link = inputs[key];
    if (isLink(link)) {
      const found = wordsFrom(graph, String(link[0]), seen);
      if (found) return found;
    }
  }
  return null;
}

export function aboutReceiptExcerpt(value: unknown): AboutReceiptExcerpt | null {
  const receipt = record(value);
  if (!receipt || receipt.status !== "available") return null;
  const runId = text(receipt.runId);
  const links = record(receipt.links);
  const executed = linkPayload(links, "executed-graph") ?? linkPayload(links, "submitted-graph");
  const graph = record(executed?.graph);
  if (!runId || !graph) return null;

  const nodes = byNodeId(graph);
  const kinds = new Set<string>();
  const seeds: number[] = [];
  const models: string[] = [];
  let words: string | null = null;
  for (const [id, node] of nodes) {
    const kind = text(node.class_type);
    if (kind) kinds.add(kind);
    const inputs = record(node.inputs) ?? {};
    for (const [key, input] of Object.entries(inputs)) {
      if (SEED_KEYS.has(key) && typeof input === "number" && Number.isFinite(input) && !seeds.includes(input)) seeds.push(input);
      if (typeof input === "string" && MODEL_FILE.test(input) && !models.includes(input)) models.push(input);
    }
    if (!words && isLink(inputs.positive)) words = wordsFrom(graph, String(inputs.positive[0]), new Set([id]));
  }

  const run = record(receipt.run);
  const started = Date.parse(text(run?.startedAt) ?? "");
  const finished = Date.parse(text(run?.finishedAt) ?? "");
  const pkg = linkPayload(links, "workflow-package");
  const input = linkPayload(links, "input-artifact");
  const output = linkPayload(links, "output-artifact");
  return {
    runId,
    status: text(run?.status),
    stage: text(run?.stage),
    packageId: text(pkg?.packageId),
    nodes: nodes.length,
    kinds: kinds.size,
    graphSha256: text(executed?.graphSha256),
    seeds,
    models,
    words: words ? words.replace(/\s+/g, " ").trim() : null,
    seconds: Number.isFinite(started) && Number.isFinite(finished) && finished >= started ? Math.round((finished - started) / 1000) : null,
    input: text(input?.sha256) ? { mediaKind: text(input?.mediaKind) ?? "file", sha256: String(input!.sha256) } : null,
    output: text(output?.sha256)
      ? { mediaKind: text(output?.mediaKind) ?? "file", bytes: typeof output?.byteLength === "number" ? output.byteLength : null, sha256: String(output!.sha256) }
      : null,
  };
}

/** "3 min 24 s", "48 s". */
export function aboutDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m} min ${s} s` : `${s} s`;
}

/** "14.2 MB", "820 KB". */
export function aboutBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The first and last characters of a hash, the way a person compares two. */
export function aboutShortHash(sha256: string): string {
  return sha256.length > 14 ? `${sha256.slice(0, 8)}…${sha256.slice(-4)}` : sha256;
}
