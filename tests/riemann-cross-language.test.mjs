/**
 * TypeScript <-> independent Python reference agreement (P04-T07, P01-T07). The reference is
 * scripts/riemann/reference/zre_reference.py: stdlib plus the system libzstd through ctypes, run with plain python3.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { decodeZre, encodeZreBytes } from "../lib/riemann/container/index.ts";
import { JcsError, canonicalizeJcs, parseJcs } from "../lib/riemann/jcs.ts";
import { buildCorpus, noise } from "./riemann-zre-corpus.mjs";

const REFERENCE = fileURLToPath(new URL("../scripts/riemann/reference/zre_reference.py", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures/riemann/zre-v1/", import.meta.url));

function python(...args) {
  const r = spawnSync("python3", ["-I", "-B", REFERENCE, ...args], { encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return r;
}

function pythonJson(...args) {
  const r = python(...args);
  assert.equal(r.status, 0, `python ${args[0]} failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

async function decodeAll(bytes) {
  const parts = [];
  const report = await decodeZre([bytes], { sink: (b) => { parts.push(Buffer.from(b)); } });
  return { report, bytes: Buffer.concat(parts) };
}

test("both implementations agree on every shared JCS case", () => {
  const casesFile = path.join(FIXTURES, "jcs-cases.json");
  const cases = JSON.parse(readFileSync(casesFile, "utf8")).cases;
  const py = pythonJson("jcs", casesFile);
  assert.equal(py.length, cases.length);
  cases.forEach((c, i) => {
    const bytes = c.input_hex !== undefined ? Buffer.from(c.input_hex, "hex") : Buffer.from(c.input, "utf8");
    let ts;
    try {
      ts = { valid: true, canonical_hex: Buffer.from(canonicalizeJcs(parseJcs(bytes, c.max_depth ? { maxDepth: c.max_depth } : {}))).toString("hex") };
    } catch (e) {
      assert.ok(e instanceof JcsError, `${c.name}: ${e}`);
      ts = { valid: false, reason: e.reason };
    }
    assert.equal(py[i].name, c.name);
    assert.equal(py[i].valid, ts.valid, c.name);
    if (ts.valid) {
      assert.equal(py[i].canonical_hex, ts.canonical_hex, c.name);
      assert.equal(Buffer.from(ts.canonical_hex, "hex").toString("utf8"), c.canonical, c.name);
    } else {
      assert.equal(py[i].reason, ts.reason, c.name);
      assert.equal(ts.reason, c.reason, c.name);
    }
  });
});

test("the Python reference verifies every golden vector with the recorded values", () => {
  const names = readdirSync(FIXTURES).filter((f) => f.endsWith(".zre")).sort();
  assert.equal(names.length, 4);
  const results = pythonJson("verify-batch", ...names.map((n) => path.join(FIXTURES, n)));
  results.forEach((r, i) => {
    const expected = JSON.parse(readFileSync(path.join(FIXTURES, names[i].replace(/\.zre$/, ".json")), "utf8"));
    assert.equal(r.ok, true, `${names[i]}: ${r.code}/${r.reason}`);
    assert.equal(r.original_sha256, expected.source_sha256);
    assert.equal(r.q0, expected.q0);
    assert.equal(r.terminal_sha256, expected.terminal_sha256);
    assert.equal(r.total_bytes, expected.total_bytes);
  });
});

test("node-encoded containers verify in Python with identical commitments", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zre-xlang-"));
  try {
    const sources = [
      ["empty-raw", Buffer.alloc(0), { codec: "raw" }],
      ["multichunk-raw", noise(10_001, 21), { codec: "raw", chunkTarget: 1000 }],
      ["mixed-zstd", Buffer.concat([Buffer.alloc(4096), noise(4096, 22), Buffer.alloc(100)]), { codec: "zstd", chunkTarget: 4096 }],
      ["level9-zstd", Buffer.concat([Buffer.alloc(70_000, 0x41), noise(5000, 23)]), { codec: "zstd", level: 9, chunkTarget: 32_768 }],
      ["advisory", Buffer.from("x"), { codec: "raw", filenameAdvisory: "café 😀.tar" }],
    ];
    const files = [];
    const reports = [];
    for (const [name, source, options] of sources) {
      const { container, summary } = await encodeZreBytes(source, options);
      const file = path.join(dir, `${name}.zre`);
      writeFileSync(file, container);
      files.push(file);
      reports.push(summary);
    }
    const results = pythonJson("verify-batch", ...files);
    results.forEach((r, i) => {
      assert.equal(r.ok, true, `${sources[i][0]}: ${r.code}/${r.reason}`);
      assert.equal(r.chain_sha256, reports[i].chainSha256, sources[i][0]);
      assert.equal(r.terminal_sha256, reports[i].terminalSha256, sources[i][0]);
      assert.equal(String(r.total_bytes), String(reports[i].totalBytes), sources[i][0]);
    });
    // And Python's decode writes exactly the source.
    const out = path.join(dir, "mixed.out");
    assert.equal(python("decode", files[2], out).status, 0);
    assert.ok(readFileSync(out).equals(sources[2][1]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Python-encoded containers (system libzstd) decode exactly in node", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zre-xlang-"));
  try {
    const source = Buffer.concat([noise(9000, 31), Buffer.alloc(20_000), Buffer.from("tail")]);
    const src = path.join(dir, "src.bin");
    writeFileSync(src, source);
    for (const [codec, chunk] of [["raw", "1000"], ["zstd", "4096"], ["zstd", "1"]]) {
      const dst = path.join(dir, `${codec}-${chunk}.zre`);
      const r = python("encode", "--codec", codec, "--chunk", chunk, "--level", "3", src, dst);
      assert.equal(r.status, 0, r.stderr);
      const container = readFileSync(dst);
      const { bytes, report } = await decodeAll(container);
      assert.ok(bytes.equals(source), `${codec} C=${chunk}`);
      assert.equal(report.totalBytes, BigInt(container.length));
      assert.equal(report.manifest.encoder.name, "zre-reference");
      if (codec === "zstd" && chunk === "4096") assert.ok(report.zstdChunks > 0 && report.rawChunks > 0, "both record kinds exercised");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Python reference refuses every rejection-corpus container with the same class and reason", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zre-xlang-"));
  try {
    const corpus = buildCorpus();
    const files = corpus.map((entry, i) => {
      const file = path.join(dir, `${i}.zre`);
      writeFileSync(file, entry.bytes);
      return file;
    });
    const results = pythonJson("verify-batch", ...files);
    const disagreements = [];
    results.forEach((r, i) => {
      const e = corpus[i];
      if (r.ok || `${r.code}/${r.reason}` !== `${e.code}/${e.reason}`) disagreements.push(`${e.name}: python ${r.ok ? "ACCEPTED" : `${r.code}/${r.reason}`}, expected ${e.code}/${e.reason}`);
    });
    assert.deepEqual(disagreements, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
