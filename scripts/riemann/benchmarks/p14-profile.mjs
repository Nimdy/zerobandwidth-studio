#!/usr/bin/env node
/**
 * P14-T01 — stage profiler for the H-CMP-2 candidate (`research:adaptive.v1/pcm+zstd/v1@3`) against `zstd/v1@3`.
 * DEVELOPMENT INSTRUMENT. It reads the files named on argv (development data only; never a held-out file), times the
 * REAL arm (createArm) and then re-times every stage the arm runs by calling the same exported functions in the same
 * order, so the per-stage numbers add up to the arm's own encode. Nothing here changes what is encoded.
 *
 *   node --experimental-strip-types scripts/riemann/benchmarks/p14-profile.mjs [--reps N] [--native ADDON.node] FILE...
 *   node --experimental-strip-types --cpu-prof scripts/riemann/benchmarks/p14-profile.mjs --arm-only FILE...
 *   node scripts/riemann/benchmarks/p14-profile.mjs --cpu-summary PROFILE.cpuprofile [--top N]
 *
 * Output: one JSON document on stdout ({schema, host, files: [{sha256, bytes, choice, stages: {name: medianNs}}]}).
 * `--native ADDON` also loads the optional native kernel (lib/riemann/native-samples-server.ts; built by
 * scripts/riemann/build-native.mjs), installs it, re-times the same arms and stages, and checks that every native
 * artifact, selection and transform equals the TypeScript reference's bytes; a mismatch is a hard failure (exit 1).
 * `--arm-only` runs only the two real arms (encode + decode), so a --cpu-prof capture contains nothing else; with
 * `--native ADDON` the kernel is installed for those arms (so a capture or the peak RSS is of the native path alone).
 * The output records the process's peak RSS (`maxRssBytes`).
 * `--cpu-summary` reads a V8 .cpuprofile (node --cpu-prof) and prints self time per function, the flame table.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

/** Self time per function from a V8 cpuprofile: samples × timeDeltas attributed to the sampled node. */
function cpuSummary(file, top) {
  const prof = JSON.parse(readFileSync(file, "utf8"));
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  const self = new Map();
  let total = 0;
  for (let i = 0; i < prof.samples.length; i++) {
    const dt = prof.timeDeltas[i] ?? 0;
    const n = byId.get(prof.samples[i]);
    const cf = n.callFrame;
    const key = `${cf.functionName || "(anonymous)"} ${cf.url ? path.basename(cf.url) : ""}:${cf.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + dt);
    total += dt;
  }
  const rows = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, top);
  return { schema: "riemann-p14-cpu-summary/v1", file: path.basename(file), totalMs: +(total / 1000).toFixed(3), rows: rows.map(([fn, us]) => ({ fn, selfMs: +(us / 1000).toFixed(3), pct: +((100 * us) / total).toFixed(2) })) };
}

if (process.argv.includes("--cpu-summary")) {
  console.log(JSON.stringify(cpuSummary(argValue("--cpu-summary"), Number(argValue("--top", "30"))), null, 1));
  process.exit(0);
}

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const bench = await import(path.join(root, "lib/riemann/benchmarks/index.ts"));
const container = await import(path.join(root, "lib/riemann/container/index.ts"));
const wav = await import(path.join(root, "lib/riemann/adapters/pcm-wav.ts"));
const nativePath = argValue("--native", null);
let native = null;
if (nativePath) {
  const loader = await import(path.join(root, "lib/riemann/native-samples-server.ts"));
  const t0 = process.hrtime.bigint();
  const loaded = loader.loadNativeSampleKernel({ path: path.resolve(nativePath) });
  const loadNs = Number(process.hrtime.bigint() - t0);
  if (!loaded.ok) { console.error(`native kernel refused: ${loaded.reason}: ${loaded.detail}`); process.exit(3); }
  native = { kernel: loaded.kernel, loadNs };
}

const reps = Number(argValue("--reps", "7"));
const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !["--reps", "--native"].includes(all[i - 1]));
const now = () => process.hrtime.bigint();
const ctx = { now };
const sha = (b) => createHash("sha256").update(b).digest("hex");

function median(xs) {
  const s = [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s[Math.floor(s.length / 2)];
}

/** Runs fn reps times after one warmup, returns [median ns, last result]. */
function timeSync(fn) {
  let r = fn();
  const ns = [];
  for (let i = 0; i < reps; i++) { const t0 = now(); r = fn(); ns.push(now() - t0); }
  return [Number(median(ns)), r];
}
async function timeAsync(fn) {
  let r = await fn();
  const ns = [];
  for (let i = 0; i < reps; i++) { const t0 = now(); r = await fn(); ns.push(now() - t0); }
  return [Number(median(ns)), r];
}

const ADAPTIVE = "research:adaptive.v1/pcm+zstd/v1@3";
const ZSTD = "zstd/v1@3";
const conditions = { chunkRawBytes: 4194304 };
const STAGES = {
  delta: { inter: "none", predictor: "delta", levels: 1, layout: "planes" },
  lifting: { inter: "none", predictor: "lift53", levels: 4, layout: "planes" },
  modular: { inter: "modmat", predictor: "delta", levels: 1, layout: "planes" },
};
const shuffle = bench.researchTransform("research:byte_shuffle.v1/w2");
const adaptive = bench.researchTransform("research:adaptive.v1/pcm");

const out = { schema: "riemann-p14-profile/v1", reps, native: native ? { kernelId: native.kernel.kernelId, build: native.kernel.build, sha256: native.kernel.sha256, loadAndSelfTestNs: native.loadNs } : null, node: process.version, arch: process.arch, cpus: os.cpus().length, loadavg: os.loadavg(), files: [] };
let mismatch = false;
const armOnly = process.argv.includes("--arm-only");
if (armOnly && native) bench.installSampleKernel(native.kernel);
for (const file of files) {
  const input = new Uint8Array(readFileSync(file));
  const st = {};
  // 1. The real arms, end to end (the H-CMP-2 timing scope: encode window and decode window).
  for (const [label, armId] of [["zstd3", ZSTD], ["adaptive", ADAPTIVE]]) {
    const arm = bench.createArm(armId, conditions);
    const [encNs, enc] = await timeAsync(() => arm.encode(input, ctx));
    st[`arm.${label}.encode`] = encNs;
    for (const s of enc.stages) st[`arm.${label}.encode.${s.stage}`] = Number(s.endNs - s.startNs);
    const [decNs] = await timeAsync(() => arm.decode(enc.artifact, ctx));
    st[`arm.${label}.decode`] = decNs;
    st[`arm.${label}.bytes`] = enc.artifact.length;
  }
  if (armOnly) { out.files.push({ sha256: sha(input), bytes: input.length, stages: st }); continue; }
  // 2. Selection, stage by stage (the same calls chooseWithinBudget makes, in the same order).
  const window = input.subarray(0, Math.min(input.length, bench.ADAPTIVE_PCM_V1.windowBytes));
  const [parseNs, w] = timeSync(() => wav.wavWindowSamples(window, input.length));
  st["select.parse"] = parseNs;
  const sample = w ? w.samples : window;
  const [z0] = timeSync(() => container.compressChunk(sample, 3));
  st["select.zstd.estimate"] = z0;
  const [shT, sh] = timeSync(() => shuffle.forward(sample));
  st["select.shuffle.transform"] = shT;
  st["select.shuffle.estimate"] = timeSync(() => container.compressChunk(sh, 3))[0];
  for (const [name, stages] of Object.entries(STAGES)) {
    if (!w) continue;
    const spec = { width: w.view.bytesPerSample, channels: w.view.channels, ...stages };
    const [tNs, t] = timeSync(() => bench.forwardSamples(sample, spec));
    st[`select.${name}.transform`] = tNs;
    st[`select.${name}.estimate`] = timeSync(() => container.compressChunk(t, 3))[0];
  }
  const [selNs, selection] = timeSync(() => adaptive.select(input));
  st["select.total"] = selNs;
  // 3. Apply (the chosen transform on the whole file) and its parts.
  const [applyNs, transformed] = timeSync(() => adaptive.apply(input, selection));
  st["apply.total"] = applyNs;
  const full = wav.parseWav(input);
  st["apply.detect"] = timeSync(() => wav.parseWav(input))[0];
  if (full.supported && STAGES[selection.name]) {
    const data = input.subarray(full.view.dataOffset, full.view.dataOffset + full.view.dataBytes);
    const spec = { width: full.view.bytesPerSample, channels: full.view.channels, ...STAGES[selection.name] };
    st["apply.samples"] = timeSync(() => bench.forwardSamples(data, spec))[0];
    if (native) {
      const ref = bench.forwardSamplesReference(data, spec);
      const [nNs, nat] = timeSync(() => native.kernel.forward(data, spec));
      st["native.apply.samples"] = nNs;
      if (!nat || sha(nat) !== sha(ref)) { mismatch = true; st["native.mismatch"] = 1; }
      const [iNs, back] = timeSync(() => native.kernel.inverse(ref, spec));
      st["native.inverse.samples"] = iNs;
      st["apply.inverse.samples"] = timeSync(() => bench.inverseSamplesReference(ref, spec))[0];
      if (!back || sha(back) !== sha(data)) { mismatch = true; st["native.inverse.mismatch"] = 1; }
    }
  }
  // 4. The container over the transformed bytes, and its parts.
  st["container.total"] = (await timeAsync(() => container.encodeZreBytes(transformed, { codec: "zstd", level: 3, chunkTarget: 4194304 })))[0];
  st["container.preflightSha256"] = timeSync(() => sha(transformed))[0];
  let zs = 0, hs = 0;
  for (let o = 0; o < transformed.length; o += 4194304) {
    const chunk = transformed.subarray(o, Math.min(transformed.length, o + 4194304));
    const [zNs, frame] = timeSync(() => container.compressChunk(chunk, 3));
    zs += zNs;
    hs += timeSync(() => { sha(chunk); if (frame) sha(frame); })[0];
  }
  st["container.zstd"] = zs;
  st["container.chunkSha256x2"] = hs;
  if (native) {
    // The same arms and stages with the kernel installed; every byte must equal the reference run above.
    const refEnc = await bench.createArm(ADAPTIVE, conditions).encode(input, ctx);
    bench.installSampleKernel(native.kernel);
    try {
      const [nSelNs, nSel] = timeSync(() => adaptive.select(input));
      st["native.select.total"] = nSelNs;
      if (nSel.index !== selection.index || JSON.stringify(nSel.estimates) !== JSON.stringify(selection.estimates)) { mismatch = true; st["native.select.mismatch"] = 1; }
      st["native.apply.total"] = timeSync(() => adaptive.apply(input, nSel))[0];
      for (const [label, armId] of [["zstd3", ZSTD], ["adaptive", ADAPTIVE]]) {
        const arm = bench.createArm(armId, conditions);
        const [encNs, enc] = await timeAsync(() => arm.encode(input, ctx));
        st[`native.arm.${label}.encode`] = encNs;
        for (const s2 of enc.stages) st[`native.arm.${label}.encode.${s2.stage}`] = Number(s2.endNs - s2.startNs);
        const [decNs, dec] = await timeAsync(() => arm.decode(enc.artifact, ctx));
        st[`native.arm.${label}.decode`] = decNs;
        if (sha(dec.restored) !== sha(input)) { mismatch = true; st[`native.arm.${label}.restore.mismatch`] = 1; }
        if (label === "adaptive" && sha(enc.artifact) !== sha(refEnc.artifact)) { mismatch = true; st["native.arm.mismatch"] = 1; }
      }
    } finally {
      bench.installSampleKernel(null);
    }
  }
  out.files.push({ sha256: sha(input), bytes: input.length, choice: selection.name, basis: selection.basis, format: w ? `s${w.view.bitsPerSample}c${w.view.channels}` : "raw", stages: st });
}
out.armOnly = armOnly;
out.maxRssBytes = process.resourceUsage().maxRSS * 1024;
console.log(JSON.stringify(out, null, 1));
if (mismatch) { console.error("NATIVE MISMATCH: the native provider's bytes differ from the TypeScript reference"); process.exit(1); }
