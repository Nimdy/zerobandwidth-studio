/**
 * THE GUIDED FACE'S SCRIPT (#118): a fixed machine in the reference product's
 * order, derived from artifacts, one table per stage, the current stage the
 * first not done. Held here so a change to any stage's rule shows up as a
 * change to what the Director says.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { guidedState, guidedSketchRequest, GUIDED_STAGE_ORDER } = await import("@/lib/projects/guided-script");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { artistDirection, artistIdentityInput } = await import("./artist-direction-fixture.mjs");

const REF = (filename) => ({ filename, subfolder: "x", type: "output" });
const panel = (id, art) => ({
  id, order: 0, sceneNumber: 1, beat: "beat", sketchPrompt: "a frame", seed: 1, camera: "static",
  subjectArrows: [], art: art ? { ref: REF(`${id}.png`), width: 1184, height: 880, sourceSha256: "s", runId: "r" } : null,
  artRunId: null, lastRunId: null, renderError: null, createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z",
});
const board = (o = {}) => ({
  version: 1, id: "b", title: "Board", panels: o.panels ?? [], createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z",
  ...(o.style ? { styleContract: { version: 1, world: "", staging: "", light: "", filmLook: "", tags: "Cel Animation, Anime", styleTags: "clean ink linework" }, styleConfirmedCandidate: "Cel Animation" } : {}),
  ...(o.approvedAt ? { approvedAt: "2026-09-02T00:00:00.000Z" } : {}),
});
const uncast = (o = {}) => ({ ...mkProject(o.shots ?? []), castPolicy: "none", ...o });

test("the stages come in the reference product's order, each with one table, lines to say, an ask, a did, an input and picks", () => {
  const state = guidedState(uncast(), []);
  assert.deepEqual(state.stages.map((s) => s.id), [...GUIDED_STAGE_ORDER]);
  assert.deepEqual([...GUIDED_STAGE_ORDER], ["song", "style", "brief", "refs", "shots", "approve", "stills", "motion", "cut"], "song, then style, then the brief as the gate, then references, then the shot list, then the expensive steps");
  assert.equal(state.total, 9);
  for (const stage of state.stages) {
    assert.ok(stage.say.length >= 1 && stage.say.every((line) => line.trim().length > 0), `${stage.id} says something`);
    assert.ok(stage.ask.trim().length > 0, `${stage.id} asks one thing`);
    assert.ok(stage.did.trim().length > 0, `${stage.id} has a done line`);
    assert.equal(typeof stage.table, "string", `${stage.id} shows one table`);
    assert.ok(stage.replyPlaceholder.trim().length > 0, `${stage.id}: the input is always there and says what typing does`);
    assert.ok(["style", "setup", "board", "note"].includes(stage.replyAction), `${stage.id}: a fixed reply action`);
    const ids = stage.options.map((option) => option.id);
    assert.equal(new Set(ids).size, ids.length, `${stage.id}: option ids are unique`);
    for (const option of stage.options) assert.ok(option.label && option.hint, `${stage.id}: ${option.id} has a label and a hint`);
  }
});

test("the current stage is the first not done, walking the whole piece from empty to kept", () => {
  const at = (project) => guidedState(project, []).current;

  assert.equal(at(uncast()), "song", "a new piece starts at the video type (the stage keeps its id)");
  const first = guidedState(uncast(), []).stages[0];
  assert.equal(first.label, "Video type", "VIDEO TYPE, not Song (owner, 2026-09-03)");
  assert.deepEqual(first.options.map((o) => o.id), ["kind:visual"], "a music video may become a visual piece");
  assert.deepEqual(guidedState({ ...uncast(), kind: "visual" }, []).stages[0].options.map((o) => o.id), ["kind:music-video"], "and back");
  assert.match(guidedState({ ...uncast(), kind: "visual" }, []).stages[0].say.join(" "), /visual piece/);
  const timed = uncast({ targetDurationSeconds: 120 });
  assert.equal(at(timed), "style", "a length known: the style comes before the brief");
  const styled = { ...timed, storyboardBoard: board({ style: true }) };
  assert.equal(at(styled), "brief", "a locked style: the brief is the gate");
  const written = { ...styled, brief: "two signals in the dark" };
  assert.equal(at(written), "shots", "nobody appears: references are done, on to the shot list");
  assert.equal(at({ ...written, castPolicy: "single" }), "refs", "a cast piece with nobody ready stops at references");

  const drawnOne = { ...written, storyboardBoard: board({ style: true, panels: [panel("p1", true), panel("p2", false)] }) };
  assert.equal(at(drawnOne), "shots");
  assert.deepEqual(guidedState(drawnOne, []).stages.find((s) => s.id === "shots").of, { done: 1, total: 2 });
  const drawnAll = { ...written, storyboardBoard: board({ style: true, panels: [panel("p1", true), panel("p2", true)] }) };
  assert.equal(at(drawnAll), "approve");

  const shotsOf = (o) => [mkShot({ id: "s1", index: 0, sceneNumber: 1, ...o }), mkShot({ id: "s2", index: 1, sceneNumber: 1, ...o })];
  const built = { ...drawnAll, storyboardBoard: board({ style: true, panels: drawnAll.storyboardBoard.panels, approvedAt: true }), shots: shotsOf({}) };
  assert.equal(at(built), "stills");
  assert.equal(at({ ...built, shots: shotsOf({ keyframe: REF("k.png") }) }), "motion");
  const animated = { ...built, shots: shotsOf({ keyframe: REF("k.png"), clip: REF("c.mp4"), status: "completed" }) };
  assert.equal(at(animated), "cut");
  const cut = { ...animated, finalCut: { ref: REF("cut.mp4"), createdAt: "2026-09-02T00:00:00.000Z", enhanced: false, clipCount: 2 } };
  assert.equal(at(cut), "cut", "a cut that exists is not kept yet");
  const final = guidedState({ ...cut, finalCutApproved: true }, []);
  assert.equal(final.current, null);
  assert.equal(final.complete, true);
  assert.equal(final.done, 9);
});

/*
 * THE CUT MADE IN THE EDITOR IS A CUT (owner's film, 2026-11-19): after "First cut" was saved and exported in the
 * Editor, Brief, Look, References and Board still said "Make the cut. Open Edit", because the step read only the earlier
 * master (`finalCut`). Break-tested on the Spark: with `projectCutState` reading `finalCut` alone, this test fails.
 */
test("the cut step reads the Editor's cut and its export: made, exported, changed since, or not begun", async () => {
  const { projectCutState } = await import("@/lib/projects/project-cut-state");
  const { directorProgram } = await import("@/lib/director/program");
  const { filmNextStep } = await import("@/lib/director/film-next-step");
  const entry = (id) => ({ id, parentId: null, label: "Start", createdAt: "2026-11-19T10:31:00.000Z", sequence: {} });
  const editor = (exports, cursor = "e2") => ({ version: 1, revision: 3, history: [entry("e1"), entry("e2")], cursor, redoIds: [], versions: [], requests: [],
    exports: exports.map((entryId, at) => ({ id: `x${at}`, entryId, sequenceSha256: "a".repeat(64), ref: REF("sequence.mp4"), sha256: "b".repeat(64), byteLength: 1, createdAt: "2026-11-19T10:57:00.000Z", plan: {} })) });
  const shots = [mkShot({ id: "s1", index: 0, sceneNumber: 1, keyframe: REF("k.png"), clip: REF("c.mp4"), status: "completed" })];
  const piece = (fields = {}) => ({ ...uncast({ targetDurationSeconds: 180, brief: "a walk", shots }), kind: "visual", ...fields });
  const cutStage = (project) => guidedState(project, []).stages.find((stage) => stage.id === "cut");
  const read = (project) => [projectCutState(project), cutStage(project).ask];
  assert.deepEqual(read(piece()), ["none", "Make the cut."]);
  assert.deepEqual(read(piece({ editor: editor([]) })), ["editing", "Export the cut."]);
  assert.deepEqual(read(piece({ editor: editor(["e2"]) })), ["exported", "Watch your exported cut. Change anything in Edit, then export again."]);
  assert.deepEqual(read(piece({ editor: editor(["e1"]) })), ["changed", "Export the cut again."], "an export of an earlier edit is not this cut's");
  assert.deepEqual(read(piece({ finalCut: { ref: REF("cut.mp4"), createdAt: "2026-09-02T00:00:00.000Z", enhanced: false, clipCount: 1 } })), ["master", "Keep the cut."], "the earlier master reads as before");
  assert.equal(cutStage(piece({ editor: editor(["e2"]) })).done, false, "an export is provisional: nothing is kept on the artist's behalf");
  /* The Film card's last step speaks from the same step, on every tab. */
  const film = piece({ editor: editor(["e2"]) });
  const cut = directorProgram(film, [], { planningStages: [] }).steps.find((step) => step.id === "cut");
  assert.equal(cut.ask, "Watch your exported cut. Change anything in Edit, then export again.");
  assert.deepEqual(cut.say, ["Your cut is exported, and the export plays this exact edit. Watch it; change anything in Edit and export again."]);
  const card = filmNextStep({ stages: [], question: null, tab: "brief", later: { id: cut.id, label: cut.label, ask: cut.ask, stage: cut.stage } });
  assert.deepEqual([card.title, card.body, card.primary.label], ["Edit and export", "Watch your exported cut. Change anything in Edit, then export again.", "Open Edit"]);
});

const CARD = {
  version: 1,
  logline: "A hidden signal learns it can be seen and stays whole in the light.",
  frames: [
    { title: "Flicker in dark", picture: "A single pale point of light pulses in a vast darkness, dust forming and losing a hand, a face that dissolves mid-form, lit only by itself." },
    { title: "The archive", picture: "Glass sheets of memory hang in a black hall, each lit from within, a small figure of light standing among them, one hand raised toward the nearest." },
    { title: "Held", picture: "The figure stands fully lit at the centre of the hall, every sheet turned to face it, the light steady and warm on skin made of signal." },
    { title: "Whole", picture: "The hall is bright and empty of walls, the figure walking out into open light, the sheets of memory trailing behind like a long coat." },
  ],
  arc: [
    { movement: "The hidden signal", emotion: "a held breath", seconds: 0 },
    { movement: "Held in the light", emotion: "a loosening in the chest", seconds: 96 },
    { movement: "Nothing had to disappear", emotion: "a long exhale", seconds: 168 },
  ],
  palette: [{ hex: "#05060a", role: "the void the piece opens in" }, { hex: "#e9d8a6", role: "the light that arrives" }, { hex: "#5aa9e6", role: "memory, seen through glass" }],
  thinking: "Read as one figure and one hall.",
  sourceSha256: "0".repeat(64),
  createdAt: "2026-09-02T00:00:00.000Z",
};

test("the picks follow the stage: style cards from the library, who is in it at the brief, sizes for an empty shot list", () => {
  const byId = (project) => Object.fromEntries(guidedState(project, []).stages.map((s) => [s.id, s]));
  const fresh = byId(uncast());
  assert.deepEqual(fresh.style.options.map((o) => o.id), [], "no words yet: nothing to read and no direction to write (#167)");
  assert.equal(fresh.style.replyAction, "style", "words at the direction stage are a note for the directions");
  assert.equal(fresh.style.cost, "none", "reading and writing directions is free");
  assert.equal(fresh.brief.replyAction, "setup");
  assert.deepEqual(fresh.brief.options.map((o) => o.id), ["cast:single"], "nobody appears already: the only cast pick is to change that");
  const cast = byId({ ...mkProject([]), castPolicy: "single" });
  assert.deepEqual(cast.brief.options.map((o) => o.id), ["cast:none", "cast:single", "cast:ensemble"]);
  assert.deepEqual(cast.refs.options.map((o) => o.id), ["cast:none"]);
  const written = uncast({ brief: "two signals", targetDurationSeconds: 60 });
  assert.deepEqual(byId(written).brief.options.map((o) => o.id), ["setup:propose", "cast:single"]);
  const emptyBoard = { ...written, storyboardBoard: board({ style: true }) };
  assert.deepEqual(byId(emptyBoard).refs.options.map((o) => o.id), ["casting:propose", "cast:single"], "a locked look and words: the Director offers to propose the people and places first (#130)");
  assert.match(byId(emptyBoard).refs.options[0].hint, /places only/, "a nobody piece is told it gets places only");
  assert.deepEqual(byId(written).refs.options.map((o) => o.id), ["cast:single"], "no look locked: no casting chip");
  const casted = { ...emptyBoard, storyboardBoard: { ...emptyBoard.storyboardBoard, casting: [{ id: "c1", kind: "place", name: "The hall", role: "r", description: "d", picture: "p", status: "proposed", proofConceptId: null, officialId: null, createdAt: "", updatedAt: "" }] } };
  assert.equal(byId(casted).refs.options[0].label, "Propose the people and places again");
  assert.match(byId(casted).refs.say.join(" "), /no people and 1 place, designed inside the look you chose/, "the stage counts the cards");
  assert.deepEqual(byId(emptyBoard).shots.options.map((o) => o.id), ["card:write", "board:3x3", "board:3x4", "board:4x5"],
    "a brief and no card: the Director reads it back as a card before the sizes (2026-09-02)");
  assert.match(byId(emptyBoard).shots.ask, /card/, "the ask says the card comes first");
  assert.equal(byId(emptyBoard).shots.replyAction, "board");
  const carded = { ...emptyBoard, storyboardBoard: { ...emptyBoard.storyboardBoard, treatmentCard: CARD } };
  assert.deepEqual(byId(carded).shots.options.map((o) => o.id), ["card:write", "board:3x3", "board:3x4", "board:4x5"], "a card on the table can be read again");
  assert.equal(byId(carded).shots.options[0].label, "Read it again");
  assert.match(byId(carded).shots.say.join(" "), /The card is on the table\. A hidden signal/, "the stage speaks the logline");
  assert.equal(byId(carded).shots.ask, "Write the shot list.");
  const wordless = { ...emptyBoard, brief: "", treatment: undefined };
  assert.deepEqual(byId(wordless).shots.options.map((o) => o.id), ["board:3x3", "board:3x4", "board:4x5"], "nothing to read: no card chip");
  const drawn = { ...written, storyboardBoard: board({ style: true, panels: [panel("p1", false), panel("p2", true)] }) };
  assert.deepEqual(byId(drawn).shots.options.map((o) => o.id), ["sketch:all", "dp:read"], "a written shot list is drawn, never re-written from a chip; the DP may read it");
  assert.equal(byId(drawn).shots.options[0].label, "Draw the rest (1)");
  assert.equal(byId(drawn).shots.replyAction, "sketch", "words at a written shot list can ask for the drawing");
  const allDrawn = { ...written, storyboardBoard: board({ style: true, panels: [panel("p1", true)] }) };
  assert.deepEqual(byId(allDrawn).shots.options.map((o) => o.id), ["dp:read"], "all drawn: only the DP may still read the shots (2026-09-02)");
  assert.equal(byId(allDrawn).shots.replyAction, "note");
  for (const id of ["song", "refs", "approve", "stills", "motion", "cut"]) {
    assert.equal(byId(drawn)[id].replyAction, "note", `${id}: the work is on the table`);
  }
});

test("the Director speaks in craft words and never names a model to the artist", () => {
  const fixtures = [
    uncast(),
    { ...mkProject([]), castPolicy: "single" },
    uncast({ brief: "x", targetDurationSeconds: 60, storyboardBoard: board({ style: true, panels: [panel("p", false)] }) }),
    uncast({ brief: "x", targetDurationSeconds: 60, shots: [{ ...mkShot({ id: "s", index: 0 }), stillDirection: artistDirection() }] }),
  ];
  for (const project of fixtures) {
    for (const stage of guidedState(project, []).stages) {
      for (const line of [...stage.say, stage.ask, stage.did, stage.replyPlaceholder, ...stage.options.flatMap((o) => [o.label, o.hint])]) {
        assert.doesNotMatch(line, /\b(qwen|ltx|z-image|comfy|model|llm|prompt)\b/i, `${stage.id}: "${line}"`);
        assert.doesNotMatch(line, /restart the render server/i, `${stage.id}: the guardian drops and loads; a restart is not a stage`);
      }
    }
  }
});

test("the words that ask for the drawing: a verb of drawing, not negated", () => {
  for (const words of ["sketch them", "draw the 12 panels", "yeah draw them now", "Sketch the rest please", "render the panels", "can you draw it?"]) {
    assert.equal(guidedSketchRequest(words), true, words);
  }
  for (const words of ["the drawing looks wrong", "don't draw yet", "do not sketch the second one", "not yet, sketch later", "stop drawing", "the second beat is weak", "I drew one already", ""]) {
    assert.equal(guidedSketchRequest(words), false, words);
  }
});

test("a sketch drawn before the look changed is stale, and stale is not drawn: the count, the ask and the chip say so", () => {
  const project = uncast({ brief: "two signals", targetDurationSeconds: 60, storyboardBoard: board({ style: true, panels: [panel("p1", true), panel("p2", true)] }) });
  const fresh = guidedState(project, []).stages.find((s) => s.id === "shots");
  assert.equal(fresh.done, true, "two drawn of two, nothing stale: done");
  const staled = guidedState(project, [], { staleSketchPanelIds: ["p1"] }).stages.find((s) => s.id === "shots");
  assert.equal(staled.done, false);
  assert.deepEqual(staled.of, { done: 1, total: 2 });
  assert.match(staled.say.join(" "), /1 was drawn before the look changed, so it is redrawn/);
  assert.match(staled.say.join(" "), /in Cel Animation/, "the Director names the look the panels are drawn in");
  assert.deepEqual(staled.options.map((o) => o.id), ["sketch:all", "dp:read"]);
  assert.equal(staled.options[0].label, "Draw the rest (1)");
  assert.equal(staled.replyAction, "sketch");
  assert.equal(guidedState(project, [], { staleSketchPanelIds: ["nope"] }).stages.find((s) => s.id === "shots").done, true, "an id that is not a panel stales nothing");
});

test("a derived landing is never drawn, so the shot list is done when every other panel is (§8bw)", () => {
  const landing = { ...panel("p2", false), plan: { slot: 1, landing: { change: "A white light now burns inside the clay.", keeps: ["the wheel"] } } };
  const project = uncast({ brief: "two signals", targetDurationSeconds: 60, storyboardBoard: board({ style: true, panels: [panel("p1", true), landing] }) });
  const shots = guidedState(project, []).stages.find((s) => s.id === "shots");
  assert.equal(shots.done, true, "the opening is drawn; its landing is an edit of its still, drawn at render");
  assert.deepEqual(shots.of, { done: 1, total: 1 });
});

test("the stills stage describes a handmade reviewed direction without promising an inferred sketch", () => {
  const written = uncast({ brief: "x", targetDurationSeconds: 60, shots: [{ ...mkShot({ id: "s", index: 0 }), stillDirection: artistDirection() }] });
  const stills = guidedState(written, []).stages.find((s) => s.id === "stills");
  assert.doesNotMatch(stills.say.join(" "), /sketch|second picture/i);
  assert.match(stills.say.join(" "), /1 still uses the artist's reviewed instruction and explicitly chosen references/);
  assert.doesNotMatch(stills.say.join(" "), /restart the render server/i);
});

function castStillProject() {
  const sourceArtifact = {
    ref: REF("identity.png"), artifactId: `sha256:${"d".repeat(64)}`,
    artifactSha256: "d".repeat(64), byteLength: 4321,
    provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" },
    selectedAt: "2026-09-04T00:00:00.000Z",
  };
  return {
    ...mkProject([{ ...mkShot({ id: "s1", index: 0, castMemberIds: ["c1"] }), storyboardPanelId: "p1" }]),
    castPolicy: "single",
    castDescriptors: { c1: { name: "Zero", description: "a wisp", image: sourceArtifact.ref, sourceArtifact, turnarounds: [] } },
    storyboardBoard: board({ style: true, panels: [panel("p1", true)] }),
  };
}

test("drawing and cast alone require explicit direction review before a new still", () => {
  const project = castStillProject();
  const lines = guidedState(project, []).stages.find(s => s.id === "stills").say.join(" ");
  assert.match(lines, /1 shot needs direction review in Still/);
  assert.doesNotMatch(lines, /made FROM|still uses|second picture/);
  const art = project.storyboardBoard.panels[0].art;
  const identity = project.castDescriptors.c1.sourceArtifact;
  project.shots[0].stillDirection = artistDirection([
    { role: "composition", origin: { kind: "drawing", panelId: "p1", runId: art.runId }, ref: art.ref, sha256: "a".repeat(64), byteLength: 10 },
    { ...artistIdentityInput, ref: identity.ref, sha256: identity.artifactSha256, byteLength: identity.byteLength },
  ]);
  const accepted = guidedState(project, []).stages.find(s => s.id === "stills").say.join(" ");
  assert.match(accepted, /1 still uses the artist's reviewed instruction and explicitly chosen references/);
  assert.doesNotMatch(accepted, /direction review in Still|made FROM its sketch/);
});

test("a cast shot without a drawing uses only its explicitly accepted identity direction", () => {
  const project = castStillProject();
  project.shots[0].storyboardPanelId = null;
  project.shots[0].stillDirection = artistDirection([artistIdentityInput]);
  const lines = guidedState(project, []).stages.find(s => s.id === "stills").say.join(" ");
  assert.match(lines, /1 still uses the artist's reviewed instruction and explicitly chosen references/);
  assert.doesNotMatch(lines, /sketch|second picture/i);
});

test("a mixed project separates accepted directions from review blockers and excludes existing stills", () => {
  const project = castStillProject();
  project.shots[0].stillDirection = artistDirection([artistIdentityInput]);
  project.shots.push(
    { ...mkShot({ id: "s2", index: 1, castMemberIds: [] }), stillDirection: artistDirection() },
    mkShot({ id: "s3", index: 2, castMemberIds: [] }),
    mkShot({ id: "s4", index: 3, castMemberIds: [], keyframe: REF("kept.png") }),
  );
  const lines = guidedState(project, []).stages.find(s => s.id === "stills").say.join(" ");
  assert.match(lines, /3 shots need one/);
  assert.match(lines, /2 stills use the artist's reviewed instruction and explicitly chosen references/);
  assert.match(lines, /1 shot needs direction review in Still/);
  assert.doesNotMatch(lines, /4 shots|3 stills use|2 shots need direction review/);
});

test("a shot without an accepted direction is sent to Still review instead of promised a picture", () => {
  const project = uncast({ shots: [mkShot({ cameraMove: "push-in" })] });
  const lines = guidedState(project, []).stages.find(s => s.id === "stills").say.join(" ");
  assert.match(lines, /1 shot needs direction review in Still/);
  assert.doesNotMatch(lines, /made FROM|still uses|attention in Workshop/);
});

test("the production chips: refresh when a built shot no longer follows its panel, generate all stills while any lack one, animate all while any has a still and no clip", () => {
  const p1 = panel("p1", true);
  const built = (o) => ({ ...mkShot({ id: o.id, index: o.index }), stillDirection: artistDirection(), storyboardPanelId: o.panelId ?? null, prompt: o.prompt ?? "x", keyframe: o.keyframe ?? null, clip: o.clip ?? null });
  const base = uncast({
    brief: "two signals", targetDurationSeconds: 60,
    storyboardBoard: { ...board({ style: true, panels: [p1] }), approvedAt: "2026-09-02T00:00:00.000Z" },
  });
  const byId = (project) => Object.fromEntries(guidedState(project, []).stages.map((s) => [s.id, s]));

  const stale = byId({ ...base, shots: [built({ id: "s1", index: 1, panelId: "p1", prompt: "the old look's words" })] });
  assert.deepEqual(stale.stills.options.map((o) => o.id), ["shots:refresh", "stills:all"], "the refresh is offered FIRST, before the stills are spent on old words");
  assert.match(stale.stills.say.join(" "), /built before the look or a camera changed/);
  assert.equal(stale.stills.options[0].label, "Refresh 1 shot from the board");
  assert.equal(stale.stills.options[1].label, "Generate all stills (1)");

  const handMade = byId({ ...base, shots: [built({ id: "s1", index: 1, panelId: null, prompt: "hand-made" })] });
  assert.deepEqual(handMade.stills.options.map((o) => o.id), ["stills:all"], "a shot from no panel is never stale");

  const keyed = byId({ ...base, shots: [built({ id: "s1", index: 1, panelId: null, keyframe: REF("k.png") })] });
  assert.deepEqual(keyed.stills.options, [], "every shot has its still");
  assert.deepEqual(keyed.motion.options.map((o) => o.id), ["motion:all"]);
  assert.equal(keyed.motion.options[0].label, "Animate all (1)");

  const moving = byId({ ...base, shots: [built({ id: "s1", index: 1, panelId: null, keyframe: REF("k.png"), clip: REF("c.mp4") })] });
  assert.deepEqual(moving.motion.options, [], "every shot moves");
});

test("a look locked by hand still counts as decided, and the Director says so; a chosen direction is named with its logline (#167)", () => {
  const styled = { ...uncast(), storyboardBoard: { ...board({ style: true }), styleContract: { version: 3, world: "A vast digital darkness of broken signals. More words follow.", staging: "s", light: "", filmLook: "f", tags: "t", styleTags: "" } } };
  const byHand = guidedState(styled, []).stages.find((s) => s.id === "style");
  assert.equal(byHand.done, true);
  assert.match(byHand.say[0], /: A vast digital darkness of broken signals\.$/, "the world's first sentence, quoted");
  assert.match(byHand.say[1], /locked by hand/);
  assert.equal(byHand.ask, "Change the direction?");
  const option = { id: "opt-B", letter: "B", title: "Parallel Signals", logline: "Two signals drift apart and find one frequency.", structure: { name: "Parallel convergence", meaning: "" }, cast: [], world: { world: "w", staging: "", light: "", filmLook: "f", tags: "" }, palette: [], arc: [], frames: [], thinking: "" };
  const chosen = { ...styled, storyboardBoard: { ...styled.storyboardBoard, directions: { version: 1, options: [option], note: "", bibleSha256: "b", createdAt: "t", chosenOptionId: "opt-B", chosenAt: "t" } } };
  const decided = guidedState(chosen, []).stages.find((s) => s.id === "style");
  assert.match(decided.say[0], /^Direction B is chosen, Parallel Signals: Two signals drift apart and find one frequency\.$/);
  assert.equal(decided.did, "Direction B: Parallel Signals.");
});

test("the Director reads the whole manifest, then writes three directions, then offers to draw and choose each (#166, #167)", async () => {
  const { projectBibleSections, PROJECT_BIBLE_EMPTY_DIGEST } = await import("@/lib/projects/project-bible");
  const byId = (project) => Object.fromEntries(guidedState(project, []).stages.map((s) => [s.id, s]));
  const treatment = "# One\n\nA hidden signal.\n\n# Two\n\nIt learns it can be seen.\n";
  const pasted = { ...uncast({ brief: "two signals", treatment, targetDurationSeconds: 60 }), storyboardBoard: board({}) };
  assert.deepEqual(byId(pasted).style.options.map((o) => o.id), ["bible:read"], "nothing is designed from a manifest the Director has not read");
  assert.deepEqual(byId(pasted).style.of, { done: 0, total: 2 });
  assert.match(byId(pasted).style.say.join(" "), /read 0 of 2 sections/);
  const bible = { version: 1, entries: projectBibleSections(treatment).map((section) => ({ sectionSha256: section.sha256, title: section.title, digest: PROJECT_BIBLE_EMPTY_DIGEST, dropped: [], passId: "p", readAt: "t" })) };
  const read = { ...pasted, bible };
  assert.deepEqual(byId(read).style.options.map((o) => o.id), ["directions:write"]);
  assert.equal(byId(read).style.ask, "Write the three directions.");
  const frames = [0, 1, 2, 3].map((i) => ({ title: `F${i}`, picture: "p", conceptId: null }));
  const option = (letter) => ({ id: `opt-${letter}`, letter, title: `T${letter}`, logline: `L${letter}.`, structure: { name: `S${letter}`, meaning: "" }, cast: [], world: { world: "w", staging: "", light: "", filmLook: "f", tags: "" }, palette: [], arc: [], frames, thinking: "" });
  const set = { version: 1, options: ["A", "B", "C"].map(option), note: "", bibleSha256: "b", createdAt: "t", chosenOptionId: null, chosenAt: null };
  const offered = { ...read, storyboardBoard: { ...board({}), directions: set } };
  assert.deepEqual(byId(offered).style.options.map((o) => o.id), ["directions:write", "directions:draw:opt-A", "directions:choose:opt-A", "directions:draw:opt-B", "directions:choose:opt-B", "directions:draw:opt-C", "directions:choose:opt-C"]);
  assert.equal(byId(offered).style.ask, "Choose A, B or C.");
  assert.match(byId(offered).style.say.join(" "), /0 key frames are drawn of 12/);
  assert.equal(byId(offered).refs.options.some((o) => o.id === "casting:propose"), false, "no casting before a direction");
});

test("the reviser's chip is offered only where it has work: a monochrome board with a hue in a panel's words (2026-09-04, #128 step 4)", () => {
  const byId = (project) => Object.fromEntries(guidedState(project, []).stages.map((s) => [s.id, s]));
  const written = uncast({ brief: "two signals", targetDurationSeconds: 60 });
  const hued = { ...panel("p1", true), sketchPrompt: "a cyan point of light over gold rings" };
  const clean = { ...panel("p2", true), sketchPrompt: "a point of light over bright rings" };
  const monochrome = { ...written, storyboardBoard: { ...board({ style: true, panels: [hued, clean] }), sketchMedium: "storyboard-pencil" } };
  assert.deepEqual(byId(monochrome).shots.options.map((o) => o.id), ["dp:read", "hues:revise"], "a hue on a monochrome board: the reviser is offered after the DP");
  assert.equal(byId(monochrome).shots.options[1].label, "Take the colour out of one panel's words");
  const partly = { ...written, storyboardBoard: { ...board({ style: true, panels: [hued, { ...hued, id: "p3", art: null }] }), sketchMedium: "storyboard-pencil" } };
  assert.deepEqual(byId(partly).shots.options.map((o) => o.id), ["sketch:all", "dp:read", "hues:revise"]);
  assert.equal(byId(partly).shots.options[2].label, "Take the colour out of 2 panels' words");
  const colour = { ...monochrome, storyboardBoard: { ...monochrome.storyboardBoard, sketchMedium: "luminous-line" } };
  assert.deepEqual(byId(colour).shots.options.map((o) => o.id), ["dp:read"], "on a colour board the hue renders: no chip");
  const cleanBoard = { ...written, storyboardBoard: { ...board({ style: true, panels: [clean] }), sketchMedium: "storyboard-pencil" } };
  assert.deepEqual(byId(cleanBoard).shots.options.map((o) => o.id), ["dp:read"], "nothing to take out: no chip");
});

test("the Director says a character's turnaround is not made and offers to make it, the moment the character is ready (2026-09-04)", () => {
  const byId = (project, characters) => Object.fromEntries(guidedState(project, characters).stages.map((s) => [s.id, s]));
  const headshot = { filename: "proof-headshot-1.png", subfolder: "character-library/c1", type: "output" };
  const ready = {
    id: "c1", name: "Zero", description: "a wisp", image: headshot, views: { headshot },
    sourceArtifact: { ref: headshot, artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64), byteLength: 1, provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-04T00:00:00.000Z" },
  };
  const cast = { ...mkProject([]), castPolicy: "single" };
  const refs = byId(cast, [ready]).refs;
  assert.ok(refs.options.some((o) => o.id === "turnaround:make:c1"), "the chip is offered for a ready character with no turnaround");
  /*
   * NARROWED TO THE FULL BODY 2026-09-21 (MEASURED_REFERENCE 8ba). This used to
   * assert "(Front Full-Body, Side, Back)". One instruction, one seed, one
   * package, the only variable being which picture was bound: the frontal
   * reference obeyed "waist up" at 142px of face, the SIDE reference ignored the
   * framing and came back full-body at 76px with the wardrobe degraded, and the
   * identity scores TIED. So the Director stops asking for views that make the
   * still worse. The lane itself is untouched and still reachable in the studio.
   */
  assert.equal(refs.options.find((o) => o.id === "turnaround:make:c1").label, "Make Zero's turnaround (Front Full-Body)");
  assert.match(refs.say.join(" "), /Zero has no Full Body yet/, "the Director names the one view that still earns its place");
  assert.match(refs.say.join(" "), /wardrobe authority/, "and why that one is worth making");
  const sideBackTalk = refs.say.join(" ") + refs.options.map((o) => `${o.label} ${o.hint ?? ""}`).join(" ");
  assert.doesNotMatch(sideBackTalk, /Make Zero's turnaround \([^)]*Side/, "Side is never offered as a thing to make");
  assert.doesNotMatch(sideBackTalk, /Make Zero's turnaround \([^)]*Back/, "nor Back");
  const partly = { ...ready, views: { headshot, body: { filename: "body.png", subfolder: "character-library/c1", type: "output" } } };
  assert.ok(!byId(cast, [partly]).refs.options.some((o) => o.id.startsWith("turnaround:")),
    "once the Full Body exists there is nothing left to chase: a missing Side and Back are no longer a gap");
  const whole = { ...ready, views: { headshot, body: { filename: "b.png", subfolder: "x", type: "output" }, side: { filename: "s.png", subfolder: "x", type: "output" }, back: { filename: "k.png", subfolder: "x", type: "output" } } };
  assert.ok(!byId(cast, [whole]).refs.options.some((o) => o.id.startsWith("turnaround:")), "a whole turnaround: no chip, no note");
  assert.doesNotMatch(byId(cast, [whole]).refs.say.join(" "), /turnaround is not made/);
  const notReady = { ...ready, sourceArtifact: null };
  assert.ok(!byId(cast, [notReady]).refs.options.some((o) => o.id.startsWith("turnaround:")), "a character without a confirmed source is not offered a turnaround yet");
});

test("on the DGX Spark a headshot-only character is told to upload its Front Full-Body, never offered a turnaround klein cannot draw (2026-09-28)", async () => {
  /*
   * The Spark's Full Body is a klein turn of a full-body picture; from a
   * headshot klein invents the body (§8e, §8cg), so the turnaround server
   * answers a headshot-only character's press with "waiting: upload…". The
   * chip promised a klein edit it could not make. The Director now says what
   * to upload instead, on the Spark only; the 5090's Qwen Full Body is drawn
   * from the headshot and keeps its chip. A casting pick (sourced from its
   * full-body front) is a klein turn's picture and keeps its chip there too.
   */
  const { directorProgram } = await import("@/lib/director/program");
  const spark = { managedReferenceEngine: "flux2-klein-base" };
  const rtx = { managedReferenceEngine: "qwen-image-edit" };
  const byId = (project, characters, view) => Object.fromEntries(guidedState(project, characters, view).stages.map((s) => [s.id, s]));
  const headshot = { filename: "upload-headshot-1.png", subfolder: "character-library/c1", type: "output" };
  const sha = "d".repeat(64);
  const headshotOnly = {
    id: "c1", name: "Bandwidth", description: "", image: headshot, views: { headshot },
    sourceArtifact: { ref: headshot, artifactId: `sha256:${sha}`, artifactSha256: sha, byteLength: 1, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-04T00:00:00.000Z" },
  };
  const cast = { ...mkProject([]), castPolicy: "single" };

  const onSpark = byId(cast, [headshotOnly], spark).refs;
  assert.ok(!onSpark.options.some((o) => o.id.startsWith("turnaround:")), "no chip that can only end in 'waiting: upload'");
  assert.match(onSpark.say.join(" "), /Bandwidth has no Full Body yet\. On this machine FLUX\.2 klein draws one only from a full-body picture, never from the headshot, so upload Bandwidth's Front Full-Body picture in the studio\./);
  assert.doesNotMatch(directorProgram(cast, [headshotOnly], spark).steps.find((step) => step.id === "refs").say.join(" "), /still needs? Full Body/,
    "the Director's step does not count a turnaround it will not offer");

  const on5090 = byId(cast, [headshotOnly], rtx).refs;
  assert.equal(on5090.options.find((o) => o.id === "turnaround:make:c1")?.label, "Make Bandwidth's turnaround (Front Full-Body)", "the 5090 keeps its chip");
  assert.deepEqual(byId(cast, [headshotOnly]).refs.options, on5090.options, "a caller with no view reads the 5090's");

  const front = { filename: "casting-pick-front.png", subfolder: "character-library/c2", type: "output" };
  const pick = {
    id: "c2", name: "Zero", description: "", image: front, views: { front },
    sourceArtifact: { ref: front, artifactId: `sha256:${sha}`, artifactSha256: sha, byteLength: 1, provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-04T00:00:00.000Z" },
  };
  assert.equal(byId(cast, [pick], spark).refs.options.find((o) => o.id === "turnaround:make:c2")?.label, "Make Zero's turnaround (Front Full-Body, Headshot)",
    "a full-body casting pick is a picture klein turns: the chip stays on the Spark");
});

test("the negation retake is offered only where it has work, on ANY board, and counts the look (§8bb, 2026-09-21)", () => {
  /*
   * Unlike the hue chip this is not a medium question: a negation costs a
   * picture on every board, because at cfg 1 there is no negative channel and
   * the template's negative node is dead by render, so "no shadow" draws a
   * shadow. Measured on one real brief, all SIX bound prompts said what was not
   * there, and putting the rule into all seven brain prompts only took 18
   * advisory hits to 12.
   */
  const byId = (project) => Object.fromEntries(guidedState(project, []).stages.map((s) => [s.id, s]));
  const written = uncast({ brief: "two signals", targetDurationSeconds: 60 });
  const clean = { ...panel("p1", true), sketchPrompt: "a point of light over bright rings", motion: "the light swells" };

  const none = { ...written, storyboardBoard: board({ style: true, panels: [clean] }) };
  assert.equal(byId(none).shots.options.some((o) => o.id === "negations:revise"), false, "a clean board never sees the chip");

  /* A negation in the PICTURE WORDS. */
  const negPicture = { ...panel("p2", true), sketchPrompt: "a point of light, no shadow beneath it", motion: "the light swells" };
  const one = { ...written, storyboardBoard: board({ style: true, panels: [clean, negPicture] }) };
  assert.equal(byId(one).shots.options.some((o) => o.id === "negations:revise"), true);
  assert.equal(byId(one).shots.options.find((o) => o.id === "negations:revise").label, "Say what IS there in one field");

  /* MOTION counts too: it goes to the lane actually running at cfg 1. */
  const negMotion = { ...panel("p3", true), sketchPrompt: "a point of light over rings", motion: "No movement at all." };
  const two = { ...written, storyboardBoard: board({ style: true, panels: [negPicture, negMotion] }) };
  assert.equal(byId(two).shots.options.find((o) => o.id === "negations:revise").label, "Say what IS there in 2 fields");

  /* THE AMPLIFIER: one negation in the look reaches every shot, so it is counted. */
  const boardWithLook = board({ style: true, panels: [clean] });
  const looky = {
    ...written,
    storyboardBoard: { ...boardWithLook, styleContract: { ...boardWithLook.styleContract, staging: "he stands with no shadow" } },
  };
  const lookOnly = byId(looky).shots.options.find((o) => o.id === "negations:revise");
  assert.ok(lookOnly, "a negation in the look alone still has work to do");
  assert.equal(lookOnly.label, "Say what IS there in the look");

  const both = {
    ...written,
    storyboardBoard: { ...boardWithLook, panels: [negPicture], styleContract: { ...boardWithLook.styleContract, staging: "he stands with no shadow" } },
  };
  assert.equal(byId(both).shots.options.find((o) => o.id === "negations:revise").label, "Say what IS there in one field and the look");
});
