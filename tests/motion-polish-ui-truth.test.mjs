import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

async function source(file) {
  return fs.readFile(path.join(process.cwd(), file), "utf8");
}

test("the producer interface names interpolation honestly and exposes its receipt", async () => {
  const [button, shotCard, sceneDetail] = await Promise.all([
    source("components/enhance-button.tsx"),
    source("components/shot-card.tsx"),
    source("components/scene-detail.tsx"),
  ]);

  assert.match(button, /Motion Polish/);
  assert.match(button, /interpolation \+ light sharpening/i);
  assert.doesNotMatch(button, />Enhance</);
  assert.match(shotCard, /motion polished/);
  assert.match(sceneDetail, /motion polished/);
  assert.match(button, /\/runs\/\$\{shot\.enhancedClip\.runId\}/);
});

test("the compatibility route delegates the complete operation to the Motion Polish module", async () => {
  const route = await source(
    "app/api/projects/[projectId]/shots/[shotId]/enhance/route.ts",
  );

  assert.match(route, /runMotionPolish/);
  assert.match(route, /cancelOrClearMotionPolish/);
  assert.doesNotMatch(route, /enhanceClipVideo/);
  assert.doesNotMatch(route, /commitEnhancedClipPreview/);
  assert.doesNotMatch(route, /logActivity/);
});
