import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { artistResumeStage } from "@/lib/projects/artist-workspace-stage";
import { viewUrl } from "@/lib/api-client";
import {
  HOME_CARD_POSTER_WIDTH,
  HOME_HERO_POSTER_WIDTH,
  formatClock,
  homeLogline,
  homeReadsFilmPlanning,
  homeStats,
  projectHomeView,
  studioTotals,
} from "@/lib/projects/home/project-home";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";

/*
 * THE STUDIO HOME (2026-11-16). The most recently edited piece is the Continue hero; the rest are library cards. Each
 * piece is ONE container (`data-project-card`) holding exactly one link to its project (the Continue link, stretched
 * over the card), with Delete and Play final cut beside that link, never inside it.
 */
async function renderDashboard(projects, { characters = [], staleSketchPanelIdsByProject = {}, filmStagesByProject, runtime: given } = {}) {
  const runtime = given ?? await componentRuntime();
  const { ProjectDashboard } = await runtime.load("@/components/project-dashboard");
  return runtime.render(ProjectDashboard, { initialProjects: projects, characters, staleSketchPanelIdsByProject, ...(filmStagesByProject ? { filmStagesByProject } : {}) });
}

function projectCard(tree, project) {
  const matches = renderedNodes(tree, (node) => node.props["data-project-card"] === project.id);
  assert.equal(matches.length, 1, "each project is shown once, as the hero or as a library card");
  const links = renderedNodes(tree, (node) => node.type === "a" && node.props.href === `/projects/${project.id}`);
  assert.equal(links.length, 1, "each project has one link opening its existing project page");
  assert.equal(renderedNodes(matches[0], (node) => node === links[0]).length, 1, "and that link is inside its own card");
  return matches[0];
}
const isHero = (card) => card.props["data-hero"] === true;
const posterOf = (card) => renderedNodes(card, (node) => node.type === "img" && node.props["data-poster"])[0] ?? null;
const posterWidth = (card) => isHero(card) ? HOME_HERO_POSTER_WIDTH : HOME_CARD_POSTER_WIDTH;
const text = (node) => renderedText(node).replace(/\s+/g, " ");

const NOW = "2026-09-07T20:00:00.000Z";
function panel(id, order, art = null) {
  return {
    id, order, sceneNumber: 1, beat: `Beat ${id}`, sketchPrompt: `A ring field for ${id}`,
    seed: order + 1, camera: "static", subjectArrows: [], art,
    artRunId: null, lastRunId: null, renderError: null, createdAt: NOW, updatedAt: NOW,
  };
}
function planningProject(panels) {
  return {
    ...mkProject([]), castPolicy: "none", name: "Ocean of rings", updatedAt: NOW,
    targetDurationSeconds: 12, brief: "Two signals meet in an ocean of light.",
    storyboardBoard: {
      version: 1, id: "board", title: "The meeting", panels, createdAt: NOW, updatedAt: NOW,
      styleContract: { version: 1, world: "A ring field", staging: "", light: "", filmLook: "", tags: "", styleTags: "" },
    },
  };
}
function art(filename) {
  return { ref: ref(filename), runId: "sketch-run", sourceSha256: "a".repeat(64), width: 1440, height: 816, settledAt: NOW };
}
function readyCharacter() {
  const headshot = ref("actor-headshot.png", "character-library/actor");
  return {
    id: "actor", name: "Actor", description: "A signal being", image: headshot,
    views: { headshot }, createdAt: NOW, updatedAt: NOW,
    sourceArtifact: {
      ref: headshot, artifactId: `sha256:${"b".repeat(64)}`, artifactSha256: "b".repeat(64),
      byteLength: 1234, provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: NOW,
    },
  };
}
/* A browser that has (or has not) asked for less motion. Without a window the home assumes it has: nothing autoplays. */
function browser(t) {
  let reduce = false;
  const old = Object.getOwnPropertyDescriptor(globalThis, "window");
  const window = { matchMedia: () => ({ get matches() { return reduce; }, addEventListener() {}, removeEventListener() {} }) };
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  t.after(() => old ? Object.defineProperty(globalThis, "window", old) : delete globalThis.window);
  return { reduceMotion(value) { reduce = value; } };
}
/* One option of a Segmented control, by its group's name and its own words. */
function option(tree, group, words) {
  const [set] = renderedNodes(tree, (node) => node.props.role === "radiogroup" && node.props["aria-label"] === group);
  assert.ok(set, `the ${group} control is shown`);
  const [choice] = renderedNodes(set, (node) => node.type === "button" && words.test(renderedText(node).trim()));
  assert.ok(choice, `${group} offers ${words}`);
  return choice;
}

async function renderProjectsPage(projects, characters) {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR, "both stores must be isolated");
  await writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects }));
  await writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "characters.json"), JSON.stringify({ characters }));
  const runtime = await componentRuntime();
  const { default: ProjectsPage } = await runtime.load("@/app/projects/page");
  const page = await ProjectsPage();
  return runtime.render(() => page, {});
}

test("an empty project card shows the same next stage as the artist workspace", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("dashboard projection must not make requests"));
  const project = { ...mkProject([]), castPolicy: "none", name: "First piece", updatedAt: NOW };
  const state = artistResumeStage(project);
  assert.equal(state, "brief");
  const card = projectCard(await renderDashboard([project]), project);
  assert.match(renderedText(card), /Next: Brief/);
  assert.match(renderedText(card), /First piece/);
  const current = renderedNodes(card, (node) => node.props["data-step-state"] === "current").map((node) => node.props["data-step"]);
  assert.deepEqual(current, ["brief"], "the seven-step path marks the same stage the workspace resumes on");
});

test("a planning card shows its board as numbered frames in board order before sketches exist", async () => {
  const project = planningProject([panel("meeting", 1), panel("arrival", 0)]);
  const card = projectCard(await renderDashboard([project]), project);
  assert.match(text(card), /Next: Board/);
  assert.match(text(card), /Board · 2 panels/);
  assert.deepEqual(renderedNodes(card, (node) => node.props["data-frame"]).map((node) => node.props["data-frame"]), ["arrival", "meeting"], "the filmstrip follows board order");
  assert.match(text(card), /0 of 2 panels drawn/);
  assert.doesNotMatch(text(card), /(^|\s)0 \/ 0(\s|$)/, "a count with nothing to count against is never 0 / 0");
  assert.equal(renderedNodes(card, (node) => node.type === "img").length, 0);
});

test("the card finds an available board drawing even after undrawn opening panels", async () => {
  const project = planningProject([
    panel("first", 0), panel("second", 1), panel("third", 2), panel("fourth", 3),
    panel("arrival", 4, art("arrival-sketch.png")),
  ]);
  const card = projectCard(await renderDashboard([project]), project);
  const poster = posterOf(card);
  assert.equal(poster.props.src, viewUrl(project.storyboardBoard.panels[4].art.ref, { width: posterWidth(card) }), "the poster is the drawing that actually exists");
  assert.equal(poster.props.alt, "Panel 5: Beat arrival");
  const frames = renderedNodes(card, (node) => node.props["data-frame"]);
  assert.deepEqual(frames.map((frame) => renderedNodes(frame, (node) => node.type === "img").length), [0, 0, 0, 0, 1], "the filmstrip shows the one drawn panel in its place");
  assert.match(text(card), /Board · 5 panels/);
});

test("the projects page supplies real library readiness and current sketch facts to the card", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("the page reads shared server owners, not per-project HTTP routes"));
  const { storyboardPanelCurrentSourceSha256 } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
  const project = planningProject([panel("arrival", 0, art("arrival.png"))]);
  project.castPolicy = "single";
  const character = readyCharacter();
  const first = project.storyboardBoard.panels[0];
  first.art.sourceSha256 = await storyboardPanelCurrentSourceSha256(project, project.storyboardBoard, first);
  const card = projectCard(await renderProjectsPage([project], [character]), project);
  assert.match(renderedText(card), /Next: Board/);
  assert.doesNotMatch(renderedText(card), /Needs redraw/);
});

test("the projects page moves a stale drawn board as needing redraw in Board without hiding its artwork", async () => {
  const { storyboardPanelCurrentSourceSha256 } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
  const project = planningProject([panel("arrival", 0, art("arrival.png"))]);
  const first = project.storyboardBoard.panels[0];
  first.art.sourceSha256 = await storyboardPanelCurrentSourceSha256(project, project.storyboardBoard, first);
  first.sketchPrompt = "A changed field of rings";
  const card = projectCard(await renderProjectsPage([project], []), project);
  assert.match(renderedText(card), /Next: Board/);
  assert.equal(posterOf(card).props.src, viewUrl(first.art.ref, { width: posterWidth(card) }));
  assert.match(renderedText(card), /Needs redraw/);
});

test("a piece with no pictures gets a typographic poster: its kind, its title and a logline, never its story dumped raw", async () => {
  const short = planningProject([]);
  const story = "Bandwidth, a woman with sharp awareness and quiet resolve, moves through the labyrinthine tunnels of the Matrix Underworld, a subterranean network of shifting corridors and echoing silence where code flows like blood. The air hums with static. She has come for something buried deep inside.";
  const long = { ...mkProject([]), id: "long", kind: "visual", castPolicy: "none", name: "Bandwidth and the Pulse", updatedAt: "2026-09-01T00:00:00.000Z", brief: story };
  const tree = await renderDashboard([short, long]);
  for (const project of [short, long]) {
    const card = projectCard(tree, project);
    assert.equal(renderedNodes(card, (node) => node.props["data-typographic-poster"]).length, 1, `${project.id}: a designed poster stands in for the picture`);
    assert.equal(renderedNodes(card, (node) => node.type === "img").length, 0);
  }
  assert.ok(renderedText(projectCard(tree, short)).includes(short.brief), "a one-sentence brief is its own logline");
  const card = projectCard(tree, long);
  assert.equal(isHero(card), false, "the older piece is a library card");
  const logline = renderedNodes(card, (node) => node.props["data-logline"] !== undefined).map((node) => renderedText(node).trim());
  assert.deepEqual(logline, [homeLogline(story)]);
  assert.ok(logline[0].length <= 141 && logline[0].endsWith("…"), "cut at a word, within two lines");
  assert.ok(!renderedText(card).includes("The air hums with static"), "the rest of the story stays in the piece");
  assert.match(text(card), /Film/, "and says what kind of piece it is");
  assert.match(text(card), /No shots yet/, "its filmstrip is blank film, the same height as every other card's");
});

test("built, still, motion and kept-cut cards agree with the artist workspace as artifacts accumulate", async () => {
  const base = planningProject([panel("arrival", 0, art("arrival-sketch.png"))]);
  base.storyboardBoard.approvedAt = NOW;
  const built = { ...base, id: "built", shots: [mkShot()] };
  const stills = { ...base, id: "stills", shots: [mkShot({ keyframe: ref("current-still.png") })] };
  const motionCase = { ...stills, id: "motion", shots: [mkShot({ keyframe: ref("current-still.png"), clip: ref("motion.mp4"), status: "completed" })] };
  const exported = { ...motionCase, id: "exported", finalCut: { ref: ref("cut.mp4"), createdAt: NOW, enhanced: false, clipCount: 1 } };
  const kept = { ...exported, id: "kept", finalCutApproved: true };
  const cases = [
    { project: built, current: "still", label: "Next: Still", preview: base.storyboardBoard.panels[0].art.ref },
    { project: stills, current: "motion", label: "Next: Motion", preview: stills.shots[0].keyframe },
    { project: motionCase, current: "edit", label: "Next: Edit", preview: motionCase.shots[0].keyframe },
    { project: exported, current: "edit", label: "Next: Edit", preview: exported.shots[0].keyframe },
    { project: kept, current: "edit", label: "✓ Cut kept", preview: kept.shots[0].keyframe },
  ];
  const tree = await renderDashboard(cases.map(({ project }) => project));
  for (const { project, current, label, preview } of cases) {
    const state = artistResumeStage(project);
    assert.equal(state, current);
    const card = projectCard(tree, project);
    assert.ok(renderedText(card).includes(label), `${project.id}: ${label}`);
    assert.equal(posterOf(card).props.src, viewUrl(preview, { width: posterWidth(card) }), `${project.id}: use the most advanced available picture`);
  }
  assert.doesNotMatch(renderedText(projectCard(tree, exported)), /Cut kept/, "an exported cut has not been kept yet");
  assert.match(text(projectCard(tree, exported)), /Final cut ready/);
  const keptSteps = renderedNodes(projectCard(tree, kept), (node) => node.props["data-step-state"]).map((node) => node.props["data-step-state"]);
  assert.deepEqual(keptSteps, Array(7).fill("done"), "a kept cut has walked all seven steps");
});

test("reference-board stage uses its anchor and current official character source", async () => {
  const { storyboardPanelCurrentSourceSha256 } = await import("@/lib/projects/storyboard-panel-workflow-package-server");
  const character = readyCharacter();
  const project = planningProject([panel("arrival", 0, art("reference-sketch.png"))]);
  project.height = 1088;
  project.castPolicy = "single";
  const board = project.storyboardBoard;
  board.sketchEngine = "reference";
  board.sketchAnchor = {
    ref: { filename: "sheet.png", subfolder: "storyboard-anchors", type: "input" },
    sha256: "c".repeat(64), byteLength: 456, width: 1920, height: 1088, label: "My sheet", uploadedAt: NOW,
  };
  board.casting = [{ id: "cast", kind: "character", name: character.name, role: "lead", description: "A signal being", picture: "A signal being", status: "kept", officialId: character.id, proofConceptId: null, createdAt: NOW, updatedAt: NOW }];
  const first = board.panels[0];
  first.sketchPrompt = "Actor floats in the ring field.";
  first.art.sourceSha256 = await storyboardPanelCurrentSourceSha256(project, board, first, { getCharacter: async () => character });
  assert.match(first.art.sourceSha256, /^[a-f0-9]{64}$/);
  const current = projectCard(await renderProjectsPage([project], [character]), project);
  assert.match(renderedText(current), /Next: Board/);
  assert.doesNotMatch(renderedText(current), /Needs redraw/);
  const changed = { ...character, sourceArtifact: { ...character.sourceArtifact, artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64) } };
  const stale = projectCard(await renderProjectsPage([project], [changed]), project);
  assert.match(renderedText(stale), /Next: Board/);
  assert.match(renderedText(stale), /Needs redraw/);
});

test("the projects page presents project work before storage tools", async () => {
  const project = planningProject([]);
  const tree = await renderProjectsPage([project], []);
  const nodes = renderedNodes(tree, () => true);
  const card = projectCard(tree, project);
  const storage = nodes.find((node) => node.props.component === "@/components/storage-panel:StoragePanel");
  assert.ok(storage, "storage remains reachable on the page");
  assert.ok(nodes.indexOf(card) < nodes.indexOf(storage), "the project cards precede the storage panel");
});

test("a project card is one link with no control inside it; Delete sits beside the link and asks first", async () => {
  /* A <button> inside the card's <Link> (the audit's #13, 2026-09-26) is invalid HTML and had to stop the
     navigation it sat in. The Continue link is stretched over its card; Delete is its neighbour, named for its project. */
  const projects = [mkProject([], { id: "paper", name: "Paper city" }), mkProject([], { id: "dunes", name: "Morning dunes" })];
  const runtime = await componentRuntime();
  const draw = () => renderDashboard(projects, { runtime });
  let tree = await draw();
  for (const project of projects) {
    const card = projectCard(tree, project);
    const [link] = renderedNodes(card, (node) => node.type === "a");
    assert.deepEqual(renderedNodes(link, (node) => /^(button|a|input|select|textarea)$/.test(node.type) && node !== link), [], `${project.name}: nothing interactive inside the card's link`);
    assert.match(link.props.className, /after:absolute after:inset-0/, `${project.name}: the link covers its whole card`);
    const [remove] = renderedNodes(card, (node) => node.type === "button" && node.props["aria-label"] === `Delete ${project.name}`);
    assert.ok(remove, `${project.name}: Delete is in its own card`);
    assert.match(remove.props.className, /\bz-10\b/, `${project.name}: and raised above the stretched link`);
    assert.match(remove.props.className, /\b(relative|absolute)\b/, `${project.name}: positioned, so its z-index applies`);
  }
  const deletes = renderedNodes(tree, (node) => node.type === "button" && /^Delete /.test(node.props["aria-label"] ?? ""));
  assert.deepEqual(deletes.map((node) => node.props["aria-label"]), ["Delete Paper city", "Delete Morning dunes"]);
  deletes[1].props.onClick({ preventDefault() {}, stopPropagation() {} });
  tree = await draw();
  assert.match(renderedText(tree), /Delete\s*"\s*Morning dunes\s*"\?/, "Delete opens the confirmation for its own project");
  runtime.dispose();
});

test("a music video's card names its song, the attached song when no title was typed, and says when there is none; the frame shape is a fact in the footer", async () => {
  /* 9 of 10 cards read "untitled" (2026-09-26), two of them with a song attached, and each carried an accent "16:9" pill. */
  const typed = { ...mkProject([]), id: "typed", castPolicy: "none", name: "Alive", kind: "music-video", songTitle: "Alive in the Code", updatedAt: NOW };
  const attached = { ...mkProject([]), id: "attached", castPolicy: "none", name: "Shape", kind: "music-video", songTitle: "", updatedAt: NOW,
    song: { ref: ref("love.mp3", "songs/attached"), name: "Love Has a Shape", durationSeconds: 197.01, source: "radio", attachedAt: NOW } };
  const none = { ...mkProject([]), id: "none", castPolicy: "none", name: "Scratch", kind: "music-video", songTitle: "", updatedAt: NOW };
  const tree = await renderDashboard([typed, attached, none]);
  const subtitle = (project) => renderedNodes(projectCard(tree, project), (node) => node.props["data-project-subtitle"] !== undefined).map((node) => renderedText(node).trim())[0];
  assert.equal(subtitle(typed), "Alive in the Code");
  assert.equal(subtitle(attached), "Love Has a Shape");
  assert.equal(subtitle(none), "No song yet");
  for (const project of [typed, attached, none]) {
    const card = projectCard(tree, project);
    assert.doesNotMatch(renderedText(card), /untitled/);
    const pills = renderedNodes(card, (node) => node.type === "span" && /rounded-full/.test(node.props.className ?? "")).map((node) => renderedText(node).trim());
    assert.ok(!pills.includes(project.aspect), `${project.id}: the aspect is not a pill`);
    assert.match(text(card), new RegExp(`${project.aspect}\\s+·\\s+edited`), `${project.id}: the aspect sits in the footer`);
  }
  assert.match(text(projectCard(tree, attached)), /Runtime 0:00 \/ 3:17/, "a music video runs against its song's length");
});

test("the hero is the most recently edited piece; search, sort and the kind filter work over the library", async () => {
  const at = (day) => `2026-09-${String(day).padStart(2, "0")}T12:00:00.000Z`;
  const projects = [
    { ...mkProject([]), id: "zebra", name: "Zebra crossing", kind: "visual", updatedAt: at(3), brief: "Stripes at night." },
    { ...mkProject([]), id: "apple", name: "Apple orchard", kind: "music-video", updatedAt: at(9), brief: "Autumn light." },
    { ...mkProject([]), id: "mango", name: "Mango season", kind: "visual", updatedAt: at(6), brief: "A hot market." },
    { ...mkProject([]), id: "lemon", name: "Lemon grove", kind: "music-video", updatedAt: at(1), brief: "Sour notes." },
  ];
  const runtime = await componentRuntime();
  const draw = () => renderDashboard(projects, { runtime });
  const hero = (tree) => renderedNodes(tree, (node) => node.props["data-hero"] === true).map((node) => node.props["data-project-card"]);
  const library = (tree) => renderedNodes(tree, (node) => node.type === "li" && node.props["data-project-card"]).map((node) => node.props["data-project-card"]);
  let tree = await draw();
  assert.deepEqual(hero(tree), ["apple"], "the last piece touched is the one to continue");
  assert.deepEqual(library(tree), ["mango", "zebra", "lemon"], "the rest, newest first");

  await clickRendered(option(tree, "Sort projects", /^Name$/));
  tree = await draw();
  assert.deepEqual(hero(tree), ["apple"], "sorting the library never moves the hero");
  assert.deepEqual(library(tree), ["lemon", "mango", "zebra"]);

  await clickRendered(option(tree, "Show one kind", /^Films · 2$/));
  tree = await draw();
  assert.deepEqual(hero(tree), [], "while a filter is on, the hero steps aside so the matches are the whole answer");
  assert.deepEqual(library(tree), ["mango", "zebra"]);

  renderedNodes(tree, (node) => node.props["aria-label"] === "Find a project")[0].props.onChange({ target: { value: "nothing like this" } });
  tree = await draw();
  assert.deepEqual(library(tree), []);
  assert.match(text(tree), /No projects match “\s*nothing like this\s*”/);
  await clickRendered(renderedButton(tree, "Show every project"));
  tree = await draw();
  assert.deepEqual(hero(tree), ["apple"]);
  assert.deepEqual(library(tree), ["lemon", "mango", "zebra"], "the sort the artist chose is kept");
  runtime.dispose();
});

test("the latest take plays as a living poster, a library card's only while it is hovered, and nothing plays under reduced motion", async (t) => {
  const older = { ...mkShot({ id: "a", index: 0, keyframe: ref("a.png"), clip: ref("a.mp4") }), updatedAt: "2026-09-01T00:00:00.000Z" };
  const newer = { ...mkShot({ id: "b", index: 1, keyframe: ref("b.png"), clip: ref("b.mp4") }), updatedAt: "2026-09-05T00:00:00.000Z" };
  const lead = { ...mkProject([older, newer]), id: "lead", name: "Lead", updatedAt: "2026-09-10T00:00:00.000Z" };
  const other = { ...mkProject([newer]), id: "other", name: "Other", updatedAt: "2026-09-02T00:00:00.000Z" };
  const takes = (node) => renderedNodes(node, (n) => n.type === "video" && n.props["data-living-take"]).map((n) => n.props.src);

  const viewer = browser(t);
  const runtime = await componentRuntime();
  let tree = await renderDashboard([lead, other], { runtime });
  const hero = projectCard(tree, lead);
  assert.deepEqual(takes(hero), [viewUrl(newer.clip)], "the hero plays its most recent take");
  assert.equal(posterOf(hero).props.src, viewUrl(newer.keyframe, { width: HOME_HERO_POSTER_WIDTH }), "over its latest still");
  let card = projectCard(tree, other);
  assert.deepEqual(takes(card), [], "a library card is still until it is hovered");
  card.props.onMouseEnter();
  tree = await renderDashboard([lead, other], { runtime });
  assert.deepEqual(takes(projectCard(tree, other)), [viewUrl(newer.clip)]);
  projectCard(tree, other).props.onMouseLeave();
  tree = await renderDashboard([lead, other], { runtime });
  assert.deepEqual(takes(projectCard(tree, other)), []);
  runtime.dispose();

  viewer.reduceMotion(true);
  const still = await componentRuntime();
  tree = await renderDashboard([lead, other], { runtime: still });
  card = projectCard(tree, other);
  card.props.onMouseEnter();
  tree = await renderDashboard([lead, other], { runtime: still });
  assert.deepEqual(renderedNodes(tree, (n) => n.type === "video").length, 0, "reduced motion: no take plays, on the hero or on hover");
  still.dispose();
});

/*
 * THE FINISHED FILM ON THE HOME (owner decision D, 2026-11-23): the artist's "Mark film complete" on an approved Editor
 * master reads "✓ Film complete" and the card plays that master. An approved master alone is not a finished film, and a
 * completion whose master the artist rejected afterwards is not one either. Built through the real history owner.
 */
test("a film the artist marked complete reads ✓ Film complete and plays its finished master; an approved master alone, or one rejected after, does not", async () => {
  const { changeProjectEditor, currentEditSequence } = await import("@/lib/projects/edit-sequence-state");
  const { planEditSequence } = await import("@/lib/projects/edit-sequence");
  const shot = mkShot({ keyframe: ref("still.png"), clip: ref("clip.mp4"), status: "completed" });
  let editor, step = 0;
  const change = (value) => { editor = changeProjectEditor(editor, value, { id: `entry-${++step}`, requestId: `request-${step}`, payloadSha256: "a".repeat(64), createdAt: NOW }); };
  change({ action: "create", sequence: { version: 1, id: "cut", name: "The cut", fps: 24, width: 1920, height: 1080,
    sources: [{ id: "take", label: "The take", kind: "video", shotId: shot.id, hasAudio: true, ref: ref("clip.mp4"), clipRunId: "run", sha256: "a".repeat(64), byteLength: 100,
      frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 }],
    tracks: [{ id: "v1", kind: "video", label: "V1", order: 0, muted: false, solo: false, locked: false, gain: 1 }],
    instances: [{ id: "take-in-cut", sourceId: "take", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] } });
  const master = { id: "master-one", entryId: editor.cursor, sequenceSha256: "e".repeat(64), ref: ref("sequence.mp4", "export/finished/master-one"), sha256: "1".repeat(64),
    byteLength: 1000, createdAt: NOW, plan: planEditSequence(currentEditSequence(editor)) };
  editor = { ...editor, revision: editor.revision + 1, exports: [master] };
  const named = { exportId: master.id, sha256: master.sha256, sequenceSha256: master.sequenceSha256 };
  change({ action: "export-verdict", actor: "human", ...named, verdict: "approved", note: null });
  const approved = { ...mkProject([shot]), id: "approved", name: "Approved only", updatedAt: "2026-09-09T00:00:00.000Z", editor };
  change({ action: "film-completion", actor: "human", ...named, decision: "complete", note: null });
  const finished = { ...mkProject([shot]), id: "finished", name: "Finished", updatedAt: "2026-09-10T00:00:00.000Z", editor };
  change({ action: "export-verdict", actor: "human", ...named, verdict: "rejected", note: null });
  const undone = { ...mkProject([shot]), id: "undone", name: "Undone", updatedAt: "2026-09-08T00:00:00.000Z", editor };
  const runtime = await componentRuntime();
  const draw = () => renderDashboard([finished, approved, undone], { runtime });
  let tree = await draw();
  assert.match(text(projectCard(tree, finished)), /✓ Film complete/);
  assert.deepEqual(renderedNodes(projectCard(tree, finished), (node) => node.props["data-step-state"]).map((node) => node.props["data-step-state"]), Array(7).fill("done"));
  for (const project of [approved, undone]) {
    assert.doesNotMatch(text(projectCard(tree, project)), /Film complete/, `${project.id}: not a finished film`);
    assert.match(text(projectCard(tree, project)), /Next: Edit/);
    assert.equal(renderedNodes(projectCard(tree, project), (node) => node.props["data-play-final-cut"]).length, 0, `${project.id}: no finished film to play`);
  }
  const [play] = renderedNodes(projectCard(tree, finished), (node) => node.type === "button" && node.props["data-play-final-cut"] === "finished");
  assert.match(text(play), /Watch the finished film/);
  await clickRendered(play);
  tree = await draw();
  assert.deepEqual(renderedNodes(tree, (node) => node.type === "video" && node.props["data-final-cut"]).map((node) => node.props.src), [viewUrl(master.ref)]);
  assert.match(text(tree), /The finished film/);
  runtime.dispose();
});

test("Play final cut opens the exported cut beside the card's link, and Close puts it away", async () => {
  const shot = mkShot({ keyframe: ref("still.png"), clip: ref("clip.mp4"), status: "completed" });
  const cut = { ...mkProject([shot]), id: "cut", name: "Deep Core", updatedAt: "2026-09-10T00:00:00.000Z", finalCut: { ref: ref("deep-core.mp4"), createdAt: NOW, enhanced: false, clipCount: 1, timeline: [{ shotId: "s1", start: 0, seconds: 20 }] } };
  const plain = { ...mkProject([]), id: "plain", name: "Plain", updatedAt: "2026-09-01T00:00:00.000Z" };
  const runtime = await componentRuntime();
  const draw = () => renderDashboard([cut, plain], { runtime });
  let tree = await draw();
  assert.equal(renderedNodes(projectCard(tree, plain), (node) => node.props["data-play-final-cut"]).length, 0, "no cut, no Play");
  const [play] = renderedNodes(projectCard(tree, cut), (node) => node.type === "button" && node.props["data-play-final-cut"] === "cut");
  assert.equal(play.props["aria-label"], "Play the final cut of Deep Core");
  assert.match(text(projectCard(tree, cut)), /Cut 0:20/, "the runtime is the exported cut's own length");
  await clickRendered(play);
  tree = await draw();
  assert.deepEqual(renderedNodes(tree, (node) => node.type === "video" && node.props["data-final-cut"]).map((node) => node.props.src), [viewUrl(cut.finalCut.ref)]);
  await clickRendered(renderedButton(tree, "Close"));
  tree = await draw();
  assert.equal(renderedNodes(tree, (node) => node.props["data-final-cut"]).length, 0);
  runtime.dispose();
});

test("the studio's numbers count what exists across every piece", async () => {
  const a = { ...mkProject([mkShot({ id: "1", keyframe: ref("1.png"), clip: ref("1.mp4"), durationSeconds: 8 }), mkShot({ id: "2", keyframe: ref("2.png") })]), id: "a", name: "A" };
  const b = { ...mkProject([mkShot({ id: "3", keyframe: ref("3.png"), clip: ref("3.mp4"), durationSeconds: 70 })]), id: "b", name: "B", finalCut: { ref: ref("b.mp4"), createdAt: NOW, enhanced: false, clipCount: 1 } };
  const tree = await renderDashboard([a, b]);
  const numbers = Object.fromEntries(renderedNodes(tree, (node) => node.props["data-studio-number"]).map((node) => [node.props["data-studio-number"], renderedNodes(node, (n) => n.type === "dd").map(renderedText)[0]]));
  assert.deepEqual(numbers, { Projects: "2", Stills: "3", Clips: "2", "Final cuts": "1", Footage: "1:18" });
});

test("an Editor export is a final cut on the studio's numbers, once per piece (review 2026-12-12)", () => {
  const exported = (id, exports) => ({ ...mkProject([mkShot({ id: `${id}-1`, keyframe: ref(`${id}.png`), clip: ref(`${id}.mp4`), durationSeconds: 5 })]), id, name: id,
    editor: { revision: 1, cursor: "h1", history: [{ id: "h1" }], redoIds: [], versions: [], exports } });
  const twice = exported("twice", [{ id: "e1", entryId: "h0" }, { id: "e2", entryId: "h1" }]);
  const never = exported("never", []);
  const legacy = { ...exported("legacy", []), finalCut: { ref: ref("legacy.mp4"), createdAt: NOW, enhanced: false, clipCount: 1 } };
  assert.equal(studioTotals([twice, never, legacy]).finalCuts, 2, "the Editor-exported piece and the shot-order master count; the unexported cut does not");
});

test("the home's reading of a project: path, next words, runtime and logline", () => {
  const shots = [mkShot({ id: "1", index: 0, keyframe: ref("1.png") }), mkShot({ id: "2", index: 1 }), mkShot({ id: "3", index: 2 })];
  const film = { ...mkProject(shots), kind: "visual", targetDurationSeconds: 180 };
  const view = projectHomeView(film);
  assert.equal(view.stage, artistResumeStage(film));
  assert.equal(view.stage, "still");
  assert.deepEqual(view.steps.map((step) => step.state), ["done", "done", "done", "done", "current", "todo", "todo"]);
  assert.equal(view.nextWords, "2 of 3 shots still need their opening frame.");
  assert.equal(`Step ${view.stepNumber} · ${view.stepName}`, "Step 5 · Stills");
  assert.equal(view.kindLabel, "Film");
  assert.deepEqual(homeStats(view).map((stat) => [stat.label, stat.value, stat.of]), [["Stills", "1", "3"], ["Clips", "0", "3"], ["Runtime", "0:00", "3:00"]]);

  const oneClip = projectHomeView({ ...mkProject([mkShot({ keyframe: ref("1.png"), clip: ref("1.mp4") })]), kind: "visual" });
  assert.equal(oneClip.nextWords, "Its one clip is ready. Export it as the cut.", "never 'All 1 clip are ready'");
  const twoClips = projectHomeView({ ...mkProject([mkShot({ id: "a", keyframe: ref("a.png"), clip: ref("a.mp4") }), mkShot({ id: "b", index: 1, keyframe: ref("b.png"), clip: ref("b.mp4") })]), kind: "visual" });
  assert.equal(twoClips.nextWords, "All 2 clips are ready. Cut them together and export.");
  /* Adoption empties the brief on purpose; the home must not ask for a brief under an adopted story. */
  const adopted = projectHomeView({ ...mkProject([]), kind: "visual", brief: "", treatment: "Bandwidth descends into the Underworld.",
    directorStoryAdoption: { version: 1, proposalMessageId: "m", contentSha: "a".repeat(64), sourceSha: "a".repeat(64), userMessageId: "u", requestId: "r", adoptedAt: "2026-11-16T00:00:00.000Z", planningJobId: null } });
  assert.equal(adopted.stage, "brief");
  assert.equal(adopted.nextWords, "Your story is adopted. Check how the Director read it, then choose a look.");

  assert.equal(homeLogline("## Act one\n\n**Bandwidth** descends. Then more."), "Act one Bandwidth descends.");
  assert.equal(homeLogline("Dr. No arrives at the harbour before the storm breaks. Later."), "Dr. No arrives at the harbour before the storm breaks.", "a short abbreviation is not the end of the sentence");
  assert.equal(homeLogline("   "), null);
  assert.equal(formatClock(197.01), "3:17");
  assert.equal(formatClock(3725), "1:02:05");
});

/*
 * Four Seasons take 5, 2026-11-20 (the owner's screenshot at about 22:45 UTC): the home card said "Step 1 of 7 · Story ·
 * Next: Brief — Your story is adopted. Check how the Director read it, then choose a look." while the film was at its
 * places, step 3. Adopting a story empties the brief and a film has no Shots until its board is built, so the resume rule
 * read Brief at every planning step. The page now hands each film in planning the stage table its own card reads, and the
 * card says that card's step. Break-tested on the Spark: with the home ignoring the stage table, this fails on "Step 1 of 7".
 */
test("a film in planning reads the step its own card reads from its stage table, and Continue opens that step", async () => {
  const planKey = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
    staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
  const planRow = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: stage === "film-look", keysError: null, keys });
  const done = (id, fields = {}) => planKey({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
  const stages = [planRow("film-notes", [done("notes")]), planRow("film-look", [done("look")]), planRow("film-design-style", [done("style")]), planRow("film-design-presence", [done("cast")]),
    planRow("film-design-place", [done("cabin", { key: "cabin" }), planKey({ key: "blossom-meadow", status: "draft", draftIds: ["meadow-2"] })], true),
    planRow("film-design-props", [planKey({ status: "waiting-upstream" })]), planRow("film-design-angles", [planKey({ status: "waiting-upstream" })]),
    planRow("film-scenes", [planKey({ status: "waiting-upstream" })])];
  const film = { ...mkProject([]), id: "take-5", name: "Bandwidth: Four Seasons (take 5)", kind: "visual", song: null, targetDurationSeconds: 180, brief: "",
    treatment: "Bandwidth walks through the four seasons.", updatedAt: NOW,
    directorStoryAdoption: { version: 1, proposalMessageId: "m", contentSha: "a".repeat(64), sourceSha: "a".repeat(64), userMessageId: "u", requestId: "r", adoptedAt: NOW, planningJobId: null } };
  assert.equal(homeReadsFilmPlanning(film), true);
  assert.equal(homeReadsFilmPlanning({ ...film, shots: [mkShot({ id: "1" })] }), false, "a film with Shots resumes from them");
  assert.equal(homeReadsFilmPlanning({ ...film, treatment: "", directorStoryAdoption: undefined }), false, "before a story, the Director's first conversation is the step");

  const view = projectHomeView(film, [], { stages, characters: [], managedReferenceEngine: "flux2-klein-base" });
  assert.deepEqual([view.stage, `Step ${view.stepNumber} of ${view.steps.length} · ${view.stepName}`, view.nextLabel, view.nextWords, view.cta, view.href],
    ["references", "Step 3 of 7 · Cast and places", "Next: References", "The places in your film.", "Continue References", "/projects/take-5?stage=references"]);
  assert.deepEqual(view.steps.map((step) => step.state), ["done", "done", "current", "todo", "todo", "todo", "todo"]);
  assert.equal(projectHomeView(film).stage, "brief", "without its stage table the card keeps the resume rule");

  const tree = await renderDashboard([film], { filmStagesByProject: { "take-5": stages } });
  const card = renderedNodes(tree, (node) => node.props["data-project-card"] === film.id)[0];
  assert.match(text(card), /Step 3 of 7 · Cast and places/);
  assert.match(text(card), /The places in your film\./);
  assert.doesNotMatch(text(card), /Step 1 of 7|Your story is adopted/);
  assert.equal(renderedNodes(card, (node) => node.type === "a" && node.props.href === "/projects/take-5?stage=references").length, 1, "Continue opens the step's own tab");
});

test("a piece whose only writing is the brief from Start a piece opens on Brief, and moves on once a story, treatment or board exists", () => {
  const fresh = { ...mkProject([]), brief: "Bandwidth descends into the Matrix Underworld.", updatedAt: NOW };
  assert.equal(artistResumeStage(fresh), "brief");
  assert.equal(artistResumeStage({ ...fresh, treatment: "Act one: the descent." }), "look");
  assert.equal(artistResumeStage({ ...fresh, directorStoryAdoption: { version: 1 } }), "look");
  assert.equal(artistResumeStage({ ...fresh, storyboardBoard: { version: 1, id: "b", panels: [], styleContract: null } }), "look");
});
