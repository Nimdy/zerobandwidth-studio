/**
 * THE EXPORT WORKFLOW'S READINGS: Source → Compression → Encryption → Verification → Artifact as five stages with their
 * state, the sizes a benchmark already MEASURED for this exact file (never an estimate), and the research profiles with
 * the state the server reads from immutable records (GET /api/riemann/profiles: eligibility from a verified H-CMP-2
 * qualification, the operator's current admission, and whether the chosen source is an eligible PCM WAV). A profile is
 * selectable only when the server says admitted AND this source is eligible; the default stays zstd. Pure and
 * browser-safe; nothing here fetches.
 *
 * A size hint exists only when a completed benchmark report holds a complete arm's per-file record for this artifact
 * (its fileId ends with the artifact ID and its input bytes equal the artifact's length); otherwise there is none. It is
 * the benchmark's complete .zre bytes for that codec and level, labelled with the run it came from — what a pack of the
 * same bytes produced there, not a promise about this export.
 */

import { reportObject } from "@/lib/riemann/ui/report-charts";
import { H_CMP_2_RULE } from "@/lib/riemann/benchmarks/h-cmp-2";
import { adaptivePcmEvidenceSentence } from "@/lib/riemann/profiles/adaptive-pcm-evidence";

export interface MeasuredSize {
  readonly armId: string;
  readonly outputBytes: number;
  readonly framingBytes: number | null;
  readonly encodeMedianNs: number | null;
  readonly decodeMedianNs: number | null;
  readonly runId: string;
  readonly hypothesisId: string | null;
  readonly repetitions: number | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);

/**
 * Every complete arm's measured size of this artifact across the given reports, newest report first (the first
 * measurement of an arm wins). Keyed by arm id.
 */
export function measuredSizes(artifact: { readonly artifactId: string; readonly byteLength: string }, reports: readonly { readonly runId: string; readonly hypothesisId: string | null; readonly body: unknown }[]): Map<string, MeasuredSize> {
  const out = new Map<string, MeasuredSize>();
  for (const { runId, hypothesisId, body } of reports) {
    const report = reportObject(body);
    if (!report || report.schema !== "riemann-bench-report/v1") continue;
    const plan = obj(report.plan);
    const arms = Array.isArray(obj(report.derived)?.arms) ? (obj(report.derived)!.arms as unknown[]) : [];
    for (const raw of arms) {
      const arm = obj(raw);
      if (!arm || arm.complete !== true || typeof arm.armId !== "string" || out.has(arm.armId)) continue;
      const files = Array.isArray(arm.perFile) ? arm.perFile : [];
      const file = files.map(obj).find((f) => f && typeof f.fileId === "string" && (f.fileId as string).endsWith(artifact.artifactId) && String(f.inputBytes) === artifact.byteLength);
      const bytes = num(file?.outputBytes);
      if (!file || bytes === null) continue;
      out.set(arm.armId, {
        armId: arm.armId, outputBytes: bytes, framingBytes: num(file.framingBytes), encodeMedianNs: num(file.encodeNsMedian), decodeMedianNs: num(file.decodeNsMedian),
        runId, hypothesisId, repetitions: num(plan?.repetitions),
      });
    }
  }
  return out;
}

/** The arm a production codec choice corresponds to in a benchmark: raw/v1, zstd/v1@level. */
export function armForCodec(codecId: string, level: number | null): string {
  return codecId === "raw/v1" ? "raw/v1" : `zstd/v1@${level ?? 3}`;
}

export interface ResearchProfile {
  readonly id: string;
  readonly label: string;
  readonly armId: string;
  readonly hypothesisId: string;
  /** Its state and what choosing it means, in words; always set. */
  readonly reason: string;
  readonly qualified: boolean;
  /** False while the server's profile state has not been read: `qualified` then claims nothing either way. */
  readonly stateKnown: boolean;
  /** True only when the server reports a current admission AND this source is eligible AND nothing excludes it. */
  readonly selectable: boolean;
  /** The latest measured evidence for this profile, labelled as such (display only; the admission's caveats stay frozen). */
  readonly currentEvidence: string;
  /** The current admission the pack request names; null when not admitted. */
  readonly admissionId: string | null;
  /** The server-side profile id a pack request names (adaptive-pcm/v1). */
  readonly profileId: string;
}

/** The server's profile status (GET /api/riemann/profiles), as far as the Exports view reads it. */
export interface ProfileStatusView {
  readonly profileId: string;
  readonly state: "not_eligible" | "eligible_not_admitted" | "admitted" | "retired";
  readonly eligibility: { readonly eligible: boolean; readonly evidenceRunId: string | null; readonly reason: string };
  readonly admission: { readonly decisionId: string; readonly operator: string; readonly createdAt: string; readonly maxInputBytes: string } | null;
  readonly source: { readonly artifactId: string; readonly eligible: boolean; readonly reason: string | null; readonly detail: string | null } | null;
}

const STATES = new Set(["not_eligible", "eligible_not_admitted", "admitted", "retired"]);

export function parseProfileStatus(body: unknown): ProfileStatusView | null {
  const items = Array.isArray(obj(body)?.items) ? (obj(body)!.items as unknown[]) : [];
  const p = items.map(obj).find((x) => x && x.profileId === "adaptive-pcm/v1");
  if (!p || typeof p.state !== "string" || !STATES.has(p.state)) return null;
  const e = obj(p.eligibility);
  const a = obj(p.admission);
  const s = obj(p.source);
  return {
    profileId: "adaptive-pcm/v1", state: p.state as ProfileStatusView["state"],
    eligibility: { eligible: e?.eligible === true, evidenceRunId: typeof e?.evidenceRunId === "string" ? e.evidenceRunId : null, reason: typeof e?.reason === "string" ? e.reason : "unknown" },
    admission: a && typeof a.decisionId === "string" ? {
      decisionId: a.decisionId, operator: typeof a.operator === "string" ? a.operator : "", createdAt: typeof a.createdAt === "string" ? a.createdAt : "",
      maxInputBytes: typeof obj(a.scope)?.maxInputBytes === "string" ? (obj(a.scope)!.maxInputBytes as string) : "0",
    } : null,
    source: s && typeof s.artifactId === "string" ? { artifactId: s.artifactId, eligible: s.eligible === true, reason: typeof s.reason === "string" ? s.reason : null, detail: typeof s.detail === "string" ? s.detail : null } : null,
  };
}

const ADMIT_HOW = "an operator admits it on the serving host (node scripts/riemann/profile-decision.mjs admit …)";

/**
 * The research profiles with their state. Without the server's status (an older server, or not read yet) the profile is
 * shown from the results index only and is never selectable. With it, the admission and this source decide; the
 * default stays zstd either way, and an encrypted export cannot use the profile in this release.
 */
export function researchProfiles(hcmp2Supported: boolean | null, status: ProfileStatusView | null = null, options: { readonly encrypting?: boolean; readonly sourceArtifactId?: string | null } = {}): ResearchProfile[] {
  const base = { id: "adaptive.v1/pcm", label: "adaptive.v1/pcm", armId: H_CMP_2_RULE.candidateArm, hypothesisId: "H-CMP-2", profileId: "adaptive-pcm/v1", currentEvidence: adaptivePcmEvidenceSentence() };
  if (!status && hcmp2Supported === null) {
    // Deploy 254 live: inferring eligibility from the first page of results called a supported, admitted profile "not
    // eligible" once 50 newer runs existed. Until the server's state is read, claim nothing.
    const reason = options.sourceArtifactId
      ? "Reading this profile's state from the server; until it is read the export stays raw / zstd."
      : "Choose an input to read this profile's state and that input's eligibility from the server; the default stays raw / zstd.";
    return [{ ...base, qualified: false, stateKnown: false, selectable: false, admissionId: null, reason }];
  }
  if (!status) {
    return [{
      ...base, qualified: hcmp2Supported === true, stateKnown: true, selectable: false, admissionId: null,
      reason: hcmp2Supported
        ? `Eligible, not admitted — ${ADMIT_HOW}; until then the export stays raw / zstd.`
        : "Not eligible: H-CMP-2 has no supported qualification on this installation, so the export stays raw / zstd.",
    }];
  }
  const qualified = status.eligibility.eligible;
  if (status.state !== "admitted" || !status.admission) {
    const reason = status.state === "retired"
      ? "Eligible, admission retired — new exports stay raw / zstd; artifacts made under it still restore."
      : status.state === "eligible_not_admitted"
        ? `Eligible, not admitted — ${ADMIT_HOW}; until then the export stays raw / zstd.`
        : `Not eligible: no H-CMP-2 qualification on this installation verifies with a supported verdict (${status.eligibility.reason}), so the export stays raw / zstd.`;
    return [{ ...base, qualified, stateKnown: true, selectable: false, admissionId: null, reason }];
  }
  const a = status.admission;
  const admitted = `Admitted by ${a.operator || "the operator"} (admission ${a.decisionId.slice(0, 8)}) for PCM WAV sources up to ${Number(a.maxInputBytes).toLocaleString("en-US")} bytes`;
  const source = status.source && status.source.artifactId === options.sourceArtifactId ? status.source : null;
  let reason: string;
  let selectable = false;
  if (!options.sourceArtifactId || !source) reason = `${admitted}. Choose a source to check whether it is eligible.`;
  else if (!source.eligible) reason = `${admitted}, but this source is not eligible: ${source.detail ?? source.reason ?? "not an in-profile PCM WAV"}`;
  else if (options.encrypting) reason = `${admitted}. Exported unencrypted in this release — turn encryption off to choose it.`;
  else {
    selectable = true;
    reason = `${admitted}. Opt-in and not a general codec; the default stays zstd L3.`;
  }
  return [{ ...base, qualified, stateKnown: true, selectable, admissionId: a.decisionId, reason }];
}

export type StageState = "done" | "active" | "waiting" | "skipped" | "failed";
export interface ExportStage { readonly id: "source" | "compression" | "encryption" | "verification" | "artifact"; readonly label: string; readonly sub: string; readonly state: StageState }

/**
 * The five stages of one export as they stand: the chosen source and codec, the envelope (or none), and what the
 * watched pack run has verified and published. A failed or refused run marks verification failed and the artifact
 * absent; nothing reads done before the run records it.
 */
export function exportStages(input: {
  sourceTitle: string | null;
  codecLabel: string;
  encrypted: boolean;
  envelopeAvailable: boolean;
  run: { readonly state: string; readonly evidence?: Record<string, unknown> | null; readonly output?: { readonly kind: string } | null } | null;
}): ExportStage[] {
  const { sourceTitle, codecLabel, encrypted, envelopeAvailable, run } = input;
  const failed = run !== null && (run.state === "failed" || run.state === "refused" || run.state === "cancelled");
  const done = run !== null && run.state === "completed";
  const verified = done && run!.evidence?.integrity === "passed" && run!.evidence?.bitExactRoundTrip === "passed";
  return [
    { id: "source", label: "Source", sub: sourceTitle ?? "none chosen", state: sourceTitle ? "done" : "waiting" },
    { id: "compression", label: "Compression", sub: codecLabel, state: sourceTitle ? "done" : "waiting" },
    { id: "encryption", label: "Encryption", sub: encrypted ? "age X25519 envelope" : envelopeAvailable ? "none · integrity only" : "unavailable on this host", state: encrypted ? "done" : "skipped" },
    { id: "verification", label: "Verification", sub: failed ? `run ${run!.state}` : verified ? "integrity · bit-exact round trip" : run ? "runs before anything is offered" : "runs before anything is offered", state: failed ? "failed" : verified ? "done" : run ? "active" : "waiting" },
    { id: "artifact", label: "Artifact", sub: done && run!.output ? (run!.output.kind === "zre-age" ? ".zre.age published" : run!.output.kind === "restored-file" ? "restored file" : ".zre published") : failed ? "nothing published" : ".zre · self-describing", state: done && run!.output ? "done" : failed ? "failed" : "waiting" },
  ];
}

/** Original → delivered as a ratio and a saving, exact to 3 places; null without both sizes. */
export function deliveredRatio(original: number | null, delivered: number | null): { readonly ratio: string; readonly saved: string } | null {
  if (original === null || delivered === null || original <= 0) return null;
  const ratio = delivered / original;
  return { ratio: ratio.toFixed(3), saved: `${((1 - ratio) * 100).toFixed(1)} % ${ratio <= 1 ? "saved" : "larger"}`.replace("-", "") };
}

/**
 * What a completed pack PRODUCED: the output container, named by the run's profile — a v1 `.zre`, or an adaptive-pcm/v1
 * `.zrap` (a v1 reader refuses it by magic, so it is never called a .zre; the download route names it the same way,
 * lib/riemann/artifact-server.ts). The source facts are the run's INPUT, never the output's.
 */
export interface PackOutputFacts {
  readonly extension: "zre" | "zrap";
  readonly containerLabel: string;
  readonly downloadLabel: string;
  readonly rows: readonly { readonly label: string; readonly value: string; readonly mono?: boolean }[];
}

/** The profile whose container is a .zrap (lib/riemann/profiles/adaptive-pcm.ts ADAPTIVE_PCM_PROFILE, fileExtension). */
const ZRAP_PROFILE_ID = "adaptive-pcm/v1";

export function packOutputFacts(run: {
  readonly output: { readonly artifactId: string; readonly sha256: string; readonly byteLength: string } | null;
  readonly input?: { readonly sha256: string; readonly byteLength: string } | null;
  readonly profile?: { readonly profileId: string } | null;
  readonly measurements?: { readonly inputBytes?: string | null } | null;
}, format: { readonly bytes: (value: string | null | undefined) => string; readonly delta: (from: string | null | undefined, to: string | null | undefined) => string }): PackOutputFacts | null {
  const output = run.output;
  if (!output) return null;
  const profiled = run.profile?.profileId === ZRAP_PROFILE_ID;
  const extension = profiled ? "zrap" : "zre";
  const containerLabel = profiled ? "adaptive-pcm/v1 profile container (.zrap)" : "ZRE 1.0 container (.zre)";
  const original = run.input?.byteLength ?? run.measurements?.inputBytes ?? null;
  return {
    extension, containerLabel,
    downloadLabel: profiled ? "Download .zrap (adaptive-pcm/v1)" : "Download .zre",
    rows: [
      { label: "Output artifact ID", value: output.artifactId, mono: true },
      { label: "Output", value: containerLabel },
      { label: `Container SHA-256 (.${extension})`, value: output.sha256, mono: true },
      { label: "Source SHA-256", value: run.input?.sha256 ?? "Not reported", mono: Boolean(run.input?.sha256) },
      { label: "Original bytes", value: format.bytes(original) },
      { label: `Delivered bytes (.${extension})`, value: format.bytes(output.byteLength) },
      { label: "Size change", value: format.delta(original, output.byteLength) },
    ],
  };
}
