import type { ExactPrismWorkloadScopeV2 } from "@/lib/lab/prism-early-face-parity";
import type { CompletedEarlyFacePrismTarget } from "@/lib/lab/prism-early-face-parity-reader";
import type { ExactPrismConfiguration } from "@/lib/lab/prism-exact-configuration";
import A2V_VERDICT_2026_09_27 from "./prism-parity/a2v-2026-09-27.verdict.json" with { type: "json" };
import I2V_VERDICT_2026_09_27 from "./prism-parity/i2v-2026-09-27.verdict.json" with { type: "json" };
import A2V_VERDICT_2026_11_11 from "./prism-parity/a2v-2026-11-11.verdict.json" with { type: "json" };
import I2V_VERDICT_2026_11_11 from "./prism-parity/i2v-2026-11-11.verdict.json" with { type: "json" };
import { LAB_PRISM_ARMS, LAB_PRISM_GATES, type LabPrismGate } from "@/lib/comfy/ltx25-lab-prism-packages";

/**
 * BROWSER-SAFE HISTORICAL PARITY VERDICTS AND LABELS, AS DATA (Visualize v2 #1, 2026-09-27).
 *
 * The parity gate (scripts/lab-prism-parity.py, prism-parity/v3) runs on the
 * Spark and writes `prism-parity-verdict.json`. That file, byte for byte, is
 * historically committed for i2v/a2v under lib/lab/prism-parity/ and imported here; its SHA-256 and
 * size are recorded beside it and tests/lab-prism-parity-verdicts.test.mjs
 * re-hashes the committed bytes against them, so the product reads the
 * harness's own words, never a summary typed from them. A lane with no file
 * is PENDING, and pending says so: no lane is called observational without
 * its own PASS. New text-to-video verdicts stay in the private receipt ledger;
 * their server reader supplies exact configuration and decoded scope authority.
 *
 * WHAT A VERDICT CERTIFIES (the harness's `note`): the one prism package in
 * `certifies`, at the template revision and cockpit-taps hash in `gated`, for
 * the streams in `scope` only, and nothing else: no other lane, package,
 * revision, pack or stream. `labPrismCertification` applies exactly that to a
 * take: its package, the revision its receipt ran, the pack hash its tap
 * manifest names and whether the cockpit re-hashed its tensors. Anything that
 * differs is an UNVERIFIED OBSERVATION, never observational. The break-test
 * package is never observational at all. A PASS scoped "video" makes NO claim
 * about the audio tensors: on the i2v lane because LTX audio does not
 * reproduce run to run (MEASURED_REFERENCE §8ce, the verdict's own `audio`
 * sentence), and on the a2v lane because its clip carries the input song, so
 * no digest of it can see the taps (`clipAudioFromSampler`).
 *
 * AND ONLY FOR THE ARMS AND THE MEMORY POLICY THE GATE RAN (review of
 * 5edb2a10). A gate's arm take runs one arm (both v3 gates ran DEAF and
 * nothing else), so what it shows is that THAT arm's pass leaves the real one
 * untouched, under THAT memory policy. The record carries the arms its arm
 * take had switched on AND recorded (`exercisedArms`) and the policy its
 * takes ran under; a take under another policy is an unverified observation,
 * and each arm a gate never exercised is labelled "unverified observation
 * (arm not exercised by the parity gate)" whatever the take's revision.
 * PROBE, for one, changes transformer_options, exactly the path a leak into
 * the real pass would take. A take that ran such an arm keeps an
 * observational real pass only when its own decoded video planes
 * (measurements:lab-bench:v1) are the gate twin's, byte for byte, and then the
 * standing cites that digest as its evidence; otherwise nothing shows its real
 * pass is its twin's and all of it is unverified.
 *
 * One seed on one picture: a gate is a single cell (§8au). The record carries
 * the seeds it ran and every sentence built from it says so.
 */

export const LAB_PRISM_PARITY_SCHEMA = "prism-parity/v3" as const;
export type LabPrismLane = LabPrismGate["lane"];
export type LabPrismParityRole = "twin" | "tapControl" | "observe" | "arm" | "breaktest" | "repeat";
export const LAB_PRISM_PARITY_ROLES: readonly LabPrismParityRole[] = Object.freeze(["twin", "observe", "arm", "breaktest", "repeat"]);

/** A verdict file as the harness wrote it, where it came from, and the SHA-256 of its bytes. */
export interface LabPrismVerdictSource {
  /** Set only by the server reader after independent five-receipt verification. */
  readonly receiptEvidence?: { readonly eventId: string; readonly sequence: number };
  readonly lane: LabPrismLane;
  /** Repository path of the committed, byte-identical copy. */
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  /** Where the harness wrote it on the Spark. */
  readonly sparkPath: string;
  readonly json: unknown;
}

/** A lane whose gate has no verdict file in this build. */
export interface LabPrismPendingGate {
  readonly lane: LabPrismLane;
  readonly sparkDir: string;
  readonly startedAt: string | null;
  readonly note: string;
}

export const LAB_PRISM_VERDICT_SOURCES: readonly LabPrismVerdictSource[] = Object.freeze([
  Object.freeze({
    lane: "i2v" as const,
    path: "lib/lab/prism-parity/i2v-2026-09-27.verdict.json",
    sha256: "7f3fb8d115b9d73677c9692c67cce6f9581938843c9b6ea7db290cb11952a1f7",
    bytes: 10540,
    sparkPath: "~/prism-parity-i2v-v3-2026-09-27/prism-parity-verdict.json",
    json: I2V_VERDICT_2026_09_27,
  }),
  Object.freeze({
    lane: "a2v" as const,
    path: "lib/lab/prism-parity/a2v-2026-09-27.verdict.json",
    sha256: "2842180f2497e6b3f168e551e61da2a3df1b6e7aaf5f89d7640b60da097c67b7",
    bytes: 10382,
    sparkPath: "~/prism-parity-a2v-v3-2026-09-27/prism-parity-verdict.json",
    json: A2V_VERDICT_2026_09_27,
  }),
  /*
   * The same gate re-run on 2026-11-11 for cockpit-taps d51515ad (the ComfyUI v0.45.0 port, PR #110), through the
   * deployed Studio's guarded worker (deploy 23, main d2b041c), one synthetic picture and song, seed 424242/42,
   * 768x448, 3 s. Each verdict certifies its own taps pack: a take is read against the newest verdict for the pack
   * it ran (prism-parity-verdicts.ts labPrismCertification), so these never withdraw the 2026-09-27 verdicts'
   * certification of 3cb2c28a takes, and those never certify a d51515ad take.
   */
  Object.freeze({
    lane: "i2v" as const,
    path: "lib/lab/prism-parity/i2v-2026-11-11.verdict.json",
    sha256: "ee71217031f181bdc8bcf97efea46e6e7773b2b85b6e8e21a5dcacab1d2a928f",
    bytes: 11148,
    sparkPath: "private development evidence of deploy 23 (main d2b041c): prism-parity/i2v/prism-parity-verdict.json",
    json: I2V_VERDICT_2026_11_11,
  }),
  Object.freeze({
    lane: "a2v" as const,
    path: "lib/lab/prism-parity/a2v-2026-11-11.verdict.json",
    sha256: "ebbdde520f600371ddb487c44c995f0d27931f7d2b498ec448bab9a8c0e3c408",
    bytes: 10957,
    sparkPath: "private development evidence of deploy 23 (main d2b041c): prism-parity/a2v/prism-parity-verdict.json",
    json: A2V_VERDICT_2026_11_11,
  }),
]);

/** Lanes whose gate is running or queued with no verdict file yet; each is "pending", never observational. */
export const LAB_PRISM_PENDING_GATES: readonly LabPrismPendingGate[] = Object.freeze([]);

export interface LabPrismParityRun {
  readonly role: LabPrismParityRole;
  readonly runId: string;
  readonly packageId: string;
  /** `<package>@sha256:<template sha>` the take was admitted at. */
  readonly revision: string;
  /** SHA-256 of the decoded video planes, and of the decoded audio samples (null without a stream). */
  readonly videoDigest: string | null;
  readonly audioDigest: string | null;
  /** Stage 1 and stage 2 noise seeds, read by the harness from the Run's executed graph. */
  readonly seeds: readonly number[];
  readonly memoryPolicy: string | null;
  readonly arms: Readonly<Record<string, number>>;
  /** The cockpit-taps pack hash the take's manifest names; null for an untapped take. */
  readonly tapsPack: string | null;
  readonly tapsVerified: boolean | null;
  /** The arms the take's tap manifest recorded; null for an untapped take. */
  readonly tapsArms: readonly string[] | null;
}

export type LabPrismParityState = "pass" | "fail" | "inconclusive" | "error" | "pending" | "invalid";

export interface ExactPrismDecodedScope { readonly decoder: string; readonly frames: number; readonly pixelFormat: string }

export interface LabPrismParityRecord {
  readonly completedWorkloadScope?: ExactPrismWorkloadScopeV2 | null;
  readonly schema?: "prism-parity/v4";
  readonly exactDecodedScope?: ExactPrismDecodedScope | null;
  readonly exactConfiguration?: ExactPrismConfiguration | null;
  readonly receiptEvidence?: { readonly eventId: string; readonly sequence: number };
  readonly lane: LabPrismLane;
  readonly state: LabPrismParityState;
  /** The harness's word (PASS, FAIL, INCONCLUSIVE, ERROR), or null when pending. */
  readonly verdict: string | null;
  readonly scope: "video" | "video+audio" | null;
  /** The streams a PASS covers; empty for anything but a clean PASS. */
  readonly streams: readonly ("video" | "audio")[];
  /** The verdict's own `audio` sentence: why it does or does not make an audio claim. */
  readonly audioStatement: string | null;
  /** The harness's `checks.audioReproducible`: false when the twin's own Reproduce did not reproduce its audio. */
  readonly audioReproducible: boolean | null;
  readonly reason: string | null;
  readonly certifies: readonly string[];
  readonly gate: LabPrismGate | null;
  /** The template revision a PASS certifies (the observed take's), and the cockpit-taps hash it ran. */
  readonly certifiedRevision: string | null;
  readonly cockpitTapsSha256: string | null;
  readonly runs: readonly LabPrismParityRun[];
  /** The gate's own request: the seed, arm, geometry and the picture (and song) it ran on. */
  readonly request: {
    readonly seed: number | null;
    readonly arm: string | null;
    readonly geometry: readonly number[] | null;
    readonly imageSha256: string | null;
    readonly songSha256: string | null;
    readonly audioStartSeconds: number | null;
  } | null;
  readonly memoryPolicy: string | null;
  /**
   * The arms the gate's arm take had switched on (its prismArm* slot at 1) AND
   * recorded in its tap manifest: the only arms whose pass the gate shows to
   * leave the real one untouched. Empty for anything but a PASS's own arm take.
   */
  readonly exercisedArms: readonly string[];
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly verdictFile: { readonly path: string; readonly sha256: string; readonly bytes: number; readonly sparkPath: string } | null;
  readonly pending: { readonly sparkDir: string; readonly startedAt: string | null; readonly note: string } | null;
  /** Why a file could not be read as a verdict for its lane; a record with problems certifies nothing. */
  readonly problems: readonly string[];
}

const SHA256 = /^[a-f0-9]{64}$/;
const obj = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const digest = (value: unknown): string | null => (typeof value === "string" && SHA256.test(value) ? value : null);

function parseRun(role: LabPrismParityRole, value: unknown, problems: string[]): LabPrismParityRun | null {
  const run = obj(value);
  if (!run) {
    problems.push(`runs.${role} is missing`);
    return null;
  }
  const runId = str(run.runId);
  const packageId = str(run.packageId);
  const revision = str(run.expectedRevision);
  if (!runId || !packageId || !revision || !revision.startsWith(`${packageId}@sha256:`)) {
    problems.push(`runs.${role} names no Run, package and revision`);
    return null;
  }
  const taps = obj(run.taps);
  const arms = obj(run.arms) ?? {};
  return Object.freeze({
    role,
    runId,
    packageId,
    revision,
    videoDigest: digest(run.video),
    audioDigest: digest(run.audio),
    seeds: Object.freeze(Array.isArray(run.seeds) ? run.seeds.filter((seed): seed is number => Number.isSafeInteger(seed)) : []),
    memoryPolicy: str(run.memoryPolicy),
    arms: Object.freeze(Object.fromEntries(Object.entries(arms).filter((entry): entry is [string, number] => typeof entry[1] === "number"))),
    tapsPack: taps ? digest(taps.pack) : null,
    tapsVerified: taps ? taps.verified === true : null,
    tapsArms: taps && Array.isArray(taps.arms) ? Object.freeze(taps.arms.filter((arm): arm is string => typeof arm === "string")) : null,
  });
}

/** The arms a take had on (its prismArm* slot at 1) and recorded (its manifest's `arms`), in LAB_PRISM_ARMS order. */
function armsRunAndRecorded(run: LabPrismParityRun | undefined): string[] {
  if (!run) return [];
  return LAB_PRISM_ARMS.filter((arm) => run.arms[arm.slotId] === 1 && (run.tapsArms ?? []).includes(arm.arm)).map((arm) => arm.arm);
}

const VERDICT_STATES: Readonly<Record<string, LabPrismParityState>> = Object.freeze({ PASS: "pass", FAIL: "fail", INCONCLUSIVE: "inconclusive", ERROR: "error" });

/**
 * Shared structural field reader; it grants no exact-configuration authority.
 * The browser history wrapper refuses dynamic lanes. The server wrapper adds
 * canonical hashing and receipt checks before such records can certify a take.
 * A malformed prism-parity/v3 file for this gate is invalid in both readers.
 */
function readVerdictFields(source: LabPrismVerdictSource, schema: string, roles: readonly LabPrismParityRole[]): LabPrismParityRecord {
  const problems: string[] = [];
  const root = obj(source.json);
  const gate = LAB_PRISM_GATES.find((candidate) => candidate.lane === source.lane) ?? null;
  if (!root) problems.push("the file is not a JSON object");
  if (root && root.schema !== schema) problems.push(`schema ${JSON.stringify(root.schema)}, not ${schema}`);
  const gated = obj(root?.gated);
  if (!gate) problems.push(`no Prism gate is named ${source.lane}`);
  if (gate && gated) {
    if (gated.lane !== gate.lane) problems.push(`the verdict is for lane ${JSON.stringify(gated.lane)}, not ${gate.lane}`);
    for (const key of ["prism", "twin", "breakTest"] as const) {
      if (gated[key] !== gate[key]) problems.push(`gated.${key} is ${JSON.stringify(gated[key])}, not ${gate[key]}`);
    }
  } else if (root) {
    problems.push("the verdict names no gated packages");
  }
  const runsObject = obj(root?.runs) ?? {};
  const runs = roles.map((role) => parseRun(role, runsObject[role], problems)).filter((run): run is LabPrismParityRun => run !== null);
  const revisions = obj(gated?.expectedRevisions);
  const certifiedRevision = str(revisions?.observe);
  if (gate && certifiedRevision && !certifiedRevision.startsWith(`${gate.prism}@sha256:`)) problems.push(`the observed revision ${certifiedRevision} is not ${gate.prism}'s`);
  const cockpitTapsSha256 = digest(obj(gated?.cockpitTaps)?.expected);
  const rawVerdict = str(root?.verdict);
  const scopeRaw = root?.scope;
  const scope = scopeRaw === "video" || scopeRaw === "video+audio" ? scopeRaw : null;
  const certifies = Array.isArray(root?.certifies) ? (root!.certifies as unknown[]).filter((id): id is string => typeof id === "string") : [];
  const baseState = rawVerdict ? VERDICT_STATES[rawVerdict] ?? "invalid" : "invalid";
  if (rawVerdict && !VERDICT_STATES[rawVerdict]) problems.push(`verdict ${JSON.stringify(rawVerdict)} is not one the harness writes`);
  if (baseState === "pass") {
    if (!scope) problems.push("a PASS with no scope names no stream it covers");
    if (!gate || certifies.length !== 1 || certifies[0] !== gate.prism) problems.push(`a PASS must certify exactly ${gate?.prism ?? "this lane's prism"}`);
    if (!certifiedRevision) problems.push("a PASS names no revision");
    if (!cockpitTapsSha256) problems.push("a PASS names no cockpit-taps hash");
  }
  const checks = obj(root?.checks);
  const request = obj(root?.request);
  const observe = runs.find((run) => run.role === "observe");
  const exercisedArms = armsRunAndRecorded(runs.find((run) => run.role === "arm"));
  if (baseState === "pass") {
    if (exercisedArms.length === 0) problems.push("a PASS whose arm take ran and recorded no arm shows nothing about any arm");
    if (!observe?.memoryPolicy) problems.push("a PASS names no memory policy its takes ran under");
  }
  const state: LabPrismParityState = problems.length > 0 ? "invalid" : baseState;
  const streams: ("video" | "audio")[] = state === "pass" && scope ? (scope === "video+audio" ? ["video", "audio"] : ["video"]) : [];
  return Object.freeze({
    lane: source.lane,
    state,
    verdict: rawVerdict,
    scope,
    streams: Object.freeze(streams),
    audioStatement: str(root?.audio),
    audioReproducible: typeof checks?.audioReproducible === "boolean" ? checks.audioReproducible : null,
    reason: str(root?.reason),
    certifies: Object.freeze(certifies),
    gate,
    certifiedRevision,
    cockpitTapsSha256,
    runs: Object.freeze(runs),
    request: request
      ? Object.freeze({
        seed: num(request.seed),
        arm: str(request.arm),
        geometry: Array.isArray(request.geometry) ? Object.freeze(request.geometry.filter((value): value is number => typeof value === "number")) : null,
        imageSha256: digest(request.imageSha256),
        songSha256: digest(request.songSha256),
        audioStartSeconds: num(request.audioStartSeconds),
      })
      : null,
    memoryPolicy: observe?.memoryPolicy ?? null,
    exercisedArms: Object.freeze(state === "pass" ? exercisedArms : []),
    startedAt: str(root?.startedAt),
    finishedAt: str(root?.finishedAt),
    verdictFile: Object.freeze({ path: source.path, sha256: source.sha256, bytes: source.bytes, sparkPath: source.sparkPath }),
    pending: null,
    problems: Object.freeze(problems),
  });
}

/** Display parsing is not receipt authority. Historical entry point stays v3-only. */
export function readLabPrismVerdictFields(source: LabPrismVerdictSource): LabPrismParityRecord {
  return readVerdictFields(source, LAB_PRISM_PARITY_SCHEMA, LAB_PRISM_PARITY_ROLES);
}
export function readCompletedPrismVerdictFields(source: LabPrismVerdictSource): LabPrismParityRecord {
  const record = readVerdictFields(source, "prism-parity/v4", ["twin", "tapControl", "observe", "arm", "breaktest", "repeat"]);
  return Object.freeze({ ...record, schema: "prism-parity/v4", state: "invalid", streams: Object.freeze([]), exercisedArms: Object.freeze([]),
    problems: Object.freeze([...record.problems, "Completed workload requires independent server receipt authority."]) });
}
/** Browser history never imports an exact-configuration verdict as certification. */
export function parseLabPrismParityVerdict(source: LabPrismVerdictSource): LabPrismParityRecord {
  const record = readLabPrismVerdictFields(source);
  if (source.lane !== "t2v" && source.lane !== "t2v-adapter") return record;
  return Object.freeze({ ...record, state: "invalid", streams: Object.freeze([]), exercisedArms: Object.freeze([]),
    problems: Object.freeze([...record.problems, "Dynamic parity requires independently verified server receipt intake; browser history certifies no exact configuration."]),
  });
}

function pendingRecord(pending: LabPrismPendingGate): LabPrismParityRecord {
  return Object.freeze({
    lane: pending.lane,
    state: "pending" as const,
    verdict: null,
    scope: null,
    streams: Object.freeze([]),
    audioStatement: null,
    audioReproducible: null,
    reason: null,
    certifies: Object.freeze([]),
    gate: LAB_PRISM_GATES.find((gate) => gate.lane === pending.lane) ?? null,
    certifiedRevision: null,
    cockpitTapsSha256: null,
    runs: Object.freeze([]),
    request: null,
    memoryPolicy: null,
    exercisedArms: Object.freeze([]),
    startedAt: pending.startedAt,
    finishedAt: null,
    verdictFile: null,
    pending: Object.freeze({ sparkDir: pending.sparkDir, startedAt: pending.startedAt, note: pending.note }),
    problems: Object.freeze([]),
  });
}

/**
 * Each lane's record: the latest verdict file for it (by `finishedAt`), or
 * pending. A lane with neither is pending with no Spark directory.
 */
export function labPrismParityRecords(
  sources: readonly LabPrismVerdictSource[] = LAB_PRISM_VERDICT_SOURCES,
  pending: readonly LabPrismPendingGate[] = LAB_PRISM_PENDING_GATES,
): readonly LabPrismParityRecord[] {
  return Object.freeze(LAB_PRISM_GATES.flatMap((gate) => {
    const parsed = sources.filter((source) => source.lane === gate.lane).map(parseLabPrismParityVerdict)
      .sort((a, b) => String(b.finishedAt ?? "").localeCompare(String(a.finishedAt ?? "")));
    if (parsed.length > 0) return newestPerTapsPack(parsed);
    const waiting = pending.find((entry) => entry.lane === gate.lane);
    return [pendingRecord(waiting ?? { lane: gate.lane, sparkDir: "", startedAt: null, note: "No parity gate has run for this lane." })];
  }));
}

/**
 * A lane's records, newest first, keeping the newest verdict for each cockpit-taps pack (2026-11-11). The lane's
 * record is the first (its newest gate); a take is certified by the record of the pack it ran
 * (prism-parity-verdicts.ts labPrismCertification), so a newer pack's gate never withdraws an older take's.
 */
export function newestPerTapsPack(newestFirst: readonly LabPrismParityRecord[]): LabPrismParityRecord[] {
  const seen = new Set<string>();
  return newestFirst.filter((record) => { const key = record.cockpitTapsSha256 ?? ""; if (seen.has(key)) return false; seen.add(key); return true; });
}

const RECORDS = labPrismParityRecords();

export function labPrismParityRecord(lane: LabPrismLane, records: readonly LabPrismParityRecord[] = RECORDS): LabPrismParityRecord | null {
  return records.find((record) => record.lane === lane) ?? null;
}

// ---------------------------------------------------------------- a take's standing

export type LabPrismStanding = "observational" | "unverified-observation" | "never-observational";

export interface LabPrismStreamStanding {
  readonly standing: LabPrismStanding;
  /** The words the Prism prints beside the stream. */
  readonly label: string;
  readonly reason: string;
}

/** What a take's own receipt says about it: the facts a verdict is checked against. */
export interface LabPrismTakeFacts {
  readonly runId?: string;
  readonly completedWorkloadTarget?: CompletedEarlyFacePrismTarget | null;
  /** An additional receipt-bound observer workload; old parity cases do not cover it. */
  readonly earlyFaceObservationRequested?: boolean;
  readonly exactDecodedScope?: ExactPrismDecodedScope | null;
  readonly exactConfiguration?: ExactPrismConfiguration | null;
  readonly packageId: string;
  /** The receipt's `workflow-package` revisionId: `<package>@sha256:<template sha>`. */
  readonly revisionId: string | null;
  /** The cockpit-taps pack hash the take's tap manifest names. */
  readonly tapsPackSha256: string | null;
  /** Whether the cockpit re-hashed every tensor the manifest names at adoption. */
  readonly tapsVerified: boolean;
  /** The arms the take's tap manifest recorded (its `arms`). */
  readonly arms: readonly string[];
  /** The ComfyUI memory policy the guardian read when the take loaded (its Lab Run's `memoryPolicy.id`); null when none was recorded. */
  readonly memoryPolicy: string | null;
  /** SHA-256 of the take's own decoded video planes (its receipt's measurements:lab-bench:v1), null when never measured. */
  readonly decodedPlanesSha256: string | null;
}

export interface LabPrismCertification {
  readonly lane: LabPrismLane | null;
  readonly record: LabPrismParityRecord | null;
  /** The take's real pass: the video stream its real predictions and the video taps describe. */
  readonly video: LabPrismStreamStanding;
  readonly audio: LabPrismStreamStanding;
  /**
   * Each arm the take recorded: its lane's standing. An arm the gate exercised
   * stands where the real pass stands; an arm it never exercised is never
   * observational, whatever the real pass's evidence.
   */
  readonly arms: Readonly<Record<string, LabPrismStreamStanding>>;
}

export const LAB_PRISM_UNVERIFIED = "unverified observation" as const;
export const LAB_PRISM_ARM_NOT_EXERCISED = "unverified observation (arm not exercised by the parity gate)" as const;
export const LAB_PRISM_OBSERVATIONAL_VIDEO = "observational (parity gate PASS, video)" as const;
export const LAB_PRISM_OBSERVATIONAL_BY_PLANES = "observational (parity gate PASS, video; this take's planes are the twin's)" as const;
export const LAB_PRISM_AUDIO_NOT_REPRODUCIBLE = "not certified: LTX audio does not reproduce run to run" as const;
export const LAB_PRISM_AUDIO_IS_THE_SONG = "not certified: this lane's clip carries your song, not the sampler's audio" as const;

export const short = (sha: string | null): string => (sha ? sha.slice(0, 12) : "none");
export const revisionSha = (revision: string | null): string | null => revision?.split("@sha256:")[1] ?? null;
export const armNames = (arms: readonly string[]): string => (arms.length > 0 ? arms.map((arm) => arm.toUpperCase()).join(", ") : "no arm");

/** One sentence naming the verdict a claim stands on: when, which file, which seeds, on one picture. */
export function labPrismVerdictCitation(record: LabPrismParityRecord): string {
  if (record.state === "pending") return `the ${record.lane} lane's parity gate is pending: no verdict is recorded in this build`;
  if (record.schema === "prism-parity/v4" && record.receiptEvidence && record.completedWorkloadScope) return `prism-parity/v4 ${record.verdict ?? "?"} scoped to ${record.scope}; completed observation workload ${record.completedWorkloadScope.sha256.slice(0,12)}, receipt event ${record.receiptEvidence.eventId.slice(0,12)}, server sequence ${record.receiptEvidence.sequence}; concurrency, face quality and Stop are not qualified`;
  if (record.receiptEvidence && record.exactConfiguration) return `${LAB_PRISM_PARITY_SCHEMA} ${record.verdict ?? "?"} scoped to ${record.scope}; exact configuration ${record.exactConfiguration.sha256.slice(0,12)}, receipt event ${record.receiptEvidence.eventId.slice(0,12)}, server sequence ${record.receiptEvidence.sequence}; no other configuration is covered`;
  const seeds = record.runs.find((run) => run.role === "observe")?.seeds ?? [];
  return `${LAB_PRISM_PARITY_SCHEMA} ${record.verdict ?? "?"}${record.scope ? ` scoped to ${record.scope}` : ""}, finished ${record.finishedAt ?? "?"}, verdict file sha256 ${short(record.verdictFile?.sha256 ?? null)}; one picture at seeds ${seeds.length ? seeds.join("/") : "?"}, a one-seed gate`;
}

/**
 * The gate clause the Lab form prints under a Prism engine, read from the
 * lane's record. A PASS scoped to video says so and makes no audio claim; a
 * pending or failed gate says its tensors are an unverified observation.
 */
export function labPrismGateSentence(lane: LabPrismLane, records: readonly LabPrismParityRecord[] = RECORDS): string {
  if (lane === "t2v" || lane === "t2v-adapter") return "Parity is checked per exact configuration against private receipt evidence. A package-wide PASS covers no other adapter, strength, seed, instruction, geometry or encode setting.";
  const record = labPrismParityRecord(lane, records);
  const gate = LAB_PRISM_GATES.find((candidate) => candidate.lane === lane) ?? null;
  const audioClause = gate?.clipAudioFromSampler === false
    ? "this lane's clip carries your song, not the sampler's audio, so no verdict covers the audio taps"
    : null;
  if (!record || record.state !== "pass") {
    const status = !record || record.state === "pending"
      ? `Parity gate pending (scripts/lab-prism-parity.py --lane ${lane}): no verdict is recorded in this build`
      : record.state === "invalid"
        ? `This lane's recorded verdict file is not a ${LAB_PRISM_PARITY_SCHEMA} verdict for its gate (${record.problems.join("; ")})`
        : `Parity gate ${record.verdict ?? record.state}${record.reason ? ` (${record.reason})` : ""}`;
    return `${status}, so its tensors are an unverified observation, never observational${audioClause ? `; and ${audioClause}` : ""}.`;
  }
  const streams = record.streams.includes("audio") ? "video and audio taps are" : "video taps are";
  const audio = record.streams.includes("audio")
    ? ""
    : ` No audio claim: ${audioClause ?? (record.audioReproducible === false ? "LTX audio does not reproduce run to run" : `the verdict's scope is ${record.scope}`)}.`;
  const others = LAB_PRISM_ARMS.map((arm) => arm.arm).filter((arm) => !record.exercisedArms.includes(arm));
  const arms = `for ${armNames(record.exercisedArms)}, the only ${record.exercisedArms.length === 1 ? "arm" : "arms"} the gate ran${others.length > 0 ? `; ${armNames(others)} ${others.length === 1 ? "is an" : "are"} ${LAB_PRISM_ARM_NOT_EXERCISED.replace(/^unverified observation/, others.length === 1 ? "unverified observation" : "unverified observations")}` : ""}`;
  return `Parity gate PASS (${labPrismVerdictCitation(record)}): its ${streams} observational at ${gate?.prism ?? "this prism"} revision ${short(revisionSha(record.certifiedRevision))} with cockpit-taps ${short(record.cockpitTapsSha256)} under the ${record.memoryPolicy} memory policy, ${arms}; any other revision, pack or policy is an unverified observation.${audio}`;
}
