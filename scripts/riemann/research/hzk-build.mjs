#!/usr/bin/env node
/**
 * H-CRYPTO-2 / H-ZK-1: THE DATASET BUILD (measurement engine CLI). Runs on the DGX Spark only (PARI is the pinned
 * provider, lib/riemann/research/numberfield/pari-server.ts).
 *
 *   node --experimental-strip-types scripts/riemann/research/hzk-build.mjs \
 *     --purpose development|qualification --out <dir> [--workers 8] [--studies 1N,1R,1M] [--field-limit N]
 *     [--max-wall-seconds S] [--skip-power] [--power-simulations N] [--power-fields k1,k2,...]
 *     [--stages fields,instances,assemble,controls,analysis,verdicts,correlation,power]
 *
 * Writes into --out (created; must be empty or hold an earlier stage's outputs of the same build):
 *   protocol.json          the protocol record + choices + feature sets (hashed into the manifest)
 *   fields.json            family specs and PARI invariants (development only, unless --purpose qualification)
 *   instances-<k>.json     per-worker instance records (features, labels, attack details)
 *   dataset.json           riemann-hzk-dataset/v1 (development and held-out separated by `split`)
 *   attacks.json           per-instance attack details keyed by instanceId
 *   controls.json          PC-1, PC-M, PC-2, NC-3, NC-N and the build verdict VALID / INVALID with reasons
 *   success.json           success rates per study × attack × error model × bin
 *   analysis.json          the frozen analysis (TypeScript) and checker.json (Python) with their agreement
 *   nc12.json              NC-1 / NC-2 (analysis-level; only with held-out data)
 *   verdicts.json          the final per-endpoint verdict (uninformative / invalid / frozen Tier-2 + design label)
 *   correlation.json       Spearman matrix, VIFs and leave-one-family-out stability (development only)
 *   power-report.json      the power study (development data only, its own seeds)
 *   manifest.json          SHA-256 of every input (code, GP scripts, checker, protocol), PARI identity, Node version,
 *                          seed, outputs' hashes, runtimes
 *
 * A development run never generates, attacks or reads a held-out family. A qualification run is the single read of
 * the held-out families; it refuses on any held-out field isomorphic to a development field (v2 §E.1).
 * Workers: `--worker <k>/<K>` (internal) runs one shard of the instance or power stage in a child process.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { assembleDataset, analyseDataset, buildFields, buildInstancesShard, protocolRecord, sha256, successSummary } from "../../../lib/riemann/research/zetakem/build.ts";
import { runNc3, runNcN, runPc1, runPc2, runPcM, verdict } from "../../../lib/riemann/research/zetakem/controls.ts";
import { correlationReport } from "../../../lib/riemann/research/zetakem/correlation.ts";
import { gpSourceHashes, pariIdentity } from "../../../lib/riemann/research/zetakem/pari.ts";
import { finalVerdicts, negativeControls12 } from "../../../lib/riemann/research/zetakem/nc12.ts";
import { finalizeCells, powerStudy } from "../../../lib/riemann/research/zetakem/power.ts";
import { informativeness } from "../../../lib/riemann/research/zetakem/analysis.ts";
import { ATTACKS, HZK_PROTOCOL, STUDIES } from "../../../lib/riemann/research/zetakem/protocol.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const ALL_STAGES = ["fields", "instances", "assemble", "controls", "analysis", "verdicts", "correlation", "power"];

function parse(argv) {
  const a = { workers: 8, studies: [...STUDIES], stages: ALL_STAGES, maxWallSeconds: 6 * 3600, powerSimulations: HZK_PROTOCOL.power.simulations };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(`${k} needs a value`); return x; };
    if (k === "--purpose") a.purpose = v();
    else if (k === "--out") a.out = path.resolve(v());
    else if (k === "--workers") a.workers = Number(v());
    else if (k === "--studies") a.studies = v().split(",");
    else if (k === "--stages") a.stages = v().split(",");
    else if (k === "--field-limit") a.fieldLimit = Number(v());
    else if (k === "--max-wall-seconds") a.maxWallSeconds = Number(v());
    else if (k === "--skip-power") a.stages = a.stages.filter((s) => s !== "power");
    else if (k === "--power-simulations") a.powerSimulations = Number(v());
    else if (k === "--power-fields") a.powerFields = v().split(",").map(Number); // fields per family
    else if (k === "--worker") { const [x, y] = v().split("/").map(Number); a.worker = { index: x, of: y }; }
    else if (k === "--worker-stage") a.workerStage = v();
    else if (k === "--power-job") a.powerJob = v();
    else throw new Error(`unknown argument ${k}`);
  }
  if (!["development", "qualification"].includes(a.purpose)) throw new Error("--purpose development|qualification is required");
  if (!a.out) throw new Error("--out <dir> is required");
  if (!Number.isInteger(a.workers) || a.workers < 1 || a.workers > 16) throw new Error("--workers must be 1..16");
  for (const s of a.studies) if (!STUDIES.includes(s)) throw new Error(`unknown study ${s}`);
  for (const s of a.stages) if (!ALL_STAGES.includes(s)) throw new Error(`unknown stage ${s}`);
  return a;
}

const args = parse(process.argv.slice(2));
const T0 = Date.now();
const log = (s) => process.stderr.write(`[hzk ${((Date.now() - T0) / 1000).toFixed(1)}s] ${s}\n`);
const out = (name) => path.join(args.out, name);
const readJson = (name) => JSON.parse(readFileSync(out(name), "utf8"));
const writeJson = (name, v) => writeFileSync(out(name), `${JSON.stringify(v, null, 1)}\n`);

function runChildren(stage, count, extra = []) {
  const script = fileURLToPath(import.meta.url);
  return Promise.all(Array.from({ length: count }, (_, k) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, script, "--purpose", args.purpose, "--out", args.out, "--studies", args.studies.join(","),
      "--worker", `${k}/${count}`, "--worker-stage", stage, "--power-simulations", String(args.powerSimulations), ...extra], { stdio: ["ignore", "inherit", "inherit"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), Math.max(1, args.maxWallSeconds - (Date.now() - T0) / 1000) * 1000);
    child.on("exit", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`${stage} worker ${k} exited ${code}`)); });
  })));
}

// ---------------------------------------------------------------------------------------------------------------
// Worker mode
if (args.worker) {
  if (args.workerStage === "instances") {
    const { fields } = readJson("fields.json");
    const recs = await buildInstancesShard(fields, args.studies, args.worker, log);
    writeJson(`instances-${args.worker.index}.json`, recs);
  } else if (args.workerStage === "power") {
    const ds = readJson("dataset.json");
    const jobs = readJson("power-jobs.json");
    const results = [];
    for (const job of jobs) {
      results.push(powerStudy({ instances: ds.instances, study: job.study, attack: job.attack, keptBins: job.keptBins, families: job.families, fieldsPerFamily: job.fieldsPerFamily, simulations: args.powerSimulations, shard: args.worker }));
    }
    writeJson(`power-${args.worker.index}.json`, results);
  } else {
    throw new Error(`unknown worker stage ${args.workerStage}`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------------------------
mkdirSync(args.out, { recursive: true });
const runtimes = existsSync(out("runtimes.json")) ? readJson("runtimes.json") : {};
const timed = async (name, fn) => { const t = Date.now(); log(`stage ${name}`); await fn(); runtimes[name] = (Date.now() - t) / 1000; writeJson("runtimes.json", runtimes); };
writeJson("protocol.json", protocolRecord());

if (args.stages.includes("fields")) await timed("fields", async () => {
  const sets = [...new Set(args.studies.map((s) => (s === "1M" ? "M" : "R")))];
  const r = await buildFields({ purpose: args.purpose, sets, concurrency: args.workers, fieldLimit: args.fieldLimit, log });
  writeJson("fields.json", { purpose: args.purpose, heldOutGenerated: args.purpose === "qualification", fields: r.fields, independence: r.independence });
});

let records = null;
const loadRecords = () => {
  if (records) return records;
  records = [];
  for (const f of readdirSync(args.out).filter((f) => /^instances-\d+\.json$/.test(f)).sort()) records.push(...readJson(f));
  return records;
};

if (args.stages.includes("instances")) await timed("instances", async () => {
  for (const f of readdirSync(args.out).filter((f) => /^instances-\d+\.json$/.test(f))) writeFileSync(out(f), "[]\n");
  await runChildren("instances", args.workers);
  records = null;
  const recs = loadRecords();
  log(`instances: ${recs.length}`);
  writeJson("dataset.json", assembleDataset(args.purpose, recs));
  writeJson("attacks.json", Object.fromEntries(recs.map((r) => [r.instanceId, r.attacks])));
  writeJson("success.json", successSummary(recs));
});

// Rebuild dataset.json, attacks.json and success.json from the instance shards of this build (no attack is rerun).
if (args.stages.includes("assemble") && !args.stages.includes("instances")) await timed("assemble", async () => {
  const recs = loadRecords();
  writeJson("dataset.json", assembleDataset(args.purpose, recs));
  writeJson("attacks.json", Object.fromEntries(recs.map((r) => [r.instanceId, r.attacks])));
  writeJson("success.json", successSummary(recs));
});

if (args.stages.includes("controls")) await timed("controls", async () => {
  const { fields } = readJson("fields.json");
  const recs = loadRecords();
  const results = [];
  if (args.studies.includes("1R")) results.push(await runPc1());
  if (args.studies.includes("1M")) results.push(await runPcM());
  if (args.studies.includes("1N")) results.push(await runPc2(fields.filter((f) => f.spec.family === "D1" && f.spec.set === "R")));
  if (args.studies.includes("1R")) results.push(runNc3(recs));
  if (args.studies.includes("1N")) results.push(runNcN(fields.filter((f) => f.spec.set === "R"), recs));
  const v = verdict(results);
  writeJson("controls.json", { ...v, controls: results });
  log(`controls: ${v.status}${v.reasons.length ? ` — ${v.reasons.join("; ")}` : ""}`);
});

if (args.stages.includes("analysis")) await timed("analysis", async () => {
  const ds = readJson("dataset.json");
  const ts = analyseDataset(ds);
  writeJson("analysis.json", { ...ts, heldOutDesign: HZK_PROTOCOL.heldOutDesign });
  writeJson("nc12.json", negativeControls12(ds));
  const py = spawnSync("python3", ["-I", path.join(ROOT, "scripts/riemann/research/hzk_analysis_check.py"), out("dataset.json")], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (py.status !== 0) { writeJson("checker.json", { error: py.stderr.slice(0, 4000) }); throw new Error("the Python checker failed"); }
  const check = JSON.parse(py.stdout);
  writeJson("checker.json", check);
  const diffs = [];
  const cmp = (a, b, where) => { if ((a === null) !== (b === null) || (a !== null && Math.abs(a - b) > 1e-6)) diffs.push({ where, ts: a, py: b }); };
  ts.results.forEach((t, i) => {
    const p = check.results[i];
    if (t.status !== p.status) diffs.push({ where: `${t.study}/${t.attack} status`, ts: t.status, py: p.status });
    if (JSON.stringify(t.informativeness?.keptBins ?? null) !== JSON.stringify(p.informativeness?.keptBins ?? null)) diffs.push({ where: `${t.study}/${t.attack} keptBins`, ts: t.informativeness?.keptBins, py: p.informativeness?.keptBins });
    const frozen = HZK_PROTOCOL.informativeness.developmentOutcome[`${t.study}/${t.attack}`];
    if (frozen && t.informativeness && (frozen.analysable !== t.informativeness.analysable || JSON.stringify(frozen.keptBins) !== JSON.stringify(t.informativeness.keptBins))) {
      diffs.push({ where: `${t.study}/${t.attack} informativeness differs from the frozen development outcome`, ts: t.informativeness, py: frozen });
    }
    if (t.status !== "analysed") return;
    for (const m of Object.keys(t.auc)) cmp(t.auc[m], p.auc[m], `${t.study}/${t.attack} auc ${m}`);
    for (const tier of ["tier1", "tier2"]) for (const k of ["deltaAucCi", "deltaLogLossCi"]) if (t[tier][k]) { cmp(t[tier][k][0], p[tier][k]?.[0] ?? null, `${tier} ${k} lo`); cmp(t[tier][k][1], p[tier][k]?.[1] ?? null, `${tier} ${k} hi`); }
    cmp(t.tier2.conditionalNull95, p.tier2.conditionalNull95, "null95");
    if (t.tier2Verdict !== p.tier2Verdict) diffs.push({ where: `${t.study}/${t.attack} verdict`, ts: t.tier2Verdict, py: p.tier2Verdict });
  });
  writeJson("agreement.json", { tolerance: 1e-6, agree: diffs.length === 0, differences: diffs, statuses: ts.results.map((r) => `${r.study}/${r.attack}: ${r.status}${r.informativeness ? ` (kept bins ${JSON.stringify(r.informativeness.keptBins)})` : ""}`) });
  if (diffs.length && args.purpose === "qualification") throw new Error(`REFUSED: analysis disagreement or informativeness drift: ${JSON.stringify(diffs).slice(0, 2000)}`);
  log(`analysis: TS/Python agreement ${diffs.length === 0 ? "OK" : `FAILED (${diffs.length})`}; ${ts.results.map((r) => `${r.study}/${r.attack}=${r.status}`).join(", ")}`);
});

// The final per-endpoint verdict from the stored analysis, nc12 and controls (no data is recomputed or reread).
if (args.stages.includes("verdicts")) await timed("verdicts", async () => {
  const analysis = readJson("analysis.json");
  const nc12 = readJson("nc12.json");
  const final = args.purpose === "qualification" ? finalVerdicts(analysis, nc12, readJson("controls.json"), HZK_PROTOCOL.heldOutDesign) : null;
  writeJson("verdicts.json", { schema: "riemann-hzk-verdicts/v1", purpose: args.purpose, verdicts: final ?? "not computed: development build" });
  if (final) log(`verdicts: ${final.map((v) => `${v.endpoint}=${v.verdict}`).join(", ")}`);
});

if (args.stages.includes("correlation")) await timed("correlation", async () => {
  const ds = readJson("dataset.json");
  writeJson("correlation.json", Object.fromEntries(args.studies.map((s) => [s, correlationReport(ds.instances, s, ATTACKS[s])])));
});

if (args.stages.includes("power")) await timed("power", async () => {
  const ds = readJson("dataset.json");
  const P = HZK_PROTOCOL.power;
  const jobs = [];
  const uninformative = [];
  for (const s of args.studies) for (const a of ATTACKS[s]) {
    const dev = ds.instances.filter((i) => i.study === s && i.split === "development" && i.errorModel === "compliant" && a in i.labels);
    const info = informativeness(dev, a, ds.analysis.informativeness);
    if (!info.analysable) { uninformative.push({ study: s, attack: a, informativeness: info }); continue; }
    jobs.push({ study: s, attack: a, keptBins: info.keptBins, families: P.families, fieldsPerFamily: args.powerFields ?? P.fieldsPerFamily, informativeness: info });
  }
  writeJson("power-jobs.json", jobs);
  await runChildren("power", args.workers);
  const merged = jobs.map((job) => ({ ...job, cells: [] }));
  for (let k = 0; k < args.workers; k++) {
    readJson(`power-${k}.json`).forEach((r, j) => {
      const { cells, ...rest } = r;
      Object.assign(merged[j], rest);
      merged[j].cells.push(...(cells ?? []));
    });
  }
  for (const m of merged) m.cells = finalizeCells(m.cells);
  writeJson("power-report.json", {
    schema: "riemann-hzk-power/v2",
    requirement: "owner 2026-12-02: per analysable endpoint, POWER = P(added-value | mean true ΔAUC 0.05) >= 0.8 AND NULL RESOLUTION = P(no-added-value | 0) >= 0.8, fields nested in families, family rule and conditional-permutation null included; development data only",
    plannedHeldOut: { families: 3, fields: { "1N": 33, "1R": 33, "1M": 31 } },
    seed: P.seed, simulations: args.powerSimulations, design: "lib/riemann/research/zetakem/power.ts (header)",
    uninformative: uninformative.map((u) => ({ ...u, verdict: "uninformative at the tested parameter scale", note: "neither evidence of security nor a negative predictive result" })),
    results: merged,
  });
});

// ---------------------------------------------------------------------------------------------------------------
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}
const codeFiles = [...walk(path.join(ROOT, "lib/riemann/research/zetakem")), path.join(ROOT, "lib/riemann/research/numberfield/pari-server.ts"),
  path.join(ROOT, "lib/riemann/research/primality/modular.ts"), fileURLToPath(import.meta.url), path.join(ROOT, "scripts/riemann/research/hzk_analysis_check.py")].sort();
const outputs = readdirSync(args.out).filter((f) => f.endsWith(".json") && f !== "manifest.json").sort();
writeJson("manifest.json", {
  schema: "riemann-hzk-manifest/v1",
  purpose: args.purpose,
  heldOutGenerated: args.purpose === "qualification",
  seed: HZK_PROTOCOL.seed,
  protocolSha256: sha256(JSON.stringify(protocolRecord())),
  code: Object.fromEntries(codeFiles.map((f) => [path.relative(ROOT, f), sha256(readFileSync(f))])),
  gp: gpSourceHashes(),
  pari: await pariIdentity(),
  node: process.version,
  host: { platform: process.platform, arch: process.arch, cpus: os.cpus().length },
  outputs: Object.fromEntries(outputs.map((f) => [f, sha256(readFileSync(out(f)))])),
  runtimesSeconds: runtimes,
  wallSeconds: (Date.now() - T0) / 1000,
});
log("done");
