import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import { readFile } from "node:fs/promises";

const source = (relativePath) => readFile(
  new URL(`../${relativePath}`, import.meta.url),
  "utf8",
);

test("location render POST is strict Workflow Package admission, not a legacy builder", async () => {
  const route = await source("app/api/locations/[id]/render/route.ts");
  const post = route.slice(
    route.indexOf("export async function POST"),
    route.indexOf("export async function GET"),
  );
  assert.match(post, /request\.text\(\)/);
  assert.match(post, /parseLocationEstablishingWorkflowPackageRequest/);
  assert.match(post, /admitLocationEstablishingWorkflowPackage/);
  assert.match(post, /status: 202/);
  assert.doesNotMatch(
    route,
    /locationRefPrompt|getTemplate|buildKeyframe|withDirectHeavyGpu|queuePrompt|getRenderStatus|settleLocationRender|UNPACKAGED_GENERATION_ENABLED/,
  );
});

test("location render GET is a pure stored projection", async () => {
  const route = await source("app/api/locations/[id]/render/route.ts");
  const get = sectionFrom(route, "export async function GET");
  assert.match(get, /projectLocationEstablishingWorkflowPackage\(id\)/);
  assert.doesNotMatch(
    get,
    /admitLocationEstablishingWorkflowPackage|ensureGpuJobWorker|getRenderStatus|queuePrompt|prepareEngine|reconcile|settle|appendGeneration|updateLocation|claimLocationEstablishingRender|failLocationEstablishingRender/,
  );
});

test("location admission hands durable work to the guarded worker without direct Comfy execution", async () => {
  const admission = await source("lib/projects/location-workflow-package-server.ts");
  assert.match(admission, /createWorkflowPackageJobAdmitting/);
  assert.match(admission, /ensureGpuJobWorker/);
  assert.doesNotMatch(
    admission,
    /queuePrompt|queuePromptWithId|getRenderStatus|prepareEngine|withDirectHeavyGpu|buildKeyframe|getTemplate/,
  );
});
