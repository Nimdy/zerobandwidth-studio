import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

/**
 * The Spark audio/QA lock is the 5090's audio/QA roots at the same versions, on
 * CPU torch, every distribution exact and hashed, and nothing that would put a
 * second CUDA stack or a second cv2 beside ComfyUI's.
 */
const DIR = "ComfyUI/python-locks";
const entries = (file) => {
  const text = readFileSync(`${DIR}/${file}`, "utf8");
  return new Map([...text.matchAll(/^([A-Za-z0-9][A-Za-z0-9._-]*)==(\S+) \\\n((?:\s+--hash=sha256:[0-9a-f]{64}(?: \\)?\n?)+)/gm)]
    .map(([, name, version, hashes]) => [name.toLowerCase(), { version, hashes: hashes.match(/[0-9a-f]{64}/g) }]));
};
const roots = (file) => new Map(readFileSync(`${DIR}/${file}`, "utf8").split("\n")
  .map((line) => line.trim()).filter((line) => line && !line.startsWith("#"))
  .map((line) => { const [name, version] = line.split("=="); return [name.toLowerCase(), version ?? null]; }));

test("every locked distribution is exact and carries at least one sha256", () => {
  const qa = entries("audio-qa-py312-linux-aarch64-cpu.lock.txt");
  const text = readFileSync(`${DIR}/audio-qa-py312-linux-aarch64-cpu.lock.txt`, "utf8");
  assert.equal(qa.size, (text.match(/^[A-Za-z0-9][A-Za-z0-9._-]*==/gm) ?? []).length, "every entry parsed with its hashes");
  assert.equal(qa.size, 80);
  for (const [name, entry] of qa) assert.ok(entry.hashes.length > 0, name);
  assert.equal(qa.has("insightface"), false);
  /* The separate InsightFace lock went with the face instrument on 2026-12-06 (owner, §8dz). */
  assert.equal(existsSync(`${DIR}/insightface-py312-linux-aarch64.lock.txt`), false);
});

test("the roots are the 5090's audio/QA roots at the same versions, with the torch triplet on CPU", () => {
  const spark = roots("audio-qa-py312-linux-aarch64-cpu.in");
  const qa = entries("audio-qa-py312-linux-aarch64-cpu.lock.txt");
  for (const [name, version] of roots("audio-qa-py312-linux-x86_64-cu128.in")) {
    assert.ok(spark.has(name), `${name} is a Spark root too`);
    const expected = version?.replace("+cu128", "+cpu") ?? null;
    if (name === "torch") assert.equal(spark.get(name), expected);
    else if (version) assert.equal(spark.get(name), version.replace("+cu128", ""), name);
    if (spark.get(name)) assert.equal(qa.get(name)?.version, spark.get(name), `${name} is locked at its root`);
  }
  assert.equal(qa.get("torch").version, "2.8.0+cpu");
});

test("nothing in the lock brings a CUDA stack or a second cv2", () => {
  const names = [...entries("audio-qa-py312-linux-aarch64-cpu.lock.txt").keys()];
  assert.deepEqual(names.filter((name) => /^nvidia-|^triton$|cuda/.test(name)), []);
  assert.deepEqual(names.filter((name) => name.includes("opencv")), ["opencv-python-headless"]);
});
