import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

const STEP_IDS = [
  "clone-clean-repository",
  "follow-published-setup",
  "run-public-alpha-doctor",
  "boot-localhost-services",
  "verify-no-private-fixtures",
  "run-sovereign-ltx-reference",
  "verify-generation-receipt",
  "restart-and-verify-persistence",
  "inspect-logs-and-telemetry",
  "tag-exact-accepted-commit",
];

const RECORDER = "scripts/record-release-acceptance.mjs";
const PREFLIGHT = "ComfyUI/check-host-profile.sh";

function acceptanceInput({ doctor = { status: "not-run" }, statuses = "pending" } = {}) {
  return {
    reviewer: "clean-machine-auditor",
    runtimeProfile: "public-alpha",
    provenance: { status: "not-run" },
    doctor,
    steps: STEP_IDS.map((id) => ({
      id,
      status: typeof statuses === "function" ? statuses(id) : statuses,
    })),
  };
}

async function qualifiedHostReport(overrides = {}) {
  const preflightBytes = await readFile(PREFLIGHT);
  return {
    schemaVersion: "cockpit-host-qualification-v1",
    status: "qualified",
    profile: "public-alpha",
    preflightSha256: createHash("sha256").update(preflightBytes).digest("hex"),
    issuedAt: "2026-07-15T12:00:00Z",
    compatibilityIssueCount: 0,
    hardSafetyIssueCount: 0,
    fixtureMode: false,
    overrideEnabled: false,
    releaseEvidenceEligible: true,
    ...overrides,
  };
}

async function readOnlyRecordedReport(outputDir) {
  const files = await readdir(outputDir);
  assert.equal(files.length, 1);
  return readFile(path.join(outputDir, files[0]), "utf8").then(JSON.parse);
}

test("a deliberate CPU-only invocation writes one content-addressed pending acceptance report", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");

  try {
    await writeFile(
      inputPath,
      JSON.stringify({
        reviewer: "clean-machine-auditor",
        runtimeProfile: "public-alpha",
        provenance: { status: "not-run" },
        doctor: { status: "not-run" },
        steps: STEP_IDS.map((id) => ({ id, status: "pending" })),
      }),
      "utf8",
    );

    const result = spawnSync(
      process.execPath,
      [
        "scripts/record-release-acceptance.mjs",
        "--record",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
      ],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 0, result.stderr);
    const files = await readdir(outputDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^release-acceptance-sha256-[a-f0-9]{64}\.json$/);

    const bytes = await readFile(path.join(outputDir, files[0]));
    const exactBytesSha256 = createHash("sha256").update(bytes).digest("hex");
    assert.equal(files[0], `release-acceptance-sha256-${exactBytesSha256}.json`);

    const report = JSON.parse(bytes.toString("utf8"));
    assert.equal(report.schemaVersion, "release-acceptance-report-v3");
    assert.equal(report.disposition, "pending");
    assert.equal(report.reviewer, "clean-machine-auditor");
    assert.deepEqual(report.evidenceBoundary, {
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
    });
    assert.match(report.recordedAt, /^\d{4}-\d\d-\d\dT/);
    assert.match(report.repository.headCommit, /^[a-f0-9]{40}$/);
    assert.equal(typeof report.repository.worktree.clean, "boolean");
    assert.match(report.repository.worktree.statusSha256, /^[a-f0-9]{64}$/);
    assert.equal(report.runtime.requestedProfile, "public-alpha");
    assert.equal(report.runtime.observed.node, process.versions.node);
    assert.equal(report.runtime.observed.platform, process.platform);
    assert.deepEqual(report.runtime.qualification, {
      nodeMatches: true,
      npmMatches: true,
      status: "qualified-observed-node-and-npm",
      scope: "Recorder observes Node/npm. Host/setup qualification enforces selected Python capability, exact Python, and pinned managed repositories; non-fast Doctor executes QA/audio bridges, probes services, and verifies selected model byte locks.",
    });
    assert.match(report.runtime.qualificationManifest.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(report.runtime.hostQualification, {
      status: "not-run",
      evidenceSource: null,
      releaseEvidenceEligible: false,
    });
    assert.equal(report.runtime.gpuProbe, "not-run-cpu-only-recorder");
    assert.deepEqual(report.doctor, {
      status: "not-run",
      command: null,
      result: null,
    });
    assert.deepEqual(report.provenance, {
      status: "not-run",
      evidence: null,
      candidateTreeSha256: null,
      reviewedHeadCommit: null,
    });
    assert.deepEqual(
      report.acceptanceSteps.map(({ id, status }) => ({ id, status })),
      STEP_IDS.map((id) => ({ id, status: "pending" })),
    );
    assert.equal(report.acceptanceSteps.length, 10);
    assert.match(result.stdout, new RegExp(exactBytesSha256));
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("the recorder writes nothing without the explicit --record authority", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");

  try {
    await writeFile(inputPath, "{}", "utf8");
    const result = spawnSync(
      process.execPath,
      [
        "scripts/record-release-acceptance.mjs",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
      ],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires --record/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("Doctor step and Doctor evidence cannot contradict each other", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");

  try {
    await writeFile(
      inputPath,
      JSON.stringify({
        reviewer: "clean-machine-auditor",
        runtimeProfile: "public-alpha",
        provenance: { status: "not-run" },
        doctor: { status: "not-run" },
        steps: STEP_IDS.map((id) => ({
          id,
          status: id === "run-public-alpha-doctor" ? "pass" : "pending",
        })),
      }),
      "utf8",
    );
    const result = spawnSync(
      process.execPath,
      [
        "scripts/record-release-acceptance.mjs",
        "--record",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
      ],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Doctor step.*not-run/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("not-run Doctor evidence cannot smuggle a command or result claim", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");

  try {
    await writeFile(
      inputPath,
      JSON.stringify({
        reviewer: "clean-machine-auditor",
        runtimeProfile: "public-alpha",
        provenance: { status: "not-run" },
        doctor: { status: "not-run", command: "npm run doctor" },
        steps: STEP_IDS.map((id) => ({ id, status: "pending" })),
      }),
      "utf8",
    );
    const result = spawnSync(
      process.execPath,
      [
        "scripts/record-release-acceptance.mjs",
        "--record",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
      ],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /not-run.*must not include/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("Doctor result references must be portable and cannot publish a private absolute path", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");

  try {
    await writeFile(
      inputPath,
      JSON.stringify({
        reviewer: "clean-machine-auditor",
        runtimeProfile: "public-alpha",
        provenance: { status: "not-run" },
        doctor: {
          status: "pass",
          command: "npm run doctor",
          result: {
            reference: "/home/private-user/doctor-output.txt",
            sha256: "a".repeat(64),
          },
        },
        steps: STEP_IDS.map((id) => ({
          id,
          status: id === "run-public-alpha-doctor" ? "pass" : "pending",
        })),
      }),
      "utf8",
    );
    const result = spawnSync(
      process.execPath,
      [
        "scripts/record-release-acceptance.mjs",
        "--record",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
      ],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /portable repository-relative/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("the operator must choose an output directory so recording cannot silently dirty the candidate repository", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const scriptPath = path.resolve("scripts/record-release-acceptance.mjs");

  try {
    await writeFile(
      inputPath,
      JSON.stringify({
        reviewer: "clean-machine-auditor",
        runtimeProfile: "public-alpha",
        provenance: { status: "not-run" },
        doctor: { status: "not-run" },
        steps: STEP_IDS.map((id) => ({ id, status: "pending" })),
      }),
      "utf8",
    );
    const result = spawnSync(
      process.execPath,
      [scriptPath, "--record", "--input", inputPath],
      { cwd: sandbox, encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--output-dir is required/i);
    await assert.rejects(readdir(path.join(sandbox, "docs", "evidence", "release-acceptance")), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("a qualified current public-alpha host report is normalized without publishing its private path", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-private-host-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const hostReportPath = path.join(sandbox, "private-machine-host-report.json");
  const outputDir = path.join(sandbox, "reports");

  try {
    const hostReport = await qualifiedHostReport();
    const hostBytes = `${JSON.stringify(hostReport, null, 2)}\n`;
    await writeFile(inputPath, JSON.stringify(acceptanceInput()), "utf8");
    await writeFile(hostReportPath, hostBytes, "utf8");

    const result = spawnSync(
      process.execPath,
      [
        RECORDER,
        "--record",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
        "--host-report",
        hostReportPath,
      ],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 0, result.stderr);
    const report = await readOnlyRecordedReport(outputDir);
    assert.equal(report.disposition, "pending");
    assert.deepEqual(report.runtime.hostQualification, {
      status: "qualified",
      evidenceSource: "operator-supplied-host-report-read-only",
      schemaVersion: "cockpit-host-qualification-v1",
      profile: "public-alpha",
      preflightSha256: hostReport.preflightSha256,
      reportSha256: createHash("sha256").update(hostBytes).digest("hex"),
      hardSafetyIssueCount: 0,
      fixtureMode: false,
      overrideEnabled: false,
      releaseEvidenceEligible: true,
      compatibilityIssueCount: 0,
      issuedAt: "2026-07-15T12:00:00Z",
    });
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes(hostReportPath), false);
    assert.equal(serialized.includes(sandbox), false);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("override, fixture, and stale-script host evidence are rejected without writing a report", async (t) => {
  const cases = [
    {
      name: "override-enabled evidence",
      override: { overrideEnabled: true, releaseEvidenceEligible: false },
      error: /release-evidence eligible|override-enabled/i,
    },
    {
      name: "missing override disposition",
      override: { overrideEnabled: undefined },
      error: /override-enabled/i,
    },
    {
      name: "compatibility mismatch count",
      override: { compatibilityIssueCount: 1 },
      error: /compatibilityIssueCount 0/i,
    },
    {
      name: "fixture evidence",
      override: { fixtureMode: true, releaseEvidenceEligible: false },
      error: /fixture-mode/i,
    },
    {
      name: "stale preflight revision",
      override: { preflightSha256: "0".repeat(64) },
      error: /different check-host-profile\.sh revision/i,
    },
  ];

  for (const fixture of cases) {
    await t.test(fixture.name, async () => {
      const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-host-reject-"));
      const inputPath = path.join(sandbox, "attestations.json");
      const hostReportPath = path.join(sandbox, "host-report.json");
      const outputDir = path.join(sandbox, "reports");
      try {
        await writeFile(inputPath, JSON.stringify(acceptanceInput()), "utf8");
        await writeFile(
          hostReportPath,
          JSON.stringify(await qualifiedHostReport(fixture.override)),
          "utf8",
        );
        const result = spawnSync(
          process.execPath,
          [
            RECORDER,
            "--record",
            "--input",
            inputPath,
            "--output-dir",
            outputDir,
            "--host-report",
            hostReportPath,
          ],
          { encoding: "utf8" },
        );

        assert.notEqual(result.status, 0);
        assert.match(result.stderr, fixture.error);
        await assert.rejects(readdir(outputDir), /ENOENT/);
      } finally {
        await rm(sandbox, { recursive: true, force: true });
      }
    });
  }
});

test("malformed supplied host evidence is rejected rather than downgraded to not-run", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-host-malformed-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const hostReportPath = path.join(sandbox, "host-report.json");
  const outputDir = path.join(sandbox, "reports");
  try {
    await writeFile(inputPath, JSON.stringify(acceptanceInput()), "utf8");
    await writeFile(hostReportPath, "{not-json", "utf8");
    const result = spawnSync(
      process.execPath,
      [
        RECORDER,
        "--record",
        "--input",
        inputPath,
        "--output-dir",
        outputDir,
        "--host-report",
        hostReportPath,
      ],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /not valid JSON/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("completed Doctor evidence accepts only exact non-fast public-alpha commands", async (t) => {
  const commands = [
    { command: "npm run doctor", accepted: true },
    { command: "npm run doctor -- --public-alpha", accepted: true },
    { command: "npm run doctor -- --fast", accepted: false },
    { command: "npm run doctor -- --full", accepted: false },
    { command: "npm run doctor -- --core", accepted: false },
    { command: " npm run doctor", accepted: false },
  ];

  for (const fixture of commands) {
    await t.test(fixture.command, async () => {
      const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-doctor-"));
      const inputPath = path.join(sandbox, "attestations.json");
      const outputDir = path.join(sandbox, "reports");
      try {
        const doctor = {
          status: "pass",
          command: fixture.command,
          result: {
            reference: "evidence/public-alpha-doctor.txt",
            sha256: "a".repeat(64),
          },
        };
        await writeFile(
          inputPath,
          JSON.stringify(acceptanceInput({
            doctor,
            statuses: (id) => id === "run-public-alpha-doctor" ? "pass" : "pending",
          })),
          "utf8",
        );
        const result = spawnSync(
          process.execPath,
          [RECORDER, "--record", "--input", inputPath, "--output-dir", outputDir],
          { encoding: "utf8" },
        );

        if (fixture.accepted) {
          assert.equal(result.status, 0, result.stderr);
          const report = await readOnlyRecordedReport(outputDir);
          assert.equal(report.doctor.command, fixture.command);
          assert.equal(report.disposition, "pending");
        } else {
          assert.notEqual(result.status, 0);
          assert.match(result.stderr, /must use exactly/i);
          await assert.rejects(readdir(outputDir), /ENOENT/);
        }
      } finally {
        await rm(sandbox, { recursive: true, force: true });
      }
    });
  }
});

test("release acceptance requires an explicit provenance disposition", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-provenance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");
  try {
    const input = acceptanceInput();
    delete input.provenance;
    await writeFile(inputPath, JSON.stringify(input), "utf8");
    const result = spawnSync(
      process.execPath,
      [RECORDER, "--record", "--input", inputPath, "--output-dir", outputDir],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /provenance.*explicitly record/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("a completed provenance approval is identity-, time-, evidence-, tree-, and commit-bound", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-provenance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");
  try {
    const input = acceptanceInput();
    input.provenance = {
      status: "pass",
      attester: "release-rights-owner",
      decisionRecordedAt: "2026-07-15T12:34:56Z",
      candidateTreeSha256: "b".repeat(64),
      reviewedHeadCommit: "c".repeat(40),
      evidence: {
        reference: "evidence/provenance-approval.json",
        sha256: "d".repeat(64),
      },
    };
    await writeFile(inputPath, JSON.stringify(input), "utf8");
    const result = spawnSync(
      process.execPath,
      [RECORDER, "--record", "--input", inputPath, "--output-dir", outputDir],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 0, result.stderr);
    const report = await readOnlyRecordedReport(outputDir);
    assert.deepEqual(report.provenance, input.provenance);
    assert.equal(report.disposition, "pending", "a different reviewed commit cannot pass");
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("completed provenance cannot omit its exact candidate-tree binding", async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "zb-release-acceptance-provenance-"));
  const inputPath = path.join(sandbox, "attestations.json");
  const outputDir = path.join(sandbox, "reports");
  try {
    const input = acceptanceInput();
    input.provenance = {
      status: "pass",
      attester: "release-rights-owner",
      decisionRecordedAt: "2026-07-15T12:34:56Z",
      reviewedHeadCommit: "c".repeat(40),
      evidence: {
        reference: "evidence/provenance-approval.json",
        sha256: "d".repeat(64),
      },
    };
    await writeFile(inputPath, JSON.stringify(input), "utf8");
    const result = spawnSync(
      process.execPath,
      [RECORDER, "--record", "--input", inputPath, "--output-dir", outputDir],
      { encoding: "utf8" },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /candidateTreeSha256/i);
    await assert.rejects(readdir(outputDir), /ENOENT/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});
