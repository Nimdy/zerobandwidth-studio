import { certifyCompletedEarlyFacePrism } from "@/lib/lab/prism-early-face-certification";
/** Server certification facade. Browser forms import prism-parity-history instead. */
import "server-only";
import { exactPrismLane, parseExactPrismConfiguration, parseExactPrismCandidate } from "@/lib/lab/prism-exact-configuration";
import { labPrismGateFor } from "@/lib/comfy/ltx25-lab-prism-packages";
import {
  readLabPrismVerdictFields, labPrismParityRecords as historicRecords, newestPerTapsPack,
  labPrismParityRecord as historicRecord, labPrismVerdictCitation, short, revisionSha, armNames,
  LAB_PRISM_VERDICT_SOURCES, LAB_PRISM_PENDING_GATES,
  LAB_PRISM_UNVERIFIED, LAB_PRISM_ARM_NOT_EXERCISED, LAB_PRISM_OBSERVATIONAL_VIDEO,
  LAB_PRISM_OBSERVATIONAL_BY_PLANES, LAB_PRISM_AUDIO_NOT_REPRODUCIBLE, LAB_PRISM_AUDIO_IS_THE_SONG,
  type LabPrismVerdictSource, type LabPrismPendingGate, type LabPrismParityRecord, type LabPrismLane,
  type LabPrismCertification, type LabPrismTakeFacts, type LabPrismStreamStanding,
  type ExactPrismDecodedScope,
} from "@/lib/lab/prism-parity-history";
export * from "@/lib/lab/prism-parity-history";

const SHA256 = /^[a-f0-9]{64}$/;
const obj = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** Exact configuration authority is recomputed here with the canonical server hash. */
export function parseLabPrismParityVerdict(source: LabPrismVerdictSource): LabPrismParityRecord {
  const record = readLabPrismVerdictFields(source);
  const gate = record.gate;
  if (!gate || !exactPrismLane(gate.lane)) return record;
  const root = obj(source.json);
  const candidate = parseExactPrismCandidate(root, gate);
  const problems = [...record.problems, ...candidate.problems];
  const exactTake = obj(obj(root?.runs)?.observe);
  let exactDecodedScope: ExactPrismDecodedScope | null = null;
  if (typeof exactTake?.decoder === "string" && Number.isSafeInteger(exactTake.frames) && typeof exactTake.pixelFormat === "string") exactDecodedScope = { decoder: exactTake.decoder, frames: exactTake.frames as number, pixelFormat: exactTake.pixelFormat };
  if (!source.receiptEvidence || !SHA256.test(source.receiptEvidence.eventId) || !Number.isSafeInteger(source.receiptEvidence.sequence) || source.receiptEvidence.sequence < 1) problems.push("Dynamic parity requires per-Run manifest and binding comparison through independently verified receipt intake; this reader cannot import a package-wide certification.");
  const state = problems.length > 0 ? "invalid" : record.state;
  return Object.freeze({ ...record, exactConfiguration: candidate.configuration, exactDecodedScope,
    receiptEvidence: source.receiptEvidence, state,
    streams: state === "pass" ? record.streams : Object.freeze([]),
    exercisedArms: state === "pass" ? record.exercisedArms : Object.freeze([]),
    problems: Object.freeze(problems),
  });
}

/** Preserve the server reader's historical and explicit-source API. */
export function labPrismParityRecords(
  sources: readonly LabPrismVerdictSource[] = LAB_PRISM_VERDICT_SOURCES,
  pending: readonly LabPrismPendingGate[] = LAB_PRISM_PENDING_GATES,
): readonly LabPrismParityRecord[] {
  return Object.freeze(historicRecords([], pending).flatMap(fallback => {
    const parsed = sources.filter(source => source.lane === fallback.lane).map(parseLabPrismParityVerdict)
      .sort((a, b) => String(b.finishedAt ?? "").localeCompare(String(a.finishedAt ?? "")));
    return parsed.length > 0 ? newestPerTapsPack(parsed) : [fallback];
  }));
}
const RECORDS = labPrismParityRecords();

export function labPrismParityRecord(lane: LabPrismLane, records: readonly LabPrismParityRecord[] = RECORDS): LabPrismParityRecord | null {
  return historicRecord(lane, records);
}

/**
 * A take's standing per stream, and per arm, under its own lane's verdict.
 * The real pass is observational only when ALL hold: the take's package is
 * the one the verdict certifies, its receipt ran the certified revision, its
 * tap manifest names the certified cockpit-taps hash, the cockpit re-hashed
 * its tensors, it ran under the memory policy the gate ran, the verdict is a
 * clean PASS whose scope names the stream, and EITHER every arm it ran is one
 * the gate exercised OR its own decoded video planes are the gate twin's.
 * Audio needs "video+audio", a lane whose clip carries the sampler's audio,
 * and only exercised arms. An arm the gate never exercised is never
 * observational.
 */
export function labPrismCertification(facts: LabPrismTakeFacts, records: readonly LabPrismParityRecord[] = RECORDS): LabPrismCertification {
  const gate = labPrismGateFor(facts.packageId);
  const unverified = (reason: string): LabPrismStreamStanding => ({ standing: "unverified-observation", label: LAB_PRISM_UNVERIFIED, reason });
  const everyArm = (standing: (arm: string) => LabPrismStreamStanding) => Object.freeze(Object.fromEntries(facts.arms.map((arm) => [arm, standing(arm)])));
  if (!gate) {
    const standing = unverified(`${facts.packageId} belongs to no Prism parity gate, so no verdict can certify it.`);
    return { lane: null, record: null, video: standing, audio: standing, arms: everyArm(() => standing) };
  }
  if (facts.earlyFaceObservationRequested || facts.completedWorkloadTarget) return certifyCompletedEarlyFacePrism(facts,records,gate);
  let record = labPrismParityRecord(gate.lane, records);
  /*
   * A lane's verdicts are per cockpit-taps pack (2026-11-11): when the lane's newest record certifies another pack
   * than the take ran, the take is read against the record for its OWN pack among the records given, so a newer
   * pack's verdict never withdraws an older take's certification, and no verdict certifies a pack it did not run.
   */
  if (!exactPrismLane(gate.lane) && record && facts.tapsPackSha256 && record.cockpitTapsSha256 !== facts.tapsPackSha256) {
    record = records.find((candidate) => candidate.lane === gate.lane && candidate.cockpitTapsSha256 === facts.tapsPackSha256) ?? record;
  }
  if (exactPrismLane(gate.lane)) {
    let sha: string | null = null;
    try { sha = parseExactPrismConfiguration(facts.exactConfiguration, gate.lane).sha256; } catch { /* Missing exact authority stays unverified. */ }
    record = records.filter(r => !r.completedWorkloadScope && r.schema !== "prism-parity/v4" && r.lane === gate.lane && r.receiptEvidence && r.exactConfiguration?.sha256 === sha)
      .sort((a,b) => b.receiptEvidence!.sequence - a.receiptEvidence!.sequence)[0] ?? null;
  }
  if (gate.breakTest === facts.packageId) {
    const never: LabPrismStreamStanding = {
      standing: "never-observational",
      label: "never observational: the parity gate's break-test",
      reason: `${facts.packageId} batches the real pass with an arm on purpose; its take must NOT decode to its twin's, and it is never a result.`,
    };
    return { lane: gate.lane, record, video: never, audio: never, arms: everyArm(() => never) };
  }
  const songAudio: LabPrismStreamStanding = {
    standing: "unverified-observation",
    label: LAB_PRISM_AUDIO_IS_THE_SONG,
    reason: `The ${gate.lane} lane's clip carries its input song, and no node decodes the sampled audio latent, so no verdict of its gate can see what the taps hold for the audio stream.`,
  };
  const blocker = ((): string | null => {
    if (facts.earlyFaceObservationRequested) return "This take requested early face observation; existing parity cases do not cover that additional workload.";
    if (exactPrismLane(gate.lane) && (!facts.exactConfiguration || !record?.receiptEvidence || !record.exactConfiguration)) return "Dynamic parity is pending per-Run manifest and binding comparison; another adapter, strength or configuration cannot inherit a package-wide PASS.";
    if (exactPrismLane(gate.lane)) {
      try { if (parseExactPrismConfiguration(facts.exactConfiguration, gate.lane).sha256 !== parseExactPrismConfiguration(record!.exactConfiguration, gate.lane).sha256) return "The take's exact manifest and bindings differ from its receipt-verified parity case."; }
      catch { return "The take's exact configuration authority is malformed."; }
      const actual = facts.exactDecodedScope, measured = record!.exactDecodedScope;
      if (!actual || !measured || actual.decoder !== measured.decoder || actual.frames !== measured.frames || actual.pixelFormat !== measured.pixelFormat) return "The take's decoder, frame count or decoded pixel format differs from the receipt-verified parity case.";
    }
    if (!record || record.state === "pending") return `The ${gate.lane} lane's own parity gate (scripts/lab-prism-parity.py --lane ${gate.lane}) has no verdict in this build: pending.`;
    if (record.state !== "pass") {
      return record.state === "invalid"
        ? `The ${gate.lane} lane's verdict file could not be read as a verdict (${record.problems.join("; ")}).`
        : `The ${gate.lane} lane's parity gate did not pass: ${record.verdict}${record.reason ? `, ${record.reason}` : ""}.`;
    }
    if (!record.certifies.includes(facts.packageId)) return `The ${gate.lane} verdict certifies ${record.certifies.join(", ") || "nothing"}, not ${facts.packageId}.`;
    if (!facts.revisionId) return "This take's receipt names no package revision, so it cannot be matched to the revision the verdict certifies.";
    if (facts.revisionId !== record.certifiedRevision) {
      return `The verdict certifies ${gate.prism} at ${short(revisionSha(record.certifiedRevision))}; this take ran ${short(revisionSha(facts.revisionId))}.`;
    }
    if (!facts.tapsPackSha256) return "This take's tap manifest names no cockpit-taps hash.";
    if (facts.tapsPackSha256 !== record.cockpitTapsSha256) {
      return `The verdict certifies cockpit-taps ${short(record.cockpitTapsSha256)}; this take ran ${short(facts.tapsPackSha256)}.`;
    }
    if (!facts.tapsVerified) return "The cockpit could not re-hash every tensor this take's manifest names when it adopted them.";
    if (!facts.memoryPolicy) return `This take's Run records no memory policy, so it cannot be matched to the ${record.memoryPolicy} policy the ${gate.lane} gate ran under.`;
    if (facts.memoryPolicy !== record.memoryPolicy) return `The ${gate.lane} gate ran under the ${record.memoryPolicy} memory policy; this take ran under ${facts.memoryPolicy}.`;
    return null;
  })();
  if (blocker) {
    const standing = unverified(blocker);
    return { lane: gate.lane, record, video: standing, audio: gate.clipAudioFromSampler ? standing : songAudio, arms: everyArm(() => standing) };
  }
  const pass = record!;
  const citation = labPrismVerdictCitation(pass);
  const exercised = pass.exercisedArms;
  const unexercised = facts.arms.filter((arm) => !exercised.includes(arm));
  const twin = pass.runs.find((run) => run.role === "twin") ?? null;
  const planesAreTwins = Boolean(facts.decodedPlanesSha256 && twin?.videoDigest && facts.decodedPlanesSha256 === twin.videoDigest);
  const gateRan = `the ${gate.lane} gate ran ${armNames(exercised)} under the ${pass.memoryPolicy} memory policy`;

  let video: LabPrismStreamStanding;
  if (!pass.streams.includes("video")) {
    video = unverified(`The ${gate.lane} verdict's scope (${pass.scope ?? "none"}) does not name the video stream.`);
  } else if (unexercised.length === 0) {
    video = {
      standing: "observational",
      label: LAB_PRISM_OBSERVATIONAL_VIDEO,
      reason: `This take's package, revision, cockpit-taps hash, memory policy (${pass.memoryPolicy}) and arms (${armNames(facts.arms)}) are the ones certified by ${citation}.`,
    };
  } else if (planesAreTwins) {
    video = {
      standing: "observational",
      label: LAB_PRISM_OBSERVATIONAL_BY_PLANES,
      reason: `This take also ran ${armNames(unexercised)}, which no gate has exercised (${gateRan}); its own decoded video planes (sha256 ${short(facts.decodedPlanesSha256)}) are the gate twin's (Run ${twin!.runId.slice(0, 8)}, ${short(twin!.videoDigest)}) byte for byte, so its real pass decoded exactly as the untapped take did. That digest is the evidence for its real pass; the gate is ${citation}.`,
    };
  } else {
    video = unverified(`This take ran ${armNames(unexercised)}, which no gate has exercised (${gateRan}), and its decoded video planes ${facts.decodedPlanesSha256 ? `(sha256 ${short(facts.decodedPlanesSha256)}) are not the gate twin's` : "were never measured"}, so nothing shows its real pass is its twin's.`);
  }

  let audio: LabPrismStreamStanding;
  if (!gate.clipAudioFromSampler) audio = songAudio;
  else if (pass.streams.includes("audio") && unexercised.length === 0 && video.standing === "observational") {
    audio = { standing: "observational", label: "observational (parity gate PASS, audio)", reason: `Certified by ${citation}.` };
  } else if (pass.streams.includes("audio")) {
    audio = unverified(`The ${gate.lane} verdict's audio claim covers a take that ran ${armNames(exercised)} only; this take ran ${armNames(unexercised)} too, and no digest of its audio is compared.`);
  } else if (pass.audioReproducible === false) {
    audio = { standing: "unverified-observation", label: LAB_PRISM_AUDIO_NOT_REPRODUCIBLE, reason: `The ${gate.lane} verdict makes no audio claim; its own words: "${pass.audioStatement ?? "audio did not reproduce"}".` };
  } else {
    audio = unverified(`The ${gate.lane} verdict makes no audio claim; its own words: "${pass.audioStatement ?? `scope ${pass.scope}`}".`);
  }

  const arms = everyArm((arm) => {
    if (exercised.includes(arm)) return video;
    return {
      standing: "unverified-observation",
      label: LAB_PRISM_ARM_NOT_EXERCISED,
      reason: `${gateRan[0].toUpperCase()}${gateRan.slice(1)}; ${arm.toUpperCase()} was never run under it, so nothing shows its pass leaves the real one untouched.${video.standing === "observational" ? " The real pass it is measured against stands on the evidence named for the video stream; this arm's own tensors do not." : ""}`,
    };
  });
  return { lane: gate.lane, record, video, audio, arms };
}
