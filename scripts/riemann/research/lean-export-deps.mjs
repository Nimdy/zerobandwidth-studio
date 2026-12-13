#!/usr/bin/env node
/**
 * BOUNDED DECLARATION-DEPENDENCY EXTRACTION FROM A PINNED lean4export FILE (Riemann P00-T05).
 *
 *   node scripts/riemann/research/lean-export-deps.mjs --export <file.ndjson.zst> --names a,b,c --out <result.json>
 *
 * lean4export 3.1.0 writes a hash-consed graph: names (`in`), levels (`il`), expressions (`ie`: bvar, sort, const,
 * app, lam, forallE, letE, proj, natVal, strVal, mdata) and declarations (thm, def, opaque, axiom, quot, inductive)
 * whose `type`/`value` are expression ids. One streaming pass keeps only typed arrays of each expression's children
 * and constant name, then for each requested declaration walks its TYPE (and, for a definition or opaque, its VALUE)
 * and lists the constants it mentions DIRECTLY — the walk stops at a const node; it never unfolds another
 * declaration. Those are the declaration's elaborated direct dependencies, with their origin recorded: the export
 * file's SHA-256, the exporter and format versions and the Lean githash from its meta line.
 *
 * Bounded: memory is O(expressions) in typed arrays (no object per node); the decompressor is the system `zstd`;
 * nothing is written except --out. It is a reader of a pinned provider file, not a kernel check: it trusts the
 * export's structure (the export itself is what the governed lean-export-check lane checks).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, writeFileSync } from "node:fs";
import readline from "node:readline";

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
}
const file = arg("--export");
const out = arg("--out");
const wanted = (arg("--names") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (!file || !out || !wanted.length) {
  console.error("usage: lean-export-deps.mjs --export <file.ndjson.zst> --names a,b --out <result.json>");
  process.exit(2);
}

const KIND = { none: 0, bvar: 1, sort: 2, const: 3, app: 4, lam: 5, forallE: 6, letE: 7, proj: 8, natVal: 9, strVal: 10, mdata: 11 };
let cap = 1 << 20;
let kind = new Uint8Array(cap);
let c0 = new Int32Array(cap).fill(-1);
let c1 = new Int32Array(cap).fill(-1);
let c2 = new Int32Array(cap).fill(-1);
let cname = new Int32Array(cap).fill(-1);
function grow(id) {
  if (id < cap) return;
  let next = cap;
  while (next <= id) next *= 2;
  const k = new Uint8Array(next); k.set(kind); kind = k;
  for (const which of ["c0", "c1", "c2", "cname"]) {
    const a = new Int32Array(next).fill(-1);
    const old = which === "c0" ? c0 : which === "c1" ? c1 : which === "c2" ? c2 : cname;
    a.set(old);
    if (which === "c0") c0 = a; else if (which === "c1") c1 = a; else if (which === "c2") c2 = a; else cname = a;
  }
  cap = next;
}

const namePre = new Map();
const namePart = new Map();
function fullName(id) {
  const parts = [];
  for (let n = id; n && namePre.has(n); n = namePre.get(n)) parts.push(namePart.get(n));
  return parts.reverse().join(".");
}

const decls = new Map(); // full name -> {kind, type, value}
const declRaw = []; // [kind, nameId, type, value]
let meta = null;
let lines = 0;
let maxExpr = -1;

const hash = createHash("sha256");
const raw = createReadStream(file);
raw.on("data", (b) => hash.update(b));
const zstd = spawn("zstd", ["-dc"], { stdio: ["pipe", "pipe", "inherit"] });
raw.pipe(zstd.stdin);
const rl = readline.createInterface({ input: zstd.stdout, crlfDelay: Infinity });
const t0 = Date.now();

for await (const line of rl) {
  lines++;
  const o = JSON.parse(line);
  if (o.meta) { meta = o.meta; continue; }
  if (o.in !== undefined) {
    if (o.str) { namePre.set(o.in, o.str.pre); namePart.set(o.in, o.str.str); }
    else if (o.num) { namePre.set(o.in, o.num.pre); namePart.set(o.in, String(o.num.i)); }
    continue;
  }
  if (o.il !== undefined) continue;
  if (o.ie !== undefined) {
    const id = o.ie;
    grow(id);
    if (id > maxExpr) maxExpr = id;
    if (o.const) { kind[id] = KIND.const; cname[id] = o.const.name; }
    else if (o.app) { kind[id] = KIND.app; c0[id] = o.app.fn; c1[id] = o.app.arg; }
    else if (o.lam) { kind[id] = KIND.lam; c0[id] = o.lam.type; c1[id] = o.lam.body; }
    else if (o.forallE) { kind[id] = KIND.forallE; c0[id] = o.forallE.type; c1[id] = o.forallE.body; }
    else if (o.letE) { kind[id] = KIND.letE; c0[id] = o.letE.type; c1[id] = o.letE.value; c2[id] = o.letE.body; }
    else if (o.proj) { kind[id] = KIND.proj; c0[id] = o.proj.struct; cname[id] = o.proj.typeName; }
    else if (o.mdata) { kind[id] = KIND.mdata; c0[id] = o.mdata.expr; }
    else if (o.bvar !== undefined) kind[id] = KIND.bvar;
    else if (o.sort !== undefined) kind[id] = KIND.sort;
    else if (o.natVal !== undefined) kind[id] = KIND.natVal;
    else if (o.strVal !== undefined) kind[id] = KIND.strVal;
    else throw new Error(`unknown expression record at line ${lines}: ${line.slice(0, 200)}`);
    continue;
  }
  for (const k of ["thm", "def", "opaque", "axiom", "quot"]) {
    if (o[k]) { declRaw.push([k, o[k].name, o[k].type, o[k].value ?? -1]); break; }
  }
  if (o.inductive) for (const t of o.inductive.types ?? []) declRaw.push(["inductive", t.name, t.type, -1]);
}
const exportSha256 = hash.digest("hex");
for (const [k, nameId, type, value] of declRaw) decls.set(fullName(nameId), { kind: k, type, value });

/** Constants mentioned directly by the expression graph rooted at `root` (does not unfold declarations). */
function directConstants(root) {
  const seen = new Uint8Array(maxExpr + 1);
  const names = new Set();
  const stack = [root];
  while (stack.length) {
    const e = stack.pop();
    if (e < 0 || seen[e]) continue;
    seen[e] = 1;
    const k = kind[e];
    if (k === KIND.const) { names.add(fullName(cname[e])); continue; }
    if (k === KIND.proj) names.add(fullName(cname[e]));
    if (c0[e] >= 0) stack.push(c0[e]);
    if (c1[e] >= 0) stack.push(c1[e]);
    if (c2[e] >= 0) stack.push(c2[e]);
  }
  return [...names].sort();
}

/** A requested name matches an export declaration by its full name or by its last components (namespaces). */
function lookup(name) {
  if (decls.has(name)) return [name];
  const hits = [...decls.keys()].filter((full) => full.endsWith(`.${name}`));
  return hits;
}

const results = wanted.map((name) => {
  const hits = lookup(name);
  if (hits.length !== 1) return { name, found: false, candidates: hits.slice(0, 10) };
  const full = hits[0];
  const d = decls.get(full);
  return {
    name, found: true, fullName: full, declKind: d.kind,
    typeConstants: directConstants(d.type),
    valueConstants: d.value >= 0 && (d.kind === "def" || d.kind === "opaque") ? directConstants(d.value) : null,
  };
});

const result = {
  schema: "zerobandwidth.riemann.lean-export-deps/1",
  export: { file: file.split("/").pop(), sha256: exportSha256, meta },
  counts: { lines, expressions: maxExpr + 1, names: namePre.size, declarations: decls.size },
  seconds: Math.round((Date.now() - t0) / 1000),
  peakRssBytes: process.resourceUsage().maxRSS * 1024,
  method: "direct constants of each declaration's type (and of a definition's value); const nodes are leaves; no unfolding",
  results,
};
writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
console.log(JSON.stringify({ export: result.export.sha256, counts: result.counts, seconds: result.seconds, peakRssMiB: Math.round(result.peakRssBytes / 1048576), found: results.filter((r) => r.found).length, of: results.length }));
