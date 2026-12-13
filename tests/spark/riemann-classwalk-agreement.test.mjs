// H-CRYPTO-2 / H-ZK-3′: the TypeScript engine against the INDEPENDENT Python checker
// (scripts/riemann/research/classwalk_check.py): λ*, N* and the H3′-a/b/d verdicts must agree (|Δλ*| ≤ 1e-9, N* exact,
// verdicts identical), and the agreement check must catch a disagreement — a panel run refuses its verdicts on one.
// Mutation proof on the Spark (2026-12-03), reverted before commit: checkerAgreement without its λ* comparison failed
// "the agreement check catches a perturbed λ*".
// Needs the pinned PARI/GP provider (FAILS without it; nothing is skipped).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { verifyPariProvider } from "../../lib/riemann/research/numberfield/pari-server.ts";
import { checkerAgreement, table, verdictA, verdictB, verdictD } from "../../lib/riemann/research/classwalk/analysis.ts";
import { analyseField, gpField } from "../../lib/riemann/research/classwalk/field.ts";
import { CW_PROTOCOL } from "../../lib/riemann/research/classwalk/protocol.ts";

await verifyPariProvider();

function runChecker(doc) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "classwalk-check-"));
  try {
    const f = path.join(dir, "export.json");
    writeFileSync(f, JSON.stringify(doc));
    const r = spawnSync("python3", ["-I", "scripts/riemann/research/classwalk_check.py", f, "4"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Small fields with cyclic and non-cyclic class groups (|d| < 10^5; not P0 picks of any kind is irrelevant here: the
// test only compares two implementations).
const DS = [23, 1059, 2811, 41035, 32619];
const fields = [];
for (const [i, D] of DS.entries()) {
  const gp = await gpField(-D, { certify: true });
  fields.push({ slot: `T-${i}`, bin: 0, role: i % 2 ? "seeded" : "worst", record: analyseField(gp), classData: gp.data });
}
const rows = table(fields);
const ts = { a: verdictA(rows, fields.length), b: verdictB(rows, fields.length), d: verdictD(rows) };
const check = runChecker({
  schema: "riemann-classwalk-export/v1", protocol: CW_PROTOCOL, certified: fields.length,
  fields: fields.map((f) => ({ slot: f.slot, role: f.role, bin: f.bin, ...f.classData })), table: rows,
});

test("TypeScript and Python agree on λ*, N* and the verdicts for every cell of small fields", () => {
  assert.ok(fields.some((f) => f.record.cyc.length > 1), "a non-cyclic class group is in the set");
  const a = checkerAgreement(fields, ts, check);
  assert.deepEqual(a.differences, []);
  assert.equal(a.agree, true);
  assert.equal(a.comparedCells, DS.length * CW_PROTOCOL.grid.length);
  assert.equal(a.nStarCells, DS.length * CW_PROTOCOL.grid.length);
});

test("the agreement check catches a perturbed λ*", () => {
  const bad = structuredClone(fields);
  bad[1].record.cells[2].lambdaStar += 1e-6;
  const a = checkerAgreement(bad, ts, check);
  assert.equal(a.agree, false);
  assert.ok(a.differences.some((d) => d.where.includes("λ*")));
});

test("the agreement check catches a different N* and a different verdict", () => {
  const bad = structuredClone(fields);
  bad[2].record.cells[0].nStar["2^-20"] += 1;
  assert.equal(checkerAgreement(bad, ts, check).agree, false);
  assert.equal(checkerAgreement(fields, { ...ts, a: { verdict: "negative" } }, check).agree, false);
});

test("the H3′-a/b/d rules agree between TypeScript and Python on synthetic tables (each outcome reached)", () => {
  const mk = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const scenarios = [];
  // 45 certified fields, all C* small, ratios ≤ 2 → a positive, b positive; worst cases on c·log·loglog → d positive.
  const base = (i, B, extra = {}) => ({ slot: `S${Math.floor(i / 5)}`, bin: Math.floor(i / 5), role: Math.floor(i / 5) % 3 === 0 ? "worst" : "seeded", d: -(1000 * (Math.floor(i / 5) + 1) ** 3), D: 1000 * (Math.floor(i / 5) + 1) ** 3, h: 100, B, P: 50, lambdaStar: 0.3, cStar: 0.05, nStarQuarter: 2, nHeur: 1, bMixHalf: 0, bottleneck: [1], ...extra });
  const rowsOf = (fn) => mk(45 * 5, (i) => { const B = CW_PROTOCOL.grid[i % 5]; const r = base(i, B); r.bMixHalf = Math.round(3 * Math.log(r.D) * Math.log(Math.log(r.D))); return fn(r, i); });
  scenarios.push({ certified: 45, rows: rowsOf((r) => r) });
  scenarios.push({ certified: 45, rows: rowsOf((r, i) => (i === 7 ? { ...r, cStar: 1.2 } : r)) });
  scenarios.push({ certified: 45, rows: rowsOf((r) => ({ ...r, nStarQuarter: 6 })) });
  scenarios.push({ certified: 45, rows: rowsOf((r, i) => ({ ...r, nStarQuarter: i % 2 ? 3 : 2 })) });
  scenarios.push({ certified: 30, rows: rowsOf((r) => r) });
  scenarios.push({ certified: 45, rows: rowsOf((r) => ({ ...r, bMixHalf: Math.round(0.4 * Math.log(r.D) ** 2) })) });
  const seen = { a: new Set(), b: new Set(), d: new Set() };
  for (const s of scenarios) {
    const out = runChecker({ schema: "riemann-classwalk-export/v1", protocol: CW_PROTOCOL, certified: s.certified, fields: [], table: s.rows });
    const t = { a: verdictA(s.rows, s.certified), b: verdictB(s.rows, s.certified), d: verdictD(s.rows) };
    for (const k of ["a", "b", "d"]) {
      assert.equal(t[k].verdict, out.verdicts[k].verdict, `H3′-${k}`);
      seen[k].add(t[k].verdict);
    }
  }
  assert.deepEqual([...seen.a].sort(), ["negative", "positive", "uninformative"]);
  assert.deepEqual([...seen.b].sort(), ["negative", "neither", "positive", "uninformative"]);
  assert.deepEqual([...seen.d].sort(), ["positive", "uninformative"]);
});
