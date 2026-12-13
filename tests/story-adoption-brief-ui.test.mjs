/**
 * ADOPTING REPLACES THE BRIEF: SAID BEFORE THE PRESS, AND ITS WORDS KEPT WHERE THE ARTIST READS THE STORY
 * (story-identity U3, Director evaluation 2026-11-23, ranked defect #7). The eval's brief was emptied by its adoption
 * with nothing said, and kept nowhere on the project. The real story card and the real Brief step are rendered here;
 * nothing is pressed and nothing is sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";

const SHA = "a".repeat(64);
const BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried. About 30 seconds, six shots, two places.";
const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const proposal = { binding: { projectId: "brief-ui-project", messageId: "draft-1", revision: 1, contentSha: SHA, sourceSha: SHA }, roomPassId: null,
  content: { title: "Dawn Walk", outline: "Bandwidth walks from the Stone Farmhouse to the jetty at the lake.", characters: [],
    locations: [{ name: "Stone Farmhouse", description: "A farmhouse of grey stone." }] } };
const keptBrief = tree => renderedNodes(tree, node => node.type === "details" && node.props?.["data-replaced-brief"] !== undefined);

test("the story card says before the press that adopting replaces the brief and keeps its words, and says nothing of a brief there is not", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/story-review"] });
  context.after(() => runtime.dispose());
  const { DirectorStoryReview } = await runtime.load("@/components/director/story-review");
  const reading = { sourceSha: SHA, proposal, adoption: null, adoptedProposal: null, stale: false };
  const card = replacesBrief => flat(runtime.render(DirectorStoryReview, { reading, disabled: false, replacesBrief,
    onCommand: async () => assert.fail("Nothing is pressed here") }));
  const withBrief = card(true), without = card(false);
  assert.match(withBrief, /Adopting saves this exact story as the film’s story in place of your brief; your brief’s words are kept with the adoption\./);
  assert.match(withBrief, /The Planner’s reading will need review\. No images or video are authorized\./);
  assert.match(without, /Saves this exact outline\. The Planner’s reading will need review\./);
  assert.doesNotMatch(without, /brief/i, "with no brief the card promises nothing about one");
});

test("the adopted story on the Brief step shows the brief it replaced, collapsed, and nothing when none was replaced", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/project-brief"] });
  context.after(() => runtime.dispose());
  const { ProjectBrief } = await runtime.load("@/components/project-brief");
  const marker = { version: 1, proposalMessageId: "draft-1", contentSha: SHA, sourceSha: SHA, userMessageId: "adopting-turn", requestId: "adopting-request",
    adoptedAt: "2026-11-23T11:04:26.000Z", planningJobId: null };
  const adopted = { ...mkProject([]), id: "brief-ui-project", kind: "visual", song: null, name: "Dawn Walk", treatment: proposal.content.outline, brief: "" };
  const draw = project => runtime.render(ProjectBrief, { project, onUpdated() {} });
  const kept = draw({ ...adopted, directorStoryAdoption: { ...marker, replacedBrief: BRIEF } });
  assert.equal(keptBrief(kept).length, 1, "the replaced brief is on the adopted story's card");
  assert.equal(keptBrief(kept)[0].props.open, undefined, "collapsed until the artist opens it");
  assert.match(flat(kept), /Your starting idea, replaced when you adopted this story/);
  assert.ok(flat(kept).includes(BRIEF), "the kept words are the brief, word for word");
  assert.match(flat(kept), /Your story/);
  const plain = draw({ ...adopted, directorStoryAdoption: marker });
  assert.equal(keptBrief(plain).length, 0, "a marker without kept words renders as before");
  assert.doesNotMatch(flat(plain), /starting idea/i);
  assert.match(flat(plain), /Your story/);
});
