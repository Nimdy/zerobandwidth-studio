// Riemann research records over HTTP, called as Next calls the routes: server-generated fixtures (deterministic,
// bounded, idempotent), the artifact list's keyset pages, immutable dataset revisions with drift refusal, frozen
// experiment revisions, and benchmark-run admission (idempotency, RUN_ACTIVE, drift and the held-out guard). The GPU
// worker is never started: its wake is replaced. Isolated database and storage (tests/setup.mjs).
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

let wakes = 0;
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => { wakes += 1; } } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const { generateFixture } = await import("@/lib/riemann/datasets/index");
const { proxy } = await import("@/proxy");
const { NextRequest } = await import("next/server.js");
const uploadsRoute = await import("@/app/api/riemann/uploads/route");
const bytesRoute = await import("@/app/api/riemann/uploads/[id]/bytes/route");
const artifactsRoute = await import("@/app/api/riemann/artifacts/route");
const artifactRoute = await import("@/app/api/riemann/artifacts/[id]/route");
const fixturesRoute = await import("@/app/api/riemann/fixtures/route");
const generatorsRoute = await import("@/app/api/riemann/fixtures/generators/route");
const datasetsRoute = await import("@/app/api/riemann/datasets/route");
const revisionsRoute = await import("@/app/api/riemann/datasets/[id]/revisions/route");
const experimentsRoute = await import("@/app/api/riemann/experiments/route");
const experimentRunsRoute = await import("@/app/api/riemann/experiments/[id]/runs/route");
const reportRoute = await import("@/app/api/riemann/runs/[id]/report/route");
const trialsRoute = await import("@/app/api/riemann/runs/[id]/trials/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const key = (label) => `${label}-${randomUUID()}`;
/** A fresh fixture seed: a canonical decimal Count. */
const nseed = () => String(BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 15)}`));
function post(pathname, body, headers = {}) {
  return new Request(`${BASE}${pathname}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(promise) {
  const response = await promise;
  const body = await response.json();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(body.apiVersion, V);
  assert.match(body.requestId, /^[0-9a-f-]{36}$/);
  return { status: response.status, body };
}
const counts = () => ({
  runs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n,
  jobs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n,
});

async function fixture(generatorId = "structured-text", seed = String(Math.floor(Math.random() * 1e12)), byteLength = "3000", k = key("fixture")) {
  const r = await call(fixturesRoute.POST(post("/api/riemann/fixtures", { apiVersion: V, generatorId, seed, byteLength }, { "idempotency-key": k })));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.artifact;
}

async function upload(bytes) {
  const created = await uploadsRoute.POST(post("/api/riemann/uploads", { apiVersion: V, declaredBytes: String(bytes.length), purpose: "input" }, { "idempotency-key": key("upload") }));
  const { upload: u } = await created.json();
  const put = await bytesRoute.PUT(new Request(`${BASE}/x`, { method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) } }), params(u.uploadId));
  assert.equal(put.status, 201);
  return (await put.json()).artifact;
}

async function dataset(label = "bench set") {
  const r = await call(datasetsRoute.POST(post("/api/riemann/datasets", { apiVersion: V, label, purpose: "benchmark" })));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.dataset;
}

async function revision(datasetId, entries, { parent = null, splitRule = { seed: "split-1", heldOutFraction: 0, developmentFraction: 0 } } = {}) {
  return call(revisionsRoute.POST(post(`/api/riemann/datasets/${datasetId}/revisions`, { apiVersion: V, expectedParentRevisionId: parent, entries, splitRule }), params(datasetId)));
}

const entryOf = (artifact, family = "text", sourceGroup = `g/${artifact.artifactId.slice(0, 8)}`) => ({ artifactId: artifact.artifactId, expectedSha256: artifact.sha256, family, sourceGroup });

async function experiment(datasetRevisionId, overrides = {}) {
  return call(experimentsRoute.POST(post("/api/riemann/experiments", {
    apiVersion: V, hypothesisId: "H-CMP-1", datasetRevisionId, arms: ["raw/v1", "zstd/v1@3"], repetitions: 1, seed: "7", purpose: "development",
    budget: { profileId: "baseline-cpu/v1" }, ...overrides,
  })));
}

function runRequest(experimentRevisionId, k) {
  return experimentRunsRoute.POST(post(`/api/riemann/experiments/${experimentRevisionId}/runs`, { apiVersion: V }, { "idempotency-key": k }), params(experimentRevisionId));
}

/** Make one published object writable and replace its bytes (or move it away), returning a restore function. */
function tamper(locator, mode) {
  const file = storage.resolveLocator(locator);
  const original = readFileSync(file);
  if (mode === "missing") {
    renameSync(file, `${file}.moved`);
    return () => renameSync(`${file}.moved`, file);
  }
  chmodSync(file, 0o600);
  const changed = Buffer.from(original);
  changed[0] ^= 0x01;
  writeFileSync(file, changed);
  return () => { writeFileSync(file, original); chmodSync(file, 0o400); };
}

test("fixture generators are listed with their bounds; a fixture is deterministic, bounded, idempotent and published with its provenance", async () => {
  const generators = await call(generatorsRoute.GET());
  assert.equal(generators.status, 200);
  const byId = Object.fromEntries(generators.body.items.map((g) => [g.generatorId, g]));
  assert.ok(byId["random-bytes"]);
  assert.deepEqual(Object.keys(byId["random-bytes"]).sort(), ["description", "family", "generatorId", "maxBytes", "version"]);
  assert.match(byId["random-bytes"].maxBytes, /^[1-9][0-9]*$/);
  assert.ok(BigInt(byId["random-bytes"].maxBytes) <= BigInt(256 * 1024 * 1024), "never above 256 MiB per fixture");
  assert.ok(BigInt(byId["zstd-compressed-text"].maxBytes) < BigInt(byId["random-bytes"].maxBytes));

  const seed = String(Date.now());
  const k = key("fx");
  const a = await fixture("random-bytes", seed, "4096", k);
  assert.equal(a.kind, "opaque-source");
  assert.equal(a.byteLength, "4096");
  assert.deepEqual(a.provenance, { generatorId: "random-bytes", version: 1, seed, byteLength: "4096" });
  assert.equal(a.sha256, sha(generateFixture("random-bytes", 1, seed, 4096).bytes), "the published bytes are the generator's");
  const replay = await fixture("random-bytes", seed, "4096", k);
  assert.equal(replay.artifactId, a.artifactId, "the same key and request replay the original artifact");
  const again = await fixture("random-bytes", seed, "4096", key("fx2"));
  assert.notEqual(again.artifactId, a.artifactId);
  assert.equal(again.sha256, a.sha256, "same generator, version, seed and length give the same SHA-256");
  const other = await fixture("random-bytes", `${seed}1`, "4096");
  assert.notEqual(other.sha256, a.sha256);
  const download = await artifactRoute.GET(new Request(`${BASE}/x`), params(a.artifactId));
  assert.equal(sha(Buffer.from(await download.arrayBuffer())), a.sha256);

  const conflict = await call(fixturesRoute.POST(post("/api/riemann/fixtures", { apiVersion: V, generatorId: "random-bytes", seed, byteLength: "4097" }, { "idempotency-key": k })));
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  const before = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n;
  for (const [body, status, code] of [
    [{ generatorId: "random-bytes", seed, byteLength: String(BigInt(byId["random-bytes"].maxBytes) + BigInt(1)) }, 413, "PAYLOAD_LIMIT"],
    [{ generatorId: "zstd-compressed-text", seed, byteLength: String(BigInt(byId["zstd-compressed-text"].maxBytes) + BigInt(1)) }, 413, "PAYLOAD_LIMIT"],
    [{ generatorId: "random-bytes", seed: 7, byteLength: "10" }, 422, "SPEC_INVALID"],
    [{ generatorId: "random-bytes", seed: "07", byteLength: "10" }, 422, "SPEC_INVALID"],
    [{ generatorId: "random-bytes", seed, byteLength: "1e3" }, 422, "SPEC_INVALID"],
    [{ generatorId: "lz4-bytes", seed, byteLength: "10" }, 422, "SPEC_INVALID"],
    [{ generatorId: "random-bytes", seed, byteLength: "10", path: "/etc/passwd" }, 400, "UNKNOWN_FIELD"],
  ]) {
    const r = await call(fixturesRoute.POST(post("/api/riemann/fixtures", { apiVersion: V, ...body }, { "idempotency-key": key("bad") })));
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.equal(r.body.error.code, code);
  }
  const missingKey = await call(fixturesRoute.POST(post("/api/riemann/fixtures", { apiVersion: V, generatorId: "random-bytes", seed, byteLength: "10" })));
  assert.equal(missingKey.status, 422);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n, before, "a refusal publishes nothing");
});

test("the new JSON writes keep the browser-origin rule: another site's writes and a non-JSON body are refused before the route", () => {
  const tunnel = (pathname, extra) => new NextRequest(`http://localhost:3000${pathname}`, {
    method: "POST", headers: { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "content-type": "application/json", "content-length": "64", ...extra },
  });
  const id = randomUUID();
  for (const pathname of ["/api/riemann/fixtures", "/api/riemann/datasets", `/api/riemann/datasets/${id}/revisions`, "/api/riemann/experiments", `/api/riemann/experiments/${id}/runs`]) {
    assert.equal(proxy(tunnel(pathname, {})), undefined, `${pathname}: the Studio's own JSON write passes`);
    assert.equal(proxy(tunnel(pathname, { "sec-fetch-site": "cross-site", origin: "https://evil.invalid" }))?.status, 403, `${pathname}: cross-site`);
    assert.equal(proxy(tunnel(pathname, { "content-type": "text/plain;charset=UTF-8" }))?.status, 415, `${pathname}: text/plain`);
    assert.equal(proxy(tunnel(pathname, { host: "rebind.invalid:3001", origin: "http://rebind.invalid:3001" }))?.status, 403, `${pathname}: rebound host`);
  }
});

test("the artifact list pages newest first by keyset, filtered by kind, with provenance; a foreign cursor is refused", async () => {
  const made = [await fixture("zeros", "1", "100"), await fixture("zeros", "2", "101"), await fixture("zeros", "3", "102")];
  const plain = await upload(Buffer.from(`listed ${randomUUID()}`));
  const seen = [];
  let cursor = null;
  do {
    const r = await call(artifactsRoute.GET(new Request(`${BASE}/api/riemann/artifacts?kind=opaque-source&limit=2${cursor ? `&cursor=${cursor}` : ""}`)));
    assert.equal(r.status, 200);
    assert.ok(r.body.items.length <= 2);
    for (const item of r.body.items) {
      assert.deepEqual(Object.keys(item).sort(), ["artifactId", "byteLength", "createdAt", "kind", "label", "owner", "provenance", "sha256"]);
      assert.equal(item.kind, "opaque-source");
    }
    seen.push(...r.body.items);
    cursor = r.body.nextCursor;
  } while (cursor);
  const ids = seen.map((i) => i.artifactId);
  assert.equal(new Set(ids).size, ids.length, "no artifact repeats across pages");
  for (const a of [...made, plain]) assert.ok(ids.includes(a.artifactId));
  assert.ok(ids.indexOf(plain.artifactId) < ids.indexOf(made[0].artifactId), "newest first");
  const listedFixture = seen.find((i) => i.artifactId === made[1].artifactId);
  assert.deepEqual(listedFixture.provenance, { generatorId: "zeros", version: 1, seed: "2", byteLength: "101" });
  assert.match(listedFixture.label, /zeros v1/);
  const listedUpload = seen.find((i) => i.artifactId === plain.artifactId);
  assert.equal(listedUpload.provenance, null);
  assert.equal(listedUpload.label, null);
  const first = await call(artifactsRoute.GET(new Request(`${BASE}/api/riemann/artifacts?kind=opaque-source&limit=1`)));
  const foreign = await call(artifactsRoute.GET(new Request(`${BASE}/api/riemann/artifacts?kind=zre&cursor=${first.body.nextCursor}`)));
  assert.equal(foreign.status, 422);
  assert.equal((await call(artifactsRoute.GET(new Request(`${BASE}/api/riemann/artifacts?kind=nonsense`)))).status, 422);
  assert.equal((await call(artifactsRoute.GET(new Request(`${BASE}/api/riemann/artifacts?limit=101`)))).status, 422);
});

test("a dataset revision is immutable: splits from the frozen rule, identical content replays, a change is a new revision on the current head", async () => {
  const files = [];
  for (let i = 0; i < 6; i++) files.push(await fixture("structured-text", nseed(), "2000"));
  const ds = await dataset("six texts");
  assert.deepEqual(Object.keys(ds).sort(), ["createdAt", "datasetId", "label", "purpose"]);
  const entries = files.map((f, i) => entryOf(f, "text", `group/${i}`));
  const rule = { seed: "rule-a", heldOutFraction: 0.2, developmentFraction: 0.2 };
  const r1 = await revision(ds.datasetId, entries, { splitRule: rule });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  const rev1 = r1.body.revision;
  assert.match(rev1.manifestSha256, /^[0-9a-f]{64}$/);
  assert.equal(rev1.parentRevisionId, null);
  assert.equal(rev1.entries.length, 6);
  const splits = new Set(rev1.entries.map((e) => e.split));
  assert.deepEqual([...splits].sort(), ["development", "held_out", "train"]);
  for (const e of rev1.entries) {
    assert.equal(e.fileId, `text/${e.artifactId}`);
    assert.equal(e.expectedSha256, files.find((f) => f.artifactId === e.artifactId).sha256);
  }
  assert.deepEqual(rev1.splitRule, rule);

  const replay = await revision(ds.datasetId, [...entries].reverse(), { splitRule: rule });
  assert.equal(replay.status, 201);
  assert.equal(replay.body.revision.revisionId, rev1.revisionId, "identical content is the same immutable revision");

  const stale = await revision(ds.datasetId, entries, { splitRule: { ...rule, seed: "rule-b" } });
  assert.equal(stale.status, 409, "a change must name the current head as its parent");
  assert.equal(stale.body.error.code, "STALE_REVISION");
  assert.equal(stale.body.error.details.latestRevisionId, rev1.revisionId);
  const r2 = await revision(ds.datasetId, entries, { parent: rev1.revisionId, splitRule: { ...rule, seed: "rule-b" } });
  assert.equal(r2.status, 201);
  assert.notEqual(r2.body.revision.manifestSha256, rev1.manifestSha256);
  assert.equal(r2.body.revision.parentRevisionId, rev1.revisionId);
  const branch = await revision(ds.datasetId, entries.slice(1), { parent: rev1.revisionId, splitRule: rule });
  assert.equal(branch.status, 409, "the old head cannot be extended twice");

  const list = await call(datasetsRoute.GET(new Request(`${BASE}/api/riemann/datasets`)));
  const listed = list.body.items.find((i) => i.dataset.datasetId === ds.datasetId);
  assert.equal(listed.latestRevision.revisionId, r2.body.revision.revisionId);
  const revisions = await call(revisionsRoute.GET(new Request(`${BASE}/x`), params(ds.datasetId)));
  assert.deepEqual(revisions.body.items.map((r) => r.revisionId).sort(), [rev1.revisionId, r2.body.revision.revisionId].sort());
  const empty = await dataset("never revised");
  assert.equal((await call(datasetsRoute.GET(new Request(`${BASE}/api/riemann/datasets`)))).body.items.find((i) => i.dataset.datasetId === empty.datasetId).latestRevision, null);

  // The record itself refuses rewriting, whatever the caller.
  assert.throws(() => cockpitDb().prepare("UPDATE riemann_dataset_revisions SET manifest_sha256 = ? WHERE id = ?").run("0".repeat(64), rev1.revisionId), /append-only/);
  assert.throws(() => cockpitDb().prepare("DELETE FROM riemann_dataset_revisions WHERE id = ?").run(rev1.revisionId), /append-only/);
  assert.throws(() => cockpitDb().prepare("UPDATE riemann_datasets SET label = 'x' WHERE id = ?").run(ds.datasetId), /append-only/);
});

test("a revision names the drifted artifact: a changed or missing stored object, an unknown artifact or a wrong digest is refused and records nothing", async () => {
  const good = await upload(Buffer.from(`good ${randomUUID()}`.repeat(50)));
  const bad = await upload(Buffer.from(`bad ${randomUUID()}`.repeat(50)));
  const ds = await dataset("drift");
  const before = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_dataset_revisions").get().n;
  for (const mode of ["changed", "missing"]) {
    const restore = tamper(store.getArtifact(bad.artifactId).locator, mode);
    try {
      const r = await revision(ds.datasetId, [entryOf(good), entryOf(bad)]);
      assert.equal(r.status, 409, `${mode}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.code, "SOURCE_CHANGED");
      assert.equal(r.body.error.details.reason, "manifest_drift");
      assert.equal(r.body.error.details.artifactId, bad.artifactId);
      assert.equal(r.body.error.details.kind, mode === "missing" ? "missing" : "sha256");
      assert.ok(!JSON.stringify(r.body).includes(storage.riemannRoots().root), "no host path");
    } finally { restore(); }
  }
  const unknown = await revision(ds.datasetId, [entryOf(good), { ...entryOf(bad), artifactId: randomUUID() }]);
  assert.equal(unknown.status, 404);
  const digest = await revision(ds.datasetId, [{ ...entryOf(good), expectedSha256: "f".repeat(64) }]);
  assert.equal(digest.status, 409);
  assert.equal(digest.body.error.details.artifactId, good.artifactId);
  const hostPath = await revision(ds.datasetId, [{ ...entryOf(good), sourceGroup: "/etc/passwd" }]);
  assert.equal(hostPath.status, 422);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_dataset_revisions").get().n, before);
  assert.equal((await revision(ds.datasetId, [entryOf(good), entryOf(bad)])).status, 201, "restored bytes are accepted again");
});

test("experiments: only a harnessed lane is admitted, arms are checked, and a frozen configuration is one revision", async () => {
  const f = [await fixture("monotone-u32le", nseed(), "4096"), await fixture("monotone-u32le", nseed(), "4096")];
  const ds = await dataset("experiment set");
  const rev = (await revision(ds.datasetId, f.map((a, i) => entryOf(a, "ints", `g/${i}`)))).body.revision;
  const created = await experiment(rev.revisionId);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const e = created.body.experimentRevision;
  assert.equal(e.hypothesisId, "H-CMP-1");
  assert.match(e.configSha256, /^[0-9a-f]{64}$/);
  assert.equal(e.datasetRevisionId, rev.revisionId);
  assert.equal(e.manifestSha256, rev.manifestSha256);
  assert.deepEqual(e.arms, ["raw/v1", "zstd/v1@3"]);
  assert.equal(e.baselineArmId, "zstd/v1@3");
  assert.deepEqual(e.splits, ["development", "train"], "development never evaluates held_out");
  assert.equal(e.purpose, "development");
  const same = await experiment(rev.revisionId, { arms: ["zstd/v1@3", "raw/v1"] });
  assert.equal(same.body.experimentRevision.experimentRevisionId, e.experimentRevisionId, "the same frozen configuration is the same revision");
  const different = await experiment(rev.revisionId, { repetitions: 2 });
  assert.notEqual(different.body.experimentRevision.configSha256, e.configSha256);

  // A frozen-protocol lane takes no dataset revision, arms or repetitions: sent with them it is UNKNOWN_FIELD.
  for (const hypothesisId of ["H-ARITH-1", "H-PRIM-1", "H-SPEC-1"]) {
    const r = await experiment(rev.revisionId, { hypothesisId });
    assert.equal(r.status, 400, hypothesisId);
    assert.equal(r.body.error.code, "UNKNOWN_FIELD");
  }
  const closed = await experiment(rev.revisionId, { hypothesisId: "H-CRYPTO-1" });
  assert.equal(closed.status, 503);
  assert.equal(closed.body.error.code, "PROVIDER_UNAVAILABLE");
  assert.equal(closed.body.error.details.reason, "harness_not_built");
  assert.equal(closed.body.error.message, "Closed: no construction (P10 disposition, 2026-12-01)");
  for (const [overrides, status, code] of [
    [{ hypothesisId: "H-NOPE-1" }, 422, "SPEC_INVALID"],
    [{ arms: ["lz4/v1"] }, 422, "CODEC_UNSUPPORTED"],
    [{ arms: ["zstd/v1@4"] }, 422, "CODEC_UNSUPPORTED"],
    [{ arms: ["raw/v1", "raw/v1"] }, 422, "SPEC_INVALID"],
    [{ repetitions: 21 }, 422, "SPEC_INVALID"],
    [{ repetitions: 0 }, 422, "SPEC_INVALID"],
    [{ seed: 7 }, 422, "SPEC_INVALID"],
    [{ purpose: "tuning" }, 422, "SPEC_INVALID"],
    [{ budget: { profileId: "huge" } }, 422, "SPEC_INVALID"],
    [{ datasetRevisionId: randomUUID() }, 404, "NOT_FOUND"],
    [{ purpose: "qualification" }, 422, "SPEC_INVALID"],
  ]) {
    const r = await experiment(rev.revisionId, overrides);
    assert.equal(r.status, status, `${JSON.stringify(overrides)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error.code, code);
  }
  const list = await call(experimentsRoute.GET(new Request(`${BASE}/api/riemann/experiments`)));
  assert.ok(list.body.items.some((x) => x.experimentRevisionId === e.experimentRevisionId));
});

test("benchmark-run admission is idempotent: same key replays, the key on another experiment is 409, a second active run is RUN_ACTIVE", async () => {
  const f = [await fixture("structured-text", nseed(), "3000"), await fixture("structured-text", nseed(), "3000")];
  const ds = await dataset("admission");
  const rev = (await revision(ds.datasetId, f.map((a, i) => entryOf(a, "text", `g/${i}`)))).body.revision;
  const e1 = (await experiment(rev.revisionId)).body.experimentRevision;
  const e2 = (await experiment(rev.revisionId, { arms: ["raw/v1"] })).body.experimentRevision;
  const k = key("bench-run");
  const wakesBefore = wakes;
  const first = await call(runRequest(e1.experimentRevisionId, k));
  assert.equal(first.status, 202, JSON.stringify(first.body));
  const run = first.body.run;
  assert.equal(run.operation, "benchmark");
  assert.equal(run.state, "queued");
  assert.equal(run.codec, null);
  assert.equal(run.input, null);
  assert.equal(run.experimentRevisionId, e1.experimentRevisionId);
  assert.equal(run.datasetRevisionId, rev.revisionId);
  assert.equal(run.processedBytes, "0");
  assert.equal(run.totalBytes, String(2 * 3000 * 2 * 1), "files x bytes x arms x repetitions");
  assert.equal(wakes, wakesBefore + 1);
  const before = counts();
  const replay = await call(runRequest(e1.experimentRevisionId, k));
  assert.equal(replay.status, 202);
  assert.equal(replay.body.run.runId, run.runId, "the same key and request return the original run");
  assert.equal(replay.body.run.jobId, run.jobId);
  const conflict = await call(runRequest(e2.experimentRevisionId, k));
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  const active = await call(runRequest(e1.experimentRevisionId, key("bench-run-2")));
  assert.equal(active.status, 409);
  assert.equal(active.body.error.code, "RUN_ACTIVE");
  assert.deepEqual(counts(), before, "a replay or a refusal creates nothing");
  assert.equal(wakes, wakesBefore + 1, "a replay never wakes the worker again");
  const row = cockpitDb().prepare("SELECT * FROM riemann_experiment_runs WHERE run_id = ?").get(run.runId);
  assert.equal(row.experiment_revision_id, e1.experimentRevisionId);
  assert.deepEqual(JSON.parse(row.splits_json), ["development", "train"]);
  // No report or trials exist until the worker has verified them.
  assert.equal((await call(reportRoute.GET(new Request(`${BASE}/x`), params(run.runId)))).status, 404);
  const trials = await call(trialsRoute.GET(new Request(`${BASE}/x`), params(run.runId)));
  assert.deepEqual(trials.body, { ...trials.body, items: [], nextAfter: null, trialCount: 0 });
  assert.equal((await call(experimentRunsRoute.POST(post(`/api/riemann/experiments/${randomUUID()}/runs`, { apiVersion: V }, { "idempotency-key": key("nope") }), params(randomUUID())))).status, 404);
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed' WHERE id = ?").run(run.jobId);
});

test("benchmark-run admission re-hashes every in-scope artifact and names the drifted entry; nothing is admitted", async () => {
  const good = await upload(Buffer.from(`bench good ${randomUUID()}`.repeat(40)));
  const bad = await upload(Buffer.from(`bench bad ${randomUUID()}`.repeat(40)));
  const ds = await dataset("run drift");
  const rev = (await revision(ds.datasetId, [entryOf(good, "blob", "g/0"), entryOf(bad, "blob", "g/1")])).body.revision;
  const e = (await experiment(rev.revisionId)).body.experimentRevision;
  const before = counts();
  for (const mode of ["changed", "missing"]) {
    const restore = tamper(store.getArtifact(bad.artifactId).locator, mode);
    try {
      const r = await call(runRequest(e.experimentRevisionId, key("drift")));
      assert.equal(r.status, 409, `${mode}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.code, "SOURCE_CHANGED");
      assert.equal(r.body.error.details.reason, "manifest_drift");
      assert.equal(r.body.error.details.fileId, `blob/${bad.artifactId}`);
      assert.equal(r.body.error.details.artifactId, bad.artifactId);
      assert.equal(r.body.error.details.kind, mode === "missing" ? "missing" : "sha256");
    } finally { restore(); }
  }
  assert.deepEqual(counts(), before);
});

test("the held-out guard: a development configuration that names held_out is refused at admission and the refusal is a ledger event", async () => {
  const files = [];
  for (let i = 0; i < 3; i++) files.push(await fixture("structured-text", nseed(), "2000"));
  const ds = await dataset("holdout");
  const rev = (await revision(ds.datasetId, files.map((f, i) => entryOf(f, "text", `g/${i}`)), { splitRule: { seed: "ho", heldOutFraction: 0.34, developmentFraction: 0.33 } })).body.revision;
  assert.ok(rev.entries.some((e) => e.split === "held_out"));
  const legit = (await experiment(rev.revisionId)).body.experimentRevision;
  // A configuration that no route would freeze, written past the routes: the run admission must still refuse it.
  const forged = store.riemannWrite(() => store.insertExperimentRevision({
    hypothesisId: "H-CMP-1", datasetRevisionId: rev.revisionId, purpose: "development",
    config: { ...store.getExperimentRevision(legit.experimentRevisionId).config, splits: ["development", "held_out", "train"], seed: "forged" },
  }));
  const ledger = () => cockpitDb().prepare("SELECT * FROM riemann_split_access_events WHERE manifest_sha256 = ? ORDER BY sequence").all(rev.manifestSha256);
  const before = counts();
  const r = await call(runRequest(forged.experimentRevisionId, key("forged")));
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error.code, "SPEC_INVALID");
  assert.equal(r.body.error.details.reason, "held_out_refused");
  assert.deepEqual(counts(), before, "no run, job or attempt");
  const events = ledger();
  assert.equal(events.length, 1);
  assert.equal(events[0].outcome, "refused");
  assert.equal(events[0].held_out, 1);
  assert.equal(events[0].run_id, null);
  assert.equal(events[0].experiment_revision_id, forged.experimentRevisionId);
  const q = await experiment(rev.revisionId, { purpose: "qualification" });
  assert.equal(q.status, 201);
  assert.deepEqual(q.body.experimentRevision.splits, ["held_out"], "qualification evaluates held_out only");
});
