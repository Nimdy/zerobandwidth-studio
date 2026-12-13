import { test } from "node:test";
import assert from "node:assert/strict";

import {
  shotOpeningUsesPreviousFinalFrame,
  shotVisualAuthority,
} from "@/lib/projects/shot-visual-authority";

test("continuation shots describe the previous final frame as the clip opening authority", () => {
  const shot = {
    boundaryMode: "continue-from-last-frame",
    keyframeSource: "generated",
    sceneBuilderProvenance: null,
  };

  const authority = shotVisualAuthority(shot);

  assert.equal(shotOpeningUsesPreviousFinalFrame(shot), true);
  assert.equal(authority.openingUsesPreviousFinalFrame, true);
  assert.equal(authority.openingSourceLabel, "Opening source: previous clip final frame");
  assert.equal(authority.keyframeRoleLabel, "Planning keyframe");
});

test("handoff render receipts keep legacy continuation shots truthful", () => {
  const shot = {
    boundaryMode: null,
    keyframeSource: "handoff",
    sceneBuilderProvenance: null,
  };

  assert.equal(shotOpeningUsesPreviousFinalFrame(shot), true);
});

test("generated keyframe shots still describe the keyframe as the opening authority", () => {
  const shot = {
    boundaryMode: "hard-cut",
    keyframeSource: "generated",
    sceneBuilderProvenance: {
      transition: { intent: "hard-cut" },
    },
  };

  const authority = shotVisualAuthority(shot);

  assert.equal(authority.openingUsesPreviousFinalFrame, false);
  assert.equal(authority.openingSourceLabel, "Opening source: generated keyframe");
  assert.equal(authority.keyframeRoleLabel, "Keyframe");
});
