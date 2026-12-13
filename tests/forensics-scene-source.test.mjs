import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import * as store from "@/lib/forensics/store";
import { readCaseReconstructionSource } from "@/lib/forensics/scene-source-server";
import {
  WEAK_SUPPORT_MIN_PHOTOS, guardRuleInWords, isSceneViewNote, lookThroughView, modelDisplayOffsets, openingView, parseReconstructionSource, pointSupport, reconstructionLayers, stageVisibility,
  reconstructionTierInventory, viewpointFromBrowser,
} from "@/lib/forensics/scene-source-types";
import { CLAIM, GUARD_REASON, H, INITIALIZATION, K, NOT_REGISTERED, POSES, REJECTED, W, reconstruction } from "./fixtures/scene-source-reconstruction.mjs";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { proxy } = await import("@/proxy");
const { NextRequest } = await import("next/server.js");
const { GET: listGET } = await import("../app/api/forensics/cases/[id]/reconstructions/route.ts");
const { GET: sourceGET } = await import("../app/api/forensics/cases/[id]/reconstructions/[receiptId]/route.ts");
const { GET: viewsGET, POST: viewsPOST } = await import("../app/api/forensics/cases/[id]/reconstructions/[receiptId]/views/route.ts");
const { POST: notePOST } = await import("../app/api/forensics/cases/[id]/notes/route.ts");


const origin = "http://127.0.0.1:3000";
const params = (id, receiptId) => ({ params: Promise.resolve({ id, receiptId }) });
const get = url => new Request(`${origin}${url}`);
const post = (url, body, headers = {}) => new Request(`${origin}${url}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const viewsUrl = (r) => `/api/forensics/cases/${r.case.id}/reconstructions/${r.receipt.id}/views`;

let shared;
const fixture = async () => (shared ??= await reconstruction());

test("a user reconstruction opens as a workspace source: its photographs, every camera and pose, each model kept apart", async () => {
  const r = await fixture();
  const response = await sourceGET(get(`/api/forensics/cases/${r.case.id}/reconstructions/${r.receipt.id}`), params(r.case.id, r.receipt.id));
  assert.equal(response.status, 200);
  const source = parseReconstructionSource(await response.json());
  assert.equal(source.method, "scene-geometry-incremental"); assert.equal(source.caseTitle, "Workspace source");
  assert.equal(source.photos.length, 7);
  assert.deepEqual(source.models.map(m => m.cameras.map(c => c.frameId)), [[0, 1, 2].map(i => r.frames[i].id), [3, 4].map(i => r.frames[i].id)], "two models, never merged");
  assert.deepEqual(source.models.map(m => m.primary), [true, false]);
  assert.deepEqual(source.models.map(m => m.initialization), INITIALIZATION, "each model carries the initialization thresholds that started it");
  source.models.flatMap(m => m.cameras).forEach(c => {
    const i = r.frames.findIndex(f => f.id === c.frameId);
    assert.deepEqual(c.worldToCameraR, POSES[i].worldToCameraR); assert.deepEqual(c.worldToCameraT, POSES[i].worldToCameraT); assert.deepEqual(c.center, POSES[i].center);
    assert.deepEqual([c.fx, c.fy, c.cx, c.cy, c.width, c.height], [K.fx, K.fy, K.cx, K.cy, W, H]);
    assert.equal(c.intrinsicsLabel, CLAIM);
  });
  assert.deepEqual(source.models.map(m => [m.points.recorded, m.points.trackLengths]), [[4, [3, 3, 2, 2]], [2, [2, 2]]], "each model draws only its own points; lengths are the recorded tracks");
  assert.equal(source.models[1].points.positions.slice(0, 3).join(), "0,0,0", "model 1's origin is its own gauge's, not model 0's");
  // The first point (the origin) is read in frame 0 at the principal point: K (R·0 + t) = (cx, cy).
  assert.equal(source.models[0].points.samplePhoto[0], 0); assert.deepEqual(source.models[0].points.sampleXY.slice(0, 2), [K.cx, K.cy]);
  // Photographs: the display proxy each frame bound, never the acquired original.
  source.photos.forEach((p, i) => {
    assert.equal(p.url, `/api/forensics/artifacts/${r.frames[i].sourceIdentity.displayArtifactId}?caseId=${r.case.id}&display=png`);
    assert.notEqual(r.frames[i].sourceIdentity.displayArtifactId, r.photos[i].evidence.original.id);
  });
  // Identity: method, receipt and hashes.
  assert.equal(source.identity.receiptId, r.receipt.id); assert.equal(source.identity.method, "scene-geometry-incremental");
  const hashes = Object.fromEntries(source.identity.hashes.map(h => [h.label, h.value]));
  assert.equal(hashes["Receipt SHA-256"], r.receipt.receiptSha256); assert.equal(hashes["Geometry record SHA-256"], r.outputs["incremental-geometry.json"].sha256);
  assert.equal(source.splat.available, false); assert.match(source.splat.reason, /No settled gaussian-reconstruction\/v1 receipt in this case was trained from this reconstruction/);
  const list = await (await listGET(get(`/api/forensics/cases/${r.case.id}/reconstructions`), { params: Promise.resolve({ id: r.case.id }) })).json();
  assert.deepEqual(list.reconstructions.map(x => [x.receiptId, x.method, x.workspace]), [[r.receipt.id, "scene-geometry-incremental", `/rnd/forensics/scene/case/${r.case.id}/${r.receipt.id}`]]);
});

test("photographs outside every model carry their reasons, and the wide-baseline guard flag is visible", async () => {
  const r = await fixture(), source = await readCaseReconstructionSource(r.case.id, r.receipt.id);
  assert.deepEqual(source.photos.map(p => p.outcome), ["registered", "registered", "registered", "registered-other-model", "registered-other-model", "not-registered", "rejected"]);
  assert.deepEqual(source.photos[5].reasons, [NOT_REGISTERED]); assert.deepEqual(source.photos[6].reasons, [REJECTED]);
  assert.deepEqual(source.photos.map(p => p.guardFlagged), [false, false, true, false, false, false, false]);
  assert.deepEqual(source.models[0].cameras[2].guard, { flagged: true, reason: GUARD_REASON });
  assert.match(source.guard.rule, /never used to delete or move/);
  // The thresholds are the recorded values, and the artist reads them in words, never as policy key names.
  assert.deepEqual([source.guard.minSharedPoints, source.guard.maxViewAngleDegrees], [30, 60]);
  const words = guardRuleInWords(source.guard);
  assert.ok(words.includes("at least 30 3D points") && words.includes("within 60 degrees"), words);
  assert.doesNotMatch(words, /guard[A-Z]|minShared|maxView/);
  assert.equal(reconstructionTierInventory(source).inferred.find(e => /guard-flagged/.test(e.label))?.detail, words, "the evidence tier names the rule in the same words");
  assert.ok(source.diagnostics.some(d => d === `Wide-baseline guard rule as recorded: ${source.guard.rule}`), "the verbatim rule stays on record under diagnostics");
  assert.match(reconstructionLayers(source).find(l => l.id === "guard").description, /^1 registration is flagged/);
});

test("evidence layers keep observed, estimated, weakly supported, unknown and hypothetical apart; N is declared and the counts come from the record", async () => {
  const r = await fixture(), source = await readCaseReconstructionSource(r.case.id, r.receipt.id);
  assert.equal(WEAK_SUPPORT_MIN_PHOTOS, 3); assert.equal(source.weakSupportMinPhotos, 3);
  const tiers = Object.fromEntries(reconstructionLayers(source).map(l => [l.id, l.tier]));
  assert.deepEqual(tiers, { splat: "appearance", photos: "observed", cameras: "reconstructed", points: "reconstructed", weakPoints: "inferred", guard: "inferred" });
  assert.deepEqual(pointSupport(source), { strong: 2, weak: 4 });
  assert.match(reconstructionLayers(source).find(l => l.id === "weakPoints").label, /Inferred · weakly supported/);
  assert.match(reconstructionLayers(source).find(l => l.id === "cameras").description, /estimated from the photographs.*not a surveyed position/);
  const inventory = reconstructionTierInventory(source);
  assert.deepEqual(inventory.hypothetical, [], "the hypothetical tier is empty (the workspace labels it none)");
  assert.equal(inventory.unknown[0].label, "Every area without photographic support");
  assert.match(inventory.observed[0].label, /^7 source photographs/);
  assert.ok(inventory.unknown.some(e => /Poses of 2 photographs outside every model/.test(e.label)));
  // The split follows the recorded track lengths, not a constant: a point re-recorded with a longer track moves tier.
  const longer = await reconstruction("Longer tracks", record => { record.models[0].points[2].trackLength = 3; });
  assert.deepEqual(pointSupport(await readCaseReconstructionSource(longer.case.id, longer.receipt.id)), { strong: 3, weak: 3 });
});

test("while a camera is aligned the other cameras' frustums and quads are hidden and only the points stay; leaving restores the layer switches", () => {
  const all = { photos: true, cameras: true, points: true, weakPoints: true, guard: true };
  assert.deepEqual(stageVisibility(all, { aligned: true, overlay: true }), { photos: false, cameras: false, selection: false, points: true, weakPoints: true });
  assert.deepEqual(stageVisibility(all, { aligned: false, overlay: true }), { photos: true, cameras: true, selection: true, points: true, weakPoints: true });
  assert.deepEqual(stageVisibility({ ...all, cameras: false, points: false }, { aligned: false, overlay: false }), { photos: true, cameras: false, selection: true, points: false, weakPoints: true });
  // The opening view over a splat sits on a camera with no photograph laid over: the quads stay hidden all the same, or the
  // camera's own quad, on its image plane, would cover the whole view.
  assert.deepEqual(stageVisibility(all, { aligned: true, overlay: false }), { photos: false, cameras: false, selection: false, points: true, weakPoints: true });
});

test("with a splat bound the view opens on the camera that sees the most points, at its pose and intrinsics, orbiting the median depth in front of it", () => {
  // Three cameras of one model at radius 4: a looks along -Z from +Z, b along +Z from -Z, c along +X from -X. Photograph order
  // is c, b, a (not the model's camera order). Four points sit at the origin, seen by all three; two more sit behind a.
  const yaw = (degrees, frameId) => {
    const t = degrees * Math.PI / 180, c = Math.round(Math.cos(t) * 1e12) / 1e12 || 0, s = Math.round(Math.sin(t) * 1e12) / 1e12 || 0;
    return { frameId, modelIndex: 0, fx: K.fx, fy: K.fy, cx: K.cx, cy: K.cy, width: W, height: H, worldToCameraR: [[c, 0, -s || 0], [0, 1, 0], [s, 0, c]], worldToCameraT: [0, 0, 4], center: [(-4 * s) || 0, 0, (-4 * c) || 0] };
  };
  const cams = [yaw(180, "a"), yaw(0, "b"), yaw(90, "c")], cluster = [0, 0, 0, .2, .1, 0, -.3, 0, .2, .1, -.2, .1];
  const photos = [{ frameId: "a", inputOrder: 2 }, { frameId: "b", inputOrder: 1 }, { frameId: "c", inputOrder: 0 }];
  const bound = { available: true, modelIndex: 0 }, model = (positions, cameras = cams) => ({ index: 0, cameras, points: { positions } });
  const near = (actual, expected, what) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${what}: ${actual} vs ${expected}`));

  // b sees six points (a and c see the four at the origin): b wins over the earlier photograph c. Its depths are 4, 4, 4.1,
  // 4.2, 9 and 10, so the pivot is their median, 4.15, along b's view axis (+Z from (0, 0, -4)), not their mean.
  let o = openingView({ splat: bound, photos, models: [model([...cluster, 0, 0, 5, 0, .1, 6])] });
  assert.equal(o.camera, cams[1], "the camera itself: its recorded pose and intrinsics, unaltered");
  assert.equal(o.visiblePoints, 6); assert.ok(Math.abs(o.pivotDepth - 4.15) < 1e-9, String(o.pivotDepth)); near(o.pivot, [0, 0, .15], "pivot");
  // The opening view is a look-through of that camera: the browser camera stands on its centre with its K.
  const look = lookThroughView(o.camera, [0, 0, 0], 1000, 600);
  near([look.cameraToWorld[3], look.cameraToWorld[7], look.cameraToWorld[11]], cams[1].center, "position");
  assert.deepEqual(look.calibration.slice(0, 6).map(v => +v.toFixed(9)), [K.fx * 25, 0, K.cx * 25 + 100, 0, K.fy * 25, K.cy * 25].map(v => +v.toFixed(9)), "intrinsics scaled from the camera's own K");

  // A tie goes to the earliest photograph: c (photograph 1), though it is the model's last camera. Depths 3.7, 4, 4.1, 4.2.
  o = openingView({ splat: bound, photos, models: [model(cluster)] });
  assert.equal(o.camera, cams[2]); assert.equal(o.visiblePoints, 4); assert.ok(Math.abs(o.pivotDepth - 4.05) < 1e-9); near(o.pivot, [.05, 0, 0], "tie pivot");

  // No drawn point in view: the model's centre (its cameras' mean, (-4/3, 0, 0)) along the view axis, 8/3 in front of c.
  o = openingView({ splat: bound, photos, models: [model([])] });
  assert.equal(o.camera, cams[2]); assert.equal(o.visiblePoints, 0); assert.ok(Math.abs(o.pivotDepth - 8 / 3) < 1e-9); near(o.pivot, [-4 / 3, 0, 0], "fallback pivot");

  // The splat's own model decides, not the first one.
  const other = { ...yaw(0, "d"), modelIndex: 1 };
  o = openingView({ splat: { available: true, modelIndex: 1 }, photos: [...photos, { frameId: "d", inputOrder: 3 }], models: [model(cluster), { index: 1, cameras: [other], points: { positions: cluster } }] });
  assert.equal(o.camera, other);
});

test("without a splat, or without a camera in its model, there is no opening view: the workspace opens on Fit as before", async () => {
  const r = await fixture(), source = await readCaseReconstructionSource(r.case.id, r.receipt.id);
  assert.equal(source.splat.available, false); assert.equal(openingView(source), null);
  assert.equal(openingView({ ...source, splat: { available: true, modelIndex: 0 }, models: [{ ...source.models[0], cameras: [] }] }), null);
  // The same reconstruction with a splat bound opens on frame 0 (every camera sees all four points; it is the earliest).
  const bound = openingView({ ...source, splat: { available: true, modelIndex: 0 } });
  assert.equal(bound.camera.frameId, r.frames[0].id); assert.equal(bound.visiblePoints, 4);
});

test("look through sets the browser view from the camera's pose and intrinsics: a world point lands on its recorded pixel", async () => {
  const r = await fixture(), source = await readCaseReconstructionSource(r.case.id, r.receipt.id), offsets = modelDisplayOffsets(source.models);
  assert.deepEqual(offsets[0], [0, 0, 0]); assert.ok(offsets[1][0] > 0 && offsets[1][1] === 0 && offsets[1][2] === 0, "model 1 is drawn beside model 0, never on it");
  const width = 1000, height = 600;
  // The whole viewport, and an uncovered area between side panels and above a filmstrip: the photograph's frame is fitted
  // into that area and the projection still lands every point on its recorded pixel there.
  for (const area of [undefined, { left: 332, top: 70, width: 468, height: 380 }])
  for (const camera of [source.models[0].cameras[1], source.models[1].cameras[1]]) {
    const offset = offsets[camera.modelIndex], view = lookThroughView(camera, offset, width, height, area), M = view.cameraToWorld, P = view.projection;
    // The view's position is the camera centre, moved by its model's display offset.
    assert.deepEqual([M[3], M[7], M[11]].map(v => +v.toFixed(12)), camera.center.map((c, i) => +(c + offset[i]).toFixed(12)));
    const box = area ?? { left: 0, top: 0, width, height }, scale = Math.min(box.width / camera.width, box.height / camera.height);
    const padX = box.left + (box.width - camera.width * scale) / 2, padY = box.top + (box.height - camera.height * scale) / 2;
    assert.ok(padX >= box.left && padY >= box.top && padX + camera.width * scale <= box.left + box.width + 1e-9 && padY + camera.height * scale <= box.top + box.height + 1e-9, "the photograph stays inside the uncovered area");
    for (const world of [[0, 0, 0], [.2, .1, 0], [-.3, .25, .2]]) {
      const Xc = [0, 1, 2].map(i => camera.worldToCameraR[i][0] * world[0] + camera.worldToCameraR[i][1] * world[1] + camera.worldToCameraR[i][2] * world[2] + camera.worldToCameraT[i]);
      const expected = [padX + scale * (camera.fx * Xc[0] / Xc[2] + camera.cx), padY + scale * (camera.fy * Xc[1] / Xc[2] + camera.cy)];
      // Browser: invert the rigid camera-to-world, project, divide, map NDC to pixels (y down).
      const p = world.map((v, i) => v + offset[i]), d = [p[0] - M[3], p[1] - M[7], p[2] - M[11]];
      const local = [0, 1, 2].map(j => M[j] * d[0] + M[4 + j] * d[1] + M[8 + j] * d[2]);
      const clip = [0, 1, 3].map(row => P[4 * row] * local[0] + P[4 * row + 1] * local[1] + P[4 * row + 2] * local[2] + P[4 * row + 3]);
      const pixel = [(clip[0] / clip[2] + 1) / 2 * width, (1 - clip[1] / clip[2]) / 2 * height];
      assert.ok(Math.abs(pixel[0] - expected[0]) < 1e-6 && Math.abs(pixel[1] - expected[1]) < 1e-6, `${camera.frameId} ${world}: ${pixel} vs ${expected}`);
    }
    assert.deepEqual(view.photoRect, { left: padX, top: padY, width: camera.width * scale, height: camera.height * scale });
    // And back: the browser's view, read as a saved viewpoint, is the camera's own pose and its viewport intrinsics.
    const back = viewpointFromBrowser(M, P, offset, width, height);
    back.worldToCameraR.flat().forEach((v, i) => assert.ok(Math.abs(v - camera.worldToCameraR.flat()[i]) < 1e-9));
    back.worldToCameraT.forEach((v, i) => assert.ok(Math.abs(v - camera.worldToCameraT[i]) < 1e-9));
    assert.ok(Math.abs(back.intrinsics.fx - camera.fx * scale) < 1e-9 && Math.abs(back.intrinsics.cx - (camera.cx * scale + padX)) < 1e-9 && Math.abs(back.intrinsics.cy - (camera.cy * scale + padY)) < 1e-9);
  }
});

test("a saved view round-trips through the case route, and a browser cross-site write is refused before anything is written", async () => {
  const r = await reconstruction("Saved views"), url = viewsUrl(r), frame1 = r.frames[1].id;
  const saved = await viewsPOST(post(url, { name: "Doorway from camera 2", origin: "recovered-camera", modelIndex: 0, frameId: frame1 }), params(r.case.id, r.receipt.id));
  assert.equal(saved.status, 201);
  const first = (await saved.json()).view;
  assert.equal(first.record.standing, "ANALYST_VIEWPOINT"); assert.equal(first.record.source.receiptId, r.receipt.id); assert.equal(first.record.source.geometrySha256, r.outputs["incremental-geometry.json"].sha256);
  assert.deepEqual(first.record.pose.worldToCameraR, POSES[1].worldToCameraR); assert.deepEqual(first.record.pose.worldToCameraT, POSES[1].worldToCameraT);
  assert.deepEqual(first.record.intrinsics, { width: W, height: H, ...K, claim: CLAIM });
  assert.ok(!Number.isNaN(Date.parse(first.at)) && first.record.createdAt === first.at);
  // A free viewpoint, as the browser hands it back, in model 1's gauge.
  const source = await readCaseReconstructionSource(r.case.id, r.receipt.id), offsets = modelDisplayOffsets(source.models), cam = source.models[1].cameras[0];
  const look = lookThroughView(cam, offsets[1], 800, 600), free = viewpointFromBrowser(look.cameraToWorld, look.projection, offsets[1], 800, 600);
  const second = await viewsPOST(post(url, { name: "Free", origin: "free-viewpoint", modelIndex: 1, worldToCameraR: free.worldToCameraR, worldToCameraT: free.worldToCameraT, intrinsics: free.intrinsics }), params(r.case.id, r.receipt.id));
  assert.equal(second.status, 201);
  const listed = (await (await viewsGET(get(url), params(r.case.id, r.receipt.id))).json()).views;
  assert.deepEqual(listed.map(v => [v.record.name, v.record.origin, v.record.source.modelIndex]), [["Doorway from camera 2", "recovered-camera", 0], ["Free", "free-viewpoint", 1]]);
  assert.match(listed[1].record.intrinsics.claim, /not a recovered camera/);
  // Refusals: a browser on another site, at the proxy and at the route; a recovered camera with a client pose; a non-rotation.
  const crossSite = { origin: "https://evil.example", "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" };
  const atProxy = proxy(new NextRequest(`${origin}${url}`, { method: "POST", headers: { "content-type": "application/json", "content-length": "60", host: "127.0.0.1:3000", ...crossSite } }));
  assert.equal(atProxy?.status, 403, "proxy.ts covers the views route");
  const atRoute = await viewsPOST(post(url, { name: "x", origin: "recovered-camera", modelIndex: 0, frameId: frame1 }, crossSite), params(r.case.id, r.receipt.id));
  assert.equal(atRoute.status, 403);
  const withPose = await viewsPOST(post(url, { name: "x", origin: "recovered-camera", modelIndex: 0, frameId: frame1, worldToCameraR: POSES[0].worldToCameraR }), params(r.case.id, r.receipt.id));
  assert.equal(withPose.status, 400);
  const skew = await viewsPOST(post(url, { name: "x", origin: "free-viewpoint", modelIndex: 0, worldToCameraR: [[2, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [0, 0, 1], intrinsics: free.intrinsics }), params(r.case.id, r.receipt.id));
  assert.equal(skew.status, 400);
  const noCamera = await viewsPOST(post(url, { name: "x", origin: "recovered-camera", modelIndex: 0, frameId: r.frames[5].id }), params(r.case.id, r.receipt.id));
  assert.equal(noCamera.status, 409, "a photograph outside the model has no camera to save");
  assert.equal((await (await viewsGET(get(url), params(r.case.id, r.receipt.id))).json()).views.length, 2, "no refused request wrote a view");
  // A saved view is a typed record in the audit log; the ordinary note writer may not forge one.
  const forged = await notePOST(post(`/api/forensics/cases/${r.case.id}/notes`, { note: JSON.stringify({ ...first.record, name: "forged" }) }), { params: Promise.resolve({ id: r.case.id }) });
  assert.equal(forged.status, 400);
  assert.ok(isSceneViewNote(store.listCaseAudit(r.case.id).filter(e => e.kind === "human-note").at(-1).details.note));
  assert.equal(store.listCaseAudit(r.case.id).filter(e => e.kind === "human-note").length, 2);
});

test("a receipt of another case, or one that is not a reconstruction, does not open", async () => {
  const r = await fixture(), other = store.createForensicCase({ title: "Other" });
  assert.equal((await sourceGET(get("/"), params(other.id, r.receipt.id))).status, 404);
  assert.equal((await sourceGET(get("/"), params(r.case.id, r.photos[0].receipt.id))).status, 404, "a photo-normalization receipt is not a reconstruction");
  assert.equal((await viewsGET(get("/"), params(r.case.id, randomUUID()))).status, 404);
  const tampered = await reconstruction("Tampered", record => { record.merge.attempted = true; });
  assert.equal((await sourceGET(get("/"), params(tampered.case.id, tampered.receipt.id))).status, 409, "a record that merged models is refused, not drawn");
});
