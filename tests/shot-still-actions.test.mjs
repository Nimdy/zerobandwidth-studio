import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject,mkShot } from "./helpers.mjs";
import { artistDirection,artistIdentityInput } from "./artist-direction-fixture.mjs";
import { shotKeyframeLane,shotStillActions } from "@/lib/projects/render-queue-order";

test("legacy cast/drawing combinations require a reviewed direction before a new still",()=>{
 for(const cast of [[],["c1"]]) for(const drawing of [null,"panel"]){
  const shot={...mkShot(),castMemberIds:cast,storyboardPanelId:drawing};const project=mkProject([shot]);
  assert.equal(shotKeyframeLane(project,shot),null);assert.deepEqual(shotStillActions(project,shot),[]);
 }
});
test("text, character and drawing choices all expose one accepted still action",()=>{
 const drawing={role:"composition",origin:{kind:"drawing",panelId:"panel",runId:"run"},ref:{...artistIdentityInput.ref,filename:"drawing.png"},sha256:"b".repeat(64),byteLength:20};
 for(const inputs of [[],[artistIdentityInput],[drawing],[drawing,artistIdentityInput]]){
  const shot={...mkShot(),stillDirection:artistDirection(inputs)};const project=mkProject([shot]);
  assert.equal(shotKeyframeLane(project,shot),"keyframe-artist");
  assert.deepEqual(shotStillActions(project,shot),[{lane:"keyframe-artist",role:"primary"}]);
 }
});
test("malformed direction is not a reason to fall back to an unreviewed lane",()=>{
 const shot={...mkShot(),stillDirection:{version:1,exactInstruction:"Missing source facts."}};
 assert.deepEqual(shotStillActions(mkProject([shot]),shot),[]);
});
