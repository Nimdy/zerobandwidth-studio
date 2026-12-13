/**
 * P00-T05: the bounded declaration-dependency extractor (scripts/riemann/research/lean-export-deps.mjs) and the
 * elaborated edges recorded from it (lib/riemann/research/proof/declaration-index.ts).
 *  - On a synthetic lean4export 3.1.0 file it lists exactly the constants a declaration's type (and a definition's
 *    value) mentions DIRECTLY, through app/lam/forallE/letE/proj/mdata, and never unfolds another declaration.
 *  - Every source-text mention the index records is present in the recorded elaborated edges (sampled edges match
 *    metadata), and the recorded origin is the pinned challenge export.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DECLARATION_INDEX, ELABORATED_DEPENDENCIES, ELABORATED_DEPENDENCY_ORIGIN } from "../lib/riemann/research/proof/declaration-index.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const work = mkdtempSync(path.join(os.tmpdir(), "zb-lean-deps-"));
test.after(() => rmSync(work, { recursive: true, force: true }));

test("the extractor lists direct constants through every expression kind and never unfolds a declaration", () => {
  // names: 1 A, 2 B, 3 C, 4 t, 5 D, 6 S, 7 x
  const records = [
    { meta: { exporter: { name: "lean4export", version: "3.1.0" }, format: { version: "3.1.0" }, lean: { githash: "0".repeat(40), version: "4.35.0" } } },
    ...["A", "B", "C", "t", "D", "S", "x"].map((str, i) => ({ in: i + 1, str: { pre: 0, str } })),
    { ie: 0, sort: 0 },
    { ie: 1, const: { name: 2, us: [] } }, // B
    { ie: 2, const: { name: 3, us: [] } }, // C
    { ie: 3, app: { fn: 1, arg: 2 } }, // B C
    { def: { name: 1, type: 0, value: 3, levelParams: [], all: [1], hints: "opaque", safety: "safe" } }, // A := B C
    { ie: 4, const: { name: 1, us: [] } }, // A
    { ie: 5, bvar: 0 },
    { ie: 6, forallE: { binderInfo: "default", name: 7, type: 4, body: 5 } }, // ∀ x : A, x
    { thm: { name: 4, type: 6, value: 0, levelParams: [], all: [4] } }, // t : ∀ x : A, x   (must list A, not B or C)
    { ie: 7, const: { name: 6, us: [] } }, // S
    { ie: 8, proj: { typeName: 6, idx: 0, struct: 7 } },
    { ie: 9, mdata: { expr: 8, data: {} } },
    { ie: 10, letE: { name: 7, type: 0, value: 9, body: 4, nondep: false } }, // let x := (S).0 in A
    { def: { name: 5, type: 0, value: 10, levelParams: [], all: [5], hints: "opaque", safety: "safe" } }, // D
  ];
  const plain = path.join(work, "tiny.ndjson");
  writeFileSync(plain, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  execFileSync("zstd", ["-q", "-f", plain, "-o", `${plain}.zst`]);
  const out = path.join(work, "deps.json");
  const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/riemann/research/lean-export-deps.mjs"), "--export", `${plain}.zst`, "--names", "t,A,D,Nope", "--out", out], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const r = JSON.parse(readFileSync(out, "utf8"));
  const by = Object.fromEntries(r.results.map((x) => [x.name, x]));
  assert.deepEqual(by.t.typeConstants, ["A"], "a theorem's statement names A and does not unfold A := B C");
  assert.equal(by.t.valueConstants, null, "proofs are not indexed");
  assert.deepEqual(by.A.valueConstants, ["B", "C"]);
  assert.deepEqual(by.D.valueConstants, ["A", "S"], "letE value and body, mdata and proj (its structure name) are walked");
  assert.equal(by.Nope.found, false);
  assert.equal(r.export.meta.format.version, "3.1.0");
});

test("every recorded source-text mention is among the elaborated edges, and the origin is the pinned export", () => {
  const lock = readFileSync(path.join(ROOT, "scripts/riemann/dependency-lock.json"), "utf8");
  assert.ok(lock.includes(ELABORATED_DEPENDENCY_ORIGIN.exportSha256), "origin sha is a pinned provider hash");
  assert.equal(ELABORATED_DEPENDENCY_ORIGIN.formatVersion, "3.1.0");
  let checked = 0;
  for (const entry of DECLARATION_INDEX) {
    const deps = ELABORATED_DEPENDENCIES[entry.name];
    if (!deps) continue;
    const edges = entry.kind === "definition" ? deps.valueConstants ?? [] : deps.typeConstants;
    for (const mention of entry.statementMentions) {
      assert.ok(edges.some((c) => c === mention || c.endsWith(`.${mention}`)), `${entry.name}: ${mention} is not in its elaborated edges`);
      checked += 1;
    }
  }
  assert.ok(checked >= 13, `checked ${checked} edges`);
  assert.equal(Object.keys(ELABORATED_DEPENDENCIES).length, 11);
});
