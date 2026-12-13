#!/usr/bin/env node

/**
 * CPU-only evidence recorder for the ten-step public-alpha release acceptance.
 *
 * This command deliberately does not run Doctor, boot services, inspect a GPU,
 * queue ComfyUI, render media, tag Git, or infer a producer verdict. It records
 * only the attestations supplied by the operator plus local repository/runtime
 * facts observable without those actions.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QUALIFICATION_MANIFEST = path.join(REPO_ROOT, "ComfyUI", "validated-runtime.env");
const HOST_PREFLIGHT = path.join(REPO_ROOT, "ComfyUI", "check-host-profile.sh");
const PACKAGE_JSON = path.join(REPO_ROOT, "package.json");
const STATUS_VALUES = new Set(["pending", "pass", "fail"]);
const PUBLIC_ALPHA_DOCTOR_COMMANDS = new Set([
  "npm run doctor",
  "npm run doctor -- --public-alpha",
]);

const ACCEPTANCE_STEPS = [
  {
    id: "clone-clean-repository",
    description: "Clone the candidate public repository with empty runtime stores.",
  },
  {
    id: "follow-published-setup",
    description: "Follow only the published setup instructions.",
  },
  {
    id: "run-public-alpha-doctor",
    description: "Run the exact non-fast public-alpha Doctor and record the output.",
  },
  {
    id: "boot-localhost-services",
    description: "Boot Cockpit and ComfyUI bound to localhost.",
  },
  {
    id: "verify-no-private-fixtures",
    description: "Verify the UI has no dependency on private qualification fixtures.",
  },
  {
    id: "run-sovereign-ltx-reference",
    description: "Run one sovereign LTX reference generation through the guardian.",
  },
  {
    id: "verify-generation-receipt",
    description: "Verify source, declared bindings, submitted graph, executed history, input artifact, output artifact, and Human Review in the Generation Receipt.",
  },
  {
    id: "restart-and-verify-persistence",
    description: "Restart the user-owned services and verify receipt and adopted-artifact persistence without a duplicate Run.",
  },
  {
    id: "inspect-logs-and-telemetry",
    description: "Confirm logs and telemetry contain no credentials, private absolute paths, or unredacted personal media.",
  },
  {
    id: "tag-exact-accepted-commit",
    description: "Tag only the exact commit that passed this acceptance.",
  },
];

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function run(command, args) {
  return execFileSync(command, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function git(args) {
  return run("git", args);
}

function parseArgs(argv) {
  const values = new Map();
  let record = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--record") {
      record = true;
      continue;
    }
    if (arg === "--input" || arg === "--output-dir" || arg === "--host-report") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`${arg} requires a value.`);
      }
      values.set(arg, value);
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (!record) {
    throw new Error("Refusing to write: deliberate invocation requires --record.");
  }
  if (!values.has("--input")) {
    throw new Error("--input is required.");
  }
  if (!values.has("--output-dir")) {
    throw new Error("--output-dir is required so the operator deliberately chooses report storage.");
  }
  return {
    inputPath: path.resolve(process.cwd(), values.get("--input")),
    outputDir: path.resolve(process.cwd(), values.get("--output-dir")),
    hostReportPath: values.has("--host-report")
      ? path.resolve(process.cwd(), values.get("--host-report"))
      : null,
  };
}

function parseRuntimeManifest(source) {
  const values = {};
  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) throw new Error("Malformed validated runtime manifest.");
    values[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return values;
}

function isPortableDoctorResultReference(reference) {
  if (/^sha256:[a-f0-9]{64}$/u.test(reference)) return true;
  if (
    reference.includes("\\") ||
    path.posix.isAbsolute(reference) ||
    /^[a-zA-Z]:/u.test(reference) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(reference)
  ) {
    return false;
  }
  const segments = reference.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function normalizeProvenance(provenance) {
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) {
    throw new Error("provenance must explicitly record pass, fail, or not-run.");
  }
  if (provenance.status === "not-run") {
    const extraKeys = Object.keys(provenance).filter((key) => key !== "status");
    if (extraKeys.length > 0) {
      throw new Error("A not-run provenance disposition must not include approval claims.");
    }
    return {
      status: "not-run",
      evidence: null,
      candidateTreeSha256: null,
      reviewedHeadCommit: null,
    };
  }
  if (provenance.status !== "pass" && provenance.status !== "fail") {
    throw new Error("provenance.status must be pass, fail, or not-run.");
  }
  if (typeof provenance.attester !== "string" || provenance.attester.trim().length === 0) {
    throw new Error("A completed provenance disposition requires an attester identity.");
  }
  if (
    typeof provenance.decisionRecordedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(provenance.decisionRecordedAt)
  ) {
    throw new Error("A completed provenance disposition requires an exact UTC decisionRecordedAt.");
  }
  if (!/^[a-f0-9]{64}$/u.test(provenance.candidateTreeSha256 ?? "")) {
    throw new Error("A completed provenance disposition requires candidateTreeSha256.");
  }
  if (!/^[a-f0-9]{40}$/u.test(provenance.reviewedHeadCommit ?? "")) {
    throw new Error("A completed provenance disposition requires reviewedHeadCommit.");
  }
  if (
    !provenance.evidence ||
    typeof provenance.evidence !== "object" ||
    Array.isArray(provenance.evidence) ||
    typeof provenance.evidence.reference !== "string" ||
    provenance.evidence.reference.trim().length === 0 ||
    !/^[a-f0-9]{64}$/u.test(provenance.evidence.sha256 ?? "")
  ) {
    throw new Error("A completed provenance disposition requires an evidence reference and SHA-256.");
  }
  const reference = provenance.evidence.reference.trim();
  if (!isPortableDoctorResultReference(reference)) {
    throw new Error(
      "Provenance evidence reference must be a portable repository-relative path or sha256:<digest> reference.",
    );
  }
  return {
    status: provenance.status,
    attester: provenance.attester.trim(),
    decisionRecordedAt: provenance.decisionRecordedAt,
    candidateTreeSha256: provenance.candidateTreeSha256,
    reviewedHeadCommit: provenance.reviewedHeadCommit,
    evidence: {
      reference,
      sha256: provenance.evidence.sha256,
    },
  };
}

function normalizeInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Acceptance input must be a JSON object.");
  }
  if (typeof input.reviewer !== "string" || input.reviewer.trim().length === 0) {
    throw new Error("reviewer is required.");
  }
  if (input.runtimeProfile !== "public-alpha") {
    throw new Error('runtimeProfile must be "public-alpha" for release acceptance.');
  }
  const provenance = normalizeProvenance(input.provenance);
  if (!Array.isArray(input.steps)) {
    throw new Error("steps must explicitly attest all ten release-acceptance steps.");
  }

  const supplied = new Map();
  for (const step of input.steps) {
    if (!step || typeof step !== "object" || typeof step.id !== "string") {
      throw new Error("Every step must have an id.");
    }
    if (supplied.has(step.id)) throw new Error(`Duplicate step attestation: ${step.id}`);
    if (!STATUS_VALUES.has(step.status)) {
      throw new Error(`Step ${step.id} must be pending, pass, or fail.`);
    }
    if (step.note !== undefined && typeof step.note !== "string") {
      throw new Error(`Step ${step.id} note must be a string.`);
    }
    supplied.set(step.id, {
      status: step.status,
      ...(step.note?.trim() ? { note: step.note.trim() } : {}),
    });
  }

  if (
    supplied.size !== ACCEPTANCE_STEPS.length ||
    ACCEPTANCE_STEPS.some(({ id }) => !supplied.has(id))
  ) {
    throw new Error("steps must explicitly attest each of the ten documented step ids exactly once.");
  }

  const doctor = input.doctor;
  if (!doctor || typeof doctor !== "object" || Array.isArray(doctor)) {
    throw new Error("doctor must explicitly record pass, fail, or not-run.");
  }
  let normalizedDoctor;
  if (doctor.status === "not-run") {
    if (doctor.command !== undefined || doctor.result !== undefined) {
      throw new Error("A not-run Doctor attestation must not include a command or result claim.");
    }
    normalizedDoctor = { status: "not-run", command: null, result: null };
  } else if (doctor.status === "pass" || doctor.status === "fail") {
    if (typeof doctor.command !== "string" || doctor.command.trim().length === 0) {
      throw new Error("A completed doctor attestation requires its exact command.");
    }
    if (!PUBLIC_ALPHA_DOCTOR_COMMANDS.has(doctor.command)) {
      throw new Error(
        'A completed Doctor attestation must use exactly "npm run doctor" or "npm run doctor -- --public-alpha"; fast, full, core, and other commands are not release acceptance.',
      );
    }
    if (
      !doctor.result ||
      typeof doctor.result.reference !== "string" ||
      doctor.result.reference.trim().length === 0 ||
      !/^[a-f0-9]{64}$/u.test(doctor.result.sha256 ?? "")
    ) {
      throw new Error("A completed doctor attestation requires a result reference and SHA-256.");
    }
    const doctorResultReference = doctor.result.reference.trim();
    if (!isPortableDoctorResultReference(doctorResultReference)) {
      throw new Error(
        "Doctor result reference must be a portable repository-relative path or sha256:<digest> reference.",
      );
    }
    normalizedDoctor = {
      status: doctor.status,
      command: doctor.command,
      result: {
        reference: doctorResultReference,
        sha256: doctor.result.sha256,
      },
    };
  } else {
    throw new Error("doctor.status must be pass, fail, or not-run.");
  }

  const doctorStep = supplied.get("run-public-alpha-doctor");
  const expectedDoctorStepStatus = normalizedDoctor.status === "not-run"
    ? "pending"
    : normalizedDoctor.status;
  if (doctorStep.status !== expectedDoctorStepStatus) {
    throw new Error(
      `Doctor step status ${doctorStep.status} contradicts Doctor evidence status ${normalizedDoctor.status}.`,
    );
  }

  return {
    reviewer: input.reviewer.trim(),
    runtimeProfile: input.runtimeProfile,
    provenance,
    doctor: normalizedDoctor,
    steps: ACCEPTANCE_STEPS.map((step) => ({ ...step, ...supplied.get(step.id) })),
  };
}

function normalizeHostQualification(hostReport, reportBytes, preflightBytes) {
  if (!hostReport || typeof hostReport !== "object" || Array.isArray(hostReport)) {
    throw new Error("Host qualification report must be a JSON object.");
  }
  if (hostReport.schemaVersion !== "cockpit-host-qualification-v1") {
    throw new Error("Host qualification report schema must be cockpit-host-qualification-v1.");
  }
  if (hostReport.status !== "qualified") {
    throw new Error('Host qualification report status must be "qualified".');
  }
  if (hostReport.profile !== "public-alpha") {
    throw new Error('Host qualification report profile must be "public-alpha".');
  }
  if (hostReport.hardSafetyIssueCount !== 0) {
    throw new Error("Host qualification report must record hardSafetyIssueCount 0.");
  }
  if (hostReport.fixtureMode !== false) {
    throw new Error("Fixture-mode host qualification evidence is not release-eligible.");
  }
  if (hostReport.releaseEvidenceEligible !== true) {
    throw new Error("Host qualification report is not release-evidence eligible.");
  }
  if (hostReport.overrideEnabled !== false) {
    throw new Error("Override-enabled host qualification evidence is not release-eligible.");
  }
  const currentPreflightSha256 = sha256(preflightBytes);
  if (hostReport.preflightSha256 !== currentPreflightSha256) {
    throw new Error(
      "Host qualification report was produced by a different check-host-profile.sh revision.",
    );
  }
  if (hostReport.compatibilityIssueCount !== 0) {
    throw new Error("Host qualification report must record compatibilityIssueCount 0.");
  }
  if (
    typeof hostReport.issuedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(hostReport.issuedAt)
  ) {
    throw new Error("Host qualification issuedAt must be an exact UTC ISO-seconds timestamp.");
  }

  return {
    status: "qualified",
    evidenceSource: "operator-supplied-host-report-read-only",
    schemaVersion: hostReport.schemaVersion,
    profile: hostReport.profile,
    preflightSha256: hostReport.preflightSha256,
    reportSha256: sha256(reportBytes),
    hardSafetyIssueCount: hostReport.hardSafetyIssueCount,
    fixtureMode: hostReport.fixtureMode,
    overrideEnabled: hostReport.overrideEnabled,
    releaseEvidenceEligible: hostReport.releaseEvidenceEligible,
    compatibilityIssueCount: hostReport.compatibilityIssueCount,
    issuedAt: hostReport.issuedAt,
  };
}

async function readHostQualification(hostReportPath, preflightBytes) {
  if (hostReportPath === null) {
    return {
      status: "not-run",
      evidenceSource: null,
      releaseEvidenceEligible: false,
    };
  }
  let reportBytes;
  try {
    reportBytes = await readFile(hostReportPath);
  } catch (error) {
    throw new Error(
      `Cannot read the supplied host qualification report: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let hostReport;
  try {
    hostReport = JSON.parse(reportBytes.toString("utf8"));
  } catch {
    throw new Error("Supplied host qualification report is not valid JSON.");
  }
  return normalizeHostQualification(hostReport, reportBytes, preflightBytes);
}

function dispositionFor(input, worktreeClean, runtimeQualified, hostQualified, headCommit) {
  if (
    !runtimeQualified ||
    input.provenance.status === "fail" ||
    input.doctor.status === "fail" ||
    input.steps.some((step) => step.status === "fail")
  ) {
    return "fail";
  }
  if (
    input.doctor.status === "pass" &&
    worktreeClean &&
    runtimeQualified &&
    hostQualified &&
    input.provenance.status === "pass" &&
    input.provenance.reviewedHeadCommit === headCommit &&
    input.steps.every((step) => step.status === "pass")
  ) {
    return "pass";
  }
  return "pending";
}

async function main() {
  const { inputPath, outputDir, hostReportPath } = parseArgs(process.argv.slice(2));
  const input = normalizeInput(JSON.parse(await readFile(inputPath, "utf8")));
  const qualificationManifestBytes = await readFile(QUALIFICATION_MANIFEST);
  const preflightBytes = await readFile(HOST_PREFLIGHT);
  const hostQualification = await readHostQualification(hostReportPath, preflightBytes);
  const packageJson = JSON.parse(await readFile(PACKAGE_JSON, "utf8"));
  const headCommit = git(["rev-parse", "HEAD"]).trim();

  const status = Buffer.from(git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]));
  const trackedPatch = Buffer.from(git(["diff", "--binary", "HEAD"]));
  const stagedPatch = Buffer.from(git(["diff", "--cached", "--binary", "HEAD"]));
  const clean = status.length === 0;
  let branch = null;
  try {
    branch = git(["symbolic-ref", "--quiet", "--short", "HEAD"]).trim() || null;
  } catch {
    // A detached release candidate is represented explicitly as branch=null.
  }
  let npmVersion = "unavailable";
  try {
    npmVersion = run("npm", ["--version"]).trim();
  } catch {
    // The report records the observation; it does not turn this recorder into Doctor.
  }
  const cpu = os.cpus()[0] ?? null;
  const qualifiedNode = packageJson.engines?.node ?? null;
  const qualifiedNpm = packageJson.engines?.npm ?? null;
  const nodeMatches = process.versions.node === qualifiedNode;
  const npmMatches = npmVersion === qualifiedNpm;
  const runtimeQualified = nodeMatches && npmMatches;

  const report = {
    schemaVersion: "release-acceptance-report-v3",
    recordedAt: new Date().toISOString(),
    reviewer: input.reviewer,
    disposition: dispositionFor(
      input,
      clean,
      runtimeQualified,
      hostQualification.status === "qualified",
      headCommit,
    ),
    evidenceBoundary: {
      attestationSource: "operator-supplied",
      recorderMode: "cpu-only-observation-and-recording",
      notExecutedByRecorder: [
        "doctor",
        "host-preflight",
        "service-start-or-stop",
        "gpu-probe",
        "comfyui-queue",
        "media-render",
        "artifact-adoption",
        "provenance-or-rights-review",
        "candidate-tree-verification",
        "git-tag",
      ],
    },
    repository: {
      headCommit,
      branch,
      worktree: {
        clean,
        statusEntryCount: status.length === 0 ? 0 : status.toString("utf8").split("\0").filter(Boolean).length,
        statusSha256: sha256(status),
        trackedPatchSha256: sha256(trackedPatch),
        stagedPatchSha256: sha256(stagedPatch),
        identityScope: clean
          ? "exact-head-commit"
          : "head-plus-status-and-tracked-patches;untracked-file-contents-not-hashed",
      },
    },
    runtime: {
      requestedProfile: input.runtimeProfile,
      observed: {
        node: process.versions.node,
        npm: npmVersion,
        platform: process.platform,
        architecture: process.arch,
        osRelease: os.release(),
        logicalCpuCount: os.cpus().length,
        cpuModel: cpu?.model ?? null,
        totalMemoryBytes: os.totalmem(),
        wsl: Boolean(process.env.WSL_DISTRO_NAME || /microsoft/i.test(os.release())),
      },
      qualifiedNode,
      qualifiedNpm,
      qualification: {
        nodeMatches,
        npmMatches,
        status: runtimeQualified
          ? "qualified-observed-node-and-npm"
          : "unqualified-observed-node-or-npm",
        scope: "Recorder observes Node/npm. Host/setup qualification enforces selected Python capability, exact Python, and pinned managed repositories; non-fast Doctor executes QA/audio bridges, probes services, and verifies selected model byte locks.",
      },
      qualificationManifest: {
        repositoryPath: "ComfyUI/validated-runtime.env",
        sha256: sha256(qualificationManifestBytes),
        values: parseRuntimeManifest(qualificationManifestBytes.toString("utf8")),
      },
      hostQualification,
      gpuProbe: "not-run-cpu-only-recorder",
    },
    doctor: input.doctor,
    provenance: input.provenance,
    acceptanceSteps: input.steps,
  };

  const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, "utf8");
  const digest = sha256(bytes);
  const filename = `release-acceptance-sha256-${digest}.json`;
  const outputPath = path.join(outputDir, filename);
  await mkdir(outputDir, { recursive: true });
  try {
    await writeFile(outputPath, bytes, { flag: "wx" });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const existing = await readFile(outputPath);
    if (!existing.equals(bytes)) throw new Error(`Content-address collision at ${outputPath}`);
  }

  console.log(`Recorded CPU-only release acceptance report: ${outputPath}`);
  console.log(`Exact report bytes SHA-256: ${digest}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
