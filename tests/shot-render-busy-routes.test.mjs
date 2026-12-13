import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("shot command routes surface each store-lock busy outcome as 409", async () => {
  const [approve, clipReview, keyframe, take] = await Promise.all([
    source("app/api/projects/[projectId]/shots/[shotId]/approve/route.ts"),
    source("lib/projects/shot-clip-review-server.ts"),
    source("app/api/projects/[projectId]/shots/[shotId]/keyframe/route.ts"),
    source("app/api/projects/[projectId]/shots/[shotId]/take/route.ts"),
  ]);

  assert.match(approve, /await approveShotClip/);
  assert.match(approve, /error instanceof ShotClipReviewError[\s\S]+?status: error\.status/);
  assert.match(clipReview, /shot\.promptId !== null/);
  assert.match(clipReview, /approval\.outcome === "busy"[\s\S]+?ShotClipReviewError\([^;]+409\)/);

  assert.match(keyframe, /commitShotKeyframeAdoption/);
  assert.doesNotMatch(keyframe, /updateShot|adoptKeyframe/);
  assert.match(keyframe, /adoption\.outcome === "busy"[\s\S]+?status: 409/);

  assert.match(
    take,
    /body\?\.op === "revert"[\s\S]+?await revertShotClip[\s\S]+?result\.outcome === "busy"[\s\S]+?status: 409/,
  );
  assert.match(
    take,
    /body\?\.op === "use"[\s\S]+?await useShotTake[\s\S]+?result\.outcome === "busy"[\s\S]+?status: 409/,
  );
});
