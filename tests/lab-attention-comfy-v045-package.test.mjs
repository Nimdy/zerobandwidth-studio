/**
 * ATTENTION V1-V4 ON COMFYUI v0.45.0: THE APP-SIDE REVISIONS (2026-11-11).
 *
 * The four attention packs were ported to ComfyUI v0.45.0 (comfy-nodes/cockpit-attention-v*),
 * so each pack has a new identity, and the graphs that expect it are new revisions. This holds:
 *   - each v0.45.0 graph is its FROZEN v1-v4 graph with exactly two literals replaced (manifest
 *     node 1230's expected sidecar and parent identities);
 *   - every runtime pin in the v0.45.0 declarations is recomputed here from the repository's
 *     comfy-nodes bytes, with each pack's OWN hasher (pack_hash.py), so a typed digest cannot hide;
 *   - the v0.34.0-era declarations, graphs and revisions are byte- and value-identical, and the
 *     registry resolves both generations exactly and never across them;
 *   - each v0.45.0 revision binds, is offered on the DGX only and compiles through the real compiler;
 *   - the real receipt authority accepts a v0.45.0 Run and refuses one that carries v0.34.0
 *     expectations or a v0.34.0 parent.
 * It proves wiring and identity. It is not an attention measurement and makes no semantic claim.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
assert.ok(process.env.COCKPIT_DB_PATH?.startsWith("/tmp/"), "disposable root before registry imports");
const packages = await import("@/lib/comfy/ltx25-lab-attention-comfy-v045-packages");
const { LTX25_LAB_ATTENTION_COMFY_V045_DECLARATIONS: fresh } = await import("@/lib/comfy/ltx25-lab-attention-comfy-v045-declarations");
const { LTX25_LAB_ATTENTION_DECLARATION: v1 } = await import("@/lib/comfy/ltx25-lab-attention-declaration");
const { LTX25_LAB_ATTENTION_V2_DECLARATION: v2 } = await import("@/lib/comfy/ltx25-lab-attention-v2-declaration");
const { LTX25_LAB_ATTENTION_V3_DECLARATION: v3 } = await import("@/lib/comfy/ltx25-lab-attention-v3-declaration");
const { LTX25_LAB_ATTENTION_V4_DECLARATION: v4 } = await import("@/lib/comfy/ltx25-lab-attention-v4-declaration");
const { attentionPackageDeclaration } = await import("@/lib/comfy/ltx25-lab-attention-declarations");
const { isAttentionPackageRevision, prismAttentionAuthoritiesFromHistory, foldPrismAttentionObservations } = await import("@/lib/receipts/prism-attention-fold");
const { labPackageBinding, labPackageHouseValues, labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { resolveLabSlotValues } = await import("@/lib/lab/lab-modes");
const { createLabRunPayload } = await import("@/lib/lab/lab-run-contract");
const { isLabAttentionPackageId } = await import("@/lib/lab/lab-attention-slots");
const { sha256Hex, stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { insertAdapter } = await import("@/lib/adapters/adapter-store");
const { deriveAttentionComfyV045TemplateText, ATTENTION_COMFY_V045_REVISIONS } = await import("../scripts/derive-lab-attention-comfy-v045-templates.mjs");
const { unresolvedAttentionVersionFixture } = await import("./prism-attention-version-fixtures.mjs");
const { rehash } = await import("./prism-attention-receipt-fixtures.mjs");

const FROZEN = [v1, v2, v3, v4];
const V034_PARENT = "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8";
const PACKS = path.resolve("comfy-nodes");
const template = (relativePath) => readFileSync(path.resolve("templates", relativePath), "utf8");
function changes(a, b, p = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === "object" && typeof b === "object") return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => changes(a[k], b[k], [...p, k]));
  return [p.join(".")];
}
function packHash(dir) {
  const run = spawnSync("python3", ["-B", path.join(dir, "pack_hash.py"), dir], { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}
function pythonLiteral(file, name) {
  const run = spawnSync("python3", ["-B", "-c", "import ast,json,sys\nfor n in ast.parse(open(sys.argv[1]).read()).body:\n  if isinstance(n,ast.Assign) and any(getattr(t,'id',None)==sys.argv[2] for t in n.targets): print(json.dumps(ast.literal_eval(n.value)))", file, name], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("each v0.45.0 graph is its frozen v1-v4 graph with only the manifest's two expected identities replaced", () => {
  assert.equal(packages.LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES.length, 4);
  for (const [index, entry] of packages.LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES.entries()) {
    const version = index + 1, revision = ATTENTION_COMFY_V045_REVISIONS[index], frozen = packages.LTX25_LAB_ATTENTION_COMFY_V045_REVISIONS[index].frozen;
    assert.equal(revision.version, version);
    assert.equal(frozen.packageId, FROZEN[index].packageId);
    const parentRaw = template(frozen.relativePath), raw = template(entry.relativePath);
    assert.equal(sha256Hex(parentRaw), FROZEN[index].rawSourceSha256, `v${version} frozen graph bytes`);
    assert.equal(raw, deriveAttentionComfyV045TemplateText(version, parentRaw));
    assert.throws(() => deriveAttentionComfyV045TemplateText(version, parentRaw + " "), /parent bytes differ/);
    assert.equal(sha256Hex(raw), entry.sourceSha256);
    assert.equal(stableJsonSha256(JSON.parse(raw)), entry.sourceGraphSha256);
    assert.deepEqual(changes(JSON.parse(parentRaw), JSON.parse(raw)).sort(), ["1230.inputs.expected_parent_sha256", "1230.inputs.expected_sidecar_sha256"]);
    assert.equal(JSON.parse(raw)["1230"].class_type, `CockpitAttentionManifestV${version}`);
    assert.equal(entry.packageId, `ltx25-lab-prism-attention-t2v-adapter-v${version}-comfy-v045`);
    assert.equal(entry.parentPackageId, frozen.packageId);
    for (const field of ["declaredSlots", "declaredArtifacts", "modelManifest", "adapterSlots"]) assert.deepEqual(entry[field], frozen[field], `v${version} ${field}`);
  }
});

test("every v0.45.0 runtime pin equals the repository's comfy-nodes bytes, by each pack's own hasher", () => {
  const parent = packHash(path.join(PACKS, "cockpit-taps"));
  assert.equal(parent, packages.LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256);
  assert.notEqual(parent, V034_PARENT);
  for (const [index, declaration] of fresh.entries()) {
    const version = index + 1, dir = path.join(PACKS, `cockpit-attention-v${version}`), graph = declaration.sourceGraph;
    assert.equal(declaration.runtime.name, `cockpit-attention-v${version}`);
    assert.equal(declaration.runtime.sha256, packHash(dir), `v${version} pack identity`);
    assert.notEqual(declaration.runtime.sha256, FROZEN[index].runtime.sha256);
    assert.equal(declaration.runtime.parentPackSha256, parent);
    assert.deepEqual(Object.keys(declaration.runtime.files).sort(), Object.keys(FROZEN[index].runtime.files).sort());
    for (const [name, digest] of Object.entries(declaration.runtime.files)) assert.equal(digest, sha256Hex(readFileSync(path.join(dir, name))), `v${version} ${name}`);
    assert.deepEqual(declaration.runtime.conditioningSources, pythonLiteral(path.join(dir, "conditioning.py"), "PINS"));
    assert.equal(pythonLiteral(path.join(dir, "bootstrap.py"), "PARENT_SHA"), parent);
    assert.equal(pythonLiteral(path.join(dir, "bridge.py"), "PARENT_PRISM_PACK_SHA256"), parent);
    assert.equal(graph["1230"].inputs.expected_sidecar_sha256, declaration.runtime.sha256);
    assert.equal(graph["1230"].inputs.expected_parent_sha256, declaration.runtime.parentPackSha256);
    assert.equal(declaration.rawSourceSha256, sha256Hex(template(packages.LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES[index].relativePath)));
  }
});

test("the v0.34.0-era declarations are unchanged and both generations resolve exactly, never across", () => {
  /* Canonical identities recorded on main f494c1e before this change. */
  assert.deepEqual(FROZEN.map((d) => stableJsonSha256(d)), [
    "e2151688c608f7aa647eefe73ba419e6462ccc447fe19c0d313200040ec2bf6b", "e032af6d8b4f6e327000eb56679deb952e1d74f8c7d55b3961228fcdca848335",
    "24502031fde3d22232f60d748c2a67095ec16b3e71da0577ce516b52f21a9796", "e4ce38a5c081dd3dd2d5896735f0dfd32d7e4405608dbe8f185dcb708c35b356",
  ]);
  for (const d of FROZEN) assert.equal(d.runtime.parentPackSha256, V034_PARENT);
  for (const d of [...FROZEN, ...fresh]) {
    assert.equal(attentionPackageDeclaration(d.packageId, d.revisionId), d);
    assert.equal(isAttentionPackageRevision(d.packageId, d.revisionId), true);
    assert.equal(isLabAttentionPackageId(d.packageId), true);
  }
  for (const [index, d] of fresh.entries()) {
    const old = FROZEN[index];
    for (const pair of [[old.packageId, d.revisionId], [d.packageId, old.revisionId], [d.packageId, `${d.packageId}@sha256:${old.rawSourceSha256}`], [`${d.packageId}-foreign`, d.revisionId]]) {
      assert.equal(attentionPackageDeclaration(...pair), null, pair.join(" "));
      assert.equal(isAttentionPackageRevision(...pair), false);
    }
  }
  assert.equal(isLabAttentionPackageId("ltx25-lab-prism-attention-t2v-adapter-v5-comfy-v045"), false);
});

const adapterSha = "c4".repeat(32), adapter = `cockpit/${adapterSha}.safetensors`;
insertAdapter({ sha256: adapterSha, byteLength: 100, locator: `loras/${adapter}`, subject: "synthetic v0.45.0 fixture", engineFamily: "ltx25-22b", baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b", trigger: "probe", licence: "ltx-2.x-community", state: "candidate", stateReason: "test", stateChangedAt: "2026-11-11T00:00:00Z", provenance: { path: "synthetic", trainingRunId: "fixture", checkpointStep: 1, datasetSha256: null, recipeSha256: null }, header: { headerLength: 1, tensors: 1, ranks: [1], dtypes: ["BF16"], targets: 1, audioTargets: 0, metadata: {} }, keyMap: { source: "fixture", bases: [] }, importedAt: "2026-11-11T00:00:00Z" });
const prompt = "  probe walks\r\n😀  ";
const values = { width: 1920, height: 1088, durationSeconds: 5, fps: 24, adapter, adapterStrength: 1, attentionSpans: ' [{ "text":"probe", "startUtf16":2,"endUtf16":7 }] ', attentionStage1Block: 0, attentionStage1Callback: 0, attentionStage1Rows: " [0, 7] ", attentionStage2Block: 47, attentionStage2Callback: 2, attentionStage2Rows: "[8]" };
function source(id) {
  const binding = labPackageBinding("t2v", id).binding;
  assert.ok(binding, id);
  const checked = resolveLabSlotValues("t2v", values, { declaredSlotIds: binding.declaredSlots.map((x) => x.id), engineId: binding.engine.id, houseValues: labPackageHouseValues("t2v", id), prompt });
  assert.ok(checked.values, checked.refusal);
  return { binding, source: { version: 1, kind: "lab-run", runId: "44444444-2222-4333-8444-555555555555", mode: "t2v", packageId: id, expectedRevision: binding.revisionId, prompt, negativePrompt: null, inputs: [], slotValues: checked.values, seed: 77, parentRunId: null, relation: null, variedKnob: null } };
}

test("each v0.45.0 revision binds its own engine, is offered on the DGX only and compiles through the real compiler", async () => {
  for (const [index, d] of fresh.entries()) {
    const now = source(d.packageId), then = source(FROZEN[index].packageId);
    assert.equal(now.binding.revisionId, d.revisionId);
    assert.notEqual(now.binding.engine.id, then.binding.engine.id);
    assert.match(now.binding.engine.label, /ComfyUI v0\.45\.0/);
    assert.match(then.binding.engine.label, /ComfyUI v0\.34\.0/);
    for (const host of ["dgx-spark", "rtx5090"]) assert.equal(labModeOffers(host).find((x) => x.mode === "t2v").engines.find((e) => e.packages.some((p) => p?.packageId === d.packageId)).offeredHere, host === "dgx-spark");
    assert.throws(() => createLabRunPayload({ ...now.source, expectedRevision: then.binding.revisionId }), /revision/i);
    const payload = createLabRunPayload(now.source);
    const graph = (await compileWorkflowPackage({ artifactId: payload.package.artifactId, expectedRevisionId: payload.package.expectedRevisionId, bindings: payload.bindings })).workflow;
    const old = createLabRunPayload(then.source);
    const oldGraph = (await compileWorkflowPackage({ artifactId: old.package.artifactId, expectedRevisionId: old.package.expectedRevisionId, bindings: old.bindings })).workflow;
    assert.deepEqual(payload.bindings, old.bindings);
    assert.deepEqual(changes(oldGraph, graph).sort(), ["1230.inputs.expected_parent_sha256", "1230.inputs.expected_sidecar_sha256"]);
    assert.equal(graph["1230"].inputs.expected_sidecar_sha256, d.runtime.sha256);
    assert.equal(graph["1007"].inputs.text, prompt);
  }
});

test("the real receipt authority folds a v0.45.0 Run and refuses v0.34.0 expectations or a v0.34.0 parent inside one", () => {
  for (const [index, d] of fresh.entries()) {
    const f = unresolvedAttentionVersionFixture(d);
    const folded = foldPrismAttentionObservations(f.withObservations(), f.run);
    assert.equal(folded.length, 2, d.runtime.name);
    for (const observation of folded) {
      assert.equal(observation.authority.runtime.sha256, d.runtime.sha256);
      assert.equal(observation.authority.runtime.parentPackSha256, packages.LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256);
    }
    /* A graph that still expects the v0.34.0 sidecar, recorded under the v0.45.0 declaration. */
    const stale = unresolvedAttentionVersionFixture(d);
    for (const e of stale.history.filter((e) => ["submitted-graph", "executed-graph"].includes(e.link))) {
      e.payload.graph["1230"].inputs.expected_sidecar_sha256 = FROZEN[index].runtime.sha256;
      e.payload.graphSha256 = stableJsonSha256(e.payload.graph);
      rehash(e);
    }
    /* Refused before the manifest check: the recorded graph differs from the declaration's own graph there. */
    assert.throws(() => prismAttentionAuthoritiesFromHistory(stale.history, stale.run), /\["1230"\]\["inputs"\]\["expected_sidecar_sha256"\]/);
    /* A v0.45.0 Run whose taps parent is still the v0.34.0 pack. */
    const parent = unresolvedAttentionVersionFixture(d);
    for (const e of parent.history.filter((e) => ["submitted-graph", "executed-graph"].includes(e.link))) {
      e.payload.graph["1230"].inputs.expected_parent_sha256 = V034_PARENT;
      e.payload.graphSha256 = stableJsonSha256(e.payload.graph);
      rehash(e);
    }
    assert.throws(() => prismAttentionAuthoritiesFromHistory(parent.history, parent.run), /\["1230"\]\["inputs"\]\["expected_parent_sha256"\]/);
  }
});
