#!/usr/bin/env node
/**
 * P16-T05 — applies the frozen rule (evaluateHCmp3) to the governed run's verified report and derives the
 * pre-registered DESCRIPTIVE numbers from the raw records: per-file size and median encode/decode for every arm, the
 * FLAC baseline (flac.json from p16-t05-external.mjs flac) and the peak-memory passes (peak-*.json, flac-peak-*.json).
 * Decides nothing beyond evaluateHCmp3; every number is traceable to a trial or record.
 *
 *   node --experimental-strip-types p16-t05-evaluate.mjs --report report-response.json [--flac flac.json] [--peaks DIR]
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const { evaluateHCmp3, median, H_CMP_3_RULE } = await import(path.join(root, "lib/riemann/benchmarks/index.ts"));
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const response = JSON.parse(readFileSync(arg("--report"), "utf8"));
const report = response.report;
const trials = report.trials;
const evaluation = evaluateHCmp3(trials);

const timed = trials.filter((t) => t.phase === "timed" && t.split === "held_out");
const files = [...new Set(timed.map((t) => t.fileId))].sort();
const arms = [...new Set(timed.map((t) => t.armId))].sort();
const perArm = {};
for (const armId of arms) {
  const rows = files.map((fileId) => {
    const ts = timed.filter((t) => t.fileId === fileId && t.armId === armId);
    const ok = ts.filter((t) => t.outcome === "ok");
    return {
      fileId, trials: ts.length, ok: ok.length, inputBytes: Number(ts[0]?.inputBytes ?? 0), inputSha256: ts[0]?.inputSha256 ?? null,
      sizes: [...new Set(ok.map((t) => Number(t.outputBytes)))],
      encodeMedianNs: ok.length ? median(ok.map((t) => Number(t.encodeNs))) : null,
      decodeMedianNs: ok.length ? median(ok.map((t) => Number(t.decodeNs))) : null,
      maxRssAfterBytes: ok.length ? Math.max(...ok.map((t) => Number(t.rssBytesAfter ?? 0))) : null,
      failures: ts.filter((t) => t.outcome !== "ok").map((t) => t.reason),
    };
  });
  const sum = (k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
  perArm[armId] = {
    rows,
    totalBytes: rows.reduce((s, r) => s + (r.sizes.length === 1 ? r.sizes[0] : NaN), 0),
    sumEncodeMedianNs: sum("encodeMedianNs"), sumDecodeMedianNs: sum("decodeMedianNs"),
    okTrials: rows.reduce((s, r) => s + r.ok, 0), trials: rows.reduce((s, r) => s + r.trials, 0),
  };
}
const inputTotal = perArm[H_CMP_3_RULE.baselineArm].rows.reduce((s, r) => s + r.inputBytes, 0);

let flac = null;
if (arg("--flac")) {
  const f = JSON.parse(readFileSync(arg("--flac"), "utf8"));
  const bySha = new Map(perArm[H_CMP_3_RULE.baselineArm].rows.map((r) => [r.inputSha256, r.fileId]));
  const levels = {};
  for (const level of f.levels) {
    const rows = [...new Set(f.records.map((r) => r.sourceSha256))].map((s) => {
      const rs = f.records.filter((r) => r.sourceSha256 === s && r.level === level);
      const ok = rs.filter((r) => r.ok);
      return {
        fileId: bySha.get(s) ?? null, file: rs[0].file, records: rs.length, ok: ok.length, sizes: [...new Set(ok.map((r) => r.flacBytes))],
        encodeMedianNs: ok.length ? median(ok.map((r) => r.encodeNs)) : null, decodeMedianNs: ok.length ? median(ok.map((r) => r.decodeNs)) : null,
      };
    }).sort((a, b) => (a.fileId < b.fileId ? -1 : 1));
    levels[level] = {
      rows, totalBytes: rows.reduce((s, r) => s + (r.sizes.length === 1 ? r.sizes[0] : NaN), 0),
      sumEncodeMedianNs: rows.reduce((s, r) => s + r.encodeMedianNs, 0), sumDecodeMedianNs: rows.reduce((s, r) => s + r.decodeMedianNs, 0),
      okRecords: rows.reduce((s, r) => s + r.ok, 0), records: rows.reduce((s, r) => s + r.records, 0),
    };
  }
  flac = { tool: f.tool, startupNs: f.startupNs, reps: f.reps, hostBefore: f.hostBefore, hostAfter: f.hostAfter, levels };
}

let peaks = null;
if (arg("--peaks")) {
  const dir = arg("--peaks");
  peaks = readdirSync(dir).filter((n) => n.endsWith(".json")).sort().map((n) => JSON.parse(readFileSync(path.join(dir, n), "utf8")));
}

console.log(JSON.stringify({ schema: "riemann-p16-t05-evaluation/v1", reportSha256: response.reportSha256, trialCount: response.trialCount, evaluation, inputTotal, perArm, flac, peaks }, null, 1));
