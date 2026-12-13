#!/usr/bin/env node
/**
 * RIEMANN P16-T03 LIFECYCLE ADVERSARY REHEARSAL — against a PRIVATE candidate only (never the live app).
 *
 * Drives a running candidate over its HTTP API (and its own systemd user units) through: duplicate Idempotency-Key
 * replays with the same and different bodies, concurrent submissions, cancel mid-run, provider death (its scope
 * SIGKILLed), a Next SIGKILL + restart during finalize, a Next SIGKILL + restart during an in-process encrypted restore,
 * and disk refusal under a small file-size quota (the candidate restarted with LimitFSIZE, inherited by its provider
 * scopes; the real disk is never filled). Every scenario records the run's terminal state and reason, its output, the
 * attempt directory's remaining names, and the queue; the whole record is written as JSON evidence. It uses the
 * existing owners only (routes, the shared worker, systemd); it adds no loop to the product.
 *
 * usage: node lifecycle-rehearsal.mjs --base http://127.0.0.1:PORT --unit UNIT --app APP_DIR --port PORT \
 *          --work SCRATCH_DIR --out EVIDENCE.json [--fsize-limit BYTES]
 *   APP_DIR is the candidate's build directory (its `data` link holds the candidate's own fresh data).
 * Exit 0 when every scenario ended in a named terminal state with no orphan; 1 otherwise (the JSON says which).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, a) => (v.startsWith("--") ? [...acc, [v.slice(2), a[i + 1]]] : acc), []));
for (const k of ["base", "unit", "app", "port", "work", "out"]) if (!args[k]) { console.error(`missing --${k}`); process.exit(2); }
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(args.base)) { console.error("--base must be a loopback candidate URL"); process.exit(2); }
if (!/^zb-riemann-[a-z0-9-]+$/.test(args.unit)) { console.error("--unit must be a private candidate unit"); process.exit(2); }
const FSIZE = Number(args["fsize-limit"] ?? 256 * 1024 * 1024);
const DATA = path.join(args.app, "data");
const ATTEMPTS = path.join(DATA, "riemann", "attempts");
mkdirSync(args.work, { recursive: true, mode: 0o700 });
const API = "riemann-api/v1";
const evidence = { schema: "riemann-lifecycle-rehearsal/v1", startedAt: new Date().toISOString(), base: args.base, unit: args.unit, scenarios: [], problems: [] };
const log = (...a) => console.log(new Date().toISOString(), ...a);
const problem = (scenario, text) => { evidence.problems.push(`${scenario}: ${text}`); log("PROBLEM", scenario, text); };

async function api(method, pathname, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.body = JSON.stringify({ apiVersion: API, ...body }); init.headers["content-type"] = "application/json"; }
  const r = await fetch(`${args.base}${pathname}`, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json };
}
const key = (label) => `p16-${label}-${randomUUID()}`;

async function makeFile(name, bytes, kind) {
  const file = path.join(args.work, name);
  if (existsSync(file) && statSync(file).size === bytes) return file;
  const out = createWriteStream(file, { mode: 0o600 });
  const block = 8 * 1024 * 1024;
  for (let done = 0; done < bytes; done += block) {
    const n = Math.min(block, bytes - done);
    const chunk = kind === "zeros" ? Buffer.alloc(n) : randomBytes(n);
    if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  return file;
}

async function upload(file, purpose = "input") {
  const size = statSync(file).size;
  const created = await api("POST", "/api/riemann/uploads", { declaredBytes: String(size), purpose }, { "idempotency-key": key("upload") });
  if (created.status !== 201) return { status: created.status, error: created.json?.error ?? null };
  const id = created.json.upload.uploadId;
  const r = await fetch(`${args.base}/api/riemann/uploads/${id}/bytes`, {
    method: "PUT", duplex: "half", body: Readable.toWeb(createReadStream(file)),
    headers: { "content-type": "application/octet-stream", "content-length": String(size) },
  });
  const json = await r.json().catch(() => null);
  return { status: r.status, uploadId: id, artifact: json?.artifact ?? null, error: json?.error ?? null };
}

const run = async (id) => (await api("GET", `/api/riemann/runs/${id}`)).json?.run ?? null;
const TERMINAL = new Set(["completed", "refused", "failed", "cancelled"]);
async function waitFor(id, pred, timeoutMs, pollMs = 100) {
  const t0 = Date.now();
  for (;;) {
    let r = null;
    try { r = await run(id); } catch { /* the server may be restarting */ }
    if (r && pred(r)) return r;
    if (Date.now() - t0 > timeoutMs) return r;
    await sleep(pollMs);
  }
}
const waitTerminal = (id, timeoutMs = 30 * 60_000) => waitFor(id, (r) => TERMINAL.has(r.state), timeoutMs, 500);
const attemptNames = (attemptId) => { const d = path.join(ATTEMPTS, attemptId); return existsSync(d) ? readdirSync(d).sort() : null; };
const PLAINTEXT = /^(output\.zre|restored\.bin|decrypted-.*|verify-.*|restored-.*\.bin|envelope-.*|.*\.part)$/;
async function queue() { try { return await (await fetch(`${args.base}/api/queue`)).json(); } catch { return null; } }
const sh = (cmd, a) => spawnSync(cmd, a, { encoding: "utf8" });
const scopeActive = (attemptId) => sh("systemctl", ["--user", "is-active", `zb-riemann-${attemptId}.scope`]).stdout.trim();

async function capabilitiesUp(timeoutMs = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { if ((await fetch(`${args.base}/api/riemann/capabilities`)).status === 200) return true; } catch { /* not yet */ }
    await sleep(1000);
  }
  return false;
}
/** SIGKILL the candidate's Next (its whole unit cgroup; provider scopes are separate units and survive). */
function killNext() {
  sh("systemctl", ["--user", "kill", "-s", "KILL", args.unit]);
  for (let i = 0; i < 50 && sh("systemctl", ["--user", "is-active", args.unit]).stdout.trim() === "active"; i++) execFileSync("sleep", ["0.2"]);
  sh("systemctl", ["--user", "reset-failed", args.unit]);
}
/** Start the candidate exactly as riemann-cand.sh does, optionally under a file-size quota. */
async function startNext(fsizeLimit = null) {
  sh("systemctl", ["--user", "stop", args.unit]);
  sh("systemctl", ["--user", "reset-failed", args.unit]);
  const r = sh("systemd-run", ["--user", "--unit", args.unit, "--collect", "-p", `WorkingDirectory=${args.app}`,
    ...(fsizeLimit ? ["-p", `LimitFSIZE=${fsizeLimit}`] : []),
    "-E", "NODE_ENV=production", "-E", "COCKPIT_HARDWARE_PROFILE=dgx-spark", "-E", "ZB_NEXT_DIST_DIR=.next/slot-a",
    process.execPath, "--disable-warning=ExperimentalWarning", "./node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(args.port)]);
  if (r.status !== 0) throw new Error(`systemd-run failed: ${r.stderr}`);
  if (!(await capabilitiesUp())) throw new Error("the candidate did not come back");
}

async function record(name, fn) {
  log("SCENARIO", name);
  const entry = { name, startedAt: new Date().toISOString() };
  try { Object.assign(entry, await fn()); }
  catch (error) { entry.error = String(error?.stack ?? error).slice(0, 1000); problem(name, `threw ${entry.error.slice(0, 200)}`); }
  entry.finishedAt = new Date().toISOString();
  evidence.scenarios.push(entry);
  writeFileSync(args.out, `${JSON.stringify(evidence, null, 2)}\n`);
  return entry;
}

/** Common terminal checks: a named terminal state, the queue empty of it, no plaintext/partial left unless completed. */
function judge(name, r, { expect, allowOutput = false } = {}) {
  if (!r || !TERMINAL.has(r.state)) { problem(name, `not terminal: ${r?.state}`); return; }
  if (r.state !== "completed" && !r.reason?.code) problem(name, `terminal ${r.state} without a named reason`);
  if (expect && !expect.includes(r.state === "completed" ? "completed" : r.reason?.code)) problem(name, `ended ${r.state}/${r.reason?.code}, expected ${expect.join("|")}`);
  if (!allowOutput && r.output) problem(name, `a ${r.state} run has an output artifact`);
  if (r.state === "completed" && !r.output && r.operation !== "verify") problem(name, "completed without its one output");
  const names = attemptNames(r.attemptId) ?? [];
  // 05 §7 lets a failed or cancelled PLAIN run "safely quarantine" its incomplete declared output: an unrecorded
  // output.zre/restored.bin in the private attempt directory (no record, no URL) is that quarantine and is reported,
  // not judged. Anything else — envelope plaintext, staging parts, or any output of an ENCRYPTED run — is a problem.
  const encryptedRun = r.envelope !== null || r.input?.kind === "zre-age";
  const quarantined = names.filter((n) => (n === "output.zre" || n === "restored.bin") && !encryptedRun && r.state !== "completed");
  if (quarantined.length) evidence.quarantined = [...(evidence.quarantined ?? []), { scenario: name, runId: r.runId, names: quarantined, reason: r.reason?.code ?? null }];
  const leftovers = names.filter((n) => PLAINTEXT.test(n) && !quarantined.includes(n));
  if (leftovers.length) problem(name, `attempt directory keeps ${leftovers.join(",")}`);
  if (scopeActive(r.attemptId) === "active") problem(name, "the provider scope is still active after settlement");
}

const runShape = (r) => r && { runId: r.runId, attemptId: r.attemptId, state: r.state, stage: r.stage, reason: r.reason, output: r.output, receiptId: r.receiptId, attemptFiles: attemptNames(r.attemptId) };

// ---------------------------------------------------------------------------------------------------------------

const caps = await api("GET", "/api/riemann/capabilities").catch(() => ({ status: 0 }));
evidence.capabilities = caps.status;
if (caps.status !== 200) { problem("setup", "capabilities unavailable"); writeFileSync(args.out, JSON.stringify(evidence, null, 2)); process.exit(1); }
const RANDOM = await makeFile("random-768m.bin", 768 * 1024 * 1024, "random");
const ZEROS = await makeFile("zeros-1g.bin", 1024 * 1024 * 1024, "zeros");
const random = await upload(RANDOM);
const zeros = await upload(ZEROS);
evidence.inputs = { random: random.artifact, zeros: zeros.artifact };
const packBody = (a, codec) => ({ operation: "pack", input: { artifactId: a.artifactId, expectedSha256: a.sha256 }, codec });

await record("idempotency-replay", async () => {
  const k = key("idem");
  const body = packBody(zeros.artifact, { codecId: "zstd/v1", level: 3 });
  const first = await api("POST", "/api/riemann/runs", body, { "idempotency-key": k });
  const again = await api("POST", "/api/riemann/runs", body, { "idempotency-key": k });
  const conflict = await api("POST", "/api/riemann/runs", packBody(zeros.artifact, { codecId: "zstd/v1", level: 1 }), { "idempotency-key": k });
  const otherKey = await api("POST", "/api/riemann/runs", body, { "idempotency-key": key("idem2") });
  const out = { first: first.status, again: again.status, sameRun: first.json?.run?.runId === again.json?.run?.runId, conflict: [conflict.status, conflict.json?.error?.code], otherKeySameSpec: [otherKey.status, otherKey.json?.error?.code ?? otherKey.json?.run?.runId] };
  if (!out.sameRun) problem("idempotency-replay", "a replay created a second run");
  if (conflict.json?.error?.code !== "IDEMPOTENCY_CONFLICT") problem("idempotency-replay", "a different body under the key was not refused IDEMPOTENCY_CONFLICT");
  const done = await waitTerminal(first.json.run.runId);
  judge("idempotency-replay", done, { expect: ["completed"], allowOutput: true });
  out.run = runShape(done);
  evidence.zerosContainer = done?.output ?? null;
  return out;
});

await record("concurrent-submissions", async () => {
  const k = key("conc");
  const body = packBody(zeros.artifact, { codecId: "zstd/v1", level: 9 });
  const sameKey = await Promise.all(Array.from({ length: 8 }, () => api("POST", "/api/riemann/runs", body, { "idempotency-key": k })));
  const ids = new Set(sameKey.map((r) => r.json?.run?.runId).filter(Boolean));
  const distinct = await Promise.all([1, 3, 9].flatMap((level) => [4096, 65536].map((chunk) => api("POST", "/api/riemann/runs", packBody(zeros.artifact, { codecId: "zstd/v1", level, chunkRawBytes: String(chunk * 64) }), { "idempotency-key": key("conc-d") }))));
  const admitted = distinct.filter((r) => r.status === 202).map((r) => r.json.run.runId);
  const all = [...ids, ...admitted];
  let maxRunning = 0;
  const t0 = Date.now();
  for (;;) {
    const states = await Promise.all(all.map((id) => run(id)));
    maxRunning = Math.max(maxRunning, states.filter((s) => s && ["claimed", "running", "finalizing"].includes(s.state)).length);
    if (states.every((s) => s && TERMINAL.has(s.state))) break;
    if (Date.now() - t0 > 40 * 60_000) { problem("concurrent-submissions", "runs still active after 40 min"); break; }
    await sleep(250);
  }
  const finals = await Promise.all(all.map((id) => run(id)));
  for (const f of finals) judge("concurrent-submissions", f, { expect: ["completed"], allowOutput: true });
  if (ids.size !== 1) problem("concurrent-submissions", `8 concurrent replays of one key made ${ids.size} runs`);
  if (maxRunning > 1) problem("concurrent-submissions", `${maxRunning} Riemann runs were active at once on the one shared lane`);
  return { sameKeyStatuses: sameKey.map((r) => r.status), sameKeyRuns: ids.size, distinctStatuses: distinct.map((r) => [r.status, r.json?.error?.code ?? null]), maxRunningObserved: maxRunning, runs: finals.map(runShape) };
});

await record("cancel-mid-run", async () => {
  const admitted = await api("POST", "/api/riemann/runs", packBody(random.artifact, { codecId: "zstd/v1", level: 9, chunkRawBytes: "65536" }), { "idempotency-key": key("cancel") });
  const id = admitted.json.run.runId;
  const mid = await waitFor(id, (r) => r.state === "running" && BigInt(r.processedBytes) > BigInt(0), 10 * 60_000, 100);
  const cancel = await api("POST", `/api/riemann/runs/${id}/cancel`, { reason: "P16-T03 rehearsal" });
  const done = await waitTerminal(id);
  judge("cancel-mid-run", done, { expect: ["CANCELLED"] });
  return { atCancel: { state: mid?.state, stage: mid?.stage, processedBytes: mid?.processedBytes }, cancelStatus: cancel.status, run: runShape(done), scope: scopeActive(done.attemptId) };
});

await record("provider-killed", async () => {
  const admitted = await api("POST", "/api/riemann/runs", packBody(random.artifact, { codecId: "zstd/v1", level: 9, chunkRawBytes: "131072" }), { "idempotency-key": key("killscope") });
  const id = admitted.json.run.runId;
  const mid = await waitFor(id, (r) => r.state === "running" && BigInt(r.processedBytes) > BigInt(0), 10 * 60_000, 100);
  const kill = sh("systemctl", ["--user", "kill", "-s", "KILL", `zb-riemann-${mid.attemptId}.scope`]);
  const done = await waitTerminal(id);
  judge("provider-killed", done, {});
  return { atKill: { stage: mid?.stage, processedBytes: mid?.processedBytes }, killExit: kill.status, run: runShape(done) };
});

await record("next-killed-during-finalize", async () => {
  const admitted = await api("POST", "/api/riemann/runs", packBody(random.artifact, { codecId: "raw/v1" }), { "idempotency-key": key("finalize") });
  const id = admitted.json.run.runId;
  const at = await waitFor(id, (r) => r.state === "finalizing" || TERMINAL.has(r.state), 15 * 60_000, 20);
  if (at?.state !== "finalizing") return { windowMissed: true, run: runShape(at) };
  killNext();
  const files = attemptNames(at.attemptId);
  await startNext();
  const done = await waitTerminal(id);
  judge("next-killed-during-finalize", done, { expect: ["completed", "OUTPUT_ADOPTION_FAILED", "INTERRUPTED", "WORKER_LOST"], allowOutput: true });
  return { killedAt: { state: at.state, stage: at.stage }, filesAfterKill: files, run: runShape(done) };
});

await record("next-killed-during-encrypted-restore", async () => {
  const cli = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "scripts/riemann/identity.mjs", "create-synthetic", "--label", "p16-rehearsal"], { cwd: args.app, encoding: "utf8" });
  if (cli.status !== 0) throw new Error(`identity CLI failed ${cli.status}`);
  const identity = JSON.parse(cli.stdout);
  const rec = await api("POST", "/api/riemann/recipients", { label: "p16 rehearsal", recipient: identity.recipient }, { "idempotency-key": key("recipient") });
  const recipientId = rec.json?.recipient?.recipientId;
  const packed = await api("POST", "/api/riemann/runs", { ...packBody(random.artifact, { codecId: "raw/v1" }), envelope: { profileId: "age-x25519/v1", recipientIds: [recipientId] }, decryptionIdentityId: identity.identityId }, { "idempotency-key": key("encpack") });
  const encrypted = await waitTerminal(packed.json.run.runId);
  judge("encrypted-export", encrypted, { expect: ["completed"], allowOutput: true });
  const admitted = await api("POST", "/api/riemann/runs", { operation: "restore", input: { artifactId: encrypted.output.artifactId, expectedSha256: encrypted.output.sha256 }, decryptionIdentityId: identity.identityId }, { "idempotency-key": key("encrestore") });
  const id = admitted.json.run.runId;
  const at = await waitFor(id, (r) => (r.stage === "decrypting" && (attemptNames(r.attemptId) ?? []).some((n) => /^(decrypted|restored)-/.test(n))) || TERMINAL.has(r.state), 15 * 60_000, 20);
  if (TERMINAL.has(at?.state)) return { windowMissed: true, run: runShape(at) };
  const before = attemptNames(at.attemptId);
  killNext();
  const afterKill = attemptNames(at.attemptId);
  await startNext();
  const done = await waitTerminal(id);
  judge("next-killed-during-encrypted-restore", done, { expect: ["INTERRUPTED", "KEY_UNAVAILABLE"] });
  return { identityId: identity.identityId, encryptedExport: runShape(encrypted), killedAt: { stage: at.stage, files: before }, filesAfterKill: afterKill, run: runShape(done) };
});

await record("disk-refusal-under-fsize-quota", async () => {
  const container = evidence.zerosContainer;
  if (!container) throw new Error("no zeros container from the idempotency scenario");
  await startNext(FSIZE);
  const out = { fsizeLimit: FSIZE };
  try {
    const admitted = await api("POST", "/api/riemann/runs", { operation: "restore", input: { artifactId: container.artifactId, expectedSha256: container.sha256 } }, { "idempotency-key": key("fsize-restore") });
    out.restoreAdmission = [admitted.status, admitted.json?.error?.code ?? null];
    if (admitted.status === 202) {
      const done = await waitTerminal(admitted.json.run.runId);
      judge("disk-refusal-restore", done, { expect: ["DISK_FULL"] });
      out.restore = runShape(done);
    }
    const big = await makeFile("random-320m.bin", 320 * 1024 * 1024, "random");
    const up = await upload(big);
    out.upload = { status: up.status, error: up.error, artifact: up.artifact };
    if (up.status === 201) problem("disk-refusal-upload", "an upload larger than the quota was published");
    const stagingParts = existsSync(path.join(DATA, "riemann", "inputs")) ? readdirSync(path.join(DATA, "riemann", "inputs")).filter((n) => n.endsWith(".part")) : [];
    out.inputStagingParts = stagingParts;
    if (stagingParts.length) problem("disk-refusal-upload", `staging keeps ${stagingParts.join(",")}`);
  } finally {
    await startNext(null);
  }
  return out;
});

await record("final-sweep", async () => {
  const q = await queue();
  const all = (await api("GET", "/api/riemann/runs?limit=100")).json?.items ?? [];
  const active = all.filter((r) => !TERMINAL.has(r.state));
  if (active.length) problem("final-sweep", `${active.length} run(s) not terminal`);
  const leftovers = {};
  if (existsSync(ATTEMPTS)) for (const a of readdirSync(ATTEMPTS)) {
    const names = readdirSync(path.join(ATTEMPTS, a)).filter((n) => /^(decrypted-|verify-|restored-|envelope-)/.test(n));
    if (names.length) leftovers[a] = names;
  }
  if (Object.keys(leftovers).length) problem("final-sweep", `envelope plaintext left: ${JSON.stringify(leftovers)}`);
  return { runs: all.map((r) => ({ runId: r.runId, operation: r.operation, state: r.state, reason: r.reason?.code ?? null, output: r.output?.sha256 ?? null })), queueItems: Array.isArray(q?.items) ? q.items.length : null, envelopeLeftovers: leftovers };
});

evidence.finishedAt = new Date().toISOString();
writeFileSync(args.out, `${JSON.stringify(evidence, null, 2)}\n`);
log(evidence.problems.length ? `PROBLEMS: ${evidence.problems.length}` : "no problems");
process.exit(evidence.problems.length ? 1 : 0);
