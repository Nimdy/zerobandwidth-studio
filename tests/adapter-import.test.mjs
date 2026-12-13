/**
 * POST /api/adapters/import, and the registry's reads and state route
 * (2026-09-28, #181 Phase 3), against sandbox trainers and models
 * directories (tests/setup.mjs).
 *
 * - a real-shaped LoRA (the G0 smoke checkpoint's key names, fitted to the
 *   real base shapes) is registered as a candidate, and its bytes are copied
 *   to loras/cockpit/<sha256>.safetensors as a single-link read-only file
 *   that hashes to its own name;
 * - a renamed-key file is REFUSED by the key-map check, and nothing is
 *   registered or copied;
 * - a file whose hash is not the one the request names is refused; a file
 *   that is not a well-formed safetensors is refused; a path outside the
 *   trainers directory, and a link, are refused;
 * - with no base transformer present the check cannot run, so nothing is
 *   registered unchecked; a file of another size at the base's name is not
 *   the pinned transformer, and its header is not read;
 * - the same bytes again answer the existing row; with another trigger they
 *   are refused;
 * - a file rewritten in place while it is being imported (same inode, same
 *   size, other bytes, as a trainer overwriting a checkpoint does) is refused
 *   with 409 "changed", with no registry row and nothing under loras/cockpit,
 *   not even a .partial: between its header read and its hash (where the
 *   bytes hashed and copied would otherwise agree with each other and not with
 *   the header the key map read), between its hash and the stat after it, and
 *   after every check passed, just before the copy.
 *
 * Break-tested 2026-09-28, each restored: skipping the key-map call in the
 * import registers the renamed file; ignoring expectedSha256 registers the
 * mismatch; letting keyMapBases pass with no base present registers the file
 * unchecked; skipping the base's size check reads a stranger's header; each
 * fails its test here. And (the review of 2026-09-28): with the stat
 * signature check after the hash disabled, a file rewritten between its
 * header read and its hash is registered (201) with bytes whose keys ComfyUI
 * would not load, and one rewritten after its hash is caught only by the
 * copy, after the models directory was written; with the copy's re-hash
 * disabled, a file rewritten before the copy is registered under the hash of
 * bytes it no longer holds; with the partial's removal disabled, the refused
 * copy is left in loras/cockpit. Each fails its test here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import {
  LTX_DEV_INT8_SHA256,
  LTX_DISTILLED_BF16_LOCATOR,
  LTX_DISTILLED_INT8_LOCATOR,
  realShapedLoraTensors,
  writeHeaderOnlyBase,
  writeSafetensors,
} from "./adapter-fixtures.mjs";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const importRoute = await import("@/app/api/adapters/import/route");
const importServer = await import("@/lib/adapters/adapter-import-server");
const listRoute = await import("@/app/api/adapters/route");
const oneRoute = await import("@/app/api/adapters/[sha256]/route");

const TRAINERS = process.env.COCKPIT_TRAINERS_DIR;
const MODELS = process.env.COMFY_MODELS_DIR;

const post = (body) => importRoute.POST(new Request("http://sandbox/api/adapters/import", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}));
const get = (url) => new Request(url);
const nextGet = (url) => Object.assign(get(url), { nextUrl: new URL(url) });

function withBases(fn, { int8 = true, bf16 = true } = {}) {
  return async () => {
    const int8Path = path.join(MODELS, ...LTX_DISTILLED_INT8_LOCATOR.split("/"));
    const bf16Path = path.join(MODELS, ...LTX_DISTILLED_BF16_LOCATOR.split("/"));
    if (int8) writeHeaderOnlyBase(int8Path, "base-distilled-int8");
    /* The BF16 file's header carries the same weight names (read on the Spark); its own pinned size. */
    if (bf16) writeHeaderOnlyBase(bf16Path, "base-distilled-int8", 42_018_190_584);
    try {
      await fn();
    } finally {
      fs.rmSync(int8Path, { force: true });
      fs.rmSync(bf16Path, { force: true });
    }
  };
}

const body = (relative, overrides = {}) => ({
  path: relative,
  subject: "Bandwidth",
  trigger: "bndwdth",
  engineFamily: "ltx25-22b",
  baseSha256: LTX_DEV_INT8_SHA256,
  trainingRunId: "smoke-int8convrot-f1",
  checkpointStep: 30,
  ...overrides,
});

const cockpitCopy = (sha) => path.join(MODELS, "loras", "cockpit", `${sha}.safetensors`);

test("a real-shaped LoRA is registered as a candidate, copied to its content-addressed name and checked against both bases", withBases(async () => {
  const relative = "ai-toolkit/runs/import-ok/import-ok.safetensors";
  const written = writeSafetensors(path.join(TRAINERS, relative), realShapedLoraTensors(), { metadata: { ss_output_name: "import-ok", training_info: "{\"step\": 30}" }, seed: 11 });
  const response = await post(body(relative));
  assert.equal(response.status, 201, await response.clone().text());
  const { adapter, alreadyRegistered } = await response.json();
  assert.equal(alreadyRegistered, false);
  assert.equal(adapter.sha256, written.sha256);
  assert.equal(adapter.byteLength, written.bytes.length);
  assert.equal(adapter.locator, `loras/cockpit/${written.sha256}.safetensors`);
  assert.equal(adapter.state, "candidate");
  assert.equal(adapter.licence, "ltx-2.x-community");
  assert.equal(adapter.header.tensors, 40, "blocks 0 and 1: 20 modules, an A and a B each");
  assert.deepEqual(adapter.header.ranks, [1]);
  assert.equal(adapter.header.targets, 20);
  assert.equal(adapter.header.metadata.ss_output_name, "import-ok");
  assert.deepEqual(adapter.keyMap.bases.map((base) => [base.locator, base.byteLength, base.loadedKeys, base.notLoaded]), [
    [LTX_DISTILLED_INT8_LOCATOR, 21_504_034_224, 40, 0],
    [LTX_DISTILLED_BF16_LOCATOR, 42_018_190_584, 40, 0],
  ]);
  assert.equal(adapter.keyMap.bases[0].pinnedSha256, "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334", "the pin the forks' manifest names; the 21 GB file is not re-hashed at import");
  assert.deepEqual(adapter.provenance, { path: relative, trainingRunId: "smoke-int8convrot-f1", checkpointStep: 30, datasetSha256: null, recipeSha256: null });

  const copy = cockpitCopy(written.sha256);
  const stat = fs.lstatSync(copy);
  assert.ok(stat.isFile() && !stat.isSymbolicLink());
  assert.equal(stat.nlink, 1, "a single-link copy, as the worker's verifier requires");
  assert.equal(stat.mode & 0o777, 0o444, "read-only: nothing edits an adapter in place");
  assert.equal(createHash("sha256").update(fs.readFileSync(copy)).digest("hex"), written.sha256);
  assert.deepEqual(fs.readdirSync(path.dirname(copy)).filter((name) => name.endsWith(".partial")), [], "no partial copy left behind");

  const again = await post(body(relative));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).alreadyRegistered, true);
  const other = await post(body(relative, { trigger: "someone" }));
  assert.equal(other.status, 409);
  assert.match((await other.json()).error, /already registered as Bandwidth's adapter/);

  const listed = await (await listRoute.GET(nextGet("http://sandbox/api/adapters?state=candidate,available&engineFamily=ltx25-22b"))).json();
  assert.ok(listed.adapters.some((entry) => entry.sha256 === written.sha256));
  const one = await oneRoute.GET(get("http://sandbox"), { params: Promise.resolve({ sha256: written.sha256 }) });
  assert.equal((await one.json()).adapter.trigger, "bndwdth");

  const patch = (payload) => oneRoute.PATCH(new Request("http://sandbox", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), { params: Promise.resolve({ sha256: written.sha256 }) });
  assert.equal((await patch({ state: "available", reason: "kept", trigger: "x" })).status, 400, "only the state and its reason change");
  const kept = await patch({ state: "available", reason: "the owner kept it" });
  assert.equal(kept.status, 200);
  assert.equal((await kept.json()).adapter.state, "available");
  assert.equal((await patch({ state: "candidate", reason: "back" })).status, 409);
}));

test("a renamed-key file is refused by the key-map check, and nothing is registered or copied", withBases(async () => {
  const relative = "ai-toolkit/runs/renamed/renamed.safetensors";
  const written = writeSafetensors(path.join(TRAINERS, relative), realShapedLoraTensors({ rename: (key) => key.replace(/^diffusion_model\./, "transformer.") }), { seed: 12 });
  const response = await post(body(relative));
  assert.equal(response.status, 422, await response.clone().text());
  const refused = await response.json();
  assert.equal(refused.code, "key-map");
  assert.match(refused.error, /would patch nothing/);
  assert.match(refused.error, /lora key not loaded/);
  const one = await oneRoute.GET(get("http://sandbox"), { params: Promise.resolve({ sha256: written.sha256 }) });
  assert.equal(one.status, 404, "not registered");
  assert.equal(fs.existsSync(cockpitCopy(written.sha256)), false, "not copied");
}));

test("a file that is not the SHA-256 the request names is refused (a hash change), and nothing is registered", withBases(async () => {
  const relative = "ai-toolkit/runs/hash/hash.safetensors";
  const written = writeSafetensors(path.join(TRAINERS, relative), realShapedLoraTensors({ blocks: [2] }), { seed: 13 });
  const response = await post(body(relative, { expectedSha256: "0".repeat(64) }));
  assert.equal(response.status, 409);
  const refused = await response.json();
  assert.equal(refused.code, "hash-mismatch");
  assert.match(refused.error, new RegExp(written.sha256));
  assert.equal(fs.existsSync(cockpitCopy(written.sha256)), false);
  const accepted = await post(body(relative, { expectedSha256: written.sha256 }));
  assert.equal(accepted.status, 201, "the right digest is accepted");
}));

test("malformed files, escaping paths and links are refused before anything is read into the registry", withBases(async () => {
  const truncated = "ai-toolkit/runs/bad/truncated.safetensors";
  const good = writeSafetensors(path.join(TRAINERS, truncated), realShapedLoraTensors({ blocks: [3] }), { seed: 14 });
  fs.writeFileSync(path.join(TRAINERS, truncated), good.bytes.subarray(0, good.bytes.length - 10));
  const response = await post(body(truncated));
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /not a well-formed safetensors file/);

  assert.equal((await post(body("../escape.safetensors"))).status, 400);
  assert.equal((await post(body("/etc/passwd.safetensors"))).status, 400);
  assert.equal((await post(body("ai-toolkit/runs/bad/notes.txt"))).status, 400);
  assert.equal((await post(body("ai-toolkit/runs/none/missing.safetensors"))).status, 404);
  const link = "ai-toolkit/runs/bad/link.safetensors";
  fs.symlinkSync(path.join(TRAINERS, truncated), path.join(TRAINERS, link));
  const linked = await post(body(link));
  assert.equal(linked.status, 400);
  assert.match((await linked.json()).error, /link is not followed/);

  assert.equal((await post({ ...body("x.safetensors"), characterId: "x" })).status, 400, "the body is closed");
  assert.equal((await post(body("x.safetensors", { trigger: " padded" }))).status, 400);
  assert.equal((await post(body("x.safetensors", { baseSha256: "f".repeat(64) }))).status, 400, "trained on bytes the cockpit does not pin");
}));

test("with no base transformer under the models directory the key map cannot run, so nothing is registered", withBases(async () => {
  const relative = "ai-toolkit/runs/nobase/nobase.safetensors";
  const written = writeSafetensors(path.join(TRAINERS, relative), realShapedLoraTensors({ blocks: [4] }), { seed: 15 });
  const response = await post(body(relative));
  assert.equal(response.status, 409);
  const refused = await response.json();
  assert.equal(refused.code, "no-base");
  assert.match(refused.error, /nothing is registered unchecked/);
  assert.equal(fs.existsSync(cockpitCopy(written.sha256)), false);
}, { int8: false, bf16: false }));

test("a file of another size at the base's name is not the transformer, so the key map refuses to read it", async () => {
  const int8Path = path.join(MODELS, ...LTX_DISTILLED_INT8_LOCATOR.split("/"));
  writeHeaderOnlyBase(int8Path, "base-distilled-int8", 5_000_000);
  try {
    const relative = "ai-toolkit/runs/wrong-base/wrong-base.safetensors";
    const written = writeSafetensors(path.join(TRAINERS, relative), realShapedLoraTensors({ blocks: [5] }), { seed: 16 });
    const response = await post(body(relative));
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /is 5000000 bytes; the forks' manifest pins 21504034224 there/);
    assert.equal(fs.existsSync(cockpitCopy(written.sha256)), false);
  } finally {
    fs.rmSync(int8Path, { force: true });
  }
});

/*
 * A file that changes while it is being imported. The import's stage hook
 * (AdapterImportDependencies.reached) is the one seam: the test rewrites the
 * source there, and the import itself is the production code, unmocked.
 */

/**
 * Write a source LoRA dated an hour back. Linux stamps a write with a coarse
 * clock (a tick of milliseconds on this kernel), so a rewrite inside the same
 * tick as the first write can leave the mtime where it was; a trainer's
 * checkpoint is written minutes before anyone imports it, and so is this one.
 */
function writeSource(relative, tensors, seed) {
  const absolute = path.join(TRAINERS, relative);
  const written = writeSafetensors(absolute, tensors, { seed });
  const past = new Date(Date.now() - 3_600_000);
  fs.utimesSync(absolute, past, past);
  return { absolute, ...written };
}

/** Other bytes of the same length, built beside the source (never at its path). */
function bytesOf(relative, tensors, seed) {
  return writeSafetensors(path.join(TRAINERS, relative), tensors, { seed });
}

/** Overwrite in place: the same inode and the same size, other bytes, as a trainer rewriting a checkpoint does. */
function rewriteInPlace(absolute, bytes) {
  const before = fs.statSync(absolute);
  assert.equal(bytes.length, before.size, "the fixture's rewrite keeps the file's size, so only the bytes differ");
  fs.writeFileSync(absolute, bytes);
  assert.equal(fs.statSync(absolute).ino, before.ino, "rewritten in place, not replaced by a rename (an open handle would still read the old inode)");
}

/** Import `relative` directly, running `change` when the import reaches `stage`; answers the refusal and the stages passed. */
async function importChangedAt(relative, stage, change) {
  const passed = [];
  try {
    const result = await importServer.importAdapter(importServer.parseAdapterImportRequest(body(relative)), {
      reached: (at) => {
        passed.push(at);
        if (at === stage) change();
      },
    });
    assert.fail(`the import was not refused: ${result.alreadyRegistered ? "answered an existing row" : "registered"} ${result.adapter.sha256}`);
  } catch (error) {
    if (!(error instanceof importServer.AdapterImportError)) throw error;
    return { error, passed };
  }
}

async function assertNotRegistered(...shas) {
  for (const sha of shas) {
    const one = await oneRoute.GET(get("http://sandbox"), { params: Promise.resolve({ sha256: sha }) });
    assert.equal(one.status, 404, `no registry row for ${sha.slice(0, 12)}`);
  }
}

function assertNothingPlaced(...shas) {
  const folder = path.join(MODELS, "loras", "cockpit");
  const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
  for (const sha of shas) {
    assert.deepEqual(names.filter((name) => name.includes(sha)), [], `nothing under loras/cockpit for ${sha.slice(0, 12)}, not even a .partial`);
  }
}

test("a file rewritten between its header read and its hash is refused, so bytes the key map never read are not registered", withBases(async () => {
  const relative = "ai-toolkit/runs/changed-header/changed-header.safetensors";
  const source = writeSource(relative, realShapedLoraTensors({ blocks: [6] }), 17);
  /* The same shapes under keys of the same length that ComfyUI would not load: the file keeps its size and its header's length. */
  const swapped = bytesOf("ai-toolkit/runs/changed-header/swapped.bin", realShapedLoraTensors({ blocks: [6], rename: (key) => key.replace(/^diffusion_model\./, "diffusion_mode1.") }), 17);
  assert.notEqual(swapped.sha256, source.sha256);

  const { error, passed } = await importChangedAt(relative, "header-read", () => rewriteInPlace(source.absolute, swapped.bytes));
  assert.equal(error.status, 409, error.message);
  assert.equal(error.code, "changed");
  assert.match(error.message, /changed while it was being read; nothing was registered/);
  assert.deepEqual(passed, ["header-read", "hashed"], "refused before the key map and the copy");
  await assertNotRegistered(source.sha256, swapped.sha256);
  assertNothingPlaced(source.sha256, swapped.sha256);

  /* The fixture's own check: the bytes swapped in are ones the import refuses when it reads them whole. */
  const direct = await post(body(relative));
  assert.equal(direct.status, 422, await direct.clone().text());
  assert.equal((await direct.json()).code, "key-map");
}));

test("a file rewritten between its hash and the stat after it is refused there, before the models directory is written", withBases(async () => {
  const relative = "ai-toolkit/runs/changed-hash/changed-hash.safetensors";
  const source = writeSource(relative, realShapedLoraTensors({ blocks: [7] }), 18);
  const swapped = bytesOf("ai-toolkit/runs/changed-hash/swapped.bin", realShapedLoraTensors({ blocks: [7] }), 19);
  assert.notEqual(swapped.sha256, source.sha256);

  const { error, passed } = await importChangedAt(relative, "hashed", () => rewriteInPlace(source.absolute, swapped.bytes));
  assert.equal(error.status, 409, error.message);
  assert.equal(error.code, "changed");
  assert.match(error.message, /changed while it was being read; nothing was registered/);
  assert.deepEqual(passed, ["header-read", "hashed"], "refused at the stat, before the key map and the copy");
  await assertNotRegistered(source.sha256, swapped.sha256);
  assertNothingPlaced(source.sha256, swapped.sha256);
}));

test("a file rewritten after every check passed is refused by the copy's own hash, and no partial copy is left", withBases(async () => {
  const relative = "ai-toolkit/runs/changed-copy/changed-copy.safetensors";
  const source = writeSource(relative, realShapedLoraTensors({ blocks: [8] }), 20);
  const swapped = bytesOf("ai-toolkit/runs/changed-copy/swapped.bin", realShapedLoraTensors({ blocks: [8] }), 21);
  assert.notEqual(swapped.sha256, source.sha256);

  const { error, passed } = await importChangedAt(relative, "before-copy", () => rewriteInPlace(source.absolute, swapped.bytes));
  assert.equal(error.status, 409, error.message);
  assert.equal(error.code, "changed");
  assert.match(error.message, /The bytes copied are not the bytes hashed/);
  assert.deepEqual(passed, ["header-read", "hashed", "before-copy"]);
  await assertNotRegistered(source.sha256, swapped.sha256);
  assertNothingPlaced(source.sha256, swapped.sha256);
}));
