/**
 * DIRECTION A / B / C (#167): three whole designs written from the Project
 * Bible before anything is generated; choosing one writes the treatment card
 * and the look together; casting, proofs and the board writer refuse until a
 * direction is decided.
 */
import { register } from "node:module";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const D = await import("@/lib/projects/directions");
const B = await import("@/lib/projects/project-bible");
const store = await import("@/lib/projects/store");
const server = await import("@/lib/projects/directions-server");
const PANEL_CONTRACT = await import("@/lib/projects/storyboard-panel-contract");
const { POST: generate } = await import("../app/api/projects/[projectId]/storyboard-board/generate/route.ts");
const { POST: casting } = await import("../app/api/projects/[projectId]/storyboard-board/casting/route.ts");
const { POST: choose } = await import("../app/api/projects/[projectId]/storyboard-board/directions/choose/route.ts");

const MANIFEST = "# The piece\n\nZero's masculine wisp form holds one cyan core. The Source is never personified.\n\n# Scene one\n\nZero drifts alone in the void.\n";
const DIGEST = { summary: "", characters: [{ name: "Zero", form: "masculine wisp", quote: "Zero's masculine wisp form holds one cyan core." }], places: [], rules: [{ quote: "The Source is never personified." }], look: [], timing: [], music: [] };

async function readPiece(name = "Directions") {
  const created = await store.createProject({ name, castPolicy: "single" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  const sections = B.projectBibleSections(MANIFEST);
  for (const section of sections) {
    const saved = await store.setProjectBibleEntry(created.id, { sectionSha256: section.sha256, title: section.title, digest: section.index === 1 ? DIGEST : B.PROJECT_BIBLE_EMPTY_DIGEST, dropped: [], passId: "p" });
    assert.equal(saved.outcome, "saved");
  }
  return created.id;
}

const STRUCTURES = { directions: [
  { title: "The First Pulse", logline: "Zero wakes alone and learns the void answers.", structure: { name: "Episodic discovery arc", meaning: "One wonder per movement." } },
  { title: "Two Frequencies", logline: "Zero and the void tune to each other.", structure: { name: "Parallel convergence", meaning: "Two lines that meet at the drop." } },
  { title: "Signal Only", logline: "No story, only the most beautiful places of the signal.", structure: { name: "Pure visual montage", meaning: "Images cut on the beat." } },
], thinking: "Three ways to tell one being." };
const optionAnswer = (o = {}) => ({
  cast: [{ name: "Zero", form: "masculine wisp" }, { name: "Bandwidth", form: "human" }, { name: "zero", form: "human" }],
  world: { world: "A black void of particles and filaments.", staging: "One small figure, centred.", light: "The core is the only light.", filmLook: "Additive particle light, deep black.", tags: "void, particles, signal" },
  palette: [{ hex: "#00F0FF", role: "Zero's core" }, { hex: "0d0e14", role: "the void" }, { hex: "#00f0ff", role: "again" }],
  arc: [{ movement: "Stillness", emotion: "a held breath", seconds: 0 }, { movement: "Wonder", emotion: "a loosening", seconds: 90 }],
  frames: [1, 2, 3, 4].map((i) => ({ title: `Frame ${i}`, picture: `Zero in the void, moment ${i}.` })),
  thinking: "It keeps the one being.",
  ...o,
});

test("three structures must be three different ways of telling the piece", () => {
  assert.equal(D.parseDirectionStructures(STRUCTURES).structures.map((s) => s.letter).join(""), "ABC");
  const repeated = { directions: [STRUCTURES.directions[0], { ...STRUCTURES.directions[1], structure: { name: "episodic  DISCOVERY arc", meaning: "" } }, STRUCTURES.directions[2]] };
  assert.equal(D.parseDirectionStructures(repeated), null, "the same structure twice is one option, so the answer is thin");
  assert.equal(D.parseDirectionStructures({ directions: STRUCTURES.directions.slice(0, 2) }), null);
});

test("an option keeps only the Bible's characters in forms the Bible gives, times inside the piece, and four frames", () => {
  const base = { ...D.parseDirectionStructures(STRUCTURES).structures[0], id: "opt" };
  const bounds = { targetSeconds: 60, characters: [{ name: "Zero", forms: ["masculine wisp"] }] };
  const { option, dropped } = D.parseDirectionOption(optionAnswer(), base, bounds);
  assert.deepEqual(option.cast, [{ name: "Zero", form: "masculine wisp" }, { name: "Zero", form: null }]);
  assert.deepEqual(option.palette.map((c) => c.hex), ["#00f0ff", "#0d0e14"], "hex normalised, a repeat folded");
  assert.deepEqual(option.arc.map((b) => b.seconds), [0, null], "a start after the piece ends has no time");
  assert.equal(option.frames.length, 4);
  assert.deepEqual(dropped.filter((d) => !/^frame \d/.test(d.what)).map((d) => d.reason), ["the Bible does not name this character", "the Bible gives this character no such form", "90 seconds is after the piece ends at 60"]);
  const listed = D.parseDirectionOption(optionAnswer({ cast: [{ name: "Zero", form: "human, wisp" }, { name: "Zero", form: "wisp" }, { name: "Zero", form: "masculine wisp form of light" }] }), base, bounds);
  assert.deepEqual(listed.option.cast, [{ name: "Zero", form: null }, { name: "Zero", form: "wisp" }], "one form at a time, and no more than the Bible says; a shorter part of its wording stands");
  assert.equal(D.parseDirectionOption(optionAnswer({ frames: optionAnswer().frames.slice(0, 3) }), base, bounds), null, "four key frames or no option");
  assert.equal(D.parseDirectionOption(optionAnswer({ world: { world: "", filmLook: "" } }), base, bounds), null, "no world, no option");
});

test("each movement carries an intensity and one of the palette's own colours, and each frame a subject; the picture model gets colours by name, never hex", () => {
  const base = { ...D.parseDirectionStructures(STRUCTURES).structures[0], id: "opt" };
  const bounds = { targetSeconds: 200, characters: [{ name: "Zero", forms: ["masculine wisp"] }] };
  const { option, dropped } = D.parseDirectionOption(optionAnswer({
    arc: [
      { movement: "Stillness", emotion: "a held breath", seconds: 0, intensity: 2, colour: "#0D0E14" },
      { movement: "Euphoria", emotion: "a rush", seconds: 80, intensity: 14, colour: "#ff00ff" },
      { movement: "Release", emotion: "a long exhale", seconds: 120 },
    ],
    frames: [1, 2, 3, 4].map((i) => ({ title: `Frame ${i}`, subject: "a translucent figure of cyan filaments", picture: "A small figure of cyan light filaments floats in a black void; far behind it, rings of pale light." })),
  }), base, bounds);
  assert.deepEqual(option.arc.map((b) => [b.intensity, b.hex]), [[2, "#0d0e14"], [10, null], [null, null]], "intensity is held to 0-10; a colour outside the palette is not kept");
  assert.ok(dropped.some((d) => d.reason === "#ff00ff is not in this direction's palette"));
  assert.equal(option.frames[0].subject, "a translucent figure of cyan filaments");
  const blocks = D.directionFrameBlocks({ ...option, palette: [{ hex: "#00f0ff", role: "Zero's core" }, { hex: "#0d0e14", role: "the void" }, { hex: "#8a2be2", role: "Bandwidth's flow: climax" }] }, 0);
  assert.deepEqual(blocks.target, ["a translucent figure of cyan filaments"], "the frame's subject is the target, not its title");
  assert.deepEqual(blocks.style.slice(1), ["cyan", "black", "violet"]);
  assert.doesNotMatch(blocks.style.join(" "), /#|Zero|Bandwidth|climax/, "no hex and no role labels reach the picture model");
  assert.deepEqual(["#000000", "#ffffff", "#00ffff", "#00008b", "#ffb347", "#552266", "#e6f6ff", "#6b7280"].map(D.directionColourName), ["black", "white", "cyan", "deep blue", "orange", "deep magenta", "pale blue", "grey"]);
});

test("a character's name in a frame's words becomes the form the Bible gives it, because the frame model draws a name as lettering; a character with no single form keeps its name and the drop says to word it", () => {
  const base = { ...D.parseDirectionStructures(STRUCTURES).structures[0], id: "opt" };
  const bounds = { targetSeconds: 60, characters: [{ name: "Zero", forms: ["masculine wisp", "human"] }, { name: "Bandwidth", forms: ["human", "current"] }] };
  const frames = [
    { title: "Core", subject: "Zero alone", picture: "Zero\u2019s core pulses. Beside it, Bandwidth waits; zero gravity holds everything, and Zeroes of light fall." },
    { title: "Two", picture: "A thin line forms between Zero's and the current's near-hands." },
    { title: "Void", picture: "A black field, nothing named." },
    { title: "Zero Rises", picture: "Light climbs." },
  ];
  const { option, dropped } = D.parseDirectionOption(optionAnswer({ cast: [{ name: "Zero", form: "masculine wisp" }], frames }), base, bounds);
  assert.equal(option.frames[0].subject, "The masculine wisp alone");
  assert.equal(option.frames[0].picture, "The masculine wisp\u2019s core pulses. Beside it, Bandwidth waits; zero gravity holds everything, and Zeroes of light fall.", "the cast form, capitalised at a sentence's start, the possessive kept; the lowercase word and a longer word are not the name");
  assert.equal(option.frames[1].picture, "A thin line forms between the masculine wisp's and the current's near-hands.");
  assert.equal(option.frames[2].picture, "A black field, nothing named.");
  assert.equal(option.frames[3].title, "Zero Rises", "the title is the artist's label and stays");
  assert.equal(option.frames[3].subject, "The masculine wisp Rises", "with no subject the title is what the model reads, so it is read as the subject");
  assert.deepEqual(dropped.filter((drop) => /^frame/.test(drop.what)), [
    { what: "frame 1's subject: Zero", reason: "a name is drawn as lettering; the frame reads \"the masculine wisp\", the form the Bible gives" },
    { what: "frame 1's picture: Zero", reason: "a name is drawn as lettering; the frame reads \"the masculine wisp\", the form the Bible gives" },
    { what: "frame 1's picture: Bandwidth", reason: "a name is drawn as lettering, and the Bible gives Bandwidth no single form to say instead; word this frame before drawing it" },
    { what: "frame 2's picture: Zero", reason: "a name is drawn as lettering; the frame reads \"the masculine wisp\", the form the Bible gives" },
    { what: "frame 4's subject: Zero", reason: "a name is drawn as lettering; the frame reads \"the masculine wisp\", the form the Bible gives" },
  ]);
  const uncast = D.parseDirectionOption(optionAnswer({ cast: [], frames }), base, { targetSeconds: 60, characters: [{ name: "Zero", forms: ["wisp"] }] });
  assert.equal(uncast.option.frames[0].subject, "The wisp alone", "uncast, the Bible's only form");
});

test("directions are refused until every section of the manifest is read, and written whole from the Bible when it is", async () => {
  const created = await store.createProject({ name: "Unread" });
  await store.updateProject(created.id, { treatment: MANIFEST });
  await assert.rejects(server.writeStoryboardDirections(created.id, {}, { brain: async () => "{}", admitted: () => false }), (e) => e.status === 409 && /0 of 2 sections are read/.test(e.message));

  const projectId = await readPiece();
  const prompts = [];
  const brain = async (messages) => {
    prompts.push(messages);
    return JSON.stringify(/DIRECTION [ABC] of three/.test(messages[0].content) ? optionAnswer() : STRUCTURES);
  };
  const { board, dropped } = await server.writeStoryboardDirections(projectId, { note: "keep it one being" }, { brain, admitted: () => false });
  assert.equal(prompts.length, 4, "one call for the structures, one per option");
  assert.match(prompts[0][1].content, /THE PROJECT BIBLE, briefed: 2 of 2 sections/);
  assert.match(prompts[0][1].content, /Zero \(forms: masculine wisp\)/);
  assert.match(prompts[0][1].content, /"The Source is never personified\." \[§1\]/);
  assert.match(prompts[0][1].content, /THE ARTIST'S NOTE FOR THIS SET: keep it one being/);
  assert.match(prompts[1][1].content, /THE OTHER TWO, to stay distinct from:/);
  const set = board.directions;
  assert.deepEqual(set.options.map((o) => [o.letter, o.structure.name]), [["A", "Episodic discovery arc"], ["B", "Parallel convergence"], ["C", "Pure visual montage"]]);
  assert.equal(set.chosenOptionId, null, "writing chooses nothing");
  assert.equal(set.note, "keep it one being");
  assert.equal(set.bibleSha256, server.directionBibleSha256((await store.getProject(projectId)).bible));
  assert.ok(dropped.some((d) => d.what === "A: cast Bandwidth"));
  assert.equal(board.styleContract ?? null, null, "nothing is locked by writing");
});

test("a thin answer, twice, saves nothing", async () => {
  const projectId = await readPiece("Thin");
  let calls = 0;
  await assert.rejects(server.writeStoryboardDirections(projectId, {}, { brain: async () => { calls += 1; return JSON.stringify({ directions: [] }); }, admitted: () => false }), (e) => e.status === 502);
  assert.equal(calls, 2);
  assert.equal((await store.getProject(projectId)).storyboardBoard?.directions ?? null, null);
});

/*
 * THE WRITING PASS, AS IT RUNS (owner, 2026-09-15: "we cannot leave the user
 * guessing"). The status window reads a checkpoint the pass keeps call by
 * call; the same checkpoint refuses a second pass while one writes.
 */
test("the pass keeps a checkpoint call by call, with the pieces streamed, that the directions route reads", async () => {
  const progress = await import("@/lib/projects/directions-progress");
  const { GET } = await import("../app/api/projects/[projectId]/storyboard-board/directions/route.ts");
  const projectId = await readPiece("Checkpoint");
  const seen = [];
  const brain = async (messages, options) => {
    const option = messages[0].content.match(/DIRECTION ([ABC]) of three/)?.[1] ?? null;
    options.onProgress?.({ pieces: 0, reading: true });
    options.onProgress?.({ pieces: 57, reading: false });
    const now = progress.readDirectionsProgress(projectId);
    seen.push(now.steps.map((step) => `${step.id}:${step.status}${step.status === "writing" ? `@${step.attempt}` : ""}`).join(" "));
    if (option === "B") assert.equal(now.steps.find((step) => step.id === "B").pieces, 57, "the pieces streamed so far reach the checkpoint");
    return JSON.stringify(option ? optionAnswer() : STRUCTURES);
  };
  await server.writeStoryboardDirections(projectId, {}, { brain, admitted: () => false });
  assert.deepEqual(seen, [
    "structures:writing@1 A:waiting B:waiting C:waiting",
    "structures:done A:writing@1 B:waiting C:waiting",
    "structures:done A:done B:writing@1 C:waiting",
    "structures:done A:done B:done C:writing@1",
  ]);
  const body = await (await GET(new Request(`http://sandbox/api/projects/${projectId}/storyboard-board/directions`), { params: Promise.resolve({ projectId }) })).json();
  assert.equal(body.progress.status, "done");
  assert.ok(body.progress.steps.every((step) => step.status === "done" && step.startedAt && step.finishedAt));
});

test("a second pass is refused while one writes, a failed pass says why, and a writer that stopped beating is lost and holds nothing", async () => {
  const progress = await import("@/lib/projects/directions-progress");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const projectId = await readPiece("One pass");
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const slow = async (messages) => {
    calls += 1;
    if (calls === 1) await held;
    return JSON.stringify(/DIRECTION [ABC] of three/.test(messages[0].content) ? optionAnswer() : STRUCTURES);
  };
  const first = server.writeStoryboardDirections(projectId, {}, { brain: slow, admitted: () => false });
  await new Promise((resolve) => setTimeout(resolve, 20));
  let secondCalls = 0;
  await assert.rejects(
    server.writeStoryboardDirections(projectId, {}, { brain: async () => { secondCalls += 1; return "{}"; }, admitted: () => false }),
    (e) => e.status === 409 && /already writing Direction A, B and C/.test(e.message),
  );
  assert.equal(secondCalls, 0, "the refused pass asks the brain nothing");
  release();
  await first;
  assert.equal(calls, 4);

  await assert.rejects(server.writeStoryboardDirections(projectId, {}, { brain: async () => { throw new Error("Cannot reach the local brain."); }, admitted: () => false }), (e) => e.status === 502);
  const failed = progress.readDirectionsProgress(projectId);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /could not write the three structures/);
  assert.equal(failed.steps[0].status, "failed");

  /* A writer whose server went away: its checkpoint says writing, but nothing has beaten for longer than the window. */
  const stale = { ...failed, status: "writing", error: null, updatedAt: new Date(Date.now() - progress.DIRECTIONS_PROGRESS_STALE_MS - 1_000).toISOString() };
  cockpitDb().prepare("UPDATE cockpit_kv SET value = ? WHERE key = ?").run(JSON.stringify(stale), progress.directionsProgressKey(projectId));
  assert.equal(progress.readDirectionsProgress(projectId).status, "lost");
  await server.writeStoryboardDirections(projectId, {}, { brain: slow, admitted: () => false });
  assert.equal(progress.readDirectionsProgress(projectId).status, "done", "a lost pass never holds the project");
});

async function writtenPiece(name) {
  const projectId = await readPiece(name);
  const brain = async (messages) => JSON.stringify(/DIRECTION [ABC] of three/.test(messages[0].content) ? optionAnswer() : STRUCTURES);
  const { board } = await server.writeStoryboardDirections(projectId, {}, { brain, admitted: () => false });
  return { projectId, set: board.directions };
}

const call = (handler, projectId, body) => handler(
  new Request(`http://sandbox/api/projects/${projectId}/storyboard-board`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ projectId }) },
);

test("choosing writes the card and the look together from the option, and refuses a replaced set or a sketching panel", async () => {
  const { projectId, set } = await writtenPiece("Choose");
  const b = set.options[1];
  assert.equal((await call(choose, projectId, { optionId: b.id, expectedCreatedAt: "2020-01-01T00:00:00.000Z" })).status, 409, "a set replaced since it was read");
  const chosen = await call(choose, projectId, { optionId: b.id, expectedCreatedAt: set.createdAt });
  assert.equal(chosen.status, 200, await chosen.clone().text());
  const board = (await store.getProject(projectId)).storyboardBoard;
  assert.equal(board.directions.chosenOptionId, b.id);
  assert.equal(board.styleConfirmedCandidate, "Direction B · Two Frequencies");
  assert.deepEqual([board.styleContract.world, board.styleContract.staging, board.styleContract.light, board.styleContract.filmLook, board.styleContract.tags], [b.world.world, b.world.staging, b.world.light, b.world.filmLook, b.world.tags]);
  assert.equal(board.treatmentCard.logline, b.logline);
  assert.deepEqual(board.treatmentCard.frames, b.frames.map(({ title, picture }) => ({ title, picture })));
  assert.deepEqual(board.treatmentCard.palette, b.palette);
  assert.deepEqual(board.treatmentCard.arc, b.arc);
  assert.equal(D.storyboardDirectionDecided(board), true);
  assert.equal(D.storyboardChosenDirection(board).id, b.id);

  const again = await writtenPiece("Busy");
  const panel = await store.addStoryboardPanel(again.projectId, { beat: "b", sketchPrompt: "a point of light" });
  const sha = PANEL_CONTRACT.storyboardPanelSourceSha256(PANEL_CONTRACT.storyboardPanelSourceSnapshot({ id: again.projectId }, panel, null));
  assert.equal((await store.claimStoryboardPanelRender(again.projectId, panel.id, randomUUID(), sha)).outcome, "claimed");
  const busy = await call(choose, again.projectId, { optionId: again.set.options[0].id, expectedCreatedAt: again.set.createdAt });
  assert.equal(busy.status, 409, "a sketching panel holds the look");
  assert.match((await busy.json()).error, /A panel is sketching/);
  assert.equal((await store.getProject(again.projectId)).storyboardBoard.styleContract ?? null, null, "and nothing was written");
});

test("an option's frames are four direction concepts, created once, and a new set clears the old option's undrawn frames", async () => {
  const { projectId, set } = await writtenPiece("Frames");
  const a = set.options[0];
  const first = await server.directionFrameConcepts(projectId, a.id);
  assert.equal(first.conceptIds.length, 4);
  const again = await server.directionFrameConcepts(projectId, a.id);
  assert.deepEqual(again.conceptIds, first.conceptIds, "created once");
  const concepts = (await store.getProject(projectId)).storyboardBoard.concepts;
  const frame = concepts.find((c) => c.id === first.conceptIds[2]);
  assert.deepEqual([frame.role, frame.directionOptionId, frame.directionFrameIndex], ["direction", a.id, 2]);
  assert.deepEqual([frame.design, frame.target, frame.style[0]], [a.frames[2].picture, [a.frames[2].title], a.world.filmLook]);
  assert.equal(concepts.filter(B => B.role !== "direction").length, 0, "no world is made");

  const brain = async (messages) => JSON.stringify(/DIRECTION [ABC] of three/.test(messages[0].content) ? optionAnswer() : STRUCTURES);
  await server.writeStoryboardDirections(projectId, {}, { brain, admitted: (id) => id === first.conceptIds[0] });
  const kept = (await store.getProject(projectId)).storyboardBoard.concepts.map((c) => c.id);
  assert.deepEqual(kept, [first.conceptIds[0]], "only the frame with a Run admitted stays");
});

test("a direction's frames are drawn with the engine asked for where it runs, the machine's default otherwise, and drawn again on fresh seeds", async () => {
  const { projectId, set } = await writtenPiece("Engines");
  const a = set.options[0];
  await assert.rejects(server.directionFrameConcepts(projectId, a.id, { engine: "flux2-klein" }, { hardwareProfileId: "rtx5090", admitted: () => false }), (e) => e.status === 409 && /runs only on/.test(e.message));
  assert.deepEqual(server.directionFrameEngines("rtx5090"), { engines: ["z-image-turbo"], defaultEngine: "z-image-turbo" });
  assert.deepEqual(server.directionFrameEngines("dgx-spark"), { engines: ["z-image-turbo", "flux2-klein", "flux2-klein-card"], defaultEngine: "flux2-klein-card" });

  const spark = await server.directionFrameConcepts(projectId, a.id, {}, { hardwareProfileId: "dgx-spark", admitted: () => false });
  assert.equal(spark.engine, "flux2-klein-card", "klein base at high quality by default on the Spark");
  const concepts = () => store.getProject(projectId).then((p) => p.storyboardBoard.concepts);
  assert.deepEqual((await concepts()).map((c) => c.engine), ["flux2-klein-card", "flux2-klein-card", "flux2-klein-card", "flux2-klein-card"]);
  const seeds = (await concepts()).map((c) => c.seed);

  const zimage = await server.directionFrameConcepts(projectId, a.id, { engine: "z-image-turbo" }, { hardwareProfileId: "dgx-spark", admitted: () => false });
  assert.deepEqual(zimage.conceptIds, spark.conceptIds, "the same four frames");
  assert.ok((await concepts()).every((c) => !("engine" in c)), "an undrawn frame takes the engine asked for; Z-Image is stored as no engine");
  assert.deepEqual((await concepts()).map((c) => c.seed), seeds, "and keeps its seed");

  const again = await server.directionFrameConcepts(projectId, a.id, { engine: "flux2-klein", redraw: true }, { hardwareProfileId: "dgx-spark", admitted: (id) => id === spark.conceptIds[3] });
  const after = await concepts();
  assert.equal(again.engine, "flux2-klein");
  assert.deepEqual(after.slice(0, 3).map((c) => c.engine), ["flux2-klein", "flux2-klein", "flux2-klein"]);
  assert.ok(after.slice(0, 3).some((c, i) => c.seed !== seeds[i]), "drawn again on fresh seeds");
  assert.equal("engine" in after[3], false, "a frame with a Run in flight is left as it is");
});

test("one frame is drawn again on a fresh seed, or with the artist's own words, which reach the option, the concept and the chosen card together", async () => {
  const { projectId, set } = await writtenPiece("One frame");
  const b = set.options[1];
  const opts = { hardwareProfileId: "dgx-spark", admitted: () => false };
  const first = await server.directionFrameConcepts(projectId, b.id, {}, opts);
  const board = async () => (await store.getProject(projectId)).storyboardBoard;
  const conceptOf = async (id) => (await board()).concepts.find((c) => c.id === id);
  const before = await conceptOf(first.conceptIds[1]);

  const again = await server.redrawDirectionFrame(projectId, b.id, 1, {}, opts);
  assert.equal(again.conceptId, first.conceptIds[1], "the same frame's concept");
  const regenerated = await conceptOf(again.conceptId);
  assert.notEqual(regenerated.seed, before.seed, "a fresh seed");
  assert.deepEqual([regenerated.design, regenerated.target], [before.design, before.target], "the same words");
  assert.equal(regenerated.engine, "flux2-klein-card");

  const chosen = await call(choose, projectId, { optionId: b.id, expectedCreatedAt: set.createdAt });
  assert.equal(chosen.status, 200);
  await server.redrawDirectionFrame(projectId, b.id, 1, { engine: "z-image-turbo", subject: "a lattice tower of light", picture: "A tall lattice tower of violet light stands on black water; a far skyline glows behind it." }, opts);
  const after = await board();
  const option = after.directions.options.find((o) => o.id === b.id);
  assert.deepEqual([option.frames[1].subject, option.frames[1].picture], ["a lattice tower of light", "A tall lattice tower of violet light stands on black water; a far skyline glows behind it."]);
  const edited = after.concepts.find((c) => c.id === first.conceptIds[1]);
  assert.deepEqual([edited.target, edited.design, "engine" in edited], [["a lattice tower of light"], option.frames[1].picture, false], "the concept draws exactly the new words, with Z-Image");
  assert.equal(after.treatmentCard.frames[1].picture, option.frames[1].picture, "the chosen direction's card follows the words");
  assert.equal(after.treatmentCard.frames[0].picture, option.frames[0].picture, "and its other frames stay");

  await assert.rejects(server.redrawDirectionFrame(projectId, b.id, 1, { subject: "only a subject" }, opts), (e) => e.status === 400);
  await assert.rejects(server.redrawDirectionFrame(projectId, b.id, 1, {}, { ...opts, admitted: (id) => id === first.conceptIds[1] }), (e) => e.status === 409 && /being drawn/.test(e.message));
  await assert.rejects(server.redrawDirectionFrame(projectId, b.id, 1, { engine: "flux2-klein" }, { ...opts, hardwareProfileId: "rtx5090" }), (e) => e.status === 409);
  await assert.rejects(server.redrawDirectionFrame(projectId, b.id, 7, {}, opts), (e) => e.status === 404);
});

test("casting and the board writer refuse before a direction is decided, and say so", async () => {
  const created = await store.createProject({ name: "Undecided", castPolicy: "single" });
  await store.createStoryboardBoard(created.id, "Board");
  await store.updateProject(created.id, { treatment: MANIFEST });
  const cast = await call(casting, created.id, {});
  assert.equal(cast.status, 409);
  assert.equal((await cast.json()).error, D.DIRECTION_REQUIRED_MESSAGE);
  const written = await call(generate, created.id, { concept: "A signal." });
  assert.equal(written.status, 409);
  assert.equal((await written.json()).error, D.DIRECTION_REQUIRED_MESSAGE);
});
