/**
 * Storyboard auto-build, against the running server.
 *
 * This is the front door of the shot path: a producer pastes a storyboard and
 * gets Shots. It carries the only destructive branch on that path, and until
 * 2026-08-23 the caption above it read "Auto-build APPENDS these Shots to your
 * timeline; your existing Shots are kept" while the handler's first act was a
 * confirm dialog whose CONFIRM arm is Replace -- which sets `project.shots = []`
 * and takes every keyframe and clip ref with it, with no undo.
 *
 * The caption was corrected. This pins the behaviour it now describes, because a
 * caption is only as good as the branch under it, and nothing had ever exercised
 * either arm over HTTP.
 *
 * GPU-free: parsing text into Shots is a local write.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  createLiveProject,
  getProject,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
  requireIdleGpu,
} from "./harness.mjs";

await requireStack();
await requireIdleGpu();

const created = [];

async function storyboardProject(suffix) {
  const project = await createLiveProject(`storyboard-${suffix}`);
  created.push(project.id);
  return project;
}

after(async () => {
  for (const id of created) await deleteLiveProject(id).catch(() => {});
  await cleanupLiveProjects().catch(() => {});
});

/*
 * The real format, confirmed against the parser rather than the caption. Shots
 * come from `## MM:SS-MM:SS - Title` TIMELINE blocks; `# Scene N` headings only
 * GROUP the blocks beneath them. Prose under a bare scene heading produces
 * nothing, and the route answers 422 naming the heading form.
 *
 * Blocks are kept at 8s here so each yields exactly one Shot. A block longer
 * than MAX_SCENE_SECONDS is split into equal parts, which the last test pins
 * separately.
 *
 * EVERY BLOCK CARRIES ITS OWN SCENE PROSE (#151). A panel's words are the
 * block's prose and nothing else: the heading's title is its label, Camera and
 * Mood stay planning data, and nothing the document did not say is appended.
 * These blocks used to hold only a title and those two lines, and imported
 * because every prompt ended in an appended "cinematic music video"; since that
 * tail was removed they have nothing to draw and are refused, which the test
 * below now pins on purpose.
 */
const STORYBOARD = [
  "# Scene 1",
  "## 0:00–0:08 - Intro: an empty street at dawn",
  "An empty street at dawn, wet asphalt and closed shutters, no one in sight.",
  "Camera: wide",
  "Mood: still",
  "",
  "## 0:08–0:16 - Closer: a shuttered shopfront",
  "A shuttered shopfront, its painted sign peeling in the cold light.",
  "Camera: medium",
  "Mood: quiet",
  "",
  "# Scene 2",
  "## 0:16–0:24 - Above: rooftops in frame",
  "Rooftops and water tanks against a pale sky, the street far below.",
  "Camera: high wide",
  "Mood: open",
].join("\n");
/**
 * A PASTED STORYBOARD BECOMES PANELS, NOT SHOTS (2026-08-29).
 *
 * Four tests stood here -- "a storyboard becomes Shots", "append keeps the
 * Shots that were already there", "replace deletes the Shots that were already
 * there", and "omitting the flag appends rather than replacing". All four drove
 * `createShotsFromStoryboard`, which is DELETED.
 *
 * It was the second door into a project's shot list, and it enforced none of
 * the board processor's gates: it created shots while the board's `approvedAt`
 * was null because it never read approval, the built prompt carried none of the
 * project's locked look, no panel meant no `shotSize` and so no framing
 * warning, and it left `motionPrompt` null so clip text fell back to the
 * KEYFRAME text -- which names the character, and a name in clip text is sung.
 *
 * Append/replace semantics went with it: an import fills the board, and a
 * non-empty board without `replace` is refused rather than appended, because
 * appending a second document into one board silently interleaves two pieces.
 */

test("a pasted storyboard fills the BOARD and creates no shots", async () => {
  const project = await storyboardProject("panels");

  const imported = await post(`/api/projects/${project.id}/storyboard`, { text: STORYBOARD });
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  assert.ok(imported.body.count > 0, "the import must report how many panels it made");
  assert.ok(imported.body.board, "and hand back the board rather than a project");

  const stored = await getProject(project.id);
  assert.equal(stored.shots.length, 0, "AN IMPORT MUST CREATE NO SHOTS");
  assert.equal(stored.storyboardBoard.panels.length, imported.body.count);

  /* Scene grouping still comes from the headings and nothing else. */
  const scenes = new Set(stored.storyboardBoard.panels.map((panel) => panel.sceneNumber));
  assert.deepEqual([...scenes].sort((a, b) => a - b), [1, 2]);

  /* And the board is NOT approved by importing into it. */
  assert.ok(!stored.storyboardBoard.approvedAt, "an import must not approve the board");
});

test("a second import into a filled board is refused rather than appended", async () => {
  const project = await storyboardProject("second");
  await post(`/api/projects/${project.id}/storyboard`, { text: STORYBOARD });
  const before = (await getProject(project.id)).storyboardBoard.panels.length;
  assert.ok(before > 0, "the fixture needs panels to protect");

  const again = await post(`/api/projects/${project.id}/storyboard`, {
    text: "# Scene 3\n## 0:24-0:32 - Final: the street empty again\nThe same street, emptier now, the light gone flat.\nCamera: wide\nMood: still",
  });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  /* The refusal must be the full board's, not "nothing to draw": a second document with no prose would also be 409. */
  assert.match(String(again.body.error), /already holds \d+ panel/, "refused because the board is full");
  assert.equal(again.body.panelCount, before);

  const after = (await getProject(project.id)).storyboardBoard.panels.length;
  assert.equal(after, before, "a refused import must add nothing");
});

test("blocks with a title but no scene prose give the board nothing to draw, and the refusal says so", async () => {
  /*
   * #151: a panel's words are the block's own prose. A title is a label and
   * Camera and Mood are planning data, so a block with only those has no words
   * to sketch, and an import of nothing but such blocks is refused whole rather
   * than filling the board with empty panels.
   */
  const project = await storyboardProject("no-prose");
  const refused = await post(`/api/projects/${project.id}/storyboard`, {
    text: "# Scene 1\n## 0:00-0:08 - Intro: an empty street at dawn\nCamera: wide\nMood: still",
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error, "None of those blocks had anything to draw.");
  assert.equal(refused.body.panelCount, 0);
  const stored = await getProject(project.id);
  assert.equal(stored.storyboardBoard?.panels.length ?? 0, 0, "no empty panel is written");
  assert.equal(stored.shots.length, 0);
});

test("replace clears the board's panels and leaves the new ones", async () => {
  const project = await storyboardProject("replace-panels");
  await post(`/api/projects/${project.id}/storyboard`, { text: STORYBOARD });
  const beforeIds = new Set((await getProject(project.id)).storyboardBoard.panels.map((p) => p.id));
  assert.ok(beforeIds.size > 0);

  const replaced = await post(`/api/projects/${project.id}/storyboard`, {
    text: "# Scene 9\n## 0:00-0:08 - Replacement: one panel only\nA single streetlamp over an empty crossing.\nCamera: wide\nMood: flat",
    replace: true,
  });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));

  const after = (await getProject(project.id)).storyboardBoard.panels;
  assert.equal(after.some((panel) => beforeIds.has(panel.id)), false, "every old panel is gone");
  assert.ok(after.length > 0, "and the new ones are there");
  assert.equal((await getProject(project.id)).shots.length, 0, "still no shots");
});

test("prose under a scene heading is refused, and the refusal names the heading form", async () => {
  /*
   * The trap this pins: `# Scene 1` LOOKS like the thing that makes Shots, and
   * the panel's own caption talks about it, but scene headings only group
   * TIMELINE blocks. A storyboard with no `## MM:SS-MM:SS` header parses to zero
   * shots, and the route must say which heading is missing rather than reporting
   * a generic failure.
   */
  const project = await storyboardProject("prose");
  const refused = await post(`/api/projects/${project.id}/storyboard`, {
    text: "# Scene 1\nA wide shot of an empty street at dawn.",
  });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  /*
   * The assertion used to demand the phrase "timeline blocks". The parser's
   * message changed on 2026-08-26 to name BOTH shapes it accepts, and this test
   * has been failing ever since -- unnoticed, because the live suite is not part
   * of `npm test`. Matched against what it actually says now.
   */
  assert.match(
    String(refused.body?.error ?? ""),
    /headings|table/i,
    "the refusal must name the shapes it accepts",
  );
  assert.match(
    String(refused.body?.error ?? ""),
    /0:00/,
    "and show the heading form, since the format is not guessable",
  );
  const stored = await getProject(project.id);
  assert.equal(stored.shots.length, 0);
  assert.equal(stored.storyboardBoard?.panels.length ?? 0, 0, "and no panel either");
});

test("a 16s block is ONE panel, because the 10s editorial cap was retired", async () => {
  /*
   * THIS TEST ASSERTED THE OPPOSITE UNTIL TODAY, and had been failing since
   * 2026-08-26 without anyone seeing it, because the live suite is not part of
   * `npm test`.
   *
   * `MAX_SCENE_SECONDS` was 10 -- "an editorial cap on a single SCENE's length",
   * a planning preference from the WAN era -- and it is RETIRED. The importer
   * now shares the Scene Builder's take budget, so the same song described two
   * ways produces the same result. `target` is 16.04s, the measured safe take on
   * this rig, so a 16s block is exactly one take and must NOT be split.
   *
   * Kept rather than deleted, inverted rather than weakened: a split reappearing
   * here would be deleted-2.3 chunking coming back, which three tests exist to
   * prevent.
   */
  const project = await storyboardProject("split");
  const built = await post(`/api/projects/${project.id}/storyboard`, {
    text: [
      "# Scene 1",
      "## 0:00–0:16 - Long: one continuous stretch of street",
      "One continuous stretch of empty street under a grey morning sky.",
      "Camera: wide",
      "Mood: still",
    ].join("\n"),
  });
  assert.equal(built.status, 200, JSON.stringify(built.body));

  /* PANELS now, not shots -- the import fills the board. The split is the
   * parser's and is unchanged; only where it lands has moved. */
  const panels = (await getProject(project.id)).storyboardBoard.panels;
  assert.equal(panels.length, 1, "16s is within the 16.04s take budget, so it stays one panel");
  assert.ok(
    panels.every((panel) => !/\(\d\/\d\)$/.test(panel.beat ?? "")),
    `nothing may be labelled as a split part: ${JSON.stringify(panels.map((panel) => panel.beat))}`,
  );
  assert.equal((await getProject(project.id)).shots.length, 0, "and still no shots");
});

test("an empty storyboard is refused, and the project is untouched", async () => {
  const project = await storyboardProject("empty");
  await post(`/api/projects/${project.id}/storyboard`, { text: STORYBOARD });
  const before = (await getProject(project.id)).storyboardBoard.panels.length;

  const refused = await post(`/api/projects/${project.id}/storyboard`, { text: "   " });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(String(refused.body?.error ?? ""), /storyboard/i);

  assert.equal(
    (await getProject(project.id)).storyboardBoard.panels.length,
    before,
    "a refused import must not disturb the panels already on the board",
  );
});

test("building into a project that does not exist is refused as not found", async () => {
  const refused = await api("/api/projects/zb-live-e2e-no-such-project/storyboard", {
    method: "POST",
    body: JSON.stringify({ text: STORYBOARD }),
  });
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
});
