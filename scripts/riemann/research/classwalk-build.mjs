#!/usr/bin/env node
/**
 * H-CRYPTO-2 / H-ZK-3′: THE CLASS-GROUP-WALK BUILD (measurement engine CLI). Runs on the DGX Spark only (PARI is the
 * pinned provider, lib/riemann/research/numberfield/pari-server.ts). CPU only; run it under `nice -n 10`.
 *
 *   node --experimental-strip-types scripts/riemann/research/classwalk-build.mjs \
 *     --purpose development|panel --out <dir> [--workers 12] [--stages devfields,controls,fields,zeros,analysis]
 *     [--dev-limit N]
 *
 * development: the development panel D only (|d| < 10⁶, disjoint from every P0 candidate): its fields, the controls
 *   C-1…C-5, the H3′-e zeros of D, and the TypeScript/Python agreement on D. It never generates or measures P0.
 * panel: the controls on D FIRST (a panel run refuses P0 unless they are VALID), then P0 once in frozen slot order with
 *   the replacement rule, C-3 on P0, the H3′-e zeros (|d| ≤ 10⁸), the verdicts, and the independent checker. A
 *   disagreement (|Δλ*| > 1e-9, any N* or verdict differing) REFUSES the verdicts (verdicts.json status REFUSED).
 *
 * Outputs in --out: protocol.json, panel.json, dev/<slot>.json, p0/<slot>.json, controls.json, zeros.json,
 * export.json, checker.json, agreement.json, verdicts.json, runtimes.json, manifest.json (SHA-256 of code, GP sources,
 * checker and outputs; PARI identity; Node version; seed).
 * Internal: `--job <dir>/<n>` runs one field job of jobs-<dir>.json in a child process.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { pariIdentity } from "../../../lib/riemann/research/zetakem/pari.ts";
import { checkerAgreement, describeC, table, verdictA, verdictB, verdictD, verdictE } from "../../../lib/riemann/research/classwalk/analysis.ts";
import { controlsVerdict, runC1, runC2, runC3, runC4, runC5 } from "../../../lib/riemann/research/classwalk/controls.ts";
import { analyseField, gpField } from "../../../lib/riemann/research/classwalk/field.ts";
import { assertDisjointFromP0, developmentPanel, p0Slots } from "../../../lib/riemann/research/classwalk/panel.ts";
import { cwGp, cwGpSourceHashes, num } from "../../../lib/riemann/research/classwalk/pari.ts";
import { CW_PROTOCOL } from "../../../lib/riemann/research/classwalk/protocol.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const ALL_STAGES = ["devfields", "controls", "fields", "zeros", "analysis"];
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

function parse(argv) {
  const a = { workers: 12, stages: ALL_STAGES };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(`${k} needs a value`); return x; };
    if (k === "--purpose") a.purpose = v();
    else if (k === "--out") a.out = path.resolve(v());
    else if (k === "--workers") a.workers = Number(v());
    else if (k === "--stages") a.stages = v().split(",");
    else if (k === "--dev-limit") a.devLimit = Number(v());
    else if (k === "--job") a.job = v();
    else throw new Error(`unknown argument ${k}`);
  }
  if (!["development", "panel"].includes(a.purpose)) throw new Error("--purpose development|panel is required");
  if (!a.out) throw new Error("--out <dir> is required");
  if (!Number.isInteger(a.workers) || a.workers < 1 || a.workers > 12) throw new Error("--workers must be 1..12 (CPU-only engine, at most 12)");
  for (const s of a.stages) if (!ALL_STAGES.includes(s)) throw new Error(`unknown stage ${s}`);
  if (a.purpose === "development" && a.stages.includes("fields")) a.stages = a.stages.filter((s) => s !== "fields");
  return a;
}

const args = parse(process.argv.slice(2));
const T0 = Date.now();
const log = (s) => process.stderr.write(`[classwalk ${((Date.now() - T0) / 1000).toFixed(1)}s] ${s}\n`);
const out = (name) => path.join(args.out, name);
const readJson = (name) => JSON.parse(readFileSync(out(name), "utf8"));
const writeJson = (name, v) => writeFileSync(out(name), `${JSON.stringify(v, null, 1)}\n`);

// ---------------------------------------------------------------------------------------------------------------
// Child: one field job (a slot with its candidate order; candidates are tried in order until one certifies).
if (args.job) {
  const [dir, n] = args.job.split("/");
  if (dir === "p0" && args.purpose !== "panel") throw new Error("purpose guard: a P0 job in a development build");
  if (dir !== "p0" && dir !== "dev") throw new Error(`unknown job directory ${dir}`);
  const jobs = readJson(`jobs-${dir}.json`);
  const job = jobs[Number(n)];
  if (dir === "dev") assertDisjointFromP0(job.candidates.map((c) => c.D));
  const attempts = [];
  let result = null;
  for (const cand of job.candidates) {
    const t = Date.now();
    try {
      const gp = await gpField(-cand.D, { certify: true });
      if (gp.certified !== 1) { attempts.push({ D: cand.D, outcome: "not certified", certified: gp.certified, ms: Date.now() - t }); continue; }
      attempts.push({ D: cand.D, outcome: "certified", ms: Date.now() - t, certifyMs: gp.certifyMs });
      const record = analyseField(gp, (s) => log(`${job.slot}: ${s}`));
      result = { slot: job.slot, bin: job.bin, role: job.role, inert: cand.inert, replacement: attempts.length - 1, attempts, classData: gp.data, record };
      break;
    } catch (e) {
      attempts.push({ D: cand.D, outcome: e?.code === "TIMEOUT" ? "budget exceeded" : "error", error: String(e?.message ?? e).slice(0, 300), ms: Date.now() - t });
    }
  }
  mkdirSync(out(dir), { recursive: true });
  writeFileSync(out(`${dir}/${job.slot}.json`), `${JSON.stringify(result ?? { slot: job.slot, bin: job.bin, role: job.role, failed: true, attempts })}\n`);
  process.exit(0);
}

function runPool(dir, jobs) {
  writeJson(`jobs-${dir}.json`, jobs);
  const script = fileURLToPath(import.meta.url);
  let next = 0;
  let failed = null;
  const one = () => new Promise((resolve) => {
    if (next >= jobs.length || failed) return resolve();
    const i = next++;
    const child = spawn(process.execPath, [...process.execArgv, script, "--purpose", args.purpose, "--out", args.out, "--job", `${dir}/${i}`], { stdio: ["ignore", "inherit", "inherit"] });
    child.on("exit", (code) => { if (code !== 0) failed = `${dir} job ${i} exited ${code}`; resolve(one()); });
  });
  return Promise.all(Array.from({ length: Math.min(args.workers, jobs.length) }, one)).then(() => { if (failed) throw new Error(failed); });
}

async function asyncPool(items, n, fn) {
  let next = 0;
  const res = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; res[i] = await fn(items[i], i); }
  }));
  return res;
}

const loadDir = (dir) => (existsSync(out(dir)) ? readdirSync(out(dir)).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(out(`${dir}/${f}`), "utf8"))) : []);

// ---------------------------------------------------------------------------------------------------------------
mkdirSync(args.out, { recursive: true });
const runtimes = existsSync(out("runtimes.json")) ? readJson("runtimes.json") : {};
const timed = async (name, fn) => { const t = Date.now(); log(`stage ${name}`); await fn(); runtimes[name] = (Date.now() - t) / 1000; writeJson("runtimes.json", runtimes); };
writeJson("protocol.json", CW_PROTOCOL);

const dev = developmentPanel().slice(0, args.devLimit ?? Infinity);
assertDisjointFromP0(dev.map((f) => f.D));
const panel = { purpose: args.purpose, development: dev };
if (args.purpose === "panel") panel.p0 = p0Slots("panel");
writeJson("panel.json", panel);

if (args.stages.includes("devfields")) await timed("devfields", async () => {
  await runPool("dev", dev.map((f) => ({ slot: f.slot, bin: f.bin, role: "development", candidates: [{ D: f.D, inert: f.inert }] })));
});

const devOrdered = () => {
  const recs = new Map(loadDir("dev").filter((r) => !r.failed).map((r) => [r.slot, r]));
  return dev.map((f) => recs.get(f.slot)).filter(Boolean);
};

if (args.stages.includes("controls")) await timed("controls", async () => {
  const all = devOrdered();
  const C = CW_PROTOCOL.controls;
  // PC-13: fields with a non-cyclic Cl_K first (panel order), then the cyclic ones, so every DFT path is exercised.
  const recs = [...all.filter((r) => r.record.cyc.length > 1), ...all.filter((r) => r.record.cyc.length <= 1)];
  const small = recs.filter((r) => r.record.h <= C.c1.maxH);
  const results = [];
  results.push(runC1(small.slice(0, C.c1.fields).map((r) => ({ data: r.classData }))));
  log(`C-1 ${results.at(-1).status}: ${results.at(-1).summary}`);
  results.push(await runC2(recs.slice(0, C.c2.fields).map((r) => ({ data: r.classData }))));
  log(`C-2 ${results.at(-1).status}: ${results.at(-1).summary}`);
  results.push(runC3(recs.map((r) => r.record)));
  log(`C-3 ${results.at(-1).status}: ${results.at(-1).summary}`);
  results.push(runC4(small.slice(0, C.c4.fields).map((r) => ({ data: r.classData }))));
  log(`C-4 ${results.at(-1).status}: ${results.at(-1).summary}`);
  results.push(runC5(recs.map((r) => ({ data: r.classData }))));
  log(`C-5 ${results.at(-1).status}: ${results.at(-1).summary}`);
  const v = controlsVerdict(results);
  writeJson("controls.json", { ...v, developmentFields: recs.length, controls: results });
  log(`controls: ${v.status}${v.reasons.length ? ` — ${v.reasons.join("; ")}` : ""}`);
});

if (args.purpose === "panel" && args.stages.includes("fields")) await timed("fields", async () => {
  const c = readJson("controls.json");
  if (c.status !== "VALID") throw new Error(`REFUSED: the development controls are ${c.status}; P0 is not measured`);
  await runPool("p0", panel.p0.map((s) => ({ slot: s.slot, bin: s.bin, role: s.role, candidates: s.candidates })));
});

const measured = () => {
  if (args.purpose === "panel") {
    const recs = new Map(loadDir("p0").map((r) => [r.slot, r]));
    return panel.p0.map((s) => recs.get(s.slot)).filter((r) => r && !r.failed);
  }
  return devOrdered();
};

if (args.stages.includes("zeros")) await timed("zeros", async () => {
  const recs = measured();
  const want = new Map();
  for (const r of recs) for (const c of r.record.cells) for (const s of c.h3e?.set ?? []) {
    const key = `${r.record.D}:${s.index}`;
    if (!want.has(key)) want.set(key, { key, d: r.record.d, k: s.k, check: r.classData.split.slice(0, 3).map((p, i) => [p, r.classData.logs[i]]) });
  }
  const items = [...want.values()];
  log(`zeros: ${items.length} characters`);
  const res = await asyncPool(items, args.workers, async (it) => {
    const t = Date.now();
    try {
      const { value } = await cwGp(["classwalk-zeros.gp"], `cwZeros(${it.d}, ${JSON.stringify(it.k)}, ${CW_PROTOCOL.hypotheses.e.T}, ${JSON.stringify(it.check.map((x) => x[0]))}, ${JSON.stringify(it.check.map((x) => x[1]))})`, { timeoutMs: CW_PROTOCOL.hypotheses.e.budgetMs, stackMaxBytes: 4 * 1024 ** 3 });
      return { key: it.key, zeros: value.zeros.map(num), ms: Date.now() - t };
    } catch (e) {
      return { key: it.key, zeros: null, error: String(e?.message ?? e).slice(0, 200), ms: Date.now() - t };
    }
  });
  writeJson("zeros.json", { T: CW_PROTOCOL.hypotheses.e.T, characters: res });
});

if (args.stages.includes("analysis")) await timed("analysis", async () => {
  const recs = measured();
  const fields = recs.map((r) => ({ slot: r.slot, bin: r.bin, role: r.role, record: r.record }));
  const rows = table(fields);
  const certified = recs.length;
  const c3 = runC3(recs.map((r) => r.record));
  const zerosFile = existsSync(out("zeros.json")) ? readJson("zeros.json") : { characters: [] };
  const zmap = new Map(zerosFile.characters.map((z) => [z.key, z.zeros]));
  const ts = { a: verdictA(rows, certified), b: verdictB(rows, certified), d: verdictD(rows), e: verdictE(fields, zmap) };
  // Independent checker.
  const exportDoc = {
    schema: "riemann-classwalk-export/v1",
    protocol: CW_PROTOCOL, certified,
    fields: recs.map((r) => ({ slot: r.slot, role: r.role, bin: r.bin, d: r.record.d, ...r.classData })),
    table: rows,
  };
  writeJson("export.json", exportDoc);
  const py = spawnSync("python3", ["-I", path.join(ROOT, "scripts/riemann/research/classwalk_check.py"), out("export.json"), String(args.workers)], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (py.status !== 0) { writeJson("checker.json", { error: py.stderr.slice(0, 4000) }); throw new Error("the Python checker failed"); }
  const check = JSON.parse(py.stdout);
  writeJson("checker.json", check);
  const agreement = checkerAgreement(fields, ts, check);
  const agree = agreement.agree;
  const diffs = agreement.differences;
  writeJson("agreement.json", agreement);
  const failedSlots = args.purpose === "panel" ? loadDir("p0").filter((r) => r.failed).map((r) => ({ slot: r.slot, attempts: r.attempts })) : [];
  const status = args.purpose === "panel" && !agree ? "REFUSED" : "computed";
  writeJson("verdicts.json", {
    schema: "riemann-classwalk-verdicts/v1", purpose: args.purpose, status,
    note: args.purpose === "development" ? "development panel D: rules exercised on D, NOT hypothesis outcomes" : "panel P0 (single run)",
    certifiedFields: certified, failedSlots, c3: { status: c3.status, summary: c3.summary },
    verdicts: status === "REFUSED" ? "withheld: TypeScript/Python disagreement (see agreement.json)" : ts,
    checkerVerdicts: check.verdicts,
    describeC: describeC(fields),
  });
  log(`analysis: agreement ${agree ? "OK" : `FAILED (${diffs.length})`}; H3′-a ${ts.a.verdict}, H3′-b ${ts.b.verdict}, H3′-d ${ts.d.verdict}, H3′-e ${ts.e.verdict}; C-3 ${c3.status}`);
  if (status === "REFUSED") throw new Error(`REFUSED: ${JSON.stringify(diffs).slice(0, 1500)}`);
});

// ---------------------------------------------------------------------------------------------------------------
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}
const codeFiles = [...walk(path.join(ROOT, "lib/riemann/research/classwalk")), path.join(ROOT, "lib/riemann/research/numberfield/pari-server.ts"),
  path.join(ROOT, "lib/riemann/research/zetakem/rng.ts"), path.join(ROOT, "lib/riemann/research/zetakem/pari.ts"), path.join(ROOT, "lib/riemann/research/zetakem/gp/hzk-common.gp"),
  path.join(ROOT, "lib/riemann/research/primality/modular.ts"), fileURLToPath(import.meta.url), path.join(ROOT, "scripts/riemann/research/classwalk_check.py")].sort();
const outputs = readdirSync(args.out).filter((f) => f.endsWith(".json") && f !== "manifest.json").sort();
const dirOutputs = ["dev", "p0"].flatMap((d) => (existsSync(out(d)) ? readdirSync(out(d)).sort().map((f) => `${d}/${f}`) : []));
writeJson("manifest.json", {
  schema: "riemann-classwalk-manifest/v1",
  purpose: args.purpose,
  seed: CW_PROTOCOL.seed,
  protocolSha256: sha256(JSON.stringify(CW_PROTOCOL)),
  code: Object.fromEntries(codeFiles.map((f) => [path.relative(ROOT, f), sha256(readFileSync(f))])),
  gp: cwGpSourceHashes(),
  pari: await pariIdentity(),
  node: process.version,
  python: spawnSync("python3", ["--version"], { encoding: "utf8" }).stdout.trim(),
  host: { platform: process.platform, arch: process.arch, cpus: os.cpus().length, hostname: os.hostname() },
  outputs: Object.fromEntries([...outputs, ...dirOutputs].map((f) => [f, sha256(readFileSync(out(f)))])),
  runtimesSeconds: runtimes,
  wallSeconds: (Date.now() - T0) / 1000,
});
log("done");
