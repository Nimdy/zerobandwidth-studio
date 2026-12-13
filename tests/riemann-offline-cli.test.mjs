import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { encodeZreBytes } from "../lib/riemann/container/index.ts";
import { EXIT, RESULT_SCHEMA, exitClassFor, run } from "../scripts/riemann/offline/zre.mjs";
import { buildCorpus, noise } from "./riemann-zre-corpus.mjs";

const CLI = fileURLToPath(new URL("../scripts/riemann/offline/zre.mjs", import.meta.url));
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];

function workspace() {
  const root = mkdtempSync(path.join(os.tmpdir(), "zre-cli-"));
  const inputs = path.join(root, "in");
  const outputs = path.join(root, "out");
  mkdirSync(inputs);
  mkdirSync(outputs);
  return { root, inputs, outputs, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

async function runCaptured(argv) {
  let out = "";
  let err = "";
  const code = await run(argv, { stdout: (s) => { out += s; }, stderr: (s) => { err += s; } });
  return { code, out, err, json: argv.includes("--json") && out ? JSON.parse(out) : null };
}

test("exit classes follow 06 §6", () => {
  assert.equal(exitClassFor("INTEGRITY_FAILED"), 4);
  assert.equal(exitClassFor("FORMAT_UNSUPPORTED"), 4);
  assert.equal(exitClassFor("AUTHENTICATION_FAILED"), 4);
  assert.equal(exitClassFor("DECODE_LIMIT"), 5);
  assert.equal(exitClassFor("DISK_FULL"), 5);
  assert.equal(exitClassFor("PROVIDER_UNAVAILABLE"), 3);
  assert.equal(exitClassFor("CANCELLED"), 6);
  assert.deepEqual(EXIT, { OK: 0, USAGE: 2, CAPABILITY: 3, INTEGRITY: 4, RESOURCE: 5, CANCELLED: 6, UNRESOLVED: 7 });
});

test("restore reproduces exact bytes, then inspect and verify agree", async () => {
  const w = workspace();
  try {
    const source = Buffer.concat([noise(70_000, 12), Buffer.alloc(50_000)]);
    const { container } = await encodeZreBytes(source, { codec: "zstd", chunkTarget: 16_384, filenameAdvisory: "report \"final\" \u00e9.tar" });
    const file = path.join(w.inputs, "a.zre");
    writeFileSync(file, container);
    const target = path.join(w.outputs, "restored.bin");
    const restored = await runCaptured(["restore", file, "--output", target, "--json"]);
    assert.equal(restored.code, 0, restored.out + restored.err);
    assert.equal(restored.json.schema, RESULT_SCHEMA);
    assert.equal(restored.json.ok, true);
    assert.equal(restored.json.result.verified, true);
    assert.ok(readFileSync(target).equals(source));
    assert.deepEqual(readdirSync(w.outputs), ["restored.bin"], "no partial file left behind, nothing named by the advisory name");
    const inspected = await runCaptured(["inspect", file, "--json"]);
    assert.equal(inspected.code, 0);
    assert.equal(inspected.json.result.verified, false);
    assert.equal(inspected.json.result.originalBytes, String(source.length));
    assert.equal(inspected.json.result.manifest.filename_advisory, "report \"final\" \u00e9.tar");
    const verified = await runCaptured(["verify", file]);
    assert.equal(verified.code, 0);
    assert.match(verified.out, /verified\s+yes/);
    assert.ok(verified.out.includes('advisory name     "report \\"final\\" \u00e9.tar" (display only; never a path)'), verified.out);
  } finally {
    w.cleanup();
  }
});

test("restore refuses an existing target, a symlinked parent and a missing --output", async () => {
  const w = workspace();
  try {
    const { container } = await encodeZreBytes(Buffer.from("payload"), { codec: "raw" });
    const file = path.join(w.inputs, "a.zre");
    writeFileSync(file, container);
    const existing = path.join(w.outputs, "exists.bin");
    writeFileSync(existing, "keep me");
    const r1 = await runCaptured(["restore", file, "--output", existing, "--json"]);
    assert.equal(r1.code, EXIT.USAGE);
    assert.equal(r1.json.error.reason, "output_exists");
    assert.equal(readFileSync(existing, "utf8"), "keep me");
    const dangling = path.join(w.outputs, "dangling");
    symlinkSync(path.join(w.root, "nowhere"), dangling);
    const r2 = await runCaptured(["restore", file, "--output", dangling, "--json"]);
    assert.equal(r2.json.error.reason, "output_exists", "a dangling symlink is an existing target");
    assert.equal(existsSync(path.join(w.root, "nowhere")), false);
    const linkDir = path.join(w.root, "linkdir");
    symlinkSync(w.outputs, linkDir);
    const r3 = await runCaptured(["restore", file, "--output", path.join(linkDir, "x.bin"), "--json"]);
    assert.equal(r3.code, EXIT.USAGE);
    assert.equal(r3.json.error.reason, "output_parent");
    const r4 = await runCaptured(["restore", file, "--json"]);
    assert.equal(r4.code, EXIT.USAGE);
    assert.equal(r4.json.error.reason, "output_missing");
    assert.deepEqual(readdirSync(w.outputs).sort(), ["dangling", "exists.bin"]);
  } finally {
    w.cleanup();
  }
});

test("every rejection-corpus container: restore exits with its class and leaves no output or partial file", async () => {
  const w = workspace();
  try {
    const corpus = buildCorpus();
    for (const [i, entry] of corpus.entries()) {
      const file = path.join(w.inputs, `${i}.zre`);
      writeFileSync(file, entry.bytes);
      const target = path.join(w.outputs, `${i}.out`);
      const r = await runCaptured(["restore", file, "--output", target, "--json"]);
      const expected = entry.code === "DECODE_LIMIT" ? EXIT.RESOURCE : EXIT.INTEGRITY;
      assert.equal(r.code, expected, `${entry.name}: ${r.out}`);
      assert.equal(r.json.ok, false);
      assert.equal(`${r.json.error.code}/${r.json.error.reason}`, `${entry.code}/${entry.reason}`, entry.name);
      assert.deepEqual(readdirSync(w.outputs), [], `${entry.name}: output directory must stay empty`);
      const v = await runCaptured(["verify", file, "--json"]);
      assert.equal(v.code, expected, `${entry.name} (verify)`);
    }
  } finally {
    w.cleanup();
  }
});

test("--max-original-bytes lowers the quota for verify and restore", async () => {
  const w = workspace();
  try {
    const { container } = await encodeZreBytes(Buffer.alloc(1000, 1), { codec: "zstd" });
    const file = path.join(w.inputs, "a.zre");
    writeFileSync(file, container);
    const r = await runCaptured(["restore", file, "--output", path.join(w.outputs, "o"), "--max-original-bytes", "999", "--json"]);
    assert.equal(r.code, EXIT.RESOURCE);
    assert.equal(r.json.error.reason, "original_bytes_quota");
    assert.deepEqual(readdirSync(w.outputs), []);
    assert.equal((await runCaptured(["verify", file, "--max-original-bytes", "1000"])).code, 0);
  } finally {
    w.cleanup();
  }
});

test("usage errors exit 2", async () => {
  for (const argv of [[], ["unpack", "x"], ["verify"], ["verify", "a", "b"], ["verify", "a", "--bogus"], ["inspect", "a", "--output", "b"], ["verify", "a", "--max-original-bytes", "-1"]]) {
    assert.equal((await runCaptured(argv)).code, EXIT.USAGE, JSON.stringify(argv));
  }
});

test("the standalone process reports exit classes 0, 2, 4 and 5 with versioned JSON", async () => {
  const w = workspace();
  try {
    const source = Buffer.from("standalone");
    const { container } = await encodeZreBytes(source, { codec: "raw" });
    const good = path.join(w.inputs, "good.zre");
    writeFileSync(good, container);
    const bad = path.join(w.inputs, "bad.zre");
    writeFileSync(bad, Buffer.concat([Buffer.from(container), Buffer.from([0])]));
    const invoke = (...args) => spawnSync(process.execPath, [...NODE_FLAGS, CLI, ...args], { encoding: "utf8", timeout: 60_000 });
    const target = path.join(w.outputs, "r.bin");
    const ok = invoke("restore", good, "--output", target, "--json");
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).ok, true);
    assert.ok(readFileSync(target).equals(source));
    const usage = invoke("frobnicate");
    assert.equal(usage.status, 2);
    const integrity = invoke("restore", bad, "--output", path.join(w.outputs, "x.bin"), "--json");
    assert.equal(integrity.status, 4);
    assert.equal(JSON.parse(integrity.stdout).error.reason, "trailing_data");
    const missing = invoke("verify", path.join(w.inputs, "absent.zre"), "--json");
    assert.equal(missing.status, 5);
    assert.deepEqual(readdirSync(w.outputs), ["r.bin"]);
  } finally {
    w.cleanup();
  }
});

test("the offline CLI imports nothing beyond the Riemann container, JCS, contracts and limits", () => {
  const seen = new Set();
  const stack = [CLI];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gms)) {
      const spec = m[1];
      if (spec.startsWith("node:")) {
        assert.ok(["node:crypto", "node:fs", "node:path", "node:url", "node:zlib"].includes(spec), `${path.basename(file)} imports ${spec}`);
        continue;
      }
      assert.ok(spec.startsWith("."), `${path.basename(file)} imports a package: ${spec}`);
      stack.push(path.resolve(path.dirname(file), spec));
    }
  }
  const rel = [...seen].map((f) => path.relative(path.resolve(path.dirname(CLI), "../../.."), f)).sort();
  for (const f of rel) {
    assert.ok(f === "scripts/riemann/offline/zre.mjs" || /^lib\/riemann\/(container\/[a-z-]+|jcs|contracts|limits)\.ts$/.test(f), f);
  }
  assert.ok(rel.includes("lib/riemann/container/decoder.ts"));
});
