/**
 * THE DGX SPARK MODEL FETCH (#165, owner 2026-09-14: "update the setup script
 * for the DGX to pull these as well"). Real bash against a stubbed `hf` and a
 * temporary models tree. Held: it refuses on any machine but the Spark; a
 * present file with the pinned hash is left alone and one with another hash is
 * never overwritten; a download is installed only when its sha256 matches, as
 * a single real file; --check downloads nothing; a group runs alone; and every
 * pinned row is well-formed, the Creative Lab LoRAs included.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const sha = (text) => createHash("sha256").update(text).digest("hex");

function host({ profile = "dgx-spark", rows, hfBody }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-fetch-models-"));
  const models = path.join(root, "models");
  const stage = path.join(root, "stage");
  const calls = path.join(root, "calls.log");
  writeFileSync(calls, "");
  const hf = path.join(root, "hf");
  writeFileSync(hf, `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${calls}"\n${hfBody ?? ""}\n`);
  chmodSync(hf, 0o755);
  const list = path.join(root, "models.tsv");
  writeFileSync(list, `# header\n${rows.map((row) => row.join("\t")).join("\n")}\n`);
  const run = (...args) => spawnSync("bash", ["scripts/spark/fetch-models.sh", ...args], {
    cwd: REPO, encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", HOME: root, COCKPIT_HARDWARE_PROFILE: profile, COMFY_MODELS_DIR: models, ZB_MODELS_STAGE: stage, ZB_HF_BIN: hf, ZB_MODELS_LIST: list },
  });
  return { root, models, stage, calls: () => readFileSync(calls, "utf8"), run, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("the fetch refuses on the 5090 and downloads nothing", () => {
  const h = host({ profile: "rtx5090", rows: [["Org/repo", "a.safetensors", "loras", sha("a"), "1", "g"]] });
  try {
    const result = h.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /DGX Spark only/);
    assert.equal(h.calls(), "");
  } finally { h.cleanup(); }
});

test("a pinned file is installed only when its sha256 matches, as one real file; a present file is verified and never overwritten", () => {
  const good = "good weights";
  const rows = [
    ["Org/good", "good.safetensors", "loras", sha(good), String(good.length), "lab"],
    ["Org/bad", "bad.safetensors", "loras", sha("the published bytes"), "19", "lab"],
    ["Org/present", "present.safetensors", "loras", sha("present"), "7", "lab"],
    ["Org/other", "other.safetensors", "loras", sha("other"), "5", "elsewhere"],
  ];
  const hfBody = `repo="$2"; file="$3"; dir="\${5}"; mkdir -p "$dir"; case "$repo" in Org/good) printf '%s' "${good}" > "$dir/$file";; Org/bad) printf '%s' "tampered bytes here" > "$dir/$file";; esac`;
  const h = host({ rows, hfBody });
  try {
    mkdirSync(path.join(h.models, "loras"), { recursive: true });
    writeFileSync(path.join(h.models, "loras/present.safetensors"), "present");
    const checked = h.run("--check", "lab");
    assert.equal(h.calls(), "", "--check downloads nothing");
    assert.match(checked.stdout, /missing loras\/good\.safetensors/);
    assert.match(checked.stdout, /✓ loras\/present\.safetensors/);
    const result = h.run("lab");
    assert.equal(result.status, 1, "a mismatch fails the run");
    assert.match(result.stdout, /✓ installed loras\/good\.safetensors/);
    assert.equal(readFileSync(path.join(h.models, "loras/good.safetensors"), "utf8"), good);
    assert.equal(statSync(path.join(h.models, "loras/good.safetensors")).nlink, 1);
    assert.match(result.stdout, /sha256 mismatch for bad\.safetensors/);
    assert.equal(existsSync(path.join(h.models, "loras/bad.safetensors")), false, "a mismatched download is never installed");
    /* C9 (2026-12-12): the damaged file stays staged, where a retry may keep it, so the message names it for deletion. */
    const staged = path.join(h.stage, "lab", "bad.safetensors");
    assert.equal(existsSync(staged), true, "the damaged download is left staged");
    assert.ok(result.stdout.includes(`Delete the damaged download ${staged}, then run this again.`), result.stdout);
    assert.doesNotMatch(h.calls(), /Org\/other/, "a group runs alone");
    writeFileSync(path.join(h.models, "loras/present.safetensors"), "PRESENT");
    const drifted = h.run("lab");
    assert.match(drifted.stdout, /present\.safetensors is present with a different sha256/);
    assert.equal(readFileSync(path.join(h.models, "loras/present.safetensors"), "utf8"), "PRESENT", "never overwritten");
  } finally { h.cleanup(); }
});

test("every pinned Spark weight is well-formed, and the Creative Lab LoRAs are all there", () => {
  const rows = readFileSync("scripts/spark/models.tsv", "utf8").split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split("\t"));
  for (const row of rows) {
    assert.ok(row.length === 6 || row.length === 7, row.join(" | "));
    assert.match(row[3], /^[0-9a-f]{64}$/, `${row[1]} pins a sha256`);
    assert.match(row[4], /^[0-9]+$/, `${row[1]} pins a byte length`);
    assert.ok(["required", "optional"].includes(row[6] ?? "required"), `${row[1]} declares its installation requirement`);
  }
  const lab = rows.filter((row) => row[5] === "ltx25-creative-lab").map((row) => row[1]);
  assert.deepEqual(lab.sort(), [
    "ltx-2.5-22b-ic-lora-clean-plate-1.0.safetensors",
    "ltx-2.5-22b-ic-lora-colorization-0.9.safetensors",
    "ltx-2.5-22b-ic-lora-day-to-night-0.9.safetensors",
    "ltx-2.5-22b-ic-lora-deblur-0.9.safetensors",
    "ltx-2.5-22b-ic-lora-decompression-0.9.safetensors",
    "ltx-2.5-22b-ic-lora-pixel-spatial-upscaler-x2-1.0.safetensors",
    "ltx-2.5-22b-ic-lora-water-simulation-0.9.safetensors",
    "ltx-2.5-22b-lora-cinemagraph-0.9.safetensors",
  ]);
  assert.match(readFileSync("scripts/spark/setup-studio.sh", "utf8"), /scripts\/spark\/fetch-models\.sh/, "the DGX setup pulls them");
});

test("default model acquisition skips optional weights; an explicit group or --all selects them", () => {
  const rows = [
    ["Org/required", "required.bin", "loras", sha("r"), "1", "standard"],
    ["Org/optional", "optional.bin", "loras", sha("o"), "1", "precision", "optional"],
  ];
  const hfBody = 'file="$3"; dir="$5"; mkdir -p "$dir"; case "$file" in required.bin) printf r > "$dir/$file";; optional.bin) printf o > "$dir/$file";; esac';
  for (const selection of ["precision", "--all"]) {
    const h = host({ rows, hfBody });
    try {
      const initial = h.run();
      assert.equal(initial.status, 0, initial.stderr + initial.stdout);
      assert.equal(readFileSync(path.join(h.models, "loras/required.bin"), "utf8"), "r");
      assert.equal(existsSync(path.join(h.models, "loras/optional.bin")), false);
      assert.doesNotMatch(h.calls(), /Org\/optional/);
      const explicit = h.run(selection);
      assert.equal(explicit.status, 0, explicit.stderr + explicit.stdout);
      assert.equal(readFileSync(path.join(h.models, "loras/optional.bin"), "utf8"), "o");
      assert.match(h.calls(), /Org\/optional/);
    } finally { h.cleanup(); }
  }
});

test("an invalid optional requirement refuses the row without calling the downloader", () => {
  const h = host({ rows: [["Org/bad", "bad.bin", "loras", sha("x"), "1", "g", "maybe"]] });
  try {
    const result = h.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /invalid model lock row/);
    assert.equal(h.calls(), "");
  } finally { h.cleanup(); }
});
