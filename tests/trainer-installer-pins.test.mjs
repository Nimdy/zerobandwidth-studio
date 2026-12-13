/*
 * THE TRAINER INSTALLER AND THE TRAINER BACKENDS NAME THE SAME THINGS (2026-12-02). scripts/spark/setup-trainers.sh
 * recreates the two training backends from committed locks; lib/training/trainer-backends.ts is what the Studio
 * actually runs and checks. A pin, a model file or a directory changed in one and not the other would install a
 * trainer the Studio then refuses, or one it runs against different bytes. Values, not prose.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const script = readFileSync("scripts/spark/setup-trainers.sh", "utf8");
const backends = readFileSync("lib/training/trainer-backends.ts", "utf8");
const shellValue = (name) => script.match(new RegExp(`^${name}=(\\S+)`, "m"))?.[1];
const shellArray = (name) => [...(script.match(new RegExp(`^${name}=\\(\\n([\\s\\S]*?)\\n\\)`, "m"))?.[1] ?? "").matchAll(/^\s+(\S+)$/gm)].map((m) => m[1]);
const tsConst = (name) => backends.match(new RegExp(`export const ${name} = "([0-9a-f]{40})"`))?.[1];
const locators = (table) => [...(backends.match(new RegExp(`const ${table}[\\s\\S]*?\\}\\);`))?.[0] ?? "").matchAll(/locator: "([^"]+)"/g)].map((m) => m[1]);

test("the installer's pins are the backends' pins", () => {
  assert.equal(shellValue("AITK_PIN"), tsConst("AI_TOOLKIT_PINNED_COMMIT"));
  assert.equal(shellValue("LTX_PIN"), tsConst("LTX_TRAINER_PINNED_COMMIT"));
});

test("the installer links exactly the model files each backend reads", () => {
  assert.deepEqual(shellArray("AITK_FILES").sort(), locators("AITK_BASE_FILES").sort());
  assert.deepEqual(shellArray("LTX_FILES").sort(), locators("LTX_BASE_FILES").sort());
  assert.ok(shellArray("AITK_FILES").length >= 3 && shellArray("LTX_FILES").length >= 3);
});

test("the installer writes the directories the backends look in", () => {
  assert.match(backends, /path\.join\(root, "ai-toolkit"\)/);
  assert.match(backends, /path\.join\(root, "ltx-trainer-1\.6\.2"\)/);
  assert.match(script, /\$ROOT\/ai-toolkit/);
  assert.match(script, /\$ROOT\/ltx-trainer-1\.6\.2/);
  assert.match(backends, /path\.join\(base, "venv-lock\.txt"\)/, "ai-toolkit's provenance reads venv-lock.txt");
  assert.match(script, /cp "\$AITK_LOCK" "\$d\/venv-lock\.txt"/);
  assert.match(backends, /path\.join\(base, "src", "LTX-2", "uv\.lock"\)/, "ltx-trainer's provenance reads the uv.lock in its source");
  assert.match(script, /cp "\$LTX_UV_LOCK" "\$d\/src\/LTX-2\/uv\.lock"/);
});

test("the committed locks are the ones the Spark's working installs were built from", () => {
  const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  assert.equal(sha("ComfyUI/python-locks/trainers/ai-toolkit-ecee894.venv-lock.txt"), "1c44c6333c285a91773033be42703d8c6b3127418e55dc714c276b1ef274e4a0");
  assert.equal(sha("ComfyUI/python-locks/trainers/ltx-trainer-1.6.2.uv.lock"), "f9fbb728a6d05ebe7e9576b2de46198cf79f94d88d8756f9867a610a8f45323e");
  const freeze = readFileSync("ComfyUI/python-locks/trainers/ltx-trainer-1.6.2.venv-freeze.txt", "utf8");
  assert.match(freeze, /^ltx-trainer==1\.6\.2$/m);
  assert.match(readFileSync("ComfyUI/python-locks/trainers/ai-toolkit-ecee894.venv-lock.txt", "utf8"), /^torch==2\.13\.0\+cu130$/m);
});
