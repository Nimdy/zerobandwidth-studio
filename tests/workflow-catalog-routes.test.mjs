import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  getWorkflowCatalog,
  readWorkflowCatalogSource,
} from "@/lib/comfy/workflow-catalog";

const repoSource = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("catalog list/detail/source route implementations are read-only projections", async () => {
  const listRoute = await repoSource("app/api/workflows/route.ts");
  const detailRoute = await repoSource("app/api/workflows/[id]/route.ts");
  const sourceRoute = await repoSource("app/api/workflows/[id]/source/route.ts");

  assert.match(listRoute, /getWorkflowCatalog\(\)/);
  assert.match(detailRoute, /getWorkflowCatalog\(\)/);
  assert.match(detailRoute, /readWorkflowCatalogSource\(artifact\.id\)/);
  assert.match(sourceRoute, /readWorkflowCatalogSource\(id\)/);

  for (const route of [listRoute, detailRoute, sourceRoute]) {
    assert.doesNotMatch(route, /writeFile|rename\(|unlink|mkdir|uiToApi|queuePrompt|prepareEngine/);
  }
  assert.doesNotMatch(sourceRoute, /JSON\.stringify/);
  assert.match(sourceRoute, /new Response\(exactBytes\.buffer/);
  assert.match(sourceRoute, /x-workflow-raw-sha256/);
});

test("publication status is a pure GET and each publication write is an explicit pinned POST", async () => {
  const collectionRoute = await repoSource("app/api/workflows/publications/route.ts");
  const itemRoute = await repoSource("app/api/workflows/[id]/publication/route.ts");

  assert.match(collectionRoute, /export async function GET/);
  assert.match(collectionRoute, /getWorkflowPublicationSnapshot\(\)/);
  assert.doesNotMatch(collectionRoute, /export async function POST/);
  assert.match(itemRoute, /expectedRevisionId/);
  assert.match(itemRoute, /publishWorkflowArtifact\(id, body\.expectedRevisionId\)/);
  for (const route of [collectionRoute, itemRoute]) {
    assert.doesNotMatch(route, /queuePrompt|prepareEngine|uiToApi|COMFY_URL|\/prompt/);
  }
});

test("catalog projections do not leak the server filesystem root", async () => {
  const listRoute = await repoSource("app/api/workflows/route.ts");
  assert.doesNotMatch(listRoute, /templatesRoot:/);

  const catalog = await getWorkflowCatalog();
  const projected = {
    artifacts: catalog.artifacts,
    issues: catalog.issues,
    summary: catalog.summary,
  };
  assert.equal("templatesRoot" in projected, false);
});

test("only API artifacts can enter the derived API projection", async () => {
  /*
   * This had two subjects and has neither now. The Visual one was
   * `official-ltx-23-t2v-i2v-two-stage-distilled`, one of twelve upstream 2.3
   * documents under `example_workflows/`, all deleted in the 2.3 purge. The
   * wrapper one was `z-image-lora-train`, the quarantined LoRA training graph,
   * deleted with the training stack on 2026-08-18.
   *
   * The guard they existed to prove is unchanged and is asserted directly: the
   * detail route projects a source only when its format is "api". The catalog
   * assertions below say the rest — every artifact left IS an api artifact, so
   * there is nothing of another format for the guard to exclude, and a future
   * non-api entry would flip these before it could reach the projection.
   */
  const detailRoute = await repoSource("app/api/workflows/[id]/route.ts");
  assert.match(detailRoute, /if \(source\.format === "api"\)/);

  const catalog = await getWorkflowCatalog();
  assert.ok(catalog.artifacts.length > 0, "an empty catalog would pass this vacuously");
  assert.deepEqual(
    [...new Set(catalog.artifacts.map((artifact) => artifact.format))],
    ["api"],
  );
  assert.equal(catalog.summary.byFormat.ui, 0);
  assert.equal(catalog.summary.byFormat.wrapper, 0);
});


test("exact source reader leaves canonical bytes unchanged", async () => {
  const path = new URL("../templates/ltx25-i2v.json", import.meta.url);
  const before = await readFile(path);
  const source = await readWorkflowCatalogSource("ltx25-i2v");
  assert.deepEqual(Buffer.from(source.rawBytes), before);
  assert.deepEqual(await readFile(path), before);
});
