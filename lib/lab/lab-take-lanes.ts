import { isLabModeId, labEngineForPackage } from "@/lib/lab/lab-modes";
import { labComparePackageShort } from "@/lib/lab/lab-compare-view";
import { isResearchLabRun } from "@/lib/lab/lab-research-runs";

/**
 * WHICH LANE A TAKE CAME FROM, said on its tile (pure, client-safe).
 *
 * Read through the Lab's own mode registry (`labEngineForPackage`), in a
 * pinned order, because the order is the honesty: a break-test engine's id
 * also contains "prism", and its takes are NEVER a result (the real pass was
 * batched on purpose to prove the observer can fail), so it must be named a
 * break-test before it can be named Prism. A package no engine offers any more
 * is a retired one, whatever its name says.
 *
 * A research view-generation take (`isResearchLabRun`) is named a research take first (UI review, 2026-12-12): its
 * engines come from the server-only research switch, so in the browser the registry never holds them and every such
 * take read "RETIRED PACKAGE" on its tile while the server's facets counted it under a live engine.
 */

export type LabTakeLaneId = "research" | "retired" | "breaktest" | "prism" | "dev" | "image" | "tool" | "lab" | "production";

export interface LabTakeLane {
  readonly lane: LabTakeLaneId;
  /** The words on the tile's chip. */
  readonly chip: string;
  readonly tone: "danger" | "warm" | "accent" | "violet" | "muted" | "good";
}

export const LAB_TAKE_LANE_ORDER: readonly LabTakeLaneId[] = Object.freeze(["research", "retired", "breaktest", "prism", "dev", "image", "tool", "lab", "production"]);

export const LAB_TAKE_LANE_LABEL: Readonly<Record<LabTakeLaneId, string>> = Object.freeze({
  research: "Research",
  retired: "Retired package",
  breaktest: "Break-test",
  prism: "Prism",
  dev: "Dev (guided)",
  image: "Image engines",
  tool: "Tool windows",
  lab: "Lab fork",
  production: "Production",
});

/**
 * An image engine's chip, short (review, 2026-09-28): the engines' labels ("FLUX.2 klein base 4B · card
 * settings") were cut to "FLUX.2 KLEIN BA…" on every image tile, so the klein base, card and distilled engines
 * read alike, and the tile's package slot, which says which of its graphs ran, was not drawn at all.
 */
export const LAB_TAKE_IMAGE_CHIP: Readonly<Record<string, string>> = Object.freeze({
  "z-image-turbo": "Z-Turbo",
  "z-image-base": "Z-Base",
  "flux2-klein": "klein",
  "flux2-klein-base": "klein base",
  "flux2-klein-base-card": "klein card",
});

/**
 * Which of an image engine's graphs ran: words alone, or an edit of one, two or three pictures. Six
 * characters at most, so beside a ten-digit seed and a status dot it is still whole on a 1440 px screen
 * (the first wording, "edit·2ref", was cut to "edit·…" there).
 */
export function labTakeImageGraph(packageId: string): string {
  const references = /-edit-(two|three)-reference$/.exec(packageId);
  if (references) return `${references[1] === "two" ? 2 : 3} refs`;
  if (/-edit$/.test(packageId)) return "1 ref";
  return "words";
}

const cache = new Map<string, LabTakeLane>();

export function labTakeLane(mode: string, packageId: string): LabTakeLane {
  const key = `${mode}\u0000${packageId}`;
  const known = cache.get(key);
  if (known) return known;
  const placed = isLabModeId(mode) ? labEngineForPackage(mode, packageId) : null;
  let lane: LabTakeLane;
  if (isResearchLabRun({ mode, packageId })) lane = { lane: "research", chip: "RESEARCH", tone: "violet" };
  else if (!placed) lane = { lane: "retired", chip: "RETIRED PACKAGE", tone: "muted" };
  else if (placed.engine.id.includes("breaktest")) lane = { lane: "breaktest", chip: "BREAK-TEST · never a result", tone: "danger" };
  else if (placed.engine.id.includes("prism")) lane = { lane: "prism", chip: "PRISM", tone: "violet" };
  else if (placed.engine.id.includes("-dev")) lane = { lane: "dev", chip: "DEV", tone: "warm" };
  else if (mode === "image") lane = { lane: "image", chip: LAB_TAKE_IMAGE_CHIP[placed.engine.id] ?? placed.engine.label, tone: "muted" };
  else if (mode === "upscale" || mode === "v2v") lane = { lane: "tool", chip: "WINDOW", tone: "muted" };
  /* A retake (2026-11-20) is one Lab Run on a Lab-only graph: the Lab fork lane, named for what it did. */
  else if (mode === "retake") lane = { lane: "lab", chip: "RETAKE", tone: "accent" };
  /* An extend (2026-11-20) likewise: one Lab Run on a Lab-only graph, named for what it did. */
  else if (mode === "extend") lane = { lane: "lab", chip: "EXTEND", tone: "accent" };
  else if (packageId.startsWith("ltx25-lab-") || placed.engine.id.startsWith("ltx-lab")) lane = { lane: "lab", chip: "LAB FORK", tone: "accent" };
  else lane = { lane: "production", chip: "PROD", tone: "good" };
  cache.set(key, lane);
  return lane;
}

/** A take's status in its colour: the one table the card, the tile and the inspector share. */
export const LAB_STATUS_TONE: Readonly<Record<string, string>> = Object.freeze({
  succeeded: "text-good",
  failed: "text-danger",
  stopped: "text-muted",
  running: "text-accent",
  claimed: "text-accent",
  queued: "text-warm",
  admitting: "text-warm",
});

/** A package id as a tile shows it (the LTX 2.5 prefix dropped; the full id is in the inspector). */
export const labTakeShortPackage = labComparePackageShort;

/**
 * What a tile's package slot says: an image take's graph (its chip already names the engine, so
 * "klein base" + "2 refs" tells a two-picture edit from a one-picture one at a glance), every
 * other lane's short package id.
 */
export function labTakeTilePackage(mode: string, packageId: string): string {
  return labTakeLane(mode, packageId).lane === "image" ? labTakeImageGraph(packageId) : labTakeShortPackage(packageId);
}

/**
 * A long id cut in the middle, not at its end, where the part that tells two packages apart lives
 * ("lab-prism-i2v-two-stage-breaktest"): the head (which the caller truncates with an ellipsis) and a
 * tail of whole hyphenated words of at least `tail` characters, kept whole.
 */
export function labTakeMiddleCut(text: string, tail = 12): { head: string; tail: string } {
  if (text.length <= tail + 6) return { head: text, tail: "" };
  let cut = text.length;
  while (cut > 0 && text.length - cut < tail) {
    const hyphen = text.lastIndexOf("-", cut - 1);
    if (hyphen <= 0) break;
    cut = hyphen;
  }
  if (text.length - cut < tail || cut < 4) cut = text.length - tail;
  return { head: text.slice(0, cut), tail: text.slice(cut) };
}
