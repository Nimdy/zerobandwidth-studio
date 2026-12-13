// P00-T04: the bounded Lean export-check route. The provider runs the pinned checkers as its own children and records a
// verdict per check; it refuses a toolchain or export whose bytes differ from their pins BEFORE running anything; a
// fixture whose corrupted copy is accepted does not qualify; an exhausted budget is never a verdict. Admission refuses
// an unknown target, a missing install and a malformed request; the residency preflight sizes the proof profiles and
// refuses with the exact deficit. No test downloads or runs the real toolchain: fake checkers stand in for it, and the
// real runs are recorded evidence (docs/riemann/research/P00-lean-export-checks-2026-12-01.md).
import { test, mock, after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const previousRoot = process.env.RIEMANN_PROVIDER_ROOT;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => {
  process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
  if (previousRoot === undefined) delete process.env.RIEMANN_PROVIDER_ROOT; else process.env.RIEMANN_PROVIDER_ROOT = previousRoot;
  profiles.resetRuntimePolicyCache();
});

const jobs = await import("@/lib/projects/gpu-job-store");
const store = await import("@/lib/riemann/store-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const research = await import("@/lib/riemann/research-lanes-server");
const route = await import("@/lib/riemann/research/proof/lean-route");
const limits = await import("@/lib/riemann/limits");
const { prepareRiemannTask } = await import("@/lib/projects/model-residency");
const computationsRoute = await import("@/app/api/riemann/computations/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const PROVIDER = path.join(process.cwd(), "scripts", "riemann", "providers", "lean-provider.mjs");
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const prepared = { requirementId: "bounded-riemann-proof-fixture-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });

before(async () => {
  if (!(await proc.riemannScopeAvailable())) process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit";
});

function post(body, key = `lean-${randomUUID()}`) {
  return computationsRoute.POST(new Request(`${BASE}/api/riemann/computations`, { method: "POST", body: JSON.stringify({ apiVersion: V, ...body }), headers: { "content-type": "application/json", "idempotency-key": key } }));
}
async function call(promise) {
  const response = await promise;
  return { status: response.status, body: await response.json() };
}

// ---------------------------------------------------------------------------------------------------------------
// A fake toolchain: POSIX sh scripts standing in for the release binaries. Behaviour is baked into the script text.

const CANNED_EXPORT = [
  '{"meta":{"exporter":{"name":"lean4export","version":"3.1.0"},"format":{"version":"3.1.0"}}}',
  '{"in":1,"str":{"pre":0,"str":"zb_fixture_two_add_two"}}',
  '{"ie":1,"natVal":"4"}',
  '{"thm":{"all":[1],"levelParams":[],"name":1,"type":1,"value":1}}',
  '{"in":2,"str":{"pre":0,"str":"zb_fixture_add_comm"}}',
  '{"thm":{"all":[2],"levelParams":[],"name":2,"type":1,"value":1}}',
  '{"in":3,"str":{"pre":0,"str":"propext"}}',
  '{"axiom":{"isUnsafe":false,"levelParams":[],"name":3,"type":1}}',
].join("\n") + "\n";

const ACCEPT_LINE = {
  leanchecker: "Lean default kernel accepts the solution",
  "con-ron": "con-ron: accepted 3 declarations (--verified)",
  "con-leche": "con-leche: accepted 3 declarations (--verified)",
  nanoda: "Checked 3 declarations with no errors",
  lean4lean: "checked 3 declarations",
};
const BINARY = { leanchecker: "leanchecker", "con-ron": "con-ron", "con-leche": "con-leche", nanoda: "nanoda_bin", lean4lean: "lean4lean" };

/** behaviour: "honest" refuses the corruption; "gullible" accepts everything; "slow" sleeps past any test budget. */
function checkerScript(id, behaviour) {
  const file = id === "nanoda" ? 'f=$(sed -n \'s/.*"export_file_path":"\\([^"]*\\)".*/\\1/p\' "$1"); pp=$(sed -n \'s/.*"pp_output_path":"\\([^"]*\\)".*/\\1/p\' "$1"); printf "theorem zb_fixture_two_add_two : 2 + 2 = 4 := _\\n" > "$pp"' : 'for a in "$@"; do f=$a; done';
  if (behaviour === "slow") return `#!/bin/sh\nsleep 30\n`;
  const refusal = { leanchecker: "Lean default kernel rejects the solution: type mismatch", "con-ron": "con-ron: rejected: type mismatch", "con-leche": "con-leche: invalid: type mismatch", nanoda: "thread 'main' (1) panicked at src/tc.rs:955:71:", lean4lean: "uncaught exception: at zb_fixture_two_add_two: (kernel) declaration type mismatch" }[id];
  if (behaviour === "broken") return `#!/bin/sh\necho "Error: Failed to open pretty printer destination file"\nexit 1\n`;
  const refuse = behaviour === "honest" ? `if grep -q '"natVal":"5"' "$f"; then echo "${refusal}"; exit ${id === "nanoda" ? 101 : 1}; fi\n` : "";
  return `#!/bin/sh\n${file}\n${refuse}echo "${ACCEPT_LINE[id]}"\nexit 0\n`;
}

function fakeToolchain(behaviour = "honest") {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-lean-fake-"));
  const dist = path.join(root, "lean", "v4.35.0", "dist");
  mkdirSync(path.join(dist, "bin"), { recursive: true });
  writeFileSync(path.join(root, "lean", "v4.35.0", "provider.json"), "{}\n");
  const scripts = {
    lean: '#!/bin/sh\n# lean -o X.olean X.lean\n: > "$2"\n',
    leanexport: `#!/bin/sh\ncat <<'EOF'\n${CANNED_EXPORT}EOF\n`,
  };
  for (const id of Object.keys(BINARY)) scripts[BINARY[id]] = checkerScript(id, typeof behaviour === "string" ? behaviour : behaviour[id] ?? "honest");
  const files = [];
  for (const [name, text] of Object.entries(scripts)) {
    const p = path.join(dist, "bin", name);
    writeFileSync(p, text);
    chmodSync(p, 0o755);
    files.push({ path: `bin/${name}`, sha256: sha(Buffer.from(text)), size: Buffer.byteLength(text) });
  }
  return { root, dist, files };
}

function job(tool, overrides = {}) {
  return {
    schema: "riemann-lean-job/v1", runLabel: "test-lean", implementationCommit: null,
    budget: { maxWallSeconds: 60, maxRssBytes: 512 * 1024 * 1024, maxOutputBytes: 64 * 1024 * 1024 },
    governed: { schema: "riemann-governed-job/v1", purpose: "computation", configSha256: "a".repeat(64) },
    toolchain: { providerId: "lean/v4.35.0", distDir: tool.dist, files: tool.files },
    target: { targetId: "fixture/v1", kind: "fixture", axiomPolicy: "permitted", declarations: [...route.LEAN_FIXTURE.declarations], export: null },
    checkers: route.LEAN_CHECKERS.map((c) => c.id),
    ...overrides,
  };
}

function runProvider(descriptor) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-lean-attempt-"));
  writeFileSync(path.join(dir, "lean.json"), JSON.stringify(descriptor));
  const r = spawnSync(process.execPath, [...NODE_FLAGS, PROVIDER, "--attempt-dir", dir], { encoding: "utf8", timeout: 120_000 });
  const result = JSON.parse(readFileSync(path.join(dir, "result.json"), "utf8"));
  const report = existsSync(path.join(dir, "report.json")) ? JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8")) : null;
  const checks = existsSync(path.join(dir, "checks.ndjson")) ? readFileSync(path.join(dir, "checks.ndjson"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status: r.status, result, report, checks, dir };
}

// ---------------------------------------------------------------------------------------------------------------

test("the fixture: every honest checker accepts the export and refuses its corrupted copy (2 + 2 = 5), and the export file is removed", () => {
  const tool = fakeToolchain("honest");
  const out = runProvider(job(tool));
  assert.equal(out.status, 0, JSON.stringify(out.result));
  assert.equal(out.report.outcome, "completed");
  assert.equal(out.checks.length, 10);
  for (const c of out.checks) assert.equal(c.verdict, c.subject === "export" ? "accepted" : "rejected", JSON.stringify(c));
  assert.deepEqual(out.checks.map((c) => `${c.checker}:${c.subject}`).slice(0, 2), ["leanchecker:export", "leanchecker:corrupted"]);
  assert.equal(out.report.export.corruption.to, '"natVal":"5"');
  assert.deepEqual(out.report.inventory.axioms, ["propext"]);
  assert.deepEqual(out.report.inventory.targets.map((t) => [t.name, t.present, t.kind]), [["zb_fixture_two_add_two", true, "thm"], ["zb_fixture_add_comm", true, "thm"]]);
  assert.match(out.checks.find((c) => c.checker === "nanoda").statements, /zb_fixture_two_add_two : 2 \+ 2 = 4/);
  assert.equal(existsSync(path.join(out.dir, "export.ndjson")), false, "the export is not left in the attempt directory");
  assert.equal(existsSync(path.join(out.dir, "corrupted.ndjson")), false);
});

test("a checker that accepts the corrupted fixture does not qualify the pipeline: the outcome is completed_with_rejection", () => {
  const tool = fakeToolchain({ "con-ron": "gullible" });
  const out = runProvider(job(tool));
  assert.equal(out.report.outcome, "completed_with_rejection");
  const gullible = out.checks.find((c) => c.checker === "con-ron" && c.subject === "corrupted");
  assert.equal(gullible.verdict, "accepted");
});

test("a checker that fails to run is a checker error (inconclusive), never a refusal of the proof", () => {
  const tool = fakeToolchain({ nanoda: "broken" });
  const out = runProvider(job(tool));
  assert.equal(out.report.outcome, "completed_with_rejection", "its corrupted copy was not refused either, so the fixture does not qualify");
  const broken = out.checks.filter((c) => c.checker === "nanoda");
  assert.deepEqual(broken.map((c) => [c.verdict, c.reason]), [["inconclusive", "checker_error"], ["inconclusive", "checker_error"]]);
  const alone = runProvider(job(fakeToolchain({ nanoda: "broken" }), { checkers: ["nanoda"] }));
  assert.equal(alone.report.outcome, "completed_with_rejection");
});

test("a toolchain file that differs from its pin is refused before anything runs (no fixture, no checker)", () => {
  const tool = fakeToolchain("honest");
  const files = tool.files.map((f) => (f.path === "bin/leanchecker" ? { ...f, sha256: "0".repeat(64) } : f));
  const out = runProvider(job({ ...tool, files }));
  assert.equal(out.status, 5);
  assert.equal(out.result.code, "PROVIDER_DRIFT");
  assert.equal(out.report.outcome, "refused_drift");
  assert.equal(out.checks.length, 0);
  assert.equal(existsSync(path.join(out.dir, "ZbFixture.lean")), false, "nothing was elaborated");
  assert.equal(out.report.toolchain.files.find((f) => f.path === "bin/leanchecker").problem, "sha256");
});

test("a published export whose bytes differ from the pin is refused before any checker runs", () => {
  const tool = fakeToolchain("honest");
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-lean-export-"));
  const zst = path.join(dir, "x.ndjson.zst");
  // A real zstd frame of the canned export, made by node's zlib (the provider decompresses with the same).
  writeFileSync(zst, zlib.zstdCompressSync(Buffer.from(CANNED_EXPORT)));
  const target = { targetId: "test-published", kind: "published", axiomPolicy: "permitted", declarations: ["zb_fixture_two_add_two"], export: { path: zst, compressedSha256: sha(readFileSync(zst)), sha256: "b".repeat(64), bytes: Buffer.byteLength(CANNED_EXPORT) } };
  const out = runProvider(job(tool, { target, checkers: ["leanchecker"] }));
  assert.equal(out.result.code, "SOURCE_CHANGED");
  assert.equal(out.report.outcome, "refused_drift");
  assert.equal(out.checks.length, 0);
  // The same file with its true pins is checked.
  const ok = runProvider(job(tool, { target: { ...target, export: { ...target.export, sha256: sha(Buffer.from(CANNED_EXPORT)) } }, checkers: ["leanchecker", "nanoda"] }));
  assert.equal(ok.report.outcome, "completed", JSON.stringify(ok.result));
  assert.deepEqual(ok.checks.map((c) => c.verdict), ["accepted", "accepted"]);
});

test("an exhausted budget is resource_exhausted, never a verdict, and the run is truncated (exit 5)", () => {
  const tool = fakeToolchain({ leanchecker: "slow" });
  const out = runProvider(job(tool, { checkers: ["leanchecker"], budget: { maxWallSeconds: 3, maxRssBytes: 512 * 1024 * 1024, maxOutputBytes: 64 * 1024 * 1024 } }));
  assert.equal(out.status, 5);
  assert.equal(out.report.outcome, "truncated");
  assert.ok(out.checks.every((c) => c.verdict === "resource_exhausted" || c.verdict === "not_run"), JSON.stringify(out.checks.map((c) => c.verdict)));
});

test("the descriptor is validated: an unknown checker, a relative toolchain directory or a widened budget is refused (exit 2)", () => {
  const tool = fakeToolchain("honest");
  for (const bad of [
    job(tool, { checkers: ["leanchecker", "my-checker"] }),
    job({ ...tool, dist: "relative/dist" }),
    job(tool, { budget: { maxWallSeconds: 5 * 3600, maxRssBytes: 512 * 1024 * 1024, maxOutputBytes: 1024 * 1024 } }),
    job(tool, { target: { targetId: "fixture/v1", kind: "fixture", axiomPolicy: "permitted", declarations: ["x"], export: { path: "/x" } } }),
  ]) {
    const out = runProvider(bad);
    assert.equal(out.status, 2, JSON.stringify(out.result));
    assert.equal(out.result.code, "SPEC_INVALID");
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Admission and the worker

test("admission: the closed target and checker sets, a missing install is 503 with the repair, and nothing is admitted", async () => {
  process.env.RIEMANN_PROVIDER_ROOT = mkdtempSync(path.join(os.tmpdir(), "zb-lean-empty-"));
  for (const [body, status, code] of [
    [{ kind: "lean-export-check", target: "mathlib/everything" }, 422, "SPEC_INVALID"],
    [{ kind: "lean-export-check", target: "fixture/v1", checker: "leanchecker" }, 422, "SPEC_INVALID"],
    [{ kind: "lean-export-check", target: "grh-compact-solution@mit-20261125" }, 422, "SPEC_INVALID"],
    [{ kind: "lean-export-check", target: "grh-compact-solution@mit-20261125", checker: "coq" }, 422, "SPEC_INVALID"],
    [{ kind: "lean-export-check", target: "fixture/v1", count: "1" }, 400, "UNKNOWN_FIELD"],
    [{ kind: "lean-export-check", target: "fixture/v1" }, 503, "PROVIDER_UNAVAILABLE"],
  ]) {
    const r = await call(post(body));
    assert.equal(r.status, status, JSON.stringify([body, r.body]));
    assert.equal(r.body.error.code, code);
  }
  const missing = await call(post({ kind: "lean-export-check", target: "grh-compact-challenge@mit-20261125", checker: "leanchecker" }));
  assert.equal(missing.body.error.code, "PROVIDER_UNAVAILABLE");
  assert.match(missing.body.error.message, /acquire-lean\.sh/);
});

test("through the worker: a fixture run with a toolchain that is not the pinned release is refused by the provider, its drift report verified and kept", async () => {
  const tool = fakeToolchain("honest");
  process.env.RIEMANN_PROVIDER_ROOT = tool.root;
  const admitted = await call(post({ kind: "lean-export-check", target: "fixture/v1" }));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const run = admitted.body.run;
  assert.equal(run.computation, "lean-export-check");
  assert.equal(run.progressUnit, "checks");
  assert.equal(run.totalBytes, "10");
  const workerName = "riemann-lean-worker-test";
  const ctx = { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 1_000 };
  const claimed = jobs.claimNextGpuJob(ctx);
  assert.equal(claimed.id, run.jobId);
  let preparedWith = null;
  await executor.runRiemannTaskJob(claimed, ctx, { reserve, prepare: async (input) => { preparedWith = input; return prepared; }, pollMs: 50 });
  assert.equal(preparedWith.profileId, "proof-fixture-cpu/v1");
  assert.equal(preparedWith.limits.rssBytes, 2 * 1024 ** 3);
  assert.equal(preparedWith.limits.timeoutSeconds, 600);
  const done = store.getRun(run.runId);
  assert.equal(done.state, "failed");
  assert.equal(done.reason.details.reason, "toolchain_drift", JSON.stringify(done.reason));
  const report = await research.verifiedResearchReport(run.runId);
  assert.equal(report.report.outcome, "refused_drift");
  assert.equal(report.trialCount, 0);
});

test("the residency preflight sizes the proof profiles and refuses with the exact deficit; limits beyond a profile are refused", async () => {
  const export_ = limits.proofProfile("proof-export-cpu/v1");
  assert.equal(limits.budgetProfile("proof-export-cpu/v1"), null, "no experiment or byte job can ask for a proof profile");
  const base = { jobId: "j", scratchRoot: "/tmp", profileId: "proof-export-cpu/v1", limits: { rssBytes: Number(export_.maxRssBytes), scratchBytes: Number(export_.maxScratchBytes), threads: export_.threads, timeoutSeconds: export_.maxElapsedSeconds }, assertLive: () => undefined };
  const host = (gb) => ({ profileId: () => "dgx-spark", readHostMemory: () => ({ availableGb: gb }), scratchAvailableBytes: () => 100 * 1024 ** 3 });
  const ok = await prepareRiemannTask(base, host(64));
  assert.equal(ok.host.requiredBytes, 28 * 1024 ** 3);
  await assert.rejects(prepareRiemannTask(base, host(27)), (error) => error.code === "RESOURCE_UNAVAILABLE" && error.details.deficitBytes === 1024 ** 3);
  await assert.rejects(prepareRiemannTask({ ...base, limits: { ...base.limits, rssBytes: 21 * 1024 ** 3 } }, host(64)), (error) => error.code === "RESOURCE_UNAVAILABLE" && /closed profile budget/.test(error.message));
  await assert.rejects(prepareRiemannTask({ ...base, limits: { ...base.limits, timeoutSeconds: 14401 } }, host(64)), (error) => error.code === "RESOURCE_UNAVAILABLE");
  await assert.rejects(prepareRiemannTask({ ...base, profileId: "proof-fixture-cpu/v1" }, host(64)), (error) => error.code === "RESOURCE_UNAVAILABLE", "the export limits exceed the fixture profile");
});

test("the route's pins equal the dependency lock, and every published target names an acquired registry record", async () => {
  const lock = JSON.parse(readFileSync(path.join(process.cwd(), "scripts", "riemann", "dependency-lock.json"), "utf8"));
  const lean = lock.providers.find((p) => p.id === "lean/v4.35.0");
  assert.ok(lean, "lean/v4.35.0 is pinned in dependency-lock.json");
  assert.equal(lean.upstream.archive.sha256, route.LEAN_TOOLCHAIN_PIN.archive.sha256);
  assert.equal(lean.upstream.archive.size, route.LEAN_TOOLCHAIN_PIN.archive.size);
  assert.equal(lean.distManifestSha256, route.LEAN_TOOLCHAIN_PIN.distManifestSha256);
  for (const f of route.LEAN_TOOLCHAIN_PIN.files) assert.deepEqual(lean.verifiedFiles[f.path], { sha256: f.sha256, size: f.size }, f.path);
  const { SOURCE_RECORDS } = await import("@/lib/riemann/sources/registry");
  for (const t of route.LEAN_EXPORT_TARGETS.filter((x) => x.kind === "published")) {
    const record = SOURCE_RECORDS.find((r) => r.sourceId === t.sourceId);
    assert.ok(record, `${t.targetId} names ${t.sourceId}`);
    assert.match(record.locallyComputedSha256 ?? "", /^[0-9a-f]{64}$/);
  }
  const acquire = readFileSync(path.join(process.cwd(), "scripts", "riemann", "providers", "acquire-lean.sh"), "utf8");
  assert.ok(acquire.includes(route.LEAN_TOOLCHAIN_PIN.archive.sha256) && acquire.includes(route.LEAN_TOOLCHAIN_PIN.distManifestSha256));
  for (const t of route.LEAN_EXPORT_TARGETS.filter((x) => x.kind === "published")) assert.ok(acquire.includes(t.compressedSha256) && acquire.includes(t.uncompressedSha256), t.targetId);
});

test("report verification derives the outcome from the records: 'completed' over a refusal, an accepted corruption or an exhausted check is refused", async () => {
  const { canonicalizeJcs } = await import("@/lib/riemann/jcs");
  const target = route.leanExportTarget("fixture/v1");
  const config = {
    schema: "riemann-computation-config/v1", kind: "lean-export-check", provider: research.LEAN_PROVIDER_VERSION, targetId: target.targetId,
    target: research.leanTargetIdentity(target), checkers: route.LEAN_CHECKERS.map((c) => c.id),
    toolchain: { providerId: route.LEAN_TOOLCHAIN_PIN.providerId, distManifestSha256: route.LEAN_TOOLCHAIN_PIN.distManifestSha256, releaseCommit: route.LEAN_TOOLCHAIN_PIN.releaseCommit },
    budget: { profileId: "proof-fixture-cpu/v1" },
  };
  const configSha256 = "c".repeat(64);
  const ctx = { runId: "r1", research: { runId: "r1", kind: "computation", lane: "lean-export-check", protocolExperimentId: null, purpose: "computation", configSha256, config, createdAt: "x" }, experiment: null };
  const build = (verdictOf, outcome) => {
    const pairs = config.checkers.flatMap((c) => ["export", "corrupted"].map((subject) => ({ c, subject })));
    const records = pairs.map(({ c, subject }, index) => ({ schema: "riemann-lean-check/v1", index, checker: c, subject, verdict: verdictOf(c, subject) }));
    const lines = records.map((r) => Buffer.from(canonicalizeJcs(r)).toString("utf8"));
    const report = {
      schema: "riemann-lean-report/v1", runLabel: "run-r1",
      descriptor: { checkers: config.checkers, toolchain: { providerId: "lean/v4.35.0", files: route.LEAN_TOOLCHAIN_PIN.files.map((f) => ({ ...f })) }, target: { targetId: "fixture/v1", declarations: [...target.declarations], axiomPolicy: "permitted", export: null } },
      governed: { schema: "riemann-governed-job/v1", purpose: "computation", configSha256 },
      toolchain: { verified: true }, export: { kind: "fixture" },
      checks: { count: lines.length, ndjsonSha256: sha(lines.map((l) => `${l}\n`).join("")) },
      outcome,
    };
    return research.researchReportProblem(report, lines, ctx);
  };
  const honest = (c, subject) => (subject === "export" ? "accepted" : "rejected");
  assert.equal(build(honest, "completed"), null);
  assert.equal(build((c, s) => (c === "nanoda" && s === "export" ? "rejected" : honest(c, s)), "completed"), "outcome");
  assert.equal(build((c, s) => (c === "con-ron" ? "accepted" : honest(c, s)), "completed"), "outcome");
  assert.equal(build((c, s) => (c === "con-ron" ? "accepted" : honest(c, s)), "completed_with_rejection"), null);
  assert.equal(build((c, s) => (c === "lean4lean" ? "resource_exhausted" : honest(c, s)), "completed"), "outcome");
  assert.equal(build((c, s) => (c === "nanoda" && s === "export" ? "inconclusive" : honest(c, s)), "completed"), "outcome");
  assert.equal(build((c, s) => (c === "nanoda" && s === "export" ? "inconclusive" : honest(c, s)), "inconclusive"), null);
  assert.equal(build((c, s) => (c === "nanoda" && s === "corrupted" ? "inconclusive" : honest(c, s)), "inconclusive"), "outcome", "an unrefused corruption is a rejection of the pipeline");
});

// ---------------------------------------------------------------------------------------------------------------
// Evidence records (P00-T05/T06): recorded checks, the declaration index and the cards' evidence states

test("recorded checks, the index and the card evidence never claim more than the recorded runs show", async () => {
  const results = await import("@/lib/riemann/research/proof/lean-results");
  const { DECLARATION_INDEX } = await import("@/lib/riemann/research/proof/declaration-index");
  const { cardEvidence } = await import("@/lib/riemann/research/card-evidence");
  const { CARDS } = await import("@/lib/riemann/research/cards");
  const { THEOREMS } = await import("@/lib/riemann/sources/theorems");
  for (const r of results.RECORDED_LEAN_CHECKS) {
    assert.ok(route.leanExportTarget(r.targetId) && route.leanChecker(r.checker), JSON.stringify(r));
    assert.match(r.runId, /^[0-9a-f-]{36}$/, "every recorded check names its governed run");
    if (r.verdict === "not_run") assert.equal(r.reportSha256, null, "a run with no verdict has no report");
    else assert.match(r.reportSha256, /^[0-9a-f]{64}$/, "every verdict names its verified report");
    if (r.verdict === "accepted") assert.ok(r.verdictLine.length > 0, "an acceptance quotes the checker's line");
  }
  // A theorem reads "partial" locally only if a recorded checker accepted an export holding it, and never "passed".
  for (const t of THEOREMS) {
    assert.notEqual(t.localVerification, "passed");
    if (t.localVerification === "partial") {
      const s = results.exportCheckSummary(t.name);
      assert.ok(s && s.acceptedBy.length > 0, `${t.name} is partial with no recorded acceptance`);
      assert.match(t.localVerificationScope ?? "", /published export/);
    }
  }
  for (const d of DECLARATION_INDEX) {
    assert.match(d.location.revision, /^([0-9a-f]{40}|sha256:[0-9a-f]{64})$/, d.name);
    for (const cardId of d.usedBy) assert.ok(CARDS.some((c) => c.cardId === cardId), `${d.name} → ${cardId}`);
  }
  const evidence = cardEvidence();
  for (const c of CARDS) {
    const e = evidence.find((x) => x.cardId === c.cardId);
    assert.ok(e, `${c.cardId} has evidence states`);
    assert.deepEqual(e.statements.map((s) => s.theoremName).sort(), c.sourceStatements.map((s) => s.theoremName).sort());
    assert.deepEqual(e.mapping.map((m) => m.row), c.hypothesisMapping.map((_, i) => i));
    for (const o of c.openObligations) assert.equal(e.obligations.filter((x) => o.startsWith(x.obligation)).length, 1, `${c.cardId}: ${o.slice(0, 40)}`);
    for (const s of e.statements) {
      if (s.local === "local_export_checked") assert.ok((results.exportCheckSummary(s.theoremName)?.acceptedBy.length ?? 0) > 0, s.theoremName);
    }
  }
  // Bach's theorem is unread: its obligation cannot be closed and its mapping rows stay provisional.
  const mb = evidence.find((x) => x.cardId === "CARD-MILLER-BACH");
  assert.equal(mb.obligations.find((o) => o.obligation.startsWith("Retrieve and read Bach 1990")).status, "open");
  assert.ok(mb.mapping.slice(0, 2).every((m) => m.state === "provisional_unread_source"));
  assert.equal(CARDS.find((c) => c.cardId === "CARD-MILLER-BACH").decisionStatus, "provisional");
});

// ---------------------------------------------------------------------------------------------------------------
// The development record vs this installation (deploy-252 walkthrough, defects 1, 2 and 4)

test("the development record holds the four deploy-251 runs exactly, and summarises all five checkers as accepting the solution export", async () => {
  const results = await import("@/lib/riemann/research/proof/lean-results");
  const byRun = (id) => results.RECORDED_LEAN_CHECKS.filter((r) => r.runId === id);
  const expect = [
    ["187fad56-6625-4acc-8a57-d310948c36ba", "grh-compact-solution@mit-20261125", "leanchecker", "11c237be9aa4f77238f7e33c2118b94d21a8d1150df6636aa94c30c4f3d74f4e", 1705.575],
    ["eb748f22-dcb4-44e6-bbc6-28def1a367aa", "grh-compact-solution@mit-20261125", "lean4lean", "4225c14461230b7a01d004d86d05d9a35b2926badfea4ff00d6bf234224f6064", 1683.954],
    ["ec11d2cb-323a-446e-aec6-cc223c78ec4f", "grh-compact-solution@mit-20261125", "nanoda", "6767b9bc1c0d3483c30c0d5da9b6c0db385bfa86f209b971981e849b02513de1", 1300.749],
    ["43074a30-006e-4ac3-958e-2a52da77844f", "grh-compact-challenge@mit-20261125", "nanoda", "80a0c6aa1af8bc72594f9ef6feb3bfd09177f98fffb39d350f7d89ba2bce8349", 30.405],
  ];
  for (const [runId, targetId, checker, reportSha256, reportWallSeconds] of expect) {
    const [row, ...extra] = byRun(runId);
    assert.equal(extra.length, 0, runId);
    assert.deepEqual([row.targetId, row.checker, row.subject, row.verdict, row.reportSha256, row.reportWallSeconds, row.implementationCommit], [targetId, checker, "export", "accepted", reportSha256, reportWallSeconds, "5bf9bcfa"], runId);
  }
  assert.match(results.axiomPolicyText("grh-compact-solution@mit-20261125", "nanoda"), /Permitted axioms only \(propext, Classical\.choice, Quot\.sound\), enforced by nanoda/);
  assert.match(results.axiomPolicyText("grh-compact-solution@mit-20261125", "lean4lean"), /lean4lean does not enforce it/);
  assert.match(results.axiomPolicyText("grh-compact-challenge@mit-20261125", "nanoda"), /Every axiom permitted: the challenge's proofs are sorry/);
  assert.match(results.checkScopeText("grh-compact-solution@mit-20261125"), /^Locally checked published export, not a source rebuild\./);
  const s = results.exportCheckSummary("riemannHypothesis");
  assert.deepEqual([...s.acceptedBy].sort(), ["con-leche", "con-ron", "lean4lean", "leanchecker", "nanoda"]);
  assert.deepEqual(s.notCompleted, [], "the cancelled nanoda row is superseded by its accepted follow-on, not counted as both");
  assert.ok(!results.LEAN_ROUTE_STEPS_NOT_VERIFIED.some((step) => /leanchecker|lean4lean|nanoda/.test(step.step)), "checks that have run are no longer listed as not verified");
});

test("THE LADDER IS THIS INSTALLATION'S: with no local report nothing is done or checked here; a verified local report alone moves a step (mutation-checked)", async () => {
  const results = await import("@/lib/riemann/research/proof/lean-results");
  const fresh = results.verificationLadder([]);
  assert.deepEqual(fresh.map((s) => s.state), ["not_run", "done_external", "not_run", "blocked", "not_run", "not_run", "not_run"]);
  for (const step of fresh) for (const r of results.RECORDED_LEAN_CHECKS) assert.ok(!step.detail.includes(r.runId.slice(0, 8)), `step ${step.step} cites development run ${r.runId.slice(0, 8)}`);
  assert.equal(results.localDeclarationCheck("riemannHypothesis", []), "Not run on this installation");

  const body = (targetId, axiomPolicy, verdicts, extra = {}) => ({
    reportSha256: "6".repeat(64),
    report: { schema: "riemann-lean-report/v1", outcome: "completed", wallMs: 30405, finishedAt: "2026-12-02T01:06:10.582Z", descriptor: { target: { targetId, axiomPolicy } },
      axiomPolicy: { enforcedBy: axiomPolicy === "permitted" ? "nanoda" : null }, checks: { count: verdicts.length, verdicts }, ...extra },
  });
  const accepted = (checker) => ({ checker, subject: "export", verdict: "accepted" });
  const RUN_A = "aaaaaaaa-1111-4222-8333-444444444444";
  const nanoda = results.localChecksFromReport(RUN_A, body("grh-compact-solution@mit-20261125", "permitted", [accepted("nanoda")]));
  assert.equal(nanoda.length, 1);
  assert.deepEqual([nanoda[0].targetId, nanoda[0].checker, nanoda[0].axiomPolicy, nanoda[0].axiomsEnforcedBy, nanoda[0].reportWallSeconds], ["grh-compact-solution@mit-20261125", "nanoda", "permitted", "nanoda", 30.405]);
  const one = results.verificationLadder(nanoda);
  assert.deepEqual(one.map((s) => s.state), ["done_local", "done_external", "not_run", "blocked", "partial_local", "partial_local", "not_run"]);
  assert.match(one[5].detail, /^1 of 5 checkers accepted compact-solution\.ndjson\.zst here \(nanoda; runs aaaaaaaa\)/);
  assert.match(results.localDeclarationCheck("riemannHypothesis", nanoda), /on this installation: .* accepted by nanoda \(runs aaaaaaaa\)\. Not a source rebuild/);
  const five = ["leanchecker", "con-ron", "con-leche", "nanoda", "lean4lean"].flatMap((c, i) => results.localChecksFromReport(`${i}aaaaaaa-1111-4222-8333-444444444444`, body("grh-compact-solution@mit-20261125", "permitted", [accepted(c)])));
  assert.equal(results.verificationLadder(five)[5].state, "done_local", "all five accepting here is the replay done here");
  const challenge = results.localChecksFromReport(RUN_A, body("grh-compact-challenge@mit-20261125", "all", [accepted("nanoda")]));
  const c = results.verificationLadder(challenge);
  assert.equal(c[2].state, "partial_local");
  assert.equal(c[4].state, "not_run", "a challenge acceptance with every axiom permitted is no axiom check");
  assert.match(c[2].detail, /well-typed statements, not proof/);

  // A report the page cannot account for gives no rows, so it can never mark a step done here.
  assert.deepEqual(results.localChecksFromReport(RUN_A, body("grh-compact-solution@mit-20261125", "permitted", [accepted("nanoda")], { outcome: "completed_with_rejection" })), [], "outcome disagrees with the verdicts");
  assert.deepEqual(results.localChecksFromReport(RUN_A, body("grh-compact-solution@mit-20261125", "permitted", [accepted("coq")])), [], "an unknown checker");
  assert.deepEqual(results.localChecksFromReport(RUN_A, body("mathlib/everything", "permitted", [accepted("nanoda")])), [], "an unknown target");
  assert.deepEqual(results.localChecksFromReport(RUN_A, { ...body("grh-compact-solution@mit-20261125", "permitted", [accepted("nanoda")]), reportSha256: null }), [], "no verified report digest");
  const wrongCount = body("grh-compact-solution@mit-20261125", "permitted", [accepted("nanoda")]);
  wrongCount.report.checks.count = 2;
  assert.deepEqual(results.localChecksFromReport(RUN_A, wrongCount), [], "a count that disagrees with the verdict list");
});

test("a Run-a-check request is built only from the closed sets, and its cost is stated before admission", () => {
  assert.deepEqual(route.buildLeanCheckRequest("fixture/v1", "nanoda"), { ok: true, request: { apiVersion: V, kind: "lean-export-check", target: "fixture/v1" } }, "the fixture takes no checker");
  assert.deepEqual(route.buildLeanCheckRequest("grh-compact-solution@mit-20261125", "lean4lean"), { ok: true, request: { apiVersion: V, kind: "lean-export-check", target: "grh-compact-solution@mit-20261125", checker: "lean4lean" } });
  assert.equal(route.buildLeanCheckRequest("grh-compact-solution@mit-20261125", null).ok, false);
  assert.equal(route.buildLeanCheckRequest("grh-compact-solution@mit-20261125", "coq").ok, false);
  assert.equal(route.buildLeanCheckRequest("mathlib/everything", "nanoda").ok, false);
  assert.match(route.leanCheckCost("grh-compact-solution@mit-20261125"), /^proof-export-cpu\/v1: needs about 28 GiB of free host memory and 9 GiB of scratch, and takes about 20–30 minutes per checker/);
  assert.match(route.leanCheckCost("fixture/v1"), /^Small: proof-fixture-cpu\/v1/);
});

test("RESULTS BY LANE: GET /api/riemann/results?lane=lean-export-check lists this installation's checks and nothing else (mutation-checked)", async () => {
  const resultsRoute = await import("@/app/api/riemann/results/route");
  const tool = fakeToolchain("honest");
  process.env.RIEMANN_PROVIDER_ROOT = tool.root;
  const admitted = await call(post({ kind: "lean-export-check", target: "fixture/v1" }));
  assert.equal(admitted.status, 202, JSON.stringify(admitted.body));
  const lean = admitted.body.run.runId;
  const get = async (query) => call(resultsRoute.GET(new Request(`${BASE}/api/riemann/results${query}`)));
  const byLane = await get("?lane=lean-export-check&limit=100");
  assert.equal(byLane.status, 200, JSON.stringify(byLane.body));
  assert.ok(byLane.body.items.some((i) => i.runId === lean), "the admitted check is listed");
  assert.ok(byLane.body.items.every((i) => i.lane === "lean-export-check"), "only the lane's runs");
  const other = await get("?lane=zeta-zeros&limit=100");
  assert.ok(!other.body.items.some((i) => i.runId === lean), "another lane does not list it");
  const bad = await get("?lane=..%2Fetc");
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, "SPEC_INVALID");
});

test("the proof-check capability reason names source replay and points to the lean-export-check lane", async () => {
  const { PROOF_CHECK_UNAVAILABLE_REASON } = await import("@/lib/riemann/job-server");
  assert.match(PROOF_CHECK_UNAVAILABLE_REASON, /proof-check operation: rebuilding a proof from its source/);
  assert.match(PROOF_CHECK_UNAVAILABLE_REASON, /lean-export-check computation: POST \/api\/riemann\/computations/);
});
