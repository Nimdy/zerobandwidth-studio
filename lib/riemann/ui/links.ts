/**
 * Riemann Lab deep links (docs/riemann/07 §1): `/rnd/riemann?view=…` plus validated subview parameters and stable
 * IDs: the Discover question (`&guide=`), the Atlas's window and selected zero (`&t0=&t1=&s1=&sel=`), the Evidence
 * subview and its selected lineage node (`&evidence=&node=`), the Experiments hypothesis and a run to read back
 * (`&run=`). Pure and browser-safe. An unknown or malformed value falls back to its default; nothing here throws, and a
 * link never starts work — `run` only names a run to read back.
 *
 * THE DEFAULT VIEW IS DISCOVER (2026-12-02). Before that the bare path opened the Atlas, and the Atlas's own links left
 * `view` out (`/rnd/riemann?t0=10&t1=52&sel=3`, `/rnd/riemann?run=…`). Such a link still opens the Atlas: a link that
 * names no view but carries an Atlas parameter (t0, t1, s1, sel, math or run) is read as the Atlas, and every link
 * written now names its view unless it is the bare default.
 */

import { isUuid } from "@/lib/riemann/contracts";
import { HYPOTHESES } from "@/lib/riemann/research/hypotheses";
import { CUSTOM_RESEARCH_MODE } from "@/lib/riemann/custom-research";
import { parseStudioSource, studioSourceString } from "@/lib/riemann/integrations/studio-ref";

export const RIEMANN_LAB_PATH = "/rnd/riemann";

/** Discover's guided questions, in order (their words live in lib/riemann/ui/discover.ts). */
export const GUIDE_IDS = ["primes", "zeta", "zeros", "predictions", "compression", "roundtrip", "claims", "keys", "design"] as const;
export type GuideId = (typeof GUIDE_IDS)[number];
export const DEFAULT_GUIDE: GuideId = "primes";

export const RIEMANN_VIEWS = ["discover", "overview", "data", "experiments", "compare", "exports", "evidence"] as const;
export type RiemannView = (typeof RIEMANN_VIEWS)[number];

/**
 * The three ways into the Lab: Discover (guided questions for anyone), the Advanced research workstation (the Atlas,
 * Data, Experiments, Compare and Exports, unchanged) and Evidence (reachable from everywhere).
 */
export const ADVANCED_VIEWS: readonly RiemannView[] = ["overview", "data", "experiments", "compare", "exports"];
export function viewGroup(view: RiemannView): "discover" | "advanced" | "evidence" {
  return view === "discover" || view === "evidence" ? view : "advanced";
}

/**
 * The views' words. The first view's ID stays "overview" (every existing link names it) while the page calls it the
 * Atlas: the computational instruments of ζ, Z(t), the zeros and the primes. `?view=atlas` is read as the same view.
 */
export const RIEMANN_VIEW_COPY: Readonly<Record<RiemannView, { readonly label: string; readonly question: string }>> = {
  discover: { label: "Discover", question: "What can I find out here?" },
  overview: { label: "Atlas", question: "What does ζ look like where it was computed?" },
  data: { label: "Data", question: "What exact data will I process?" },
  experiments: { label: "Experiments", question: "What question am I testing?" },
  compare: { label: "Compare", question: "Did this help?" },
  exports: { label: "Exports", question: "Can I recover these bytes?" },
  evidence: { label: "Evidence", question: "What supports this result?" },
};

export const EVIDENCE_VIEWS = ["lineage", "proofs", "execution"] as const;
export type EvidenceView = (typeof EVIDENCE_VIEWS)[number];
export const EVIDENCE_VIEW_LABEL: Readonly<Record<EvidenceView, string>> = {
  lineage: "Lineage ring",
  proofs: "Theorem catalog",
  execution: "Executions",
};

export const MATH_VIEWS = ["zeros", "primes"] as const;
export type MathView = (typeof MATH_VIEWS)[number];

export interface RiemannLink {
  readonly view: RiemannView;
  /** The guided question open in Discover. */
  readonly guide: GuideId;
  readonly evidence: EvidenceView;
  readonly math: MathView;
  /** A run to read back (Exports or Experiments monitor, Compare report, Evidence trace). Canonical UUID v4 only. */
  readonly run: string | null;
  /** The hypothesis template open in the Experiments designer. */
  readonly hypothesis: string;
  /** The Atlas's view window: t from t0 to t1 (0 ≤ t0 < t1 ≤ 10,000) and σ up to s1 (½ … 4); null = the default window. */
  readonly t0: number | null;
  readonly t1: number | null;
  readonly s1: number | null;
  /** The selected computed zero ρₙ (1 … 10,000) in the Atlas inspector. */
  readonly sel: number | null;
  /** The selected lineage node in Evidence ("run:<uuid>", "theorem:<name>", …). */
  readonly node: string | null;
  /**
   * The Exports input source (P11-T02): "studio" opens the Studio artifact picker, "forensics" the finalized-export
   * picker, and a Studio reference (`studio:shot-still:<projectId>:<shotId>` …) preselects that artifact. Reading it
   * only describes the artifact; nothing is copied or queued until the operator presses.
   */
  readonly source: string | null;
}

/** A valid Exports source parameter, canonicalized, or null. */
export function exportSourceParam(value: string | null | undefined): string | null {
  if (value === "studio" || value === "forensics") return value;
  const ref = parseStudioSource(value);
  return ref ? studioSourceString(ref) : null;
}

export const DEFAULT_RIEMANN_LINK: RiemannLink = Object.freeze({
  view: "discover", guide: DEFAULT_GUIDE, evidence: "lineage", math: "zeros", run: null, hypothesis: HYPOTHESES[0].hypothesisId,
  t0: null, t1: null, s1: null, sel: null, node: null, source: null,
});

/** The Atlas window's bounds: Hardy Z(t) and the zero search are offered up to t = 10⁴; σ within the domain layer's [0, 4]. */
export const ATLAS_T_MAX = 10000;
export const ATLAS_SIGMA_MIN_TOP = 0.5;
export const ATLAS_SIGMA_MAX = 4;
export const ATLAS_ZERO_MAX = 10000;
const LINEAGE_NODE = /^(source|theorem|card|hypothesis|experiment|dataset|run|report|artifact|receipt):[A-Za-z0-9_.:@-]{1,128}$/;

/** A decimal number written plainly (no exponent, no hex, no "Infinity"), else null. */
function decimal(value: string | null): number | null {
  if (value === null || !/^-?\d{1,6}(\.\d{1,8})?$/.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A canonical short decimal for an address (at most `digits` places, no trailing zeros). */
export function linkNumber(value: number, digits = 4): string {
  return String(Number(value.toFixed(digits)));
}

type Params = URLSearchParams | Readonly<Record<string, string | readonly string[] | undefined>> | null | undefined;

function first(params: Params, key: string): string | null {
  if (!params) return null;
  if (typeof (params as URLSearchParams).get === "function") return (params as URLSearchParams).get(key);
  const value = (params as Record<string, string | readonly string[] | undefined>)[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Reads a link from search params; every invalid value falls back to its default without throwing. */
export function parseRiemannLink(params: Params): RiemannLink {
  const run = first(params, "run");
  const hypothesis = first(params, "hypothesis");
  const t0 = decimal(first(params, "t0"));
  const t1 = decimal(first(params, "t1"));
  const window = t0 !== null && t1 !== null && t0 >= 0 && t0 < t1 && t1 <= ATLAS_T_MAX;
  const s1 = decimal(first(params, "s1"));
  const sel = decimal(first(params, "sel"));
  const node = first(params, "node");
  const named = first(params, "view");
  /* An unnamed view with an Atlas parameter is an Atlas link written before Discover became the default. */
  const legacyAtlas = named === null && ["t0", "t1", "s1", "sel", "math", "run"].some((key) => first(params, key) !== null);
  const view = named === "atlas" || legacyAtlas ? "overview" : named;
  return {
    view: oneOf(view, RIEMANN_VIEWS, DEFAULT_RIEMANN_LINK.view),
    guide: oneOf(first(params, "guide"), GUIDE_IDS, DEFAULT_RIEMANN_LINK.guide),
    evidence: oneOf(first(params, "evidence"), EVIDENCE_VIEWS, DEFAULT_RIEMANN_LINK.evidence),
    math: oneOf(first(params, "math"), MATH_VIEWS, DEFAULT_RIEMANN_LINK.math),
    run: isUuid(run) ? run : null,
    // "custom" opens the Experiments view's custom research mode (an operator's own hypothesis), beside the frozen ones.
    hypothesis: hypothesis === CUSTOM_RESEARCH_MODE || HYPOTHESES.some((entry) => entry.hypothesisId === hypothesis) ? (hypothesis as string) : DEFAULT_RIEMANN_LINK.hypothesis,
    t0: window ? t0 : null,
    t1: window ? t1 : null,
    s1: s1 !== null && s1 >= ATLAS_SIGMA_MIN_TOP && s1 <= ATLAS_SIGMA_MAX ? s1 : null,
    sel: sel !== null && Number.isSafeInteger(sel) && sel >= 1 && sel <= ATLAS_ZERO_MAX ? sel : null,
    node: node !== null && LINEAGE_NODE.test(node) ? node : null,
    source: exportSourceParam(first(params, "source")),
  };
}

/** The views that read a `run` back: a Discover guide's run, the Overview's zero computation, the Exports and Experiments monitors, a Compare report, the trace. */
export const RUN_VIEWS: ReadonlySet<RiemannView> = new Set<RiemannView>(["discover", "overview", "experiments", "compare", "exports", "evidence"]);

/**
 * The canonical address of a link: defaults are left out and each subview parameter appears only on the view that
 * reads it, so equal states have one URL and Back/Forward land on exactly one view. The view is left out only when
 * nothing else is written (the bare path is Discover's first question), so no written link can be misread as an
 * older unnamed Atlas link.
 */
export function riemannHref(link: Partial<RiemannLink>): string {
  const full = { ...DEFAULT_RIEMANN_LINK, ...link };
  const query = new URLSearchParams();
  query.set("view", full.view);
  if (full.view === "discover" && full.guide !== DEFAULT_RIEMANN_LINK.guide && (GUIDE_IDS as readonly string[]).includes(full.guide)) query.set("guide", full.guide);
  /* The Atlas's window and selection (the earlier `math` switch is read but no longer written: the Atlas draws both). */
  if (full.view === "overview" && full.t0 !== null && full.t1 !== null && full.t0 >= 0 && full.t0 < full.t1 && full.t1 <= ATLAS_T_MAX) {
    query.set("t0", linkNumber(full.t0));
    query.set("t1", linkNumber(full.t1));
  }
  if (full.view === "overview" && full.s1 !== null && full.s1 >= ATLAS_SIGMA_MIN_TOP && full.s1 <= ATLAS_SIGMA_MAX) query.set("s1", linkNumber(full.s1, 3));
  if (full.view === "overview" && full.sel !== null && Number.isSafeInteger(full.sel) && full.sel >= 1 && full.sel <= ATLAS_ZERO_MAX) query.set("sel", String(full.sel));
  if (full.view === "evidence" && full.node && LINEAGE_NODE.test(full.node)) query.set("node", full.node);
  if (full.view === "evidence" && full.evidence !== DEFAULT_RIEMANN_LINK.evidence) query.set("evidence", full.evidence);
  if (full.view === "experiments" && full.hypothesis !== DEFAULT_RIEMANN_LINK.hypothesis) query.set("hypothesis", full.hypothesis);
  if (RUN_VIEWS.has(full.view) && full.run && isUuid(full.run)) query.set("run", full.run);
  const source = full.view === "exports" ? exportSourceParam(full.source) : null;
  if (source) query.set("source", source);
  if (full.view === DEFAULT_RIEMANN_LINK.view && [...query.keys()].length === 1) query.delete("view");
  const text = query.toString();
  return text ? `${RIEMANN_LAB_PATH}?${text}` : RIEMANN_LAB_PATH;
}
