/**
 * STUDIO ARTIFACT REFERENCES (P11-T02), browser-safe. A Studio artifact is named by its EXISTING Studio identity, never
 * by a path: the project and shot it belongs to, or the Run whose receipt it is. One string form serves the resolve
 * request (`{owner: "studio", source}`), the Riemann deep link (`/rnd/riemann?view=exports&source=…`) and the
 * provenance record, so the three can never disagree about which artifact was meant.
 *
 *   studio:shot-still:<projectId>:<shotId>            the shot's current still (Shot.keyframe)
 *   studio:shot-clip:<projectId>:<shotId>             the shot's current clip (Shot.clip)
 *   studio:shot-take:<projectId>:<shotId>:<runId>     a superseded take, by the Run that rendered it (Shot.takes[].clipRunId)
 *   studio:project-master:<projectId>                 the exported master (Project.finalCut)
 *   studio:project-song:<projectId>                   the project's song file (Project.song)
 *   studio:run-receipt:<runId>                        the Run's receipt exactly as GET /api/receipts/<runId> serves it
 *
 * The allowlist is explicit; every kind it leaves out says why (STUDIO_EXCLUDED_KINDS). Pure: nothing here reads or
 * writes anything.
 */

export const STUDIO_SOURCE_KINDS = ["shot-still", "shot-clip", "shot-take", "project-master", "project-song", "run-receipt"] as const;
export type StudioSourceKind = (typeof STUDIO_SOURCE_KINDS)[number];

export const STUDIO_KIND_COPY: Readonly<Record<StudioSourceKind, { readonly label: string; readonly owner: string }>> = {
  "shot-still": { label: "Shot still", owner: "the project's shot record (Shot.keyframe)" },
  "shot-clip": { label: "Shot clip", owner: "the project's shot record (Shot.clip)" },
  "shot-take": { label: "Earlier take", owner: "the project's shot record (Shot.takes, by the Run that rendered it)" },
  "project-master": { label: "Exported master", owner: "the project record (Project.finalCut)" },
  "project-song": { label: "Project song", owner: "the project record (Project.song)" },
  "run-receipt": { label: "Run receipt", owner: "the receipts owner (GET /api/receipts/[runId])" },
};

/**
 * What is NOT resolvable, and why. A kind here is refused by name rather than silently treated as an opaque file.
 * Sizes are from the read-only inventory of 2026-12-01 (docs/riemann/research/P11-studio-artifacts-2026-12-01.md).
 */
export const STUDIO_EXCLUDED_KINDS: Readonly<Record<string, string>> = {
  "model-weights": "Model files are byte-locked to what a loader reads. Compressing them is P11-T04's disposable cache experiment, never an export: a restored model must never be put where a loader reads it.",
  "lab-output": "R&D Lab outputs have no immutable owner record to name them by. Send one to a shot first, then archive the shot's still or clip, or upload the file on Data.",
  "training-set": "A training set is a multi-file set owned by the trainer, with no single identity to resolve. Upload its files on Data to archive them one by one.",
  "forensic-original": "Evidence originals stay with Forensics. Only a finalized Forensics export resolves, under owner forensics.",
  "project-record": "The project database holds every project and private runtime state. It is mutable, so it is not an artifact.",
  "cache-derivative": "Preview and thumbnail caches are regenerated from their sources, so they are derivatives, not artifacts.",
  "untracked-output": "A file in ComfyUI's output that no project names has no Studio identity. Upload it on Data if it should be archived.",
};

export interface StudioSourceRef {
  readonly kind: StudioSourceKind;
  readonly projectId: string | null;
  readonly shotId: string | null;
  readonly runId: string | null;
}

/** A Studio record ID as stored (UUIDs today; older slugs stay valid): letters, digits, '_' and '-', 1–80 characters. */
const ID = "[A-Za-z0-9][A-Za-z0-9_-]{0,79}";
const PATTERNS: Readonly<Record<StudioSourceKind, RegExp>> = {
  "shot-still": new RegExp(`^studio:shot-still:(${ID}):(${ID})$`),
  "shot-clip": new RegExp(`^studio:shot-clip:(${ID}):(${ID})$`),
  "shot-take": new RegExp(`^studio:shot-take:(${ID}):(${ID}):(${ID})$`),
  "project-master": new RegExp(`^studio:project-master:(${ID})$`),
  "project-song": new RegExp(`^studio:project-song:(${ID})$`),
  "run-receipt": new RegExp(`^studio:run-receipt:(${ID})$`),
};

export const STUDIO_SOURCE_MAX = 256;

export function isStudioId(value: unknown): value is string {
  return typeof value === "string" && new RegExp(`^${ID}$`).test(value);
}

/** The reference a string names, or null for anything else (a path, an unknown or excluded kind, a malformed ID). */
export function parseStudioSource(value: unknown): StudioSourceRef | null {
  if (typeof value !== "string" || value.length > STUDIO_SOURCE_MAX) return null;
  for (const kind of STUDIO_SOURCE_KINDS) {
    const match = PATTERNS[kind].exec(value);
    if (!match) continue;
    if (kind === "run-receipt") return { kind, projectId: null, shotId: null, runId: match[1] };
    if (kind === "project-master" || kind === "project-song") return { kind, projectId: match[1], shotId: null, runId: null };
    return { kind, projectId: match[1], shotId: match[2], runId: kind === "shot-take" ? match[3] : null };
  }
  return null;
}

/** The canonical string of a reference. */
export function studioSourceString(ref: StudioSourceRef): string {
  switch (ref.kind) {
    case "run-receipt": return `studio:run-receipt:${ref.runId}`;
    case "project-master":
    case "project-song": return `studio:${ref.kind}:${ref.projectId}`;
    case "shot-take": return `studio:shot-take:${ref.projectId}:${ref.shotId}:${ref.runId}`;
    default: return `studio:${ref.kind}:${ref.projectId}:${ref.shotId}`;
  }
}

/** The excluded kind a string names (`studio:<kind>:…`), so a refusal can give its reason; null otherwise. */
export function excludedStudioKind(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^studio:([a-z-]{1,40}):/.exec(value);
  return match && Object.prototype.hasOwnProperty.call(STUDIO_EXCLUDED_KINDS, match[1]) ? match[1] : null;
}

export const RIEMANN_ARCHIVE_PATH = "/rnd/riemann";

/**
 * The explicit "Archive with ZRE…" entry point: opens the Riemann Exports workbench with this artifact preselected.
 * Following it reads only; nothing is copied until "Use as input" and nothing is queued until "Create export".
 */
export function studioArchiveHref(ref: StudioSourceRef): string {
  return `${RIEMANN_ARCHIVE_PATH}?view=exports&source=${encodeURIComponent(studioSourceString(ref))}`;
}

/** The manual opt-in policy (P11-T07), stated once and shown wherever a Studio artifact can be archived. */
export const STUDIO_ARCHIVE_POLICY = "Manual only: nothing in Studio is archived automatically, and no project is migrated. Archiving copies these exact bytes into the Riemann store and records their Studio source and SHA-256. The original is never moved, changed or deleted. The default codec stays raw/zstd, and encryption is your explicit choice. A restore makes a NEW file to download and never replaces anything in the project.";
