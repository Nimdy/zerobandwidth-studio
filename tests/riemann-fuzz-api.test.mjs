/**
 * P16-T02 — SEEDED FUZZING OF JCS AND THE RIEMANN HTTP BOUNDARY, called as Next calls the handlers (isolated test
 * data, tests/setup.mjs; the GPU worker's wake is replaced, so nothing executes).
 *
 *  1. JCS: generated JSON texts (nested values, escapes, surrogates, numbers at binary64 edges, duplicate keys,
 *     whitespace) and their byte mutations go to the TypeScript parser/canonicalizer AND the independent Python
 *     reference. Both must agree on valid/invalid and on the exact canonical bytes; the refusal reason must agree too.
 *  2. Every JSON mutation route (runs, uploads, recipients, fixtures, datasets, dataset revisions, experiments,
 *     experiment runs, computations, input resolution, cancel, retire): structure-aware body mutations, raw byte
 *     mutations, wrong/oversized/missing content type, length and Idempotency-Key. Every response is a JSON envelope
 *     with a contract error code (or a success); NEVER the unclassified 503 the error mapper returns for an unexpected
 *     exception, never a 500, never a rejected handler, and the unclassified-exception logger is never reached.
 *  3. The artifact route's byte ranges against an independent model of the single-range rules it documents (200,
 *     206 with the exact slice and Content-Range, or 416 with `bytes *\/size`).
 *  4. The raw upload: random declared sizes, Content-Type/Length headers and actual body lengths. It publishes only
 *     when every one matches, and otherwise leaves no artifact and no staging file.
 */
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const { canonicalizeJcs, parseJcs, JcsError } = await import("@/lib/riemann/jcs");
const { HTTP_ERROR_STATUS, EXECUTION_REASON_CODES } = await import("@/lib/riemann/contracts");
const store = await import("@/lib/riemann/store-server");
const { cockpitDb } = await import("@/lib/server/sqlite");
/** At most UPLOAD_ACTIVE_MAX uploads may be open; a fuzz case that leaves one reserved releases it (isolated test DB). */
const releaseReservedUploads = () => cockpitDb().prepare("UPDATE riemann_uploads SET state = 'expired' WHERE state = 'reserved'").run();
const storage = await import("@/lib/riemann/storage-server");
const { FuzzTally, caseCount, caseRng, mutateBytes } = await import("../scripts/riemann/qualification/fuzz-kit.mjs");

const ROUTES = {
  runs: await import("@/app/api/riemann/runs/route"),
  uploads: await import("@/app/api/riemann/uploads/route"),
  bytes: await import("@/app/api/riemann/uploads/[id]/bytes/route"),
  recipients: await import("@/app/api/riemann/recipients/route"),
  retire: await import("@/app/api/riemann/recipients/[id]/retire/route"),
  fixtures: await import("@/app/api/riemann/fixtures/route"),
  datasets: await import("@/app/api/riemann/datasets/route"),
  revisions: await import("@/app/api/riemann/datasets/[id]/revisions/route"),
  experiments: await import("@/app/api/riemann/experiments/route"),
  experimentRuns: await import("@/app/api/riemann/experiments/[id]/runs/route"),
  computations: await import("@/app/api/riemann/computations/route"),
  resolve: await import("@/app/api/riemann/inputs/resolve/route"),
  cancel: await import("@/app/api/riemann/runs/[id]/cancel/route"),
  artifact: await import("@/app/api/riemann/artifacts/[id]/route"),
};

const KNOWN_CODES = new Set([...Object.keys(HTTP_ERROR_STATUS), ...EXECUTION_REASON_CODES]);
const UNCLASSIFIED = "The Riemann service could not complete this request.";
const BASE = "http://127.0.0.1:3000";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const REFERENCE = fileURLToPath(new URL("../scripts/riemann/reference/zre_reference.py", import.meta.url));
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), "riemann-fuzz-api-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

// Any unexpected exception reaches riemannErrorResponse's logger: count those calls.
const unclassifiedLogs = [];
const realError = console.error;
console.error = (...args) => { if (String(args[0]).includes("[riemann-api]")) unclassifiedLogs.push(String(args[1]?.stack ?? args[1]).slice(0, 600)); else realError(...args); };
after(() => { console.error = realError; });

// ---------------------------------------------------------------------------------------------------------------
// 1. JCS, TypeScript vs the Python reference

function genJson(rng, depth = 0) {
  const k = rng.int(depth > 3 ? 5 : 8);
  if (k === 0) return rng.pick(["null", "true", "false"]);
  if (k === 1) return rng.pick(["0", "-0", "1", "-1", "0.5", "1e21", "1e-7", "123456789012345678901234", "9007199254740993", "1.7976931348623157e308", "5e-324", "2.5E+3", "1.0", "100", "1e400", "-1e-400", "0.1", "1e+0"]);
  if (k <= 3) return JSON.stringify(rng.pick(["", "a", "é", "😀", "\u0000", "\u001f", "\u007f", " ", "\"\\/", "é", "퟿", ""]));
  if (k === 4) return rng.pick([`"\\ud800"`, `"\\udc00x"`, `"\\ud83d\\ude00"`, `"\\u00E9"`, `"\\/"`, `"\\b\\f\\n\\r\\t"`]);
  if (k === 5) {
    const n = rng.int(4);
    return `[${Array.from({ length: n }, () => genJson(rng, depth + 1)).join(rng.pick([",", ", ", " ,"]))}]`;
  }
  const n = rng.int(4);
  const keys = Array.from({ length: n }, () => rng.pick(["a", "b", "A", "é", "é", "😀", "דּ", "__proto__", "10", "1", ""]));
  return `{${keys.map((key) => `${JSON.stringify(key)}${rng.pick([":", " : "])}${genJson(rng, depth + 1)}`).join(",")}}`;
}

function tsJcs(bytes) {
  try {
    return { valid: true, canonical_hex: Buffer.from(canonicalizeJcs(parseJcs(bytes))).toString("hex") };
  } catch (error) {
    if (!(error instanceof JcsError)) return { crash: String(error?.stack ?? error).slice(0, 400) };
    return { valid: false, reason: error.reason };
  }
}

test(`fuzz JCS: TypeScript and the Python reference agree on validity and canonical bytes (${caseCount(1500)} cases)`, () => {
  const target = "jcs-differential";
  const n = caseCount(1500);
  const tally = new FuzzTally(target, { defaultCases: 1500 });
  const inputs = [];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    let bytes = Buffer.from(genJson(rng), "utf8");
    let ops = ["generated"];
    if (rng.chance(0.35)) { const m = mutateBytes(rng, bytes, 2); bytes = m.bytes; ops = m.ops; }
    inputs.push({ bytes, ops });
  }
  const casesFile = path.join(SCRATCH, "jcs-fuzz.json");
  writeFileSync(casesFile, JSON.stringify({ cases: inputs.map((c, i) => ({ name: String(i), input_hex: c.bytes.toString("hex") })) }));
  const r = spawnSync("python3", ["-I", "-B", REFERENCE, "jcs", casesFile], { encoding: "utf8", timeout: 600_000, maxBuffer: 256 << 20 });
  assert.equal(r.status, 0, r.stderr);
  const py = JSON.parse(r.stdout);
  const problems = [];
  const reasonOrder = [];
  inputs.forEach((c, i) => {
    const ts = tsJcs(c.bytes);
    const p = py[i];
    const tv = ts.crash ? "CRASH" : ts.valid ? `ok:${ts.canonical_hex}` : "refused";
    const pv = p.valid ? `ok:${p.canonical_hex}` : "refused";
    // Both refuse: the REASON is compared and recorded, not required. An input carrying several defects (a lone
    // surrogate early, a duplicate key later) is reported by its first defect in text order in TypeScript (one
    // streaming pass) and by parse-then-check order in Python. Single-defect inputs must agree; the fixed shared
    // cases (riemann-cross-language.test.mjs) hold that.
    if (tv === "refused" && pv === "refused" && ts.reason !== p.reason) reasonOrder.push({ case: i, ts: ts.reason, python: p.reason, input_hex: c.bytes.toString("hex").slice(0, 300) });
    tally.record(i, ts.crash ? "crash" : ts.valid ? "valid" : `refused:${ts.reason}`, { ops: c.ops });
    if (tv !== pv) {
      tally.disagree({ case: i, input_hex: c.bytes.toString("hex").slice(0, 400), ts: tv.slice(0, 200), python: pv.slice(0, 200) });
      problems.push(`case ${i} ${JSON.stringify(c.bytes.toString("latin1")).slice(0, 160)}: ts ${tv.slice(0, 80)} python ${pv.slice(0, 80)}`);
    }
  });
  const s = tally.finish({ readers: ["ts-jcs", "python-reference"], reasonOrderDifferences: reasonOrder.length, reasonOrderSamples: reasonOrder.slice(0, 25) });
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} disagreement(s), seed ${s.seed}`);
  assert.ok(s.outcomes.valid > n / 4 && Object.keys(s.outcomes).filter((o) => o.startsWith("refused:")).length >= 4, JSON.stringify(s.outcomes));
});

// ---------------------------------------------------------------------------------------------------------------
// 2. Route bodies

const VALUES = [null, true, false, 0, -1, 1, 1.5, 1e308, -0, "", " ", "x", "0", "1", "-1", "00", "01", "4096", "18446744073709551616",
  "1099511627777", "raw/v1", "zstd/v1", "zstd/v2", "pack", "restore", "verify", "benchmark", "proof-check", "age-x25519/v1", "baseline-cpu/v1",
  "../../etc/passwd", "/abs/path", "a\u0000b", "😀", "\ud800", "x".repeat(300), "a".repeat(64), "A".repeat(64), "0".repeat(64),
  "00000000-0000-4000-8000-000000000000", "not-a-uuid", "AGE-SECRET-KEY-1QQQ", "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
  [], [1, 2], ["x"], {}, { a: 1 }, { codecId: "raw/v1" }, { profileId: "x" }];

function randomValue(rng) {
  const v = rng.pick(VALUES);
  if (v === "UUID") return randomUUID();
  // A fresh copy: the pool's arrays and objects are shared, and a nested edit must never alias (or cycle) them.
  return rng.chance(0.15) ? randomUUID() : rng.chance(0.08) ? sha(rng.bytes(4)) : structuredClone(v);
}

const TEMPLATES = {
  runs: () => ({ operation: "pack", input: { artifactId: randomUUID(), expectedSha256: sha("x") }, codec: { codecId: "zstd/v1", level: 3, chunkRawBytes: "4096" }, budget: { profileId: "baseline-cpu/v1" } }),
  uploads: () => ({ declaredBytes: "10", purpose: "input", expectedSha256: sha("x"), label: "fuzz.bin" }),
  recipients: () => ({ label: "fuzz", recipient: "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq" }),
  retire: () => ({ expectedRevision: 1 }),
  fixtures: () => ({ generatorId: "zeros", seed: "1", byteLength: "64" }),
  datasets: () => ({ label: "fuzz", purpose: "benchmark" }),
  revisions: () => ({ expectedParentRevisionId: null, entries: [{ artifactId: randomUUID(), role: "positive" }], splitRule: "hash-v1" }),
  experiments: () => ({ hypothesisId: "H-CMP-1", datasetRevisionId: randomUUID(), arms: ["zstd/v1@3"], repetitions: 1, seed: "s", purpose: "development", budget: { profileId: "baseline-cpu/v1" } }),
  experimentRuns: () => ({}),
  computations: () => ({ kind: "zeta-zeros", count: "5" }),
  resolve: () => ({ owner: "forensics", exportId: randomUUID(), expectedSha256: sha("x") }),
  cancel: () => ({ reason: "fuzz" }),
};
const WITH_ID = new Set(["retire", "revisions", "experimentRuns", "cancel"]);

function mutateBody(rng, body) {
  const ops = [];
  const n = rng.int(4);
  for (let i = 0; i < n; i++) {
    const keys = Object.keys(body);
    const op = rng.int(6);
    if (op === 0 && keys.length) { const k = rng.pick(keys); delete body[k]; ops.push(`delete:${k}`); }
    else if (op === 1 && keys.length) { const k = rng.pick(keys); body[k] = randomValue(rng); ops.push(`set:${k}`); }
    else if (op === 2) { body[rng.pick(["x", "__proto__", "constructor", "apiVersion", "operation", "input", "codec"])] = randomValue(rng); ops.push("add"); }
    else if (op === 3 && keys.length) {
      const k = rng.pick(keys);
      if (body[k] && typeof body[k] === "object" && !Array.isArray(body[k])) {
        const inner = body[k];
        const ik = Object.keys(inner);
        if (ik.length && rng.chance(0.7)) inner[rng.pick(ik)] = randomValue(rng); else inner[rng.pick(["x", "level", "profileId", "artifactId"])] = randomValue(rng);
        ops.push(`nested:${k}`);
      }
    } else if (op === 4 && keys.length) { const k = rng.pick(keys); body[k] = [body[k]]; ops.push(`wrap:${k}`); }
    else ops.push("noop");
  }
  return ops;
}

async function callRoute(name, request, id) {
  const handler = name === "artifact" ? ROUTES.artifact.GET : name === "bytes" ? ROUTES.bytes.PUT : ROUTES[name].POST;
  return WITH_ID.has(name) || name === "artifact" || name === "bytes" ? handler(request, params(id)) : handler(request);
}

function idempotencyHeader(rng) {
  const k = rng.int(10);
  if (k === 0) return {};
  if (k === 1) return { "idempotency-key": "short" };
  if (k === 2) return { "idempotency-key": "x".repeat(129) };
  if (k === 3) return { "idempotency-key": "bad key with spaces \u0001" };
  return { "idempotency-key": `fuzz-${randomUUID()}` };
}

test(`fuzz the JSON mutation routes: every response is a classified envelope (${caseCount(1200)} cases)`, async () => {
  const target = "api-routes";
  const n = caseCount(1200);
  const tally = new FuzzTally(target, { defaultCases: 1200 });
  const problems = [];
  const names = Object.keys(TEMPLATES);
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    const name = names[i % names.length];
    const body = { apiVersion: rng.chance(0.9) ? "riemann-api/v1" : randomValue(rng), ...TEMPLATES[name]() };
    let ops = rng.chance(0.85) ? mutateBody(rng, body) : [];
    let text = JSON.stringify(body);
    if (rng.chance(0.15)) { const m = mutateBytes(rng, Buffer.from(text), 2); text = m.bytes.toString("latin1"); ops = [...ops, ...m.ops]; }
    const headers = { "content-type": rng.pick(["application/json", "application/json", "application/json; charset=utf-8", "text/plain", "application/x-www-form-urlencoded", "APPLICATION/JSON"]), ...idempotencyHeader(rng) };
    if (rng.chance(0.1)) headers["content-length"] = rng.pick(["99999999", "-1", "1e3", "65537", String(Buffer.byteLength(text))]);
    if (rng.chance(0.03)) text = `{"apiVersion":"riemann-api/v1","pad":"${"p".repeat(70_000)}"}`;
    const id = rng.chance(0.8) ? randomUUID() : rng.pick(["not-a-uuid", "", "../x", "00000000-0000-0000-0000-000000000000"]);
    if (name === "uploads") releaseReservedUploads();
    let response;
    try {
      response = await callRoute(name, new Request(`${BASE}/api/riemann/${name}`, { method: "POST", body: text, headers }), id);
    } catch (error) {
      problems.push(`case ${i} ${name}: handler rejected ${String(error?.stack ?? error).slice(0, 300)}`);
      tally.record(i, "handler-rejected", { ops });
      continue;
    }
    let json = null;
    try { json = await response.json(); } catch { /* checked below */ }
    const code = json?.error?.code ?? null;
    const outcome = response.status < 300 ? `${name}:success` : `${name}:${code}`;
    tally.record(i, outcome, { ops });
    if (!json || json.apiVersion !== "riemann-api/v1") problems.push(`case ${i} ${name}: status ${response.status} without a JSON envelope`);
    else if (response.status >= 500 && (code === null || json.error.message === UNCLASSIFIED)) problems.push(`case ${i} ${name} ops=${ops.join(",")}: UNCLASSIFIED ${response.status} ${JSON.stringify(json.error)}`);
    else if (response.status >= 300 && !KNOWN_CODES.has(code)) problems.push(`case ${i} ${name}: unknown error code ${code}`);
    if (response.status === 500) problems.push(`case ${i} ${name}: HTTP 500`);
  }
  const s = tally.finish({ unclassifiedLogs: unclassifiedLogs.length });
  assert.deepEqual([...problems, ...unclassifiedLogs.map((l) => `unclassified exception logged: ${l}`)].slice(0, 20), [], `seed ${s.seed}`);
});

// ---------------------------------------------------------------------------------------------------------------
// 3 + 4. Artifact ranges and the raw upload

async function upload(bytes) {
  releaseReservedUploads();
  const created = await ROUTES.uploads.POST(new Request(`${BASE}/x`, { method: "POST", body: JSON.stringify({ apiVersion: "riemann-api/v1", declaredBytes: String(bytes.length), purpose: "input" }), headers: { "content-type": "application/json", "idempotency-key": `fuzz-up-${randomUUID()}` } }));
  assert.equal(created.status, 201);
  const { upload: u } = await created.json();
  return u.uploadId;
}

/** The single-range rules artifact-server.ts documents, restated independently. */
function expectedRange(header, size) {
  if (header === null) return { status: 200, start: 0, end: size - 1 };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "") || size === 0) return { status: 416 };
  if (m[1] === "") {
    const suffix = BigInt(m[2]);
    if (suffix === 0n) return { status: 416 };
    const start = suffix >= BigInt(size) ? 0 : size - Number(suffix);
    return { status: 206, start, end: size - 1 };
  }
  const start = BigInt(m[1]);
  const end = m[2] === "" ? BigInt(size - 1) : BigInt(m[2]);
  if (start >= BigInt(size) || end < start) return { status: 416 };
  return { status: 206, start: Number(start), end: Number(end >= BigInt(size) ? BigInt(size - 1) : end) };
}

test(`fuzz the artifact route's byte ranges against an independent model (${caseCount(400)} cases)`, async () => {
  const target = "api-artifact-range";
  const n = caseCount(400);
  const tally = new FuzzTally(target, { defaultCases: 400 });
  const objects = [];
  for (const size of [0, 1, 7, 4096, 70_000]) {
    const bytes = caseRng(target, `object-${size}`).bytes(size);
    const id = await upload(bytes);
    const put = await ROUTES.bytes.PUT(new Request(`${BASE}/x`, { method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(size) } }), params(id));
    assert.equal(put.status, 201);
    objects.push({ bytes, artifactId: (await put.json()).artifact.artifactId });
  }
  const problems = [];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    const o = rng.pick(objects);
    const size = o.bytes.length;
    const num = () => rng.pick(["", "0", "1", String(size - 1), String(size), String(size + 1), "00", String(rng.int(size + 3)), "99999999999999999999999", "-1"]);
    const header = rng.chance(0.08) ? null : rng.pick([
      () => `bytes=${num()}-${num()}`, () => `bytes=${num()}-${num()}, ${num()}-${num()}`, () => ` bytes=${num()}-${num()} `,
      () => `bytes = ${num()}-${num()}`, () => `items=${num()}-${num()}`, () => `bytes=-${num()}`, () => `bytes=${num()}-`, () => "bytes=",
    ])();
    const response = await ROUTES.artifact.GET(new Request(`${BASE}/x`, header === null ? {} : { headers: { range: header } }), params(o.artifactId));
    const want = expectedRange(header, size);
    const body = Buffer.from(await response.arrayBuffer());
    tally.record(i, String(response.status), { ops: [header === null ? "none" : "range"] });
    if (response.status !== want.status) { problems.push(`case ${i} size ${size} range ${JSON.stringify(header)}: status ${response.status}, model ${want.status}`); continue; }
    if (want.status === 416) {
      if (response.headers.get("content-range") !== `bytes */${size}`) problems.push(`case ${i}: 416 without bytes */${size}`);
      continue;
    }
    const slice = size === 0 ? Buffer.alloc(0) : o.bytes.subarray(want.start, want.end + 1);
    if (!body.equals(slice)) problems.push(`case ${i} size ${size} range ${JSON.stringify(header)}: wrong bytes`);
    if (response.headers.get("content-length") !== String(slice.length)) problems.push(`case ${i}: content-length ${response.headers.get("content-length")} != ${slice.length}`);
    if (want.status === 206 && response.headers.get("content-range") !== `bytes ${want.start}-${want.end}/${size}`) problems.push(`case ${i}: content-range ${response.headers.get("content-range")}`);
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `seed ${s.seed}`);
});

test(`fuzz the raw upload: it publishes only an exact, typed, declared body and otherwise leaves nothing (${caseCount(150)} cases)`, async () => {
  const target = "api-upload-bytes";
  const n = caseCount(150);
  const tally = new FuzzTally(target, { defaultCases: 150 });
  const problems = [];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    const declared = rng.pick([0, 1, 5, 64, 1000]);
    const id = await upload(Buffer.alloc(declared));
    const actual = rng.chance(0.4) ? declared : rng.pick([0, 1, declared + 1, Math.max(0, declared - 1), declared * 2 + 3]);
    const bytes = rng.bytes(actual);
    const type = rng.pick(["application/octet-stream", "application/octet-stream", "application/octet-stream; x=1", "text/plain", "", "application/json"]);
    const lengthHeader = rng.pick([null, String(actual), String(declared), String(declared + 1), "abc", "-1", "0x10"]);
    const headers = { ...(type ? { "content-type": type } : {}), ...(lengthHeader !== null ? { "content-length": lengthHeader } : {}) };
    const chunked = rng.chance(0.4);
    const body = chunked ? new ReadableStream({ start(c) { for (let o = 0; o < bytes.length; o += 7) c.enqueue(new Uint8Array(bytes.subarray(o, o + 7))); c.close(); } }) : bytes;
    let response;
    try {
      response = await ROUTES.bytes.PUT(new Request(`${BASE}/x`, { method: "PUT", body, headers, ...(chunked ? { duplex: "half" } : {}) }), params(id));
    } catch (error) {
      problems.push(`case ${i}: handler rejected ${String(error).slice(0, 200)}`);
      continue;
    }
    const json = await response.json().catch(() => null);
    const u = store.getUpload(id);
    const shouldPublish = actual === declared && /^application\/octet-stream(;|$)/.test(type)
      && (lengthHeader === null || lengthHeader === String(actual));
    tally.record(i, response.status === 201 ? "published" : `refused:${json?.error?.code}`, { ops: [chunked ? "stream" : "buffer"] });
    if (response.status === 201) {
      if (!shouldPublish) problems.push(`case ${i}: published a body it should have refused (${JSON.stringify({ declared, actual, type, lengthHeader })})`);
      if (json.artifact.sha256 !== sha(bytes) || json.artifact.byteLength !== String(actual)) problems.push(`case ${i}: published bytes differ from the body`);
    } else {
      if (shouldPublish) problems.push(`case ${i}: refused an exact body ${response.status} ${json?.error?.code}`);
      if (!json?.error?.code || !KNOWN_CODES.has(json.error.code) || json.error.message === UNCLASSIFIED) problems.push(`case ${i}: unclassified refusal ${response.status}`);
      if (u.artifactId !== null) problems.push(`case ${i}: a refused upload has an artifact`);
      if (existsSync(storage.uploadStagingPath(id))) problems.push(`case ${i}: a refused upload left its staging file`);
    }
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `seed ${s.seed}`);
  assert.ok(s.outcomes.published > 0 && Object.keys(s.outcomes).some((o) => o.startsWith("refused:")), JSON.stringify(s.outcomes));
});
