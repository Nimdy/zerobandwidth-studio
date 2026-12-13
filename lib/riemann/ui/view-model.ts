/**
 * Riemann Lab view models: pure, browser-safe readings of the Riemann routes' JSON for the page. Nothing here fetches.
 *
 * Held here because each is a way the page could lie:
 *  - a missing measurement is "Not measured", never "0 bytes" or "0%" (contracts: null is not zero);
 *  - an evidence dimension that did not run reads "Not run", and one the route did not report reads "Not reported" —
 *    neither ever reads as passed;
 *  - stopping is derived from stopRequested on an active run (contracts.displayRunState), never a stored state;
 *  - loading, disconnected, refused and unavailable are different conditions with different words.
 * Shapes follow docs/riemann/06 §3 and the frozen UI contract agreed with the API builder (2026-12-01).
 */

import {
  ACTIVE_RUN_STATES, PRODUCTION_CODEC_IDS, RIEMANN_API_VERSION, TERMINAL_RUN_STATES, ZSTD_LEVELS,
  displayRunState, isCount, isRunState, isSha256, isUuid, toCount,
  type ArtifactRef, type EvidenceState, type Measurements, type ProductionCodecId, type RunState, type RunView,
  type VerificationEvidence, type ZstdLevel,
} from "@/lib/riemann/contracts";

// ── Numbers ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const NOT_MEASURED = "Not measured";

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const BINARY_UNITS = ["KiB", "MiB", "GiB", "TiB", "PiB", "EiB"] as const;

/** A binary-unit approximation for reading, from an exact bigint (two decimals, truncated, never rounded up). */
function approxBinary(bytes: bigint): string | null {
  if (bytes < BigInt(1024)) return null;
  let unit = -1;
  let scale = BigInt(1);
  while (unit < BINARY_UNITS.length - 1 && bytes >= scale * BigInt(1024)) { scale *= BigInt(1024); unit += 1; }
  const hundredths = (bytes * BigInt(100)) / scale;
  return `${hundredths / BigInt(100)}.${String(hundredths % BigInt(100)).padStart(2, "0")} ${BINARY_UNITS[unit]}`;
}

/** Exact byte count with thousands separators, or "Not measured" for null/absent/invalid. A real 0 reads "0 bytes". */
export function formatBytes(count: unknown): string {
  if (!isCount(count)) return NOT_MEASURED;
  const big = BigInt(count);
  const exact = `${group(count)} ${big === BigInt(1) ? "byte" : "bytes"}`;
  const approx = approxBinary(big);
  return approx ? `${exact} (≈${approx})` : exact;
}

/** A nanosecond Count as milliseconds with three decimals (exact, truncated), or "Not measured". */
export function formatDuration(nanoseconds: unknown): string {
  if (!isCount(nanoseconds)) return NOT_MEASURED;
  const ns = BigInt(nanoseconds);
  const micros = ns / BigInt(1000);
  return `${group(String(micros / BigInt(1000)))}.${String(micros % BigInt(1000)).padStart(3, "0")} ms`;
}

/** A short binary-unit reading of an exact Count ("8.58 MiB", "512 bytes"), or "Not measured". */
export function formatBytesShort(count: unknown): string {
  if (!isCount(count)) return NOT_MEASURED;
  const big = BigInt(count);
  return approxBinary(big) ?? `${group(count)} ${big === BigInt(1) ? "byte" : "bytes"}`;
}

/**
 * |part| / whole as a percentage, exact and truncated: at least two decimals, and more until two significant digits
 * show, so a nonzero change never reads "0.00%" (34,956 of 1,500,000,000 reads "0.0023").
 */
export function percentOf(part: bigint, whole: bigint): string {
  const magnitude = part < BigInt(0) ? -part : part;
  if (whole <= BigInt(0)) return "undefined";
  if (magnitude === BigInt(0)) return "0.00";
  for (let decimals = 2; decimals <= 12; decimals += 1) {
    const scaleFactor = BigInt(`1${"0".repeat(decimals)}`);
    const scaled = (magnitude * BigInt(100) * scaleFactor) / whole;
    if (scaled >= BigInt(10) || decimals === 12) {
      if (scaled === BigInt(0)) return `<0.${"0".repeat(11)}1`;
      return `${scaled / scaleFactor}.${String(scaled % scaleFactor).padStart(decimals, "0")}`;
    }
  }
  return "0.00";
}

/**
 * Descriptive size change of one file: 1 − final/original. Undefined for empty input, "Not measured" when either
 * side is missing. A single file's percentage is descriptive only (07 §4) and carries no confidence claim.
 */
export function formatReduction(originalBytes: unknown, finalBytes: unknown): string {
  if (!isCount(originalBytes) || !isCount(finalBytes)) return NOT_MEASURED;
  const original = BigInt(originalBytes);
  const final = BigInt(finalBytes);
  if (original === BigInt(0)) return "Undefined for empty input";
  const delta = original - final; // positive: smaller
  if (delta === BigInt(0)) return "Same size";
  return `${percentOf(delta, original)}% ${delta > BigInt(0) ? "smaller" : "larger"}`;
}

/** The exact signed byte change from original to final with its exact percentage: "+34,956 bytes (+0.0023%)". */
export function formatByteDelta(originalBytes: unknown, finalBytes: unknown): string {
  if (!isCount(originalBytes) || !isCount(finalBytes)) return NOT_MEASURED;
  const original = BigInt(originalBytes);
  const delta = BigInt(finalBytes) - original;
  if (delta === BigInt(0)) return "Same size (identical byte count)";
  const sign = delta > BigInt(0) ? "+" : "−";
  const magnitude = delta > BigInt(0) ? delta : -delta;
  const bytes = `${sign}${group(magnitude.toString())} ${magnitude === BigInt(1) ? "byte" : "bytes"}`;
  return original === BigInt(0) ? `${bytes} (percentage undefined for empty input)` : `${bytes} (${sign}${percentOf(magnitude, original)}%)`;
}

/** A recorded ISO time as "2026-12-01 11:20 UTC"; anything else is shown as sent, or "Time not reported". */
export function formatWhen(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "Time not reported";
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]00:?00)$/.exec(iso);
  return match ? `${match[1]} ${match[2]} UTC` : iso;
}

// ── Run states ──────────────────────────────────────────────────────────────────────────────────────────────────

export type RunDisplayKey = RunState | "cancelling";
export type StatusTone = "waiting" | "active" | "stopping" | "good" | "bad" | "neutral";

export const RUN_STATE_COPY: Readonly<Record<RunDisplayKey, { readonly label: string; readonly sentence: string; readonly tone: StatusTone }>> = {
  requested: { label: "Admitting", sentence: "The request is being recorded durably; no work has started.", tone: "waiting" },
  queued: { label: "Queued", sentence: "Waiting in the shared ledger for the existing worker. No ETA is promised.", tone: "waiting" },
  claimed: { label: "Claimed", sentence: "The existing worker has claimed this run and is preparing it.", tone: "active" },
  running: { label: "Running", sentence: "The worker is executing this run.", tone: "active" },
  finalizing: { label: "Finalizing", sentence: "Output is being verified and adopted; it is not complete yet.", tone: "active" },
  cancelling: { label: "Stopping", sentence: "A stop was requested. This stays visible until the worker confirms termination and cleanup.", tone: "stopping" },
  completed: { label: "Completed", sentence: "The run finished and its output was adopted.", tone: "good" },
  refused: { label: "Refused", sentence: "The run was refused before execution; no output exists.", tone: "bad" },
  failed: { label: "Failed", sentence: "The run failed; its record and reason are preserved.", tone: "bad" },
  cancelled: { label: "Cancelled", sentence: "The run was cancelled after confirmed termination.", tone: "neutral" },
};

export interface RunDisplay {
  readonly key: RunDisplayKey;
  readonly label: string;
  readonly sentence: string;
  readonly tone: StatusTone;
  readonly active: boolean;
  readonly terminal: boolean;
  /** Cancellation is reachable only while the run is active and no stop is pending. */
  readonly cancellable: boolean;
}

export function describeRun(run: Pick<RunView, "state" | "stopRequested">): RunDisplay {
  const key = displayRunState(run.state, run.stopRequested);
  const copy = RUN_STATE_COPY[key];
  const active = ACTIVE_RUN_STATES.has(run.state);
  return { key, ...copy, active, terminal: TERMINAL_RUN_STATES.has(run.state), cancellable: active && !run.stopRequested };
}

/**
 * What a run's progress counter counts (RunView.progressUnit). A restore of a .zre.age reads ciphertext, so its
 * counter must not read as if it were the restored file's bytes; a benchmark counts trials and a zero search zeros.
 */
export const PROGRESS_UNITS = ["source-bytes", "ciphertext-bytes", "container-bytes", "trials", "zeros", "grid-rows", "samples", "points", "checks", "levels", "keys"] as const;
export type ProgressUnit = (typeof PROGRESS_UNITS)[number];
const PROGRESS_WORDS: Readonly<Record<ProgressUnit, string>> = {
  "source-bytes": "source bytes read",
  "ciphertext-bytes": "ciphertext bytes read",
  "container-bytes": "container bytes read",
  trials: "trials run",
  zeros: "zeros found",
  "grid-rows": "grid rows evaluated",
  samples: "samples evaluated",
  points: "points computed",
  checks: "kernel checks run",
  levels: "2-adic levels certified",
  keys: "keys placed on their classes",
};

export function isProgressUnit(value: unknown): value is ProgressUnit {
  return typeof value === "string" && (PROGRESS_UNITS as readonly string[]).includes(value);
}

/** Progress in the run's own unit, with a denominator only when the run reports one. */
export function formatProgress(run: Pick<RunView, "processedBytes" | "totalBytes"> & { readonly progressUnit?: unknown }): string {
  if (!isCount(run.processedBytes)) return "Progress not reported";
  const done = `${group(run.processedBytes)} ${isProgressUnit(run.progressUnit) ? PROGRESS_WORDS[run.progressUnit] : "bytes processed"}`;
  if (!isCount(run.totalBytes)) return `${done}; total not known`;
  return `${done} of ${group(run.totalBytes)}`;
}

/**
 * The stage line of a run monitor. A terminal run has no current stage: it reads "Finished" (completed) or "Ended"
 * with its state, never the last pipeline stage it passed through ("publishing" on a completed run read as if it were
 * still working). An active run shows the server's label for its stage, else the stage id, else "Not reported".
 */
export function stageText(run: Pick<RunView, "state" | "stage" | "stopRequested"> & { readonly stageLabel?: unknown }): string {
  const display = describeRun(run);
  if (display.terminal) return run.state === "completed" ? "Finished" : `Ended (${display.label.toLowerCase()})`;
  if (typeof run.stageLabel === "string" && run.stageLabel.trim()) return run.stageLabel;
  return typeof run.stage === "string" && run.stage ? run.stage : "Not reported";
}

// ── Evidence ────────────────────────────────────────────────────────────────────────────────────────────────────

/** An evidence state as words. Only "passed" says Passed; an absent dimension says Not reported. */
export function evidenceLabel(state: EvidenceState | null | undefined): { readonly label: string; readonly tone: StatusTone } {
  switch (state) {
    case "passed": return { label: "Passed", tone: "good" };
    case "failed": return { label: "Failed", tone: "bad" };
    case "not_run": return { label: "Not run", tone: "neutral" };
    case "not_applicable": return { label: "Not applicable", tone: "neutral" };
    case "unavailable": return { label: "Unavailable", tone: "waiting" };
    default: return { label: "Not reported", tone: "neutral" };
  }
}

export interface EvidenceRow {
  readonly id: "integrity" | "bitExactRoundTrip" | "envelopeAuthentication";
  readonly title: string;
  readonly state: EvidenceState | null;
  readonly label: string;
  readonly tone: StatusTone;
  readonly detail: string;
}

const EVIDENCE_STATES_SET = new Set<string>(["not_applicable", "not_run", "passed", "failed", "unavailable"]);
function evidenceState(value: unknown): EvidenceState | null {
  return typeof value === "string" && EVIDENCE_STATES_SET.has(value) ? (value as EvidenceState) : null;
}

/** What an envelope-authentication state means, in words that never claim more than the state. */
function envelopeDetail(state: EvidenceState | null, envelope: Availability, restoring: boolean): string {
  switch (state) {
    case "passed": return restoring
      ? "The age envelope was decrypted with the chosen identity and authenticated in full (final chunk included) before anything was kept."
      : "The age envelope was decrypted again with the recovery identity and authenticated in full before publication.";
    case "failed": return "The age envelope did not authenticate: wrong identity, or altered, truncated or extended ciphertext. Nothing decrypted was kept.";
    case "not_applicable": return "Unencrypted: no age envelope is part of this result.";
    case "unavailable": return envelope.reason ?? "The age envelope is not available on this host.";
    case "not_run": return envelope.available ? "The envelope check did not run." : (envelope.reason ?? "The age envelope is not available on this host.");
    default: return "Not reported by the run.";
  }
}

/** The three pack evidence rows, each separate: no single green "verified" badge (07 §6). */
export function packEvidenceRows(evidence: Partial<VerificationEvidence> | null | undefined, envelope: Availability, options: { restoring?: boolean } = {}): EvidenceRow[] {
  const integrity = evidenceState(evidence?.integrity);
  const roundTrip = evidenceState(evidence?.bitExactRoundTrip);
  let envelopeState = evidenceState(evidence?.envelopeAuthentication);
  if (!envelope.available && (envelopeState === null || envelopeState === "not_run")) envelopeState = "unavailable";
  const row = (id: EvidenceRow["id"], title: string, state: EvidenceState | null, detail: string): EvidenceRow => ({ id, title, state, ...evidenceLabel(state), detail });
  const restoring = options.restoring === true;
  return [
    row("integrity", "Container integrity", integrity, "Every frame, chunk hash and the terminal record of the .zre checked against its manifest."),
    row("bitExactRoundTrip", "Exact restored bytes", roundTrip, roundTrip === "not_run" && restoring
      ? "No recorded original to compare with: the restored bytes match the container's own declared digest (Container integrity)."
      : "The container decoded in full and the restored bytes compared to the source SHA-256."),
    row("envelopeAuthentication", "Envelope authentication", envelopeState, envelopeDetail(envelopeState, envelope, restoring)),
  ];
}

/** The evidence rows of one recorded pack or restore run, with the envelope that applies to what it read or wrote. */
export function runEvidenceRows(run: RunRecord, envelope: Availability): EvidenceRow[] {
  const restoring = runOperation(run) === "restore" || run.output?.kind === "restored-file";
  const encrypted = restoring ? run.input?.kind === "zre-age" : Boolean(run.envelope) || run.output?.kind === "zre-age";
  return packEvidenceRows(run.evidence, restoring && !encrypted ? { available: true, reason: null } : envelope, { restoring });
}

export interface VerificationPanel {
  /** "plan": what an export or restore checks before anything is published; "result": what this run's checks returned. */
  readonly mode: "plan" | "result";
  readonly title: string;
  readonly runId: string | null;
  readonly rows: EvidenceRow[];
}

/**
 * The side panel beside Exports. With a finished pack or restore run open it shows THAT run's evidence (the same rows
 * as its result, so the two can never disagree); otherwise it is the plan, worded as a plan ("Checked before
 * publication"), never as a result ("Not run") that a passed run below would contradict.
 */
export function verificationPanel(run: RunRecord | null, envelope: Availability): VerificationPanel {
  if (run && describeRun(run).terminal && !isExperimentRun(run) && !isComputationRun(run) && run.evidence && Object.keys(run.evidence).length > 0) {
    return { mode: "result", title: "What this run verified", runId: run.runId, rows: runEvidenceRows(run, envelope) };
  }
  const planned = (id: EvidenceRow["id"], title: string, detail: string): EvidenceRow => ({ id, title, state: null, label: "Checked before publication", tone: "neutral", detail });
  return {
    mode: "plan",
    title: "What will be verified",
    runId: null,
    rows: [
      planned("integrity", "Container integrity", "Every frame, chunk hash and the terminal record of the .zre are checked against its manifest."),
      planned("bitExactRoundTrip", "Exact restored bytes", "The container is decoded in full and the restored bytes compared to the source SHA-256."),
      envelope.available
        ? { ...planned("envelopeAuthentication", "Envelope authentication", "Only for an encrypted export: the .zre.age is decrypted with the recovery identity and authenticated in full."), label: "When encrypted" }
        : { id: "envelopeAuthentication", title: "Envelope authentication", state: "unavailable", label: "Unavailable", tone: "waiting", detail: envelope.reason ?? "The age envelope is not available on this host." },
    ],
  };
}

// ── Capabilities ────────────────────────────────────────────────────────────────────────────────────────────────

export interface Availability {
  readonly available: boolean;
  readonly reason: string | null;
}

export type ConnectionState = "loading" | "ready" | "disconnected" | "unavailable" | "refused";

/** How a lane is run: matched arms over a chosen dataset revision, or a protocol frozen in the hypothesis itself. */
export type LaneKind = "dataset-arms" | "frozen-protocol";
export interface LaneProtocol { readonly summary: string; readonly developmentScope: string | null; readonly heldOutScope: string | null }
export interface LaneView extends Availability {
  /** null when the route does not say (an older server): the lane is then treated as dataset arms. */
  readonly kind: LaneKind | null;
  readonly protocol: LaneProtocol | null;
}

function parseLane(entry: unknown): LaneView {
  const base = availability(entry, "This experiment lane is not offered by the capabilities route.");
  const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
  const kind = record.kind === "dataset-arms" || record.kind === "frozen-protocol" ? record.kind : null;
  const raw = record.protocol && typeof record.protocol === "object" ? (record.protocol as Record<string, unknown>) : null;
  const summary = raw ? text(raw.summary) : null;
  const protocol = raw && summary ? { summary, developmentScope: text(raw.developmentScope), heldOutScope: text(raw.heldOutScope) } : null;
  return { ...base, kind, protocol };
}

export interface CapabilitiesView {
  readonly connection: ConnectionState;
  /** Why the route could not be read (connection != ready), in the server's or the browser's words. */
  readonly connectionReason: string | null;
  readonly enabled: boolean | null;
  readonly enabledReason: string | null;
  readonly host: { readonly id: string | null; readonly label: string | null; readonly qualified: boolean | null; readonly reason: string | null };
  readonly operations: Readonly<Record<string, Availability>>;
  readonly codecs: Readonly<Record<ProductionCodecId, Availability & { readonly levels: readonly ZstdLevel[] }>>;
  readonly envelope: Availability;
  /**
   * The hybrid post-quantum envelope profile (age-mlkem768x25519/v1): available only when the route lists it as
   * available in `envelope.profiles` (the verified age reports v1.3.2+ and `age-keygen -pq` works); an older server
   * that does not list it reads unavailable.
   */
  readonly postQuantumEnvelope: Availability;
  readonly maxUploadBytes: bigint | null;
  /** What sharing the serialized heavy lane means for a queued run, in the server's words (integration §7 item 9). */
  readonly laneNote: string | null;
  /** Synthetic fixture generation (POST /api/riemann/fixtures). */
  readonly fixtures: Availability;
  /** Per-hypothesis experiment lanes: only a listed, available lane may be submitted. */
  readonly lanes: Readonly<Record<string, LaneView>>;
  /** Computations this host offers: zeta zeros, and the Atlas's three instrument layers with their request limits. */
  readonly computations: {
    readonly zetaZeros: Availability;
    readonly zetaDomain: Availability & { readonly limits: DomainLimits | null };
    readonly hardyZ: Availability & { readonly limits: HardyLimits | null };
    readonly primeCounting: Availability & { readonly limits: PrimeCountingLimits | null };
    /** H-ZK-4 (2026-12-03): the exact injectivity certificate of a published set, and a toy key space on its class group. */
    readonly keySpaceCertificate: Availability & { readonly limits: KeySpaceCertificateLimits | null };
    readonly keySpaceToy: Availability & { readonly limits: KeySpaceToyLimits | null };
  };
  /** Benchmark arm ids the server offers, when it lists them; null means "not listed" (the UI uses its own closed set). */
  readonly arms: readonly string[] | null;
}

const NOT_OFFERED = "Not offered by the capabilities route.";

/** The two encrypted-export profiles (lib/riemann/crypto/recipients.ts owns them; restated here for the browser). */
export const CLASSICAL_ENVELOPE_PROFILE_ID = "age-x25519/v1" as const;
export const PQ_ENVELOPE_PROFILE_ID = "age-mlkem768x25519/v1" as const;
export type EnvelopeProfileChoice = typeof CLASSICAL_ENVELOPE_PROFILE_ID | typeof PQ_ENVELOPE_PROFILE_ID;
export function isEnvelopeProfileChoice(value: unknown): value is EnvelopeProfileChoice {
  return value === CLASSICAL_ENVELOPE_PROFILE_ID || value === PQ_ENVELOPE_PROFILE_ID;
}

/** The server's bounds for a ζ domain grid (capabilities.computations.zetaDomain.limits). */
export interface DomainLimits { readonly sigma: readonly [number, number]; readonly tAbsMax: number; readonly minSide: number; readonly maxSide: number; readonly maxCells: number }
/** The server's bounds for a Hardy Z(t) scan. */
export interface HardyLimits { readonly t: readonly [number, number]; readonly minSamples: number; readonly maxSamples: number }
/** The server's bounds for a prime-counting sweep (xMax as decimal Count strings). */
export interface PrimeCountingLimits { readonly minXMax: string; readonly maxXMax: string; readonly minSamples: number; readonly maxSamples: number }

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const pairOf = (value: unknown): [number, number] | null => (Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1]) && value[0] < value[1] ? [value[0], value[1]] : null);
const recordOf = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" ? (value as Record<string, unknown>) : null);

function domainLimits(entry: unknown): DomainLimits | null {
  const l = recordOf(recordOf(entry)?.limits);
  const sigma = pairOf(l?.sigma);
  if (!l || !sigma || !finite(l.tAbsMax) || !Number.isSafeInteger(l.minSide) || !Number.isSafeInteger(l.maxSide) || !Number.isSafeInteger(l.maxCells)) return null;
  return { sigma, tAbsMax: l.tAbsMax, minSide: l.minSide as number, maxSide: l.maxSide as number, maxCells: l.maxCells as number };
}
function hardyLimits(entry: unknown): HardyLimits | null {
  const l = recordOf(recordOf(entry)?.limits);
  const t = pairOf(l?.t);
  if (!l || !t || !Number.isSafeInteger(l.minSamples) || !Number.isSafeInteger(l.maxSamples)) return null;
  return { t, minSamples: l.minSamples as number, maxSamples: l.maxSamples as number };
}
function primeLimits(entry: unknown): PrimeCountingLimits | null {
  const l = recordOf(recordOf(entry)?.limits);
  if (!l || !isCount(l.minXMax) || !isCount(l.maxXMax) || !Number.isSafeInteger(l.minSamples) || !Number.isSafeInteger(l.maxSamples)) return null;
  return { minXMax: l.minXMax, maxXMax: l.maxXMax, minSamples: l.minSamples as number, maxSamples: l.maxSamples as number };
}

export interface KeySpaceCertificateLimits { readonly sets: number }
export interface KeySpaceToyLimits { readonly maxKeys: number; readonly primes: readonly number[] }

function keyCertLimits(entry: unknown): KeySpaceCertificateLimits | null {
  const l = recordOf(recordOf(entry)?.limits);
  return l && Number.isSafeInteger(l.sets) ? { sets: l.sets as number } : null;
}

function keyToyLimits(entry: unknown): KeySpaceToyLimits | null {
  const l = recordOf(recordOf(entry)?.limits);
  if (!l || !Number.isSafeInteger(l.maxKeys) || !Array.isArray(l.primes)) return null;
  return { maxKeys: l.maxKeys as number, primes: l.primes.filter((p): p is number => Number.isSafeInteger(p)) };
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object" && typeof (value as { message?: unknown }).message === "string") return (value as { message: string }).message;
  return null;
}

function availability(entry: unknown, fallback = NOT_OFFERED): Availability {
  if (!entry || typeof entry !== "object") return { available: false, reason: fallback };
  const record = entry as Record<string, unknown>;
  const available = record.available === true;
  const reason = text(record.reason) ?? text(record.unavailableReason) ?? (available ? null : fallback);
  return { available, reason: available ? text(record.reason) : reason };
}

function entries(value: unknown, key: string): Array<[string, unknown]> {
  if (Array.isArray(value)) return value.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>)[key] === "string").map((item) => [(item as Record<string, string>)[key], item]);
  if (value && typeof value === "object") return Object.entries(value as Record<string, unknown>);
  return [];
}

function emptyCapabilities(connection: ConnectionState, connectionReason: string | null): CapabilitiesView {
  const reason = connection === "loading" ? "Reading capabilities." : connectionReason ?? NOT_OFFERED;
  const none: Availability = { available: false, reason };
  return {
    connection, connectionReason, enabled: null, enabledReason: null,
    host: { id: null, label: null, qualified: null, reason: null },
    operations: {},
    codecs: { "raw/v1": { ...none, levels: [] }, "zstd/v1": { ...none, levels: [] } },
    envelope: none,
    postQuantumEnvelope: none,
    maxUploadBytes: null,
    laneNote: null,
    fixtures: none,
    lanes: {},
    computations: {
      zetaZeros: none, zetaDomain: { ...none, limits: null }, hardyZ: { ...none, limits: null }, primeCounting: { ...none, limits: null },
      keySpaceCertificate: { ...none, limits: null }, keySpaceToy: { ...none, limits: null },
    },
    arms: null,
  };
}

export const LOADING_CAPABILITIES: CapabilitiesView = emptyCapabilities("loading", null);

/** A capabilities view for a route that could not be read: disconnected (network), refused (403) or unavailable. */
export function unreadCapabilities(connection: Exclude<ConnectionState, "ready" | "loading">, reason: string): CapabilitiesView {
  return emptyCapabilities(connection, reason);
}

/** Reads GET /api/riemann/capabilities, tolerating additional fields. Anything absent is unavailable with a reason. */
export function parseCapabilities(body: unknown): CapabilitiesView {
  if (!body || typeof body !== "object") return unreadCapabilities("unavailable", "The capabilities route returned no readable JSON.");
  const record = body as Record<string, unknown>;
  const operations: Record<string, Availability> = {};
  for (const [id, entry] of entries(record.operations, "operation")) operations[id] = availability(entry);
  const codecs = { ...emptyCapabilities("ready", null).codecs } as Record<ProductionCodecId, Availability & { levels: readonly ZstdLevel[] }>;
  for (const id of PRODUCTION_CODEC_IDS) codecs[id] = { available: false, reason: NOT_OFFERED, levels: [] };
  for (const [id, entry] of entries(record.codecs, "codecId")) {
    if (!(PRODUCTION_CODEC_IDS as readonly string[]).includes(id)) continue;
    const levelsRaw = (entry as Record<string, unknown>)?.levels;
    const levels = Array.isArray(levelsRaw) ? ZSTD_LEVELS.filter((level) => levelsRaw.includes(level)) : [];
    codecs[id as ProductionCodecId] = { ...availability(entry), levels: id === "zstd/v1" ? levels : [] };
  }
  const hostRaw = record.host && typeof record.host === "object" ? (record.host as Record<string, unknown>) : {};
  const limits = record.limits && typeof record.limits === "object" ? (record.limits as Record<string, unknown>) : {};
  const experiments = record.experiments && typeof record.experiments === "object" ? (record.experiments as Record<string, unknown>) : {};
  const computations = record.computations && typeof record.computations === "object" ? (record.computations as Record<string, unknown>) : {};
  return {
    connection: "ready",
    connectionReason: null,
    enabled: typeof record.enabled === "boolean" ? record.enabled : null,
    enabledReason: text(record.reason),
    host: {
      id: typeof hostRaw.id === "string" ? hostRaw.id : null,
      label: typeof hostRaw.label === "string" ? hostRaw.label : typeof record.host === "string" ? record.host : null,
      qualified: typeof hostRaw.qualified === "boolean" ? hostRaw.qualified : null,
      reason: text(hostRaw.reason),
    },
    operations,
    codecs,
    envelope: availability(record.envelope, "The capabilities route does not offer an encryption envelope."),
    postQuantumEnvelope: availability(
      entries(recordOf(record.envelope)?.profiles, "profileId").find(([id]) => id === PQ_ENVELOPE_PROFILE_ID)?.[1],
      "This server does not offer the post-quantum hybrid envelope profile.",
    ),
    maxUploadBytes: isCount(limits.maxUploadBytes) ? BigInt(limits.maxUploadBytes) : null,
    laneNote: record.lane && typeof record.lane === "object" ? text((record.lane as Record<string, unknown>).consequence) : null,
    fixtures: availability(record.fixtures, "The capabilities route does not offer fixture generation."),
    lanes: Object.fromEntries(entries(experiments.lanes, "hypothesisId").map(([id, entry]) => [id, parseLane(entry)])),
    computations: {
      zetaZeros: availability(computations.zetaZeros, "The capabilities route does not offer zeta-zero computation on this host."),
      zetaDomain: { ...availability(computations.zetaDomain, "The capabilities route does not offer the ζ domain computation on this host."), limits: domainLimits(computations.zetaDomain) },
      hardyZ: { ...availability(computations.hardyZ, "The capabilities route does not offer the Hardy Z(t) computation on this host."), limits: hardyLimits(computations.hardyZ) },
      primeCounting: { ...availability(computations.primeCounting, "The capabilities route does not offer the prime-counting computation on this host."), limits: primeLimits(computations.primeCounting) },
      keySpaceCertificate: { ...availability(computations.keySpaceCertificate, "The capabilities route does not offer the key-space certificate computation on this host."), limits: keyCertLimits(computations.keySpaceCertificate) },
      keySpaceToy: { ...availability(computations.keySpaceToy, "The capabilities route does not offer the toy key-space computation on this host."), limits: keyToyLimits(computations.keySpaceToy) },
    },
    arms: Array.isArray(experiments.arms) ? experiments.arms.filter((arm): arm is string => typeof arm === "string" && /^[a-z0-9_.:+@/-]{1,120}$/.test(arm)) : null,
  };
}

/**
 * Whether an experiment lane can be submitted, and how. A lane that names its kind is the server's own verdict on
 * that hypothesis; an older lane without a kind is a dataset-arms benchmark and also needs the benchmark operation.
 */
export function laneAvailability(capabilities: CapabilitiesView, hypothesisId: string): LaneView {
  const none = (reason: string | null): LaneView => ({ available: false, reason, kind: null, protocol: null });
  if (capabilities.connection !== "ready") return none(capabilities.connectionReason ?? "Reading capabilities.");
  if (capabilities.enabled === false) return none(capabilities.enabledReason ?? "Riemann Lab is disabled on this installation.");
  const lane = capabilities.lanes[hypothesisId];
  if (!lane) {
    const benchmark = operationAvailability(capabilities, "benchmark");
    return none(benchmark.available ? `No ${hypothesisId} experiment lane is offered by the capabilities route.` : benchmark.reason);
  }
  if (lane.kind === null && lane.available) {
    const benchmark = operationAvailability(capabilities, "benchmark");
    if (!benchmark.available) return { ...lane, available: false, reason: benchmark.reason };
  }
  return lane;
}

/** Whether an operation can be submitted, and if not, the stable reason to show beside its disabled control. */
export function operationAvailability(capabilities: CapabilitiesView, operation: string): Availability {
  if (capabilities.connection !== "ready") return { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." };
  if (capabilities.enabled === false) return { available: false, reason: capabilities.enabledReason ?? "Riemann Lab is disabled on this installation." };
  return capabilities.operations[operation] ?? { available: false, reason: `The ${operation} operation is ${NOT_OFFERED.toLowerCase().replace(/\.$/, "")}.` };
}

// ── Requests ────────────────────────────────────────────────────────────────────────────────────────────────────

/** A fresh Idempotency-Key: printable ASCII, 16–128 characters, no secret in it. */
export function newIdempotencyKey(random: () => string = () => globalThis.crypto.randomUUID()): string {
  return `riemann-ui-${random()}`;
}

export interface UploadRequest { readonly apiVersion: typeof RIEMANN_API_VERSION; readonly declaredBytes: string; readonly purpose: "input"; readonly label?: string }

/** The upload route's bound on an optional label, in UTF-8 bytes. */
export const UPLOAD_LABEL_MAX_BYTES = 255;

/**
 * A chosen file's name as an upload label the route accepts: its basename only (no directory, so no '/' or '\'),
 * control characters removed, trimmed, and cut to at most 255 UTF-8 bytes on a character boundary. Null when nothing
 * is left, so an unnamed file is uploaded without a label rather than with an invented one.
 */
export function uploadLabel(fileName: unknown): string | null {
  if (typeof fileName !== "string") return null;
  const base = fileName.split(/[/\\]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  if (!clean) return null;
  const encoder = new TextEncoder();
  let out = "";
  let bytes = 0;
  for (const character of clean) {
    const size = encoder.encode(character).length;
    if (bytes + size > UPLOAD_LABEL_MAX_BYTES) break;
    out += character;
    bytes += size;
  }
  return out.trim() || null;
}

export function buildUploadRequest(byteLength: number, label: string | null = null): UploadRequest {
  const base = { apiVersion: RIEMANN_API_VERSION, declaredBytes: toCount(byteLength, "declaredBytes"), purpose: "input" } as const;
  return label ? { ...base, label } : base;
}

export interface CodecChoice { readonly codecId: ProductionCodecId; readonly level: ZstdLevel | null }

/** The friendly presets (07 §2), each resolving to one exact immutable setting shown in the preview. */
export const CODEC_PRESETS: readonly (CodecChoice & { readonly id: string; readonly label: string; readonly blurb: string })[] = [
  { id: "store", label: "Store", codecId: "raw/v1", level: null, blurb: "raw/v1 — bytes framed and hashed, not compressed." },
  { id: "zstd-1", label: "Zstd fast", codecId: "zstd/v1", level: 1, blurb: "zstd/v1 level 1." },
  { id: "zstd-3", label: "Zstd balanced", codecId: "zstd/v1", level: 3, blurb: "zstd/v1 level 3 (the default)." },
  { id: "zstd-9", label: "Zstd high", codecId: "zstd/v1", level: 9, blurb: "zstd/v1 level 9." },
];

export interface PackRequest {
  readonly apiVersion: typeof RIEMANN_API_VERSION;
  readonly operation: "pack";
  readonly input: { readonly artifactId: string; readonly expectedSha256: string };
  readonly codec: { readonly codecId: ProductionCodecId; readonly level: ZstdLevel | null };
  /** Present only for an encrypted export: the explicit recipient record IDs, sorted; nothing is added by the server. */
  readonly envelope?: { readonly profileId: EnvelopeProfileChoice; readonly recipientIds: readonly string[] };
  /** Present only when the operator chose an admitted export profile (docs/riemann/11): its id and the admission it relies on. */
  readonly profile?: { readonly profileId: string; readonly admissionId: string };
  /** The recovery identity (nonsecret ID) that decrypts and verifies the envelope before publication. */
  readonly decryptionIdentityId?: string;
}

/** An encrypted export's explicit choice: the recovery identity and every selected recipient record. */
export interface EnvelopeChoice {
  readonly identityId: string;
  readonly recipientIds: readonly string[];
  /** The envelope profile; absent means age-x25519/v1 (the classical profile). */
  readonly profileId?: EnvelopeProfileChoice;
}

/** Exactly the body POST /api/riemann/runs receives for a pack: nothing the server resolves itself. */
export function buildPackRequest(artifact: Pick<ArtifactRef, "artifactId" | "sha256">, choice: CodecChoice, envelope: EnvelopeChoice | null = null, profile: { readonly profileId: string; readonly admissionId: string } | null = null): PackRequest {
  const base: PackRequest = {
    apiVersion: RIEMANN_API_VERSION,
    operation: "pack",
    input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 },
    codec: { codecId: choice.codecId, level: choice.codecId === "raw/v1" ? null : choice.level },
    ...(profile ? { profile: { profileId: profile.profileId, admissionId: profile.admissionId } } : {}),
  };
  if (!envelope) return base;
  return {
    ...base,
    envelope: { profileId: envelope.profileId ?? CLASSICAL_ENVELOPE_PROFILE_ID, recipientIds: [...new Set(envelope.recipientIds)].sort() },
    decryptionIdentityId: envelope.identityId,
  };
}

export interface RestoreRequest {
  readonly apiVersion: typeof RIEMANN_API_VERSION;
  readonly operation: "restore";
  readonly input: { readonly artifactId: string; readonly expectedSha256: string };
  /** Only for a .zre.age: the identity that opens it. */
  readonly decryptionIdentityId?: string;
}

/** Exactly the body POST /api/riemann/runs receives to restore a container into a NEW restored-file artifact. */
export function buildRestoreRequest(artifact: Pick<ArtifactRef, "artifactId" | "sha256">, identityId: string | null): RestoreRequest {
  return {
    apiVersion: RIEMANN_API_VERSION,
    operation: "restore",
    input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 },
    ...(identityId ? { decryptionIdentityId: identityId } : {}),
  };
}

export type RunRequest = PackRequest | RestoreRequest;

// ── Responses ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The route's own error words (`CODE: message`), or the HTTP status when the body has none. */
export function errorText(body: unknown, status: number): string {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (error && typeof error === "object") {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof message === "string") return typeof code === "string" ? `${code}: ${message}` : message;
  }
  return `The route answered HTTP ${status} without a Riemann error body.`;
}

export function parseArtifactRef(value: unknown): ArtifactRef | null {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const ref = record && "artifact" in record ? (record.artifact as Record<string, unknown> | null) : record;
  if (!ref || !isUuid(ref.artifactId) || !isSha256(ref.sha256) || !isCount(ref.byteLength)) return null;
  return {
    artifactId: ref.artifactId,
    sha256: ref.sha256,
    byteLength: ref.byteLength,
    kind: (typeof ref.kind === "string" ? ref.kind : "opaque-source") as ArtifactRef["kind"],
    owner: (typeof ref.owner === "string" ? ref.owner : "riemann") as ArtifactRef["owner"],
  };
}

export function parseUploadId(body: unknown): string | null {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const upload = record?.upload && typeof record.upload === "object" ? (record.upload as Record<string, unknown>) : record;
  const id = upload?.uploadId;
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
}

/** A RunView plus the optional additive fields a completed run may carry. */
export type RunRecord = RunView & {
  readonly evidence?: Partial<VerificationEvidence>;
  readonly measurements?: Partial<Measurements>;
  /** The run's codec (pack runs); null or absent when the route does not report one. */
  readonly codec?: { readonly codecId: string; readonly level: number | null } | null;
  /** The run's input artifact identity; null or absent when not reported. */
  readonly input?: { readonly artifactId: string; readonly sha256: string; readonly byteLength: string; readonly kind?: string } | null;
  readonly experimentRevisionId?: string | null;
  readonly datasetRevisionId?: string | null;
  readonly operation?: string;
  /** An encrypted export's frozen recipient selection; null or absent for everything else. */
  readonly envelope?: { readonly profileId: string; readonly recipientIds: readonly string[] } | null;
  readonly decryptionIdentityId?: string | null;
  /** The server's words for the current stage; null on a terminal run (it has no current stage). */
  readonly stageLabel?: string | null;
  /** What processedBytes/totalBytes count; absent on an older server (then read as bytes processed). */
  readonly progressUnit?: ProgressUnit | null;
  /** The frozen hypothesis an experiment run answers, when the route names it. */
  readonly hypothesisId?: string | null;
  /** The computation a computation run performs ("zeta-zeros"); null for every other run. */
  readonly computation?: string | null;
  /** A pack of a Forensics export: the receipt's lineage, read by lib/riemann/ui/forensic-wrapper.ts. */
  readonly forensicWrapper?: unknown;
  /** A restore of a wrapped Forensics export: its three separate results, read by lib/riemann/ui/forensic-wrapper.ts. */
  readonly forensicRestore?: unknown;
  /** The export profile (docs/riemann/11) a pack used or a restore decoded, with the admission it names; null otherwise. */
  readonly profile?: { readonly profileId: string; readonly admissionId: string; readonly mode: "encode" | "decode" } | null;
  /**
   * A completed encrypted export or restore of a .zre.age: the envelope profile its receipt records, which the server
   * took from the ciphertext's own header stanzas (never from the request). Absent otherwise.
   */
  readonly envelopeProfileId?: EnvelopeProfileChoice | null;
  /** The run's receipt has a schema this version does not read: named, with the supported ones (P15-T04). */
  readonly receiptUnsupported?: { readonly schema: string; readonly supportedSchemas: readonly string[] } | null;
};

function parseRunCodec(value: unknown): RunRecord["codec"] {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record || typeof record.codecId !== "string" || !/^[a-z0-9_.:+@/-]{1,80}$/.test(record.codecId)) return null;
  return { codecId: record.codecId, level: Number.isSafeInteger(record.level) ? (record.level as number) : null };
}

function parseRunInput(value: unknown): RunRecord["input"] {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record || !isUuid(record.artifactId) || !isSha256(record.sha256) || !isCount(record.byteLength)) return null;
  return { artifactId: record.artifactId, sha256: record.sha256, byteLength: record.byteLength, ...(typeof record.kind === "string" ? { kind: record.kind } : {}) };
}

function parseRunEnvelope(value: unknown): RunRecord["envelope"] {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record || typeof record.profileId !== "string" || !Array.isArray(record.recipientIds)) return null;
  return { profileId: record.profileId, recipientIds: record.recipientIds.filter(isUuid) };
}

function parseReceiptUnsupported(value: unknown): RunRecord["receiptUnsupported"] {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record || typeof record.schema !== "string") return null;
  const supported = Array.isArray(record.supportedSchemas) ? record.supportedSchemas.filter((s): s is string => typeof s === "string") : [];
  return { schema: record.schema.slice(0, 64), supportedSchemas: supported };
}

function parseRunProfile(value: unknown): RunRecord["profile"] {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record || typeof record.profileId !== "string" || !/^[a-z0-9.\/-]{1,64}$/.test(record.profileId) || !isUuid(record.admissionId) || (record.mode !== "encode" && record.mode !== "decode")) return null;
  return { profileId: record.profileId, admissionId: record.admissionId, mode: record.mode };
}

export function parseRunView(body: unknown): RunRecord | null {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const run = record && record.run && typeof record.run === "object" ? (record.run as Record<string, unknown>) : record;
  if (!run || !isUuid(run.runId) || !isRunState(run.state)) return null;
  return {
    ...(run as unknown as RunView),
    stopRequested: run.stopRequested === true,
    /* Left as sent: an absent or malformed count reads "Progress not reported", never as zero bytes processed. */
    processedBytes: run.processedBytes,
    totalBytes: isCount(run.totalBytes) ? run.totalBytes : null,
    output: parseArtifactRef(run.output),
    reason: run.reason && typeof run.reason === "object" ? (run.reason as RunView["reason"]) : null,
    codec: parseRunCodec(run.codec),
    input: parseRunInput(run.input),
    experimentRevisionId: isUuid(run.experimentRevisionId) ? run.experimentRevisionId : null,
    datasetRevisionId: isUuid(run.datasetRevisionId) ? run.datasetRevisionId : null,
    operation: typeof run.operation === "string" ? run.operation : undefined,
    envelope: parseRunEnvelope(run.envelope),
    decryptionIdentityId: isUuid(run.decryptionIdentityId) ? run.decryptionIdentityId : null,
    stageLabel: typeof run.stageLabel === "string" && run.stageLabel.trim() ? run.stageLabel : null,
    progressUnit: isProgressUnit(run.progressUnit) ? run.progressUnit : null,
    // A frozen hypothesis (H-) or an operator's own custom one (U-, lib/riemann/custom-research.ts USER_HYPOTHESIS_ID).
    hypothesisId: typeof run.hypothesisId === "string" && (/^H-[A-Z0-9-]{1,40}$/.test(run.hypothesisId) || /^U-[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(run.hypothesisId)) ? run.hypothesisId : null,
    computation: typeof run.computation === "string" && /^[a-z0-9-]{1,40}$/.test(run.computation) ? run.computation : null,
    profile: parseRunProfile(run.profile),
    receiptUnsupported: parseReceiptUnsupported(run.receiptUnsupported),
    // Only a known profile id is shown; anything else the server sent reads as not reported.
    ...(run.envelopeProfileId !== undefined ? { envelopeProfileId: isEnvelopeProfileChoice(run.envelopeProfileId) ? run.envelopeProfileId : null } : {}),
  } as RunRecord;
}

export function parseRunList(body: unknown): RunRecord[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  return Array.isArray(items) ? items.map(parseRunView).filter((run): run is RunRecord => run !== null) : [];
}

export interface RunEvent {
  readonly sequence: number;
  readonly kind: string;
  readonly stage: string | null;
  readonly at: string | null;
  readonly message: string | null;
}

export interface EventPage { readonly events: RunEvent[]; readonly nextSequence: number | null; readonly terminal: boolean }

export function parseEventPage(body: unknown): EventPage {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const events = (Array.isArray(record.events) ? record.events : [])
    .filter((event): event is Record<string, unknown> => Boolean(event) && typeof event === "object" && Number.isSafeInteger((event as { sequence?: unknown }).sequence) && typeof (event as { kind?: unknown }).kind === "string")
    .map((event) => ({
      sequence: event.sequence as number,
      kind: event.kind as string,
      stage: typeof event.stage === "string" ? event.stage : null,
      at: typeof event.at === "string" ? event.at : null,
      message: typeof event.message === "string" ? event.message : null,
    }));
  return { events, nextSequence: Number.isSafeInteger(record.nextSequence) ? (record.nextSequence as number) : null, terminal: record.terminal === true };
}

/** Appends a page to what is held, by sequence: a repeated poll never duplicates an event. */
export function mergeEvents(held: readonly RunEvent[], page: readonly RunEvent[]): RunEvent[] {
  const seen = new Set(held.map((event) => event.sequence));
  return [...held, ...page.filter((event) => !seen.has(event.sequence))].sort((a, b) => a.sequence - b.sequence);
}

// ── Run summaries ───────────────────────────────────────────────────────────────────────────────────────────────

/** "zstd/v1 L3" or "raw/v1 store"; null when the run reports no codec. */
export function codecLabel(codec: RunRecord["codec"] | undefined): string | null {
  if (!codec) return null;
  if (codec.codecId === "raw/v1") return "raw/v1 store";
  return codec.level === null ? codec.codecId : `${codec.codecId} L${codec.level}`;
}

/** The protection, named as the security doc asks (04 §6): "Encrypted for 2 recipients · age v1". */
/** The envelope profile in words, with its exact id. */
export function envelopeProfileLabel(profileId: string | null | undefined): string {
  if (profileId === PQ_ENVELOPE_PROFILE_ID) return `Post-quantum hybrid, ML-KEM-768 + X25519 (${PQ_ENVELOPE_PROFILE_ID})`;
  if (profileId === CLASSICAL_ENVELOPE_PROFILE_ID) return `Classical X25519 (${CLASSICAL_ENVELOPE_PROFILE_ID})`;
  return "Not reported";
}

export function protectionLabel(recipients: number | null): string {
  if (recipients === null) return "Encrypted · age v1";
  return `Encrypted for ${recipients} recipient${recipients === 1 ? "" : "s"} · age v1`;
}

/** What kind of work a run is: the route's own operation, else a benchmark when it names an experiment revision. */
export function runOperation(run: RunRecord): string | null {
  if (run.operation) return run.operation;
  if (run.experimentRevisionId) return "benchmark";
  if (run.codec) return "pack";
  return null;
}

/** A zeta-zero computation for the atlas's computed layer (the route names it in `computation`). */
export function isComputationRun(run: RunRecord): boolean {
  return Boolean(run.computation) || run.progressUnit === "zeros" || runOperation(run) === "computation";
}

/** An experiment run of any lane (a dataset-arms benchmark or a frozen-protocol run): its result is a report. */
export function isExperimentRun(run: RunRecord): boolean {
  if (isComputationRun(run)) return false;
  const operation = runOperation(run);
  return operation === "benchmark" || operation === "experiment" || Boolean(run.experimentRevisionId);
}

const OPERATION_TITLE: Readonly<Record<string, string>> = { pack: "Pack", verify: "Verify", restore: "Restore", benchmark: "Benchmark", "proof-check": "Proof check" };

/** What a computation run computes, in words (the route names the kind in `computation`). */
export const COMPUTATION_TITLE: Readonly<Record<string, string>> = {
  "zeta-zeros": "Computation · zeta zeros on the critical line",
  "zeta-domain": "Computation · ζ(σ + it) on a grid",
  "hardy-z": "Computation · Hardy Z(t) on the critical line",
  "prime-counting": "Computation · π(x), ψ(x) and the Schoenfeld band",
  "lean-export-check": "Computation · Lean export check",
  "key-space-certificate": "Computation · key-space injectivity certificate (H-ZK-4)",
  "key-space-toy": "Computation · toy key space on its class group (H-ZK-4)",
};

/** A custom research run: its hypothesis is the operator's own U- id (never a frozen protocol's). */
export function isUserHypothesisRun(run: Pick<RunRecord, "hypothesisId">): boolean {
  return typeof run.hypothesisId === "string" && run.hypothesisId.startsWith("U-");
}

/**
 * The heading of an experiment run's monitor: a frozen protocol's id, an operator's own U- hypothesis (its frozen
 * title when the caller has it, else its id), or a matched-arms benchmark.
 */
export function experimentRunTitle(run: Pick<RunRecord, "hypothesisId"> | null, userTitle: string | null = null): string {
  if (run && isUserHypothesisRun(run)) return `${userTitle ? `${userTitle} · ` : ""}${run.hypothesisId} run (user-defined)`;
  return run?.hypothesisId && run.hypothesisId !== "H-CMP-1" ? `${run.hypothesisId} run` : "Benchmark run";
}

export interface RunSummary {
  readonly runId: string;
  /** What ran, in words: "Pack · zstd/v1 L3". Never a bare identifier. */
  readonly title: string;
  /** Input → output bytes when known, else what is known of the input or progress. */
  readonly detail: string;
  readonly when: string;
  readonly state: RunDisplay;
  readonly operation: string | null;
}

/** One recorded run as a reader sees it: operation, codec, bytes in → out, state and time; the UUID is secondary. */
export function summarizeRun(run: RunRecord): RunSummary {
  const operation = runOperation(run);
  const codec = codecLabel(run.codec);
  const encrypted = Boolean(run.envelope) || run.output?.kind === "zre-age";
  const experiment = isExperimentRun(run);
  const title = experiment
    ? isUserHypothesisRun(run) ? `Custom experiment · ${run.hypothesisId} (user-defined)`
      : run.hypothesisId && run.hypothesisId !== "H-CMP-1" ? `Experiment · ${run.hypothesisId} (frozen protocol)` : "Benchmark · matched arms on a frozen dataset revision"
    : isComputationRun(run) ? COMPUTATION_TITLE[run.computation ?? "zeta-zeros"] ?? `Computation · ${run.computation}`
    : operation === "restore"
      ? `Restore · ${run.input?.kind === "zre-age" ? ".zre.age (encrypted)" : run.input?.kind === "zre" ? ".zre" : "container"}`
      : `${operation ? OPERATION_TITLE[operation] ?? operation : "Run"} · ${codec ?? "codec not reported"}${encrypted ? ` · ${protectionLabel(run.envelope?.recipientIds.length ?? null)}` : ""}`;
  const input = run.input?.byteLength ?? run.measurements?.inputBytes ?? null;
  const output = run.output?.byteLength ?? null;
  let detail: string;
  if (experiment) detail = run.state === "completed" ? "Report recorded; open it in Compare" : formatProgress(run);
  else if (isComputationRun(run)) detail = run.state === "completed" ? (run.computation === "lean-export-check" ? "Verified report recorded; shown in Evidence" : run.computation && run.computation !== "zeta-zeros" ? "Layer recorded; drawn on the Atlas" : "Zeros recorded; shown on the Atlas") : formatProgress(run);
  else if (isCount(input) && isCount(output)) detail = `${formatBytesShort(input)} in → ${formatBytesShort(output)} out · ${formatByteDelta(input, output)}`;
  else if (isCount(input)) detail = `${formatBytesShort(input)} in · ${run.state === "completed" ? "output not reported" : "no output yet"}`;
  else detail = run.state === "completed" ? "Input size not reported" : formatProgress(run);
  // A newer installation's receipt is named, never read as this version's (its evidence is not shown as if it were).
  if (run.receiptUnsupported) detail = `${detail} · receipt schema ${run.receiptUnsupported.schema} is not read by this version (it reads ${run.receiptUnsupported.supportedSchemas.join(", ") || "riemann-receipt/v1"})`;
  return { runId: run.runId, title, detail, when: formatWhen(run.updatedAt ?? run.createdAt), state: describeRun(run), operation };
}

// ── Compare ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CompareRow {
  readonly runId: string;
  /** The codec in words ("zstd/v1 L3"), never a spec hash. */
  readonly method: string;
  /** A short plot label: "zstd/v1 L3 · 8.58 MiB in". */
  readonly shortLabel: string;
  readonly originalBytes: string;
  /** Complete delivered bytes: the finalized .zre artifact. */
  readonly payloadBytes: string;
  /** Exact signed change, "+34,956 bytes (+0.0023%)". */
  readonly delta: string;
  /** Descriptive words, "0.0023% larger". */
  readonly reduction: string;
  readonly encode: string;
  readonly decode: string;
  readonly recovery: string;
  readonly specSha256: string | null;
  readonly inputSha256: string | null;
  readonly when: string;
  /** Exact plotted values: delivered bytes and encode nanoseconds, both measured, else null (no point is drawn). */
  readonly point: { readonly bytes: string; readonly encodeNanoseconds: string } | null;
}

/** Completed pack runs as exact rows. Values come only from the run's own fields; nothing is extrapolated. */
export function compareRows(runs: readonly RunRecord[]): CompareRow[] {
  return runs
    .filter((run) => run.state === "completed" && (runOperation(run) === null || runOperation(run) === "pack") && run.output !== null)
    .map((run) => {
      const original = run.input?.byteLength ?? run.measurements?.inputBytes ?? null;
      const payload = run.output?.byteLength ?? run.measurements?.innerBytes ?? null;
      const encode = run.measurements?.encodeNanoseconds ?? null;
      const method = codecLabel(run.codec) ?? "Codec not reported";
      return {
        runId: run.runId,
        method,
        shortLabel: `${method} · ${isCount(original) ? `${formatBytesShort(original)} in` : "input not reported"}`,
        originalBytes: formatBytes(original),
        payloadBytes: formatBytes(payload),
        delta: formatByteDelta(original, payload),
        reduction: formatReduction(original, payload),
        encode: formatDuration(encode),
        decode: formatDuration(run.measurements?.decodeNanoseconds),
        recovery: evidenceLabel(run.evidence?.bitExactRoundTrip).label,
        specSha256: isSha256(run.specSha256) ? run.specSha256 : null,
        inputSha256: run.input?.sha256 ?? null,
        when: formatWhen(run.updatedAt ?? run.createdAt),
        point: isCount(payload) && isCount(encode) ? { bytes: payload, encodeNanoseconds: encode } : null,
      };
    });
}
