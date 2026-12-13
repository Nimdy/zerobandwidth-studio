/**
 * THE DIRECTOR'S PROGRAM (#152): the guided script's state in the workspace's
 * order, each step placed on the stage where its work is done, and the one
 * rule for following the Director from stage to stage.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { directorProgram, directorFollowTarget, DIRECTOR_STEP_ORDER } = await import("@/lib/director/program");
const { guidedState, GUIDED_STAGE_ORDER } = await import("@/lib/projects/guided-script");
const { ARTIST_STAGES } = await import("@/lib/projects/artist-workspace-stage");
const { mkProject, mkShot } = await import("./helpers.mjs");

const REF = (filename) => ({ filename, subfolder: "x", type: "output" });
const panel = (id) => ({
  id, order: 0, sceneNumber: 1, beat: "beat", sketchPrompt: "a frame", seed: 1, camera: "static", subjectArrows: [],
  art: { ref: REF(`${id}.png`), width: 1184, height: 880, sourceSha256: "s", runId: "r" },
  artRunId: null, lastRunId: null, renderError: null, createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z",
});
const board = (o = {}) => ({
  version: 1, id: "b", title: "Board", panels: o.panels ?? [], createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z",
  ...(o.style ? { styleContract: { version: 1, world: "a paper city", staging: "", light: "", filmLook: "", tags: "Paper cut", styleTags: "" }, styleConfirmedCandidate: "Paper cut" } : {}),
  ...(o.approvedAt ? { approvedAt: "2026-09-02T00:00:00.000Z" } : {}),
});
const piece = (o = {}) => ({ ...mkProject(o.shots ?? []), castPolicy: "none", targetDurationSeconds: 120, ...o });
const stages = ARTIST_STAGES.map(label => label.toLowerCase());

test("every guided step appears once, on a real workspace stage, in the workspace's stage order", () => {
  assert.deepEqual([...DIRECTOR_STEP_ORDER.map(step => step.id)].sort(), [...GUIDED_STAGE_ORDER].sort());
  const positions = DIRECTOR_STEP_ORDER.map(step => stages.indexOf(step.stage));
  assert.ok(positions.every(position => position >= 0), "each step names a stage the artist can open");
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "the walk never jumps back to an earlier tab");
});

test("done and counts are the guided script's, not a second policy", () => {
  const project = piece({ brief: "a paper city", storyboardBoard: board({ style: true, panels: [panel("p1")] }) });
  const guided = guidedState(project, []);
  for (const step of directorProgram(project, []).steps) {
    const source = guided.stages.find(stage => stage.id === step.id);
    assert.equal(step.done, source.done, step.id);
    assert.deepEqual(step.of, source.of, step.id);
    assert.equal(step.ask, source.ask, step.id);
  }
});

test("the current step walks Brief before the Direction, the way the workspace tabs read", () => {
  const at = project => directorProgram(project, []).current;
  assert.deepEqual([at(piece()).label, at(piece()).stage], ["Brief", "brief"], "a length known and no brief: write the brief first");
  const written = piece({ brief: "a paper city" });
  assert.deepEqual([at(written).label, at(written).stage], ["Direction", "look"], "Direction A, B or C is chosen on the Look stage (#167)");
  const styled = { ...written, storyboardBoard: board({ style: true }) };
  assert.deepEqual([at(styled).label, at(styled).stage], ["Board", "board"], "nobody appears, so People and places is done");
  const built = { ...styled, storyboardBoard: board({ style: true, panels: [panel("p1")], approvedAt: true }), shots: [mkShot({ id: "s1", index: 0, sceneNumber: 1 })] };
  assert.deepEqual([at(built).label, at(built).stage], ["Stills", "still"]);
  const animated = { ...built, shots: [mkShot({ id: "s1", index: 0, sceneNumber: 1, keyframe: REF("k.png"), clip: REF("c.mp4"), status: "completed" })] };
  assert.deepEqual([at(animated).label, at(animated).stage], ["Edit and export", "edit"]);
  assert.equal(at({ ...animated, finalCut: { ref: REF("cut.mp4"), createdAt: "2026-09-02T00:00:00.000Z", enhanced: false, clipCount: 1 }, finalCutApproved: true }), null);
});

test("the sidebar's words name the workspace, not the retired Guided table or workshop", () => {
  const projects = [
    piece(), piece({ brief: "x" }), piece({ brief: "x", castPolicy: "single" }),
    piece({ brief: "x", storyboardBoard: board({ style: true, panels: [panel("p1")] }) }),
    piece({ brief: "x", storyboardBoard: board({ style: true, panels: [panel("p1")], approvedAt: true }), shots: [mkShot({ id: "s1", index: 0, sceneNumber: 1 })] }),
  ];
  for (const project of projects) {
    for (const step of directorProgram(project, []).steps) {
      assert.doesNotMatch(step.say.join(" "), /\b(table|workshop|chip)s?\b/i, `${step.id}: ${step.say.join(" ")}`);
    }
  }
});

test("following moves on only from the finished step's own stage, and never away from Still or Motion", () => {
  const before = directorProgram(piece(), []);
  const after = directorProgram(piece({ brief: "a paper city" }), []);
  assert.equal(directorFollowTarget(before, after, "brief"), "look", "the brief was saved on Brief: follow to Look");
  assert.equal(directorFollowTarget(before, after, "edit"), null, "the artist is elsewhere: stay");
  assert.equal(directorFollowTarget(null, after, "brief"), null, "the first read never navigates");
  assert.equal(directorFollowTarget(after, after, "look"), null, "no step finished: stay");

  const building = piece({ brief: "x", storyboardBoard: board({ style: true, panels: [panel("p1")], approvedAt: true }), shots: [mkShot({ id: "s1", index: 0, sceneNumber: 1 })] });
  const keyed = { ...building, shots: [mkShot({ id: "s1", index: 0, sceneNumber: 1, keyframe: REF("k.png") })] };
  assert.equal(directorProgram(keyed, []).current.stage, "motion");
  assert.equal(directorFollowTarget(directorProgram(building, []), directorProgram(keyed, []), "still"), null, "a still editor can hold unsaved work");

  const rewound = directorProgram(piece(), []);
  assert.equal(directorFollowTarget(after, rewound, "look"), null, "a step that became undone is not a finished step");

  /* References finishes at each place's first view while the artist is still picking more: it stays. */
  const program = (refsDone) => {
    const steps = [{ id: "refs", label: "People and places", stage: "references", done: refsDone }, { id: "board", label: "Board", stage: "board", done: false }];
    return { steps, current: steps.find((step) => !step.done), done: refsDone ? 1 : 0, total: 2 };
  };
  assert.equal(directorFollowTarget(program(false), program(true), "references"), null, "a place's first view kept on References does not jump to the Board");
});

test("a character whose identity is bound to the Full Body is castable, and a replaced view is not", async () => {
  const { characterIdentityBound } = await import("@/lib/projects/character-source");
  const body = { filename: "upload-body-1.png", subfolder: "character-library/bw", type: "input" };
  const source = { ref: body, artifactId: `sha256:${"b".repeat(64)}`, artifactSha256: "b".repeat(64), byteLength: 9, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: "2026-09-13T00:00:00.000Z" };
  const bandwidth = { id: "bw", name: "Bandwidth", description: "", image: body, views: { body }, sourceArtifact: source };
  assert.equal(characterIdentityBound(bandwidth), true, "Easy identity bound to the dressed figure");
  assert.equal(characterIdentityBound({ ...bandwidth, views: { body: { ...body, filename: "upload-body-2.png" } } }), false, "a replaced body is no longer the bound identity");
  assert.equal(characterIdentityBound({ ...bandwidth, sourceArtifact: null }), false);
  const cast = piece({ castPolicy: "single", brief: "x", storyboardBoard: board({ style: true }) });
  const refs = directorProgram(cast, [bandwidth]).steps.find(step => step.id === "refs");
  assert.equal(refs.done, true, "the Director counts her as ready to cast");
  assert.match(refs.say.join(" "), /1 person is ready/);
});

test("once people are proposed, References waits for every one of them, not for whoever the library already holds", async () => {
  const body = { filename: "upload-body-1.png", subfolder: "character-library/bw", type: "input" };
  const source = { ref: body, artifactId: `sha256:${"b".repeat(64)}`, artifactSha256: "b".repeat(64), byteLength: 9, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: "2026-09-13T00:00:00.000Z" };
  const bandwidth = { id: "bw", name: "Bandwidth", description: "", image: body, views: { body }, sourceArtifact: source };
  const card = (id, name, officialId) => ({ id, kind: "character", name, role: "", description: "", picture: "", status: "kept", proofConceptId: null, officialId, createdAt: "2026-09-14T00:00:00.000Z", updatedAt: "2026-09-14T00:00:00.000Z" });
  const withCasting = (casting) => piece({ castPolicy: "ensemble", brief: "two beings", storyboardBoard: { ...board({ style: true }), casting } });
  const refs = (project) => directorProgram(project, [bandwidth]).steps.find(step => step.id === "refs");

  const twoProposed = refs(withCasting([card("c1", "Bandwidth", "bw"), card("c2", "Zero", null)]));
  assert.equal(twoProposed.done, false, "Zero was proposed and never made official");
  assert.deepEqual(twoProposed.of, { done: 1, total: 2 });
  assert.match(twoProposed.say.join(" "), /1 of 2 people the piece names is official/);
  assert.match(twoProposed.say.join(" "), /Not made yet: Zero\./);
  assert.doesNotMatch(twoProposed.say.join(" "), /waiting for your decision/, "kept cards are decided, not waiting");

  const both = refs(withCasting([card("c1", "Bandwidth", "bw"), { ...card("c2", "Zero", "zero"), status: "dropped" }]));
  assert.equal(both.done, true, "a dropped card is not a person the piece needs");

  const unproposed = refs(withCasting([]));
  assert.equal(unproposed.done, true, "before any proposal the library answer stands");
  assert.match(unproposed.say.join(" "), /the library, not this piece/);
});


test('Film stale accepted direction guidance preserves the saved choice while asking to review changed inputs',()=>{
 const project={...mkProject([]),kind:'visual',song:null,brief:'A source story.',targetDurationSeconds:60};
 const row=(stage,kind,stale=false)=>({stage,kind,applicable:true,keys:[{key:'',acceptedId:`accepted-${kind}`,status:stale?'stale':'accepted',stale,inputsError:null,orphaned:false,jobs:[]}]});
 const rows=[row('film-notes','film.notes'),row('film-look','film.look',true),row('film-design-style','film.design.style',true)];
 const before=structuredClone({project,rows}),program=directorProgram(project,[],{planningStages:rows}),look=program.steps.find(step=>step.id==='style');
 assert.equal(look.done,false);assert.equal(program.current.id,'style');assert.deepEqual(look.of,{done:0,total:2});
 assert.match(look.ask,/inputs.*changed|changed.*inputs/i);assert.match(look.ask,/accepted.*saved|saved.*accepted/i);
 assert.doesNotMatch(look.ask,/which direction.*prefer|choose.*direction|rerun|reselect/i);
 const current=directorProgram(project,[],{planningStages:rows.map(stage=>({...stage,keys:stage.keys.map(key=>({...key,status:'accepted',stale:false}))}))}).steps.find(step=>step.id==='style');
 assert.equal(current.done,true);assert.deepEqual(current.of,{done:2,total:2});
 assert.deepEqual({project,rows},before,'status copy cannot revalidate or accept an artifact');
});
