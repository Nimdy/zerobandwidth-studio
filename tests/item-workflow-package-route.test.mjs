import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import { readFile } from "node:fs/promises";

const source = (relativePath) => readFile(
  new URL(`../${relativePath}`, import.meta.url),
  "utf8",
);

test("item render POST is a strict Workflow Package admission route, not a legacy builder", async () => {
  const route = await source("app/api/items/[id]/render/route.ts");
  const post = route.slice(
    route.indexOf("export async function POST"),
    route.indexOf("export async function GET"),
  );
  assert.match(post, /request\.text\(\)/);
  assert.match(post, /parseItemWorkflowPackageRequest/);
  assert.match(post, /admitItemWorkflowPackage/);
  assert.match(post, /status: 202/);
  assert.doesNotMatch(
    route,
    /designAssetRefPrompt|designAssetDims|getTemplate|buildKeyframe|withDirectHeavyGpu|queuePrompt|getRenderStatus|settleItemRender|UNPACKAGED_GENERATION_ENABLED/,
  );
});

test("item render GET is a pure stored projection", async () => {
  const route = await source("app/api/items/[id]/render/route.ts");
  const get = sectionFrom(route, "export async function GET");
  assert.match(get, /projectItemWorkflowPackage\(id\)/);
  assert.doesNotMatch(
    get,
    /admitItemWorkflowPackage|ensureGpuJobWorker|getRenderStatus|queuePrompt|prepareEngine|reconcile|settle|appendGeneration|updateItem|claimItemRender|failItemRender/,
  );
});

test("item Recipe policy has no role-dependent dimensions or prompt prose helpers", async () => {
  const contract = await source("lib/projects/item-workflow-package-contract.ts");
  const admission = await source("lib/projects/item-workflow-package-server.ts");
  assert.doesNotMatch(
    `${contract}\n${admission}`,
    /designAssetRefPrompt|designAssetDims|resolveAssetType|studio reference|photorealistic|high detail|no text/,
  );
  /* The declared limits moved to a client-safe module on 2026-09-29 (the item studio validates against them); the contract enforces the same numbers by importing them. */
  const recipe = await source("lib/projects/item-reference-recipe.ts");
  assert.doesNotMatch(recipe, /designAssetRefPrompt|designAssetDims|resolveAssetType|studio reference|photorealistic|high detail|no text/);
  assert.match(recipe, /ITEM_REFERENCE_DEFAULT_WIDTH = 1024/);
  assert.match(recipe, /ITEM_REFERENCE_DEFAULT_HEIGHT = 1024/);
  assert.match(contract, /from "\.\/item-reference-recipe"/);
  assert.match(contract, /item-library\/\$\{itemId\}/);
});
