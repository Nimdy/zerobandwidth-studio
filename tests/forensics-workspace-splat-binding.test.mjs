// A trained Gaussian splat bound into the case reconstruction workspace (#18): a settled gaussian-reconstruction/v1 receipt
// of the same case, trained from exactly the viewed reconstruction's sealed geometry record, is drawn through the verified
// browser-asset reader as its own evidence standing (appearance at estimated poses, not a measurement). A PLY whose SHA-256
// or length differs, a receipt of another case and a splat trained from another reconstruction are refused. Synthetic
// sealed fixtures (tests/fixtures/scene-source-reconstruction.mjs); nothing is decoded on a GPU and the live app is untouched.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bindReconstructionSplat, readCaseReconstructionSource } from "@/lib/forensics/scene-source-server";
import { BROWSER_ASSET_MAX_BYTES, registeredBrowserAssetMetadata } from "@/lib/forensics/research-browser-asset";
import { forensicRoots } from "@/lib/forensics/storage";
import { GAUSSIAN_RECIPES, RECONSTRUCTION_PLY_LIMIT, reconstructionRegistry } from "@/lib/forensics/reconstruction-parameters";
import { readReconstructionScene, validateReconstructionOutputs } from "@/lib/forensics/reconstruction-read-server";
import * as store from "@/lib/forensics/store";
import {
  RECONSTRUCTION_EVIDENCE_TIERS, SPLAT_MAX_BYTES, SPLAT_MAX_GAUSSIANS, SPLAT_STANDING, parseReconstructionSource, readVerifiedSplat, reconstructionLayers,
  reconstructionSplatEndpoint, reconstructionTierInventory,
} from "@/lib/forensics/scene-source-types";
import { photoReceipt } from "./fixtures/forensic-photo-receipts.mjs";
import { K, POSES, learnedPoint, learnedRun, plyHeader, reconstruction, splatPly, trainedLearnedSplat, trainedSplat } from "./fixtures/scene-source-reconstruction.mjs";

const { GET: sourceGET } = await import("../app/api/forensics/cases/[id]/reconstructions/[receiptId]/route.ts");
const { GET: splatGET } = await import("../app/api/forensics/cases/[id]/reconstructions/[receiptId]/splat/route.ts");

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const origin = "http://127.0.0.1:3000";
const splatRequest = (caseId, receiptId, splatId, headers = {}) =>
  splatGET(new Request(`${origin}${reconstructionSplatEndpoint(caseId, receiptId, splatId)}`, { headers }), { params: Promise.resolve({ id: caseId, receiptId }) });
const source = r => readCaseReconstructionSource(r.case.id, r.receipt.id);
/** The content-addressed object of one artifact (lib/forensics/storage.ts objectPath), overwritten in place: same inode, same length. */
async function tamper(artifact, bytes) {
  const file = path.join(forensicRoots().derived, artifact.sha256.slice(0, 2), artifact.sha256);
  await chmod(file, 0o640); await writeFile(file, bytes, { flag: "r+" }); await chmod(file, 0o440);
}

test("a settled reconstruction trained from this reconstruction is bound, streamed verified and drawn as its own standing", async () => {
  const r = await reconstruction("Splat binding"), s = await trainedSplat(r, { count: 9 });
  const response = await sourceGET(new Request(`${origin}/api/forensics/cases/${r.case.id}/reconstructions/${r.receipt.id}`), { params: Promise.resolve({ id: r.case.id, receiptId: r.receipt.id }) });
  assert.equal(response.status, 200);
  const parsed = parseReconstructionSource(await response.json()), splat = parsed.splat;
  assert.equal(splat.available, true, splat.reason);
  assert.deepEqual({ ...splat, sealedAt: undefined }, {
    available: true, receiptId: s.receipt.id, sealedAt: undefined, configId: "3dgs-smoke-synthetic-200/v1", modelIndex: 0, gaussians: 9, shDegree: 3,
    standing: "appearance", label: SPLAT_STANDING,
    asset: { id: s.plyArtifact.id, format: "inria-3dgs-ply-f32/v1", sha256: sha(s.ply), byteLength: s.ply.length, url: reconstructionSplatEndpoint(r.case.id, r.receipt.id, s.receipt.id) },
  });
  assert.equal(s.ply.length, plyHeader(9).length + 9 * 62 * 4);
  // The stream route answers the bound bytes through the verified reader; the browser's own check accepts exactly them.
  const streamed = await splatRequest(r.case.id, r.receipt.id, s.receipt.id);
  assert.equal(streamed.status, 200); assert.equal(streamed.headers.get("x-content-sha256"), sha(s.ply)); assert.equal(streamed.headers.get("content-length"), String(s.ply.length));
  assert.deepEqual(Buffer.from(await readVerifiedSplat(streamed, splat.asset)), s.ply);
  assert.equal((await splatRequest(r.case.id, r.receipt.id, s.receipt.id, { range: "bytes=0-10" })).status, 416);
  assert.equal((await splatGET(new Request(`${origin}/api/forensics/cases/${r.case.id}/reconstructions/${r.receipt.id}/splat`), { params: Promise.resolve({ id: r.case.id, receiptId: r.receipt.id }) })).status, 400);
  // Its own evidence standing, between estimated geometry and what is inferred; cameras and points keep their own switches.
  assert.deepEqual(RECONSTRUCTION_EVIDENCE_TIERS.map(t => t.id), ["observed", "reconstructed", "appearance", "inferred", "hypothetical", "unknown"]);
  assert.match(RECONSTRUCTION_EVIDENCE_TIERS[2].definition, /^Appearance at estimated poses, not a measurement/);
  const layers = reconstructionLayers(parsed);
  assert.deepEqual(layers.map(l => [l.id, l.tier, l.available]), [["splat", "appearance", true], ["photos", "observed", true], ["cameras", "reconstructed", true],
    ["points", "reconstructed", true], ["weakPoints", "inferred", true], ["guard", "inferred", true]]);
  assert.match(layers[0].description, /9 Gaussians fitted to the training photographs at their estimated cameras.*Appearance at estimated poses, not a measurement/);
  const inventory = reconstructionTierInventory(parsed);
  assert.equal(inventory.appearance.length, 1); assert.match(inventory.appearance[0].label, /Gaussian splat · 9 Gaussians/);
  assert.ok(!inventory.reconstructed.some(e => /splat|Gaussian/i.test(e.label)), "the splat is never counted as estimated geometry");
  // The client refuses a binding whose URL or standing it did not get from this route.
  const body = JSON.parse(JSON.stringify(parsed));
  for (const change of [b => { b.splat.asset.url = `/api/forensics/artifacts/${s.plyArtifact.id}?caseId=${r.case.id}`; }, b => { b.splat.standing = "reconstructed"; }, b => { b.splat.modelIndex = 1; }, b => { b.splat.asset.byteLength = SPLAT_MAX_BYTES + 1; }, b => { b.splat.gaussians = SPLAT_MAX_GAUSSIANS + 1; }]) {
    const copy = structuredClone(body); change(copy); assert.throws(() => parseReconstructionSource(copy), /splat binding/);
  }
});

test("a PLY whose SHA-256 or length differs from its artifact, its report or the bytes on disk is refused", async () => {
  const r = await reconstruction("Splat integrity");
  // The job's report records other bytes than the sealed artifact.
  const otherSha = await trainedSplat(r, { report: x => ({ ...x, ply: { ...x.ply, sha256: "0".repeat(64) } }) });
  let bound = (await source(r)).splat;
  assert.equal(bound.available, false); assert.match(bound.reason, /SHA-256 or length differs from what the reconstruction report recorded/);
  assert.equal((await splatRequest(r.case.id, r.receipt.id, otherSha.receipt.id)).status, 409);
  const otherLength = await trainedSplat(r, { report: x => ({ ...x, ply: { ...x.ply, byteLength: x.ply.byteLength + 1 } }) });
  bound = (await source(r)).splat;
  assert.equal(bound.available, false); assert.match(bound.reason, new RegExp(`receipt ${otherLength.receipt.id.slice(0, 8)}.*SHA-256 or length differs`), "the newest splat decides; an older one is never substituted");
  // The bytes on disk changed after sealing (same length, same inode): the sealed SHA-256 no longer holds.
  const changed = await trainedSplat(r);
  assert.equal((await source(r)).splat.available, true);
  const flipped = Buffer.from(changed.ply); flipped[flipped.length - 1] ^= 0xff;
  await tamper(changed.plyArtifact, flipped);
  bound = (await source(r)).splat;
  assert.equal(bound.available, false); assert.match(bound.reason, /bytes on disk differ from their sealed SHA-256/);
  const refused = await splatRequest(r.case.id, r.receipt.id, changed.receipt.id);
  assert.equal(refused.status, 409); assert.match((await refused.json()).error, /bytes on disk differ/);
  // Not the job's layout: a count that does not match the bytes.
  const header = plyHeader(5), wrong = Buffer.concat([header, Buffer.alloc(4 * 62 * 4)]);
  await trainedSplat(r, { ply: wrong });
  bound = (await source(r)).splat;
  assert.equal(bound.available, false); assert.match(bound.reason, /not the job's 62-field SH3 PLY layout/);
  // The browser's own check, before anything decodes.
  const good = splatPly(3), asset = { sha256: sha(good), byteLength: good.length };
  assert.deepEqual(Buffer.from(await readVerifiedSplat(new Response(good, { headers: { "x-content-sha256": asset.sha256 } }), asset)), good);
  const swapped = Buffer.from(good); swapped[200] ^= 1;
  await assert.rejects(readVerifiedSplat(new Response(swapped, { headers: { "x-content-sha256": asset.sha256 } }), asset), /SHA-256 differs/);
  await assert.rejects(readVerifiedSplat(new Response(Buffer.concat([good, Buffer.alloc(1)]), { headers: { "x-content-sha256": asset.sha256 } }), asset), /exceeds its bound/);
  await assert.rejects(readVerifiedSplat(new Response(good.subarray(1), { headers: { "x-content-sha256": asset.sha256 } }), asset), /byte length differs/);
  await assert.rejects(readVerifiedSplat(new Response(good, { headers: { "x-content-sha256": sha(swapped) } }), asset), /names another SHA-256/);
});

test("a reconstruction receipt of another case is refused, by the source and by the stream", async () => {
  const a = await reconstruction("Splat case A"), sa = await trainedSplat(a);
  const b = await reconstruction("Splat case B"), sb = await trainedSplat(b);
  assert.equal((await source(b)).splat.receiptId, sb.receipt.id, "each case binds its own splat");
  const outcome = await bindReconstructionSplat(b.case.id, b.receipt, sa.receipt.id);
  assert.equal(outcome.binding.available, false); assert.equal(outcome.descends, false); assert.match(outcome.binding.reason, /belongs to another case/);
  const refused = await splatRequest(b.case.id, b.receipt.id, sa.receipt.id);
  assert.equal(refused.status, 409); assert.match((await refused.json()).error, /belongs to another case/);
  // Asked under the splat's own case for the other case's reconstruction: the reconstruction itself is not in that case.
  assert.equal((await splatRequest(a.case.id, b.receipt.id, sa.receipt.id)).status, 404);
});

test("a splat trained from another reconstruction of the same case is refused, even when its geometry bytes are identical", async () => {
  const first = await reconstruction("Splat descent"), second = await reconstruction(undefined, undefined, first);
  assert.equal(second.outputs["incremental-geometry.json"].sha256, first.outputs["incremental-geometry.json"].sha256, "the two records have the same bytes");
  assert.notEqual(second.receipt.id, first.receipt.id);
  const s = await trainedSplat(first);
  assert.equal((await source(first)).splat.receiptId, s.receipt.id);
  const other = (await source(second)).splat;
  assert.equal(other.available, false); assert.match(other.reason, /^No settled gaussian-reconstruction\/v1 receipt in this case was trained from this reconstruction/);
  const outcome = await bindReconstructionSplat(second.case.id, second.receipt, s.receipt.id);
  assert.equal(outcome.descends, false); assert.match(outcome.binding.reason, /trained from another reconstruction/);
  const refused = await splatRequest(second.case.id, second.receipt.id, s.receipt.id);
  assert.equal(refused.status, 409); assert.match((await refused.json()).error, /trained from another reconstruction/);
  // A receipt that is not a reconstruction at all is not a splat either.
  assert.match((await bindReconstructionSplat(first.case.id, first.receipt, s.loc.receipt.id)).binding.reason, /not a settled gaussian-reconstruction\/v1 receipt/);
});

test("a content-addressed object binds only under its own SHA-256 as its name", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "content-addressed-splat-")), bytes = splatPly(2), digest = sha(bytes);
  try {
    await writeFile(path.join(root, digest), bytes);
    const record = { basename: digest, sha256: digest, byteLength: bytes.length };
    assert.deepEqual(await registeredBrowserAssetMetadata(root, record), { ...record, available: true });
    await writeFile(path.join(root, "f".repeat(64)), bytes);
    await assert.rejects(registeredBrowserAssetMetadata(root, { ...record, basename: "f".repeat(64) }), /path or size bound/, "a 64-hex name that is not the bound SHA-256");
    await assert.rejects(registeredBrowserAssetMetadata(root, { ...record, basename: digest.toUpperCase() }), /path or size bound/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a reconstruction nothing was trained from says so, and draws its cameras and points alone", async () => {
  const r = await reconstruction("Splat none"), bound = (await source(r)).splat;
  assert.equal(bound.available, false); assert.match(bound.reason, /No settled gaussian-reconstruction\/v1 receipt/);
  assert.ok(store.listCaseReceipts(r.case.id).every(x => x.analyzer.id !== "gaussian-reconstruction"));
});

test("the splat display bound is the reconstruction job's own cap, not the LEGO derivative's 80 MiB", async () => {
  // The job's policy, read as values from the module the native job loads: no exported PLY above DERIVED_ARTIFACT_LIMIT,
  // PLY_BYTES_PER_GAUSSIAN per Gaussian, and a configuration only when hardMaxGaussians * that + 65536 fits the limit.
  const policy = await readFile(new URL("../forensics-server/reconstruction_policy.py", import.meta.url), "utf8");
  const limit = /^DERIVED_ARTIFACT_LIMIT = (\d+) \* 1024 \*\* 2$/m.exec(policy), perGaussian = /^PLY_BYTES_PER_GAUSSIAN = (\d+) \* (\d+)$/m.exec(policy);
  assert.ok(limit && perGaussian, "the job's policy still names its limits");
  const jobLimit = Number(limit[1]) * 1024 ** 2, jobBytesPerGaussian = Number(perGaussian[1]) * Number(perGaussian[2]);
  assert.equal(SPLAT_MAX_BYTES, jobLimit); assert.equal(SPLAT_MAX_BYTES, RECONSTRUCTION_PLY_LIMIT);
  assert.equal(SPLAT_MAX_BYTES, 512 * 1024 ** 2); assert.notEqual(SPLAT_MAX_BYTES, 80 * 1024 ** 2);
  assert.equal(SPLAT_MAX_GAUSSIANS, Math.floor((jobLimit - 65536) / jobBytesPerGaussian));
  assert.equal(BROWSER_ASSET_MAX_BYTES, 80 * 1024 ** 2, "the LEGO derivative keeps its own bound");
  // Every registered configuration's largest export is drawn in full; the owner's TUM run alone exceeds the old 80 MiB.
  const configs = Object.values(reconstructionRegistry().configs).filter(c => GAUSSIAN_RECIPES.includes(c.recipeId));
  assert.ok(configs.some(c => c.id === "3dgs-tum-640x480-30k/v1") && configs.some(c => c.id === "3dgs-tum-640x480-30k-da3init/v1"));
  for (const config of configs) {
    const most = config.densify.hardMaxGaussians, bytes = plyHeader(most).length + most * jobBytesPerGaussian;
    assert.ok(most <= SPLAT_MAX_GAUSSIANS && bytes <= SPLAT_MAX_BYTES, `${config.id}: ${most} Gaussians, ${bytes} bytes fit the display bound`);
  }
  const tum = configs.find(c => c.id === "3dgs-tum-640x480-30k/v1").densify.hardMaxGaussians;
  assert.ok(plyHeader(tum).length + tum * jobBytesPerGaussian > 80 * 1024 ** 2);
});

test("a DA3-BASE run opens with its own cameras and sampled points, and binds the splat initialized from its dense geometry", async () => {
  const r = await learnedRun("Learned splat");
  const before = parseReconstructionSource(JSON.parse(JSON.stringify(await source(r))));
  assert.equal(before.method, "learned-geometry");
  assert.equal(before.splat.available, false); assert.match(before.splat.reason, /^No settled gaussian-reconstruction\/v1 receipt/);
  assert.ok(before.identity.hashes.some(h => h.label === "Learned-geometry record SHA-256" && h.value === r.outputs["reconstruction.json"].sha256));
  assert.deepEqual(before.photos.map(p => [p.frameId, p.outcome]), r.inputs.map(i => [i.artifact.sha256, "registered"]));
  const [model] = before.models;
  // The provider's integer-centre principal point + 0.5: the camera the splat was trained with, at the frozen ring poses.
  assert.deepEqual(model.cameras.map(c => [c.fx, c.fy, c.cx, c.cy, c.width, c.height]), Array(3).fill([K.fx, K.fy, K.cx, K.cy, 32, 24]));
  assert.deepEqual(model.cameras.map(c => c.worldToCameraT), POSES.slice(0, 3).map(p => p.worldToCameraT));
  assert.ok(model.cameras.every(c => /estimated by DA3-BASE/.test(c.intrinsicsLabel)));
  // Every 20th pixel from (10, 10): two per 32x24 view, each that view's own model output at its pixel centre.
  assert.equal(model.points.recorded, 6); assert.deepEqual(model.points.trackLengths, Array(6).fill(1));
  assert.deepEqual(model.points.positions.slice(0, 3), learnedPoint(0, 10, 10).map(v => Math.fround(v)));
  assert.deepEqual(model.points.sampleXY.slice(0, 2), [10.5, 10.5]);
  const s = await trainedLearnedSplat(r, { count: 7 });
  await validateReconstructionOutputs(s.spec, s.attempt.id, Object.values(s.outputs));
  const after = parseReconstructionSource(JSON.parse(JSON.stringify(await source(r)))), splat = after.splat;
  assert.equal(splat.available, true, splat.reason);
  assert.deepEqual([splat.receiptId, splat.modelIndex, splat.configId, splat.gaussians], [s.receipt.id, 0, "3dgs-tum-640x480-30k-da3init/v1", 7]);
  const streamed = await splatRequest(r.case.id, r.receipt.id, s.receipt.id);
  assert.equal(streamed.status, 200); assert.deepEqual(Buffer.from(await readVerifiedSplat(streamed, splat.asset)), s.ply);
  const scene = await readReconstructionScene(s.receipt.id, r.case.id);
  assert.deepEqual(scene.lineage, { learnedGeometryReceiptId: r.receipt.id, localizationReceiptId: s.loc.receipt.id, parentReceiptIds: [r.receipt.id, s.loc.receipt.id] });
  assert.deepEqual(scene.cameras.map(c => [c.split, c.source]), [["train", "learned"], ["train", "learned"], ["train", "learned"], ["heldout", "localized"]]);
  assert.deepEqual(scene.cameras[0].K, [[K.fx, 0, K.cx], [0, K.fy, K.cy], [0, 0, 1]]);
  // The incremental workspace and its splat are untouched by the learned recipe.
  const inc = await reconstruction("Learned beside incremental"), incSplat = await trainedSplat(inc);
  assert.equal((await source(inc)).splat.receiptId, incSplat.receipt.id);
  assert.equal((await readReconstructionScene(incSplat.receipt.id, inc.case.id)).lineage.incrementalReceiptId, inc.receipt.id);
});

test("a learned splat binds only to the DA3 run it was initialized from, and the arrays must be the bytes their manifest names", async () => {
  const first = await learnedRun("Learned descent"), second = await learnedRun(undefined, { case: first.case, photos: first.photos });
  assert.equal(second.outputs["reconstruction.json"].sha256, first.outputs["reconstruction.json"].sha256, "the two records have the same bytes");
  const s = await trainedLearnedSplat(first);
  assert.equal((await source(first)).splat.receiptId, s.receipt.id);
  const other = (await source(second)).splat;
  assert.equal(other.available, false); assert.match(other.reason, /^No settled gaussian-reconstruction\/v1 receipt/);
  const outcome = await bindReconstructionSplat(second.case.id, second.receipt, s.receipt.id);
  assert.equal(outcome.descends, false); assert.match(outcome.binding.reason, /trained from another reconstruction/);
  // An incremental reconstruction in the same case is not the DA3 run either.
  const more = []; for (let i = 0; i < 4; i++) more.push(await photoReceipt(first.case.id));
  const inc = await reconstruction(undefined, undefined, { case: first.case, photos: [...first.photos, ...more] });
  assert.equal((await bindReconstructionSplat(first.case.id, inc.receipt, s.receipt.id)).descends, false);
  const flip = bytes => { const copy = Buffer.from(bytes); copy[copy.length - 2] ^= 0xff; return copy; };
  const tampered = await learnedRun("Learned arrays", { arrays: members => members.map(([name, bytes], i) => [name, i ? bytes : flip(bytes)]) });
  await assert.rejects(source(tampered), /differs from its manifest/);
});

test("a splat larger than the LEGO bound is bound, streamed and verified whole under the job's cap", async () => {
  const r = await reconstruction("Splat above 80 MiB"), count = 340_000, s = await trainedSplat(r, { count });
  assert.ok(s.ply.length > BROWSER_ASSET_MAX_BYTES && s.ply.length <= SPLAT_MAX_BYTES, `${s.ply.length} bytes`);
  const splat = (await source(r)).splat;
  assert.equal(splat.available, true, splat.reason); assert.equal(splat.gaussians, count); assert.equal(splat.asset.byteLength, s.ply.length);
  const streamed = await splatRequest(r.case.id, r.receipt.id, s.receipt.id);
  assert.equal(streamed.status, 200); assert.equal(streamed.headers.get("content-length"), String(s.ply.length));
  assert.equal(sha(Buffer.from(await readVerifiedSplat(streamed, splat.asset))), sha(s.ply));
  // The reader's default stays the LEGO derivative's: the same object under the default bound is refused.
  const record = { basename: s.plyArtifact.sha256, sha256: s.plyArtifact.sha256, byteLength: s.ply.length };
  await assert.rejects(registeredBrowserAssetMetadata(path.join(forensicRoots().derived, record.sha256.slice(0, 2)), record), /size bound/);
});
