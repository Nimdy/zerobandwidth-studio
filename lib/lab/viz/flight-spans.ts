/**
 * NODE SPANS FROM A FLIGHT RECORD (pure, client-safe).
 *
 * ComfyUI announces a node when it STARTS (`executing`) and says nothing when
 * the next one takes over, so a span is defined by the announcements alone:
 *
 *   - a span runs from one `executing` event to the next;
 *   - the last span ends at `execution_success` (or at the error or the
 *     interruption that ended the prompt; with none of those it stays open);
 *   - a node served from ComfyUI's cache never executes: it gets a span of
 *     zero length at the moment ComfyUI listed it as cached.
 *
 * A step (`progress`) belongs to the span of the node it names. Where the live
 * recorder also heard ComfyUI finish a node (`progress_state`), the span says
 * when (`finishedMs`), so the gap between a node's own end and the next node's
 * start is visible rather than folded into the node. All times are
 * milliseconds after `t0`, the record's `execution_start` (or its first event
 * when the start was not recorded).
 */

export interface LabFlightStep {
  readonly tMs: number;
  readonly value: number;
  readonly max: number;
}

export interface LabFlightSpan {
  readonly nodeId: string;
  readonly startMs: number;
  /** Null while the prompt is still executing this node (or the record stops here). */
  readonly endMs: number | null;
  readonly durationMs: number | null;
  readonly cached: boolean;
  /** When ComfyUI reported the node finished (live progress_state only). */
  readonly finishedMs: number | null;
  /** When the node sent its output (`executed`). */
  readonly outputMs: number | null;
  readonly steps: readonly LabFlightStep[];
}

/**
 * `ended`: ComfyUI said nothing is executing any more (`executing` with no
 * node) but the record holds no success, error or interruption to say how.
 */
export type LabFlightOutcome = "success" | "error" | "interrupted" | "ended" | "open" | "empty";

export interface LabFlightProjection {
  /** Epoch ms of `execution_start`, or of the first event when the start was not recorded. */
  readonly t0: number | null;
  readonly startRecorded: boolean;
  readonly outcome: LabFlightOutcome;
  /** From `execution_start` to the first node's `executing`: the cache check and set-up. */
  readonly setupMs: number | null;
  /** When the prompt ended (success, error, interruption or ComfyUI's idle), after t0. */
  readonly endMs: number | null;
  readonly spans: readonly LabFlightSpan[];
  readonly cachedNodes: readonly string[];
  /** The sum of every closed span: first `executing` to the end, when nothing is missing. */
  readonly spanSumMs: number;
  readonly stepTimestamps: "recorded" | "not recorded";
  readonly errorNodeId: string | null;
  /** Steps whose node never executed in this record. */
  readonly orphanSteps: number;
}

export interface LabFlightEventLike {
  readonly tMs: number;
  readonly type: string;
  readonly nodeId: string | null;
  readonly value: number | null;
  readonly max: number | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

interface MutableSpan {
  nodeId: string;
  startMs: number;
  endMs: number | null;
  cached: boolean;
  finishedMs: number | null;
  outputMs: number | null;
  steps: LabFlightStep[];
}

function latestSpanFor(spans: readonly MutableSpan[], nodeId: string): MutableSpan | null {
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    if (spans[index].nodeId === nodeId) return spans[index];
  }
  return null;
}

/** Project one ordered record (see mergeLabFlightSources) into node spans. */
export function projectLabFlightSpans(events: readonly LabFlightEventLike[]): LabFlightProjection {
  if (events.length === 0) {
    return {
      t0: null, startRecorded: false, outcome: "empty", setupMs: null, endMs: null, spans: [], cachedNodes: [],
      spanSumMs: 0, stepTimestamps: "not recorded", errorNodeId: null, orphanSteps: 0,
    };
  }
  const start = events.find((event) => event.type === "execution_start");
  const t0 = start ? start.tMs : events[0].tMs;
  const at = (tMs: number) => tMs - t0;
  const spans: MutableSpan[] = [];
  const cachedNodes: string[] = [];
  let open: MutableSpan | null = null;
  let outcome: LabFlightOutcome = "open";
  let endMs: number | null = null;
  let errorNodeId: string | null = null;
  let firstExecutingMs: number | null = null;
  let orphanSteps = 0;
  let sawStep = false;

  const close = (tMs: number) => {
    if (open) open.endMs = Math.max(open.startMs, at(tMs));
    open = null;
  };

  for (const event of events) {
    if (endMs !== null) break;
    switch (event.type) {
      case "execution_cached": {
        const nodes = Array.isArray(event.payload.nodes) ? event.payload.nodes : [];
        for (const node of nodes) {
          if (typeof node !== "string" || cachedNodes.includes(node)) continue;
          cachedNodes.push(node);
          spans.push({ nodeId: node, startMs: at(event.tMs), endMs: at(event.tMs), cached: true, finishedMs: null, outputMs: null, steps: [] });
        }
        break;
      }
      case "executing": {
        if (event.nodeId === null) {
          /* ComfyUI's own "nothing is executing": the prompt is over, and this record does not say how. */
          close(event.tMs);
          outcome = "ended";
          endMs = at(event.tMs);
          break;
        }
        if ((open as MutableSpan | null)?.nodeId === event.nodeId) break;
        close(event.tMs);
        if (firstExecutingMs === null) firstExecutingMs = at(event.tMs);
        open = { nodeId: event.nodeId, startMs: at(event.tMs), endMs: null, cached: false, finishedMs: null, outputMs: null, steps: [] };
        spans.push(open);
        break;
      }
      case "progress": {
        if (event.nodeId === null || event.value === null || event.max === null) break;
        sawStep = true;
        const span = latestSpanFor(spans, event.nodeId);
        if (span && !span.cached) span.steps.push({ tMs: at(event.tMs), value: event.value, max: event.max });
        else orphanSteps += 1;
        break;
      }
      case "progress_state": {
        const nodes = event.payload.nodes;
        if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) break;
        for (const [nodeId, raw] of Object.entries(nodes as Record<string, unknown>)) {
          const state = (raw as { state?: unknown } | null)?.state;
          if (state !== "finished") continue;
          const span = latestSpanFor(spans, nodeId);
          if (span && !span.cached && span.finishedMs === null) span.finishedMs = at(event.tMs);
        }
        break;
      }
      case "executed": {
        if (event.nodeId === null) break;
        const span = latestSpanFor(spans, event.nodeId);
        if (span && span.outputMs === null) span.outputMs = at(event.tMs);
        break;
      }
      case "execution_success":
        close(event.tMs);
        outcome = "success";
        endMs = at(event.tMs);
        break;
      case "execution_error":
      case "execution_interrupted":
        close(event.tMs);
        outcome = event.type === "execution_error" ? "error" : "interrupted";
        errorNodeId = event.nodeId;
        endMs = at(event.tMs);
        break;
      default:
        break;
    }
  }

  const frozen = spans.map((span): LabFlightSpan => ({
    nodeId: span.nodeId,
    startMs: span.startMs,
    endMs: span.endMs,
    durationMs: span.endMs === null ? null : span.endMs - span.startMs,
    cached: span.cached,
    finishedMs: span.finishedMs,
    outputMs: span.outputMs,
    steps: span.steps,
  }));
  return {
    t0,
    startRecorded: Boolean(start),
    outcome,
    setupMs: start && firstExecutingMs !== null ? firstExecutingMs : null,
    endMs,
    spans: frozen,
    cachedNodes,
    spanSumMs: frozen.reduce((sum, span) => sum + (span.durationMs ?? 0), 0),
    stepTimestamps: sawStep ? "recorded" : "not recorded",
    errorNodeId,
    orphanSteps,
  };
}

/** The shape of a Generation Receipt history event this needs. */
export interface LabReceiptEventLike {
  readonly eventKey: string;
  readonly recordedAt: string;
}

export interface LabReceiptComfyWindow {
  /** When the receipt recorded ComfyUI accepting the graph (`submitted-graph:accepted`). */
  readonly acceptedAt: string;
  /** When it recorded the executed graph's terminal state (`executed-graph:terminal`). */
  readonly terminalAt: string;
  readonly ms: number;
}

/** The ComfyUI window a Run's receipt brackets, or null when it does not record both ends. */
export function receiptComfyWindow(history: readonly LabReceiptEventLike[]): LabReceiptComfyWindow | null {
  const accepted = history.find((event) => event.eventKey === "submitted-graph:accepted");
  const terminal = history.find((event) => event.eventKey === "executed-graph:terminal");
  if (!accepted || !terminal) return null;
  const ms = Date.parse(terminal.recordedAt) - Date.parse(accepted.recordedAt);
  return Number.isFinite(ms) ? { acceptedAt: accepted.recordedAt, terminalAt: terminal.recordedAt, ms } : null;
}

/**
 * THE ENDS CHECK. The receipt's window and the spans are measured by different
 * writers (the worker's receipt, ComfyUI's messages); the worker observes the
 * end by polling once a second, so the two agree only to about a second.
 *
 * What it can and cannot see: a span runs from one `executing` to the next, so
 * the span sum is exactly "first node's start to the prompt's end" whatever
 * happened in between. A dropped `executing` merges two spans and leaves the
 * sum unchanged. This checks the record's two ENDS against the receipt, plus
 * the queue and poll latency between them, and nothing else: that every node
 * is in the record is `flightCoverage`'s question, not this one's.
 */
export const LAB_FLIGHT_WINDOW_TOLERANCE_MS = 1_000;

export interface LabFlightWindowCheck {
  readonly receiptWindowMs: number;
  readonly spanSumMs: number;
  /** Receipt window minus span sum: positive is time the spans do not cover. */
  readonly deltaMs: number;
  readonly toleranceMs: number;
  readonly agrees: boolean;
}

export function checkFlightAgainstReceipt(projection: LabFlightProjection, window: LabReceiptComfyWindow | null): LabFlightWindowCheck | null {
  if (!window || projection.outcome === "open" || projection.outcome === "empty") return null;
  const deltaMs = window.ms - projection.spanSumMs;
  return {
    receiptWindowMs: window.ms,
    spanSumMs: projection.spanSumMs,
    deltaMs,
    toleranceMs: LAB_FLIGHT_WINDOW_TOLERANCE_MS,
    agrees: Math.abs(deltaMs) <= LAB_FLIGHT_WINDOW_TOLERANCE_MS,
  };
}

/** The shape of an executed (API-format) graph this needs: class types and link inputs. */
export type LabFlightGraphLike = Readonly<Record<string, { readonly class_type?: unknown; readonly inputs?: unknown } | null | undefined>>;

export interface LabFlightCoverage {
  /**
   * False when coverage was not checked: the prompt did not finish (an error,
   * an interruption, a record that stops early), or there is no graph to
   * check against. Nodes after a failure never run, so they are not missing.
   */
  readonly checked: boolean;
  /** How the expected set was found: the nodes the graph's output nodes need, or (with no output node found) every node. */
  readonly basis: "outputs" | "every node" | "no graph";
  /** Nodes the graph says had to run for its outputs. */
  readonly expected: number;
  /** Of those, the ones the record shows executing or served from the cache. */
  readonly accounted: number;
  /** The ones it never shows, in the graph's order (a gap only when `checked`). */
  readonly missing: readonly string[];
}

const OUTPUT_CLASS = /^(Save|Preview)|VideoCombine$/;

function linkedInputs(node: { readonly inputs?: unknown } | null | undefined): string[] {
  const inputs = node?.inputs;
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) return [];
  const found: string[] = [];
  for (const value of Object.values(inputs as Record<string, unknown>)) {
    if (Array.isArray(value) && value.length === 2 && (typeof value[0] === "string" || typeof value[0] === "number")) found.push(String(value[0]));
  }
  return found;
}

/**
 * The nodes ComfyUI had to run for this graph: everything upstream of its
 * output nodes (a node nothing downstream consumes, whose class saves or
 * previews). ComfyUI executes exactly that set, announcing each node with
 * `executing` or listing it in `execution_cached`.
 */
export function flightExpectedNodes(graph: LabFlightGraphLike): { readonly nodes: readonly string[]; readonly basis: "outputs" | "every node" } {
  const ids = Object.keys(graph);
  const consumed = new Set(ids.flatMap((id) => linkedInputs(graph[id])));
  const outputs = ids.filter((id) => !consumed.has(id) && typeof graph[id]?.class_type === "string" && OUTPUT_CLASS.test(graph[id]!.class_type as string));
  if (outputs.length === 0) return { nodes: ids, basis: "every node" };
  const needed = new Set<string>();
  const stack = [...outputs];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (needed.has(id) || !(id in graph)) continue;
    needed.add(id);
    stack.push(...linkedInputs(graph[id]));
  }
  return { nodes: ids.filter((id) => needed.has(id)), basis: "outputs" };
}

/**
 * THE COVERAGE CHECK: is every node the graph had to run in the record, as a
 * span or as a cached node? This is the check the ends check cannot make: a
 * record that lost one `executing` (a socket that reconnected as the prompt
 * began, a message ComfyUI sent to an absent client) still sums to the
 * receipt's window, and only a missing node shows it.
 */
export function flightCoverage(projection: LabFlightProjection, graph: LabFlightGraphLike | null): LabFlightCoverage {
  if (!graph || Object.keys(graph).length === 0) return { checked: false, basis: "no graph", expected: 0, accounted: 0, missing: [] };
  const { nodes, basis } = flightExpectedNodes(graph);
  const seen = new Set(projection.spans.map((span) => span.nodeId));
  const missing = nodes.filter((id) => !seen.has(id));
  const finished = projection.outcome === "success" || projection.outcome === "ended";
  return { checked: finished, basis, expected: nodes.length, accounted: nodes.length - missing.length, missing };
}

/** Why a record is not whole, in the words a page shows; empty when nothing says so. */
export function flightGaps(projection: LabFlightProjection, coverage: LabFlightCoverage, capped: boolean): string[] {
  const gaps: string[] = [];
  if (projection.outcome === "open") gaps.push("it stops before the prompt ended");
  if (projection.outcome !== "empty" && !projection.startRecorded) gaps.push("ComfyUI's execution_start was not recorded, so the record may have lost its first messages");
  if (coverage.checked && coverage.missing.length > 0) {
    const shown = coverage.missing.slice(0, 6).join(", ");
    gaps.push(`${coverage.missing.length} of the ${coverage.expected} nodes the graph had to run never appear (${shown}${coverage.missing.length > 6 ? ", …" : ""}); their time is inside a neighbour's span`);
  }
  if (capped) gaps.push("it reached its row cap, so later steps and node starts were not written");
  return gaps;
}
