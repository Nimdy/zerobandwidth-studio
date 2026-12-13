/**
 * THE SPARK COMFYUI ENVIRONMENT IS ONE EXACT, HASHED LOCK (2026-11-05). Before
 * this, scripts/spark/bootstrap-comfy.sh installed ComfyUI's and two node packs'
 * requirements.txt unpinned, so two installs weeks apart differed. The lock was
 * resolved against the working Spark environment's exact 124 distributions (126 since
 * the v0.45.0 update of 2026-11-11, resolved over that lock as the preferred output); the
 * bootstrap installs it with --require-hashes and then requires the venv to equal
 * it. This test pins the lock's shape and the versions the bootstrap also checks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lockText = readFileSync("ComfyUI/python-locks/comfy-core-py312-linux-aarch64-cu130.lock.txt", "utf8");
const rootsText = readFileSync("ComfyUI/python-locks/comfy-core-py312-linux-aarch64-cu130.in", "utf8");
const canonical = name => name.toLowerCase().replace(/[-_.]+/g, "-");

function parseLock(text) {
  const entries = new Map(), options = [];
  let open = null;
  for (const line of text.split("\n")) {
    if (/^\s*(#|$)/.test(line)) continue;
    let match;
    if ((match = /^([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+) \\$/.exec(line))) {
      assert.equal(open, null, `${open?.name} has no hash`);
      open = { name: canonical(match[1]), version: match[2], hashes: [] };
      entries.set(open.name, open);
    } else if ((match = /^ {4}--hash=sha256:([0-9a-f]{64})( \\)?$/.exec(line))) {
      assert.ok(open, `hash without requirement: ${line}`);
      open.hashes.push(match[1]);
      if (!match[2]) open = null;
    } else if (/^--/.test(line)) options.push(line);
    else assert.fail(`unexpected lock line: ${line}`);
  }
  assert.equal(open, null);
  return { entries, options };
}

test("every locked distribution is an exact version with at least one sha256", () => {
  const { entries, options } = parseLock(lockText);
  assert.equal(entries.size, 126);
  for (const entry of entries.values()) assert.ok(entry.hashes.length > 0, entry.name);
  assert.deepEqual(options, ["--index-url https://pypi.org/simple", "--extra-index-url https://download.pytorch.org/whl/cu130"]);
});

test("the lock holds the CUDA 13 torch triplet and every version the bootstrap checks", () => {
  const { entries } = parseLock(lockText);
  for (const [name, version] of Object.entries({
    torch: "2.11.0+cu130", torchvision: "0.26.0+cu130", torchaudio: "2.11.0+cu130",
    "comfy-kitchen": "0.2.41", kornia: "0.7.4", "comfy-aimdo": "0.6.0",
    "comfyui-frontend-package": "1.58.5", pip: "26.2.1", setuptools: "78.1.0", wheel: "0.48.0",
  })) assert.equal(entries.get(name)?.version, version, name);
  assert.ok(entries.has("huggingface-hub"), "huggingface_hub supplies the hf command fetch-models.sh needs");
  const bootstrap = readFileSync("scripts/spark/bootstrap-comfy.sh", "utf8");
  const expected = /expected = \{([^}]*)\}/.exec(bootstrap)[1];
  for (const [, name, version] of expected.matchAll(/"([^"]+)": "([^"]+)"/g)) {
    assert.equal(entries.get(canonical(name))?.version, version, `bootstrap expects ${name}==${version}`);
  }
});

test("every root in the .in file is locked, and every exact root at its own version", () => {
  const { entries } = parseLock(lockText);
  for (const raw of rootsText.split("\n")) {
    const line = raw.split("#", 1)[0].trim();
    if (!line) continue;
    const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]+\])?\s*(==|>=|~=)?\s*(\S+)?$/.exec(line);
    assert.ok(match, `unparseable root: ${line}`);
    const entry = entries.get(canonical(match[1]));
    assert.ok(entry, `root ${match[1]} is locked`);
    if (match[3] === "==") assert.equal(entry.version, match[4], match[1]);
  }
});

test("the upstream cusparselt wheel is recorded as it is, not replaced", () => {
  // torch 2.11.0+cu130 requires exactly 0.8.0. NVIDIA's only aarch64 wheel for it
  // (the one the working Spark reference has installed) declares the WHEEL tag
  // manylinux2014_sbsa, which pip check rejects. A later fixed release cannot be
  // substituted without breaking torch's own requirement.
  const { entries } = parseLock(lockText);
  const cusparselt = entries.get("nvidia-cusparselt-cu13");
  assert.equal(cusparselt.version, "0.8.0");
  assert.ok(cusparselt.hashes.includes("400c6ed1cf6780fc6efedd64ec9f1345871767e6a1a0a552a1ea0578117ea77c"));
});
