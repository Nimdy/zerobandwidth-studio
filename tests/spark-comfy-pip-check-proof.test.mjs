import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * THE PROOF BEHIND THE ONE ACCEPTED pip check REPORT (2026-11-07).
 *
 * The bootstrap fixture stubs Python, so it can only say what the installer does with
 * the proof's answer. This runs the proof itself, `verify_known_pip_check_report`
 * exactly as bootstrap-comfy.sh defines it, against a synthetic installed
 * distribution, and breaks one fact at a time: each must turn the answer into a
 * refusal that names it. The real environment's answer is in the PR evidence.
 */
const script = readFileSync("scripts/spark/bootstrap-comfy.sh", "utf8");
const start = script.indexOf("verify_known_pip_check_report() {");
const proofFunction = script.slice(start, script.indexOf("\nPY\n}\n", start) + "\nPY\n}\n".length);
const AARCH64 = process.platform === "linux" && os.arch() === "arm64";

const b64 = (bytes) => createHash("sha256").update(bytes).digest("base64url");
function elf(machine) {
  const header = Buffer.alloc(64);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(header);
  header.writeUInt16LE(machine, 18);
  return header;
}

function prove(t, { tag = "py3-none-manylinux2014_sbsa", version = "0.8.0", machine = 183, tamper = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-cusparselt-proof-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const site = path.join(root, "site");
  const info = path.join(site, `nvidia_cusparselt_cu13-${version}.dist-info`);
  const lib = path.join(site, "nvidia/cusparselt/lib");
  mkdirSync(info, { recursive: true });
  mkdirSync(lib, { recursive: true });
  const library = elf(machine);
  writeFileSync(path.join(lib, "libcusparseLt.so.0"), library);
  writeFileSync(path.join(info, "METADATA"), `Metadata-Version: 2.1\nName: nvidia-cusparselt-cu13\nVersion: ${version}\n`);
  writeFileSync(path.join(info, "WHEEL"), `Wheel-Version: 1.0\nGenerator: fixture\nRoot-Is-Purelib: true\nTag: ${tag}\n`);
  const recorded = [
    ["nvidia/cusparselt/lib/libcusparseLt.so.0", library],
    [`nvidia_cusparselt_cu13-${version}.dist-info/METADATA`, readFileSync(path.join(info, "METADATA"))],
  ];
  writeFileSync(path.join(info, "RECORD"), recorded.map(([file, bytes]) => `${file},sha256=${b64(bytes)},${bytes.length}`).join("\n")
    + `\nnvidia_cusparselt_cu13-${version}.dist-info/RECORD,,\n`);
  if (tamper) writeFileSync(path.join(lib, "libcusparseLt.so.0"), Buffer.concat([library, Buffer.from("changed")]));
  // Stand-in for the venv's python: the real interpreter, seeing the synthetic distribution first.
  const python = path.join(root, "python");
  writeFileSync(python, `#!/bin/bash\nexec python3 -B -c 'import sys; sys.path.insert(0, sys.argv[1]); exec(compile(sys.stdin.read(), "<proof>", "exec"))' ${JSON.stringify(site)}\n`, { mode: 0o755 });
  const run = spawnSync("bash", ["-c", `${proofFunction}\nverify_known_pip_check_report ${JSON.stringify(python)}`], { encoding: "utf8" });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
}

test("the proof holds for the known mislabel and refuses each fact that differs", (t) => {
  const genuine = prove(t);
  if (AARCH64) {
    assert.equal(genuine.code, 0, genuine.out);
    assert.match(genuine.out, /proven: nvidia-cusparselt-cu13 0\.8\.0 declares only py3-none-manylinux2014_sbsa; linux\/aarch64; 2 installed files equal RECORD; libcusparseLt\.so\.0 is an AArch64 ELF/);
  } else {
    assert.equal(genuine.code, 1, "off Linux aarch64 the report is never accepted");
    assert.match(genuine.out, /not linux\/aarch64/);
  }
  for (const [change, expected] of [
    [{ tag: "py3-none-manylinux_2_28_aarch64" }, /WHEEL tags are \['py3-none-manylinux_2_28_aarch64'\]/],
    [{ version: "0.8.1" }, /nvidia-cusparselt-cu13 is 0\.8\.1, not 0\.8\.0/],
    [{ tamper: true }, /libcusparseLt\.so\.0 differs from its RECORD hash/],
    [{ machine: 62 }, /is not a 64-bit little-endian AArch64 ELF/],
  ]) {
    const refused = prove(t, change);
    assert.equal(refused.code, 1, `${JSON.stringify(change)}: ${refused.out}`);
    assert.match(refused.out, expected);
    assert.doesNotMatch(refused.out, /proven:/);
  }
});
