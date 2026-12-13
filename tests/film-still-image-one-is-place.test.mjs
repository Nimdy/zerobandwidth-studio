/**
 * A FILM STILL'S IMAGE 1 IS THE PLACE, NEVER THE SKETCH (Completion Matrix P0 #2, 2026-11-27).
 *
 * A Film board draws each panel's sketch as the plan (#262), but the still is drafted from the place's picture, or a
 * kept view of it: a sketch fed in as Image 1 lost the place 21 of 21 (§8di). The Still card and FILM_PLANNING.md now say
 * the still keeps that picture's framing. This holds the behaviour under those words, on isolated data
 * (tests/setup.mjs), through the still-direction route the Still card reads, previews and accepts: a Film shot whose
 * panel HAS a drawn sketch binds the place's picture (the wide, or the planned kept view) as Image 1, and no input of the
 * accepted direction is the sketch, by origin, by file or by bytes. It also holds the editor's lens chips: Still does not
 * wait on a sketch, and Board is done once every planned shot is built.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { componentRuntime } from "./component-runtime.mjs";

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");
const planning = await import("@/lib/projects/planning/artifact-store");
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/still-direction/route");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function writeImage(subfolder, filename, bytes) {
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, subfolder, filename), bytes);
  return { filename, subfolder, type: "output" };
}
async function editStoredProject(projectId, edit) {
  const db = JSON.parse(await fs.readFile(DB_FILE(), "utf8"));
  edit(db.projects.find((project) => project.id === projectId));
  await fs.writeFile(DB_FILE(), JSON.stringify(db));
}
function accept(projectId, kind, key, content) {
  const draft = planning.createPlanningDraft({ projectId, kind, key, schemaVersion: 1, passVersion: "test", inputs: {}, content, origin: "brain" });
  planning.acceptPlanningArtifact(projectId, kind, draft.id, { decidedBy: "test" });
}
const filmPlace = (locationId) => ({
  id: "jetty", name: "Lake Jetty", kind: "built", timeOfDay: "dusk", paletteGroupId: null, surfaces: ["wet"], allowedSceneIds: ["scene-1"],
  paragraph: "A timber jetty runs out over a flat grey lake.", practicalLights: [], furniture: ["timber jetty"], locationId,
  facets: [{ id: "rail", subject: "far rail", paragraph: "The far rail of the jetty." }],
});

/** A Film shot of a library place whose board panel carries a DRAWN sketch, with its own file and bytes. */
async function filmShotWithSketch() {
  const place = await locations.createLocation({ name: `Lake Jetty ${randomUUID().slice(0, 6)}`, description: "A timber jetty over a lake." });
  const wideBytes = Buffer.from(`wide ${place.id}\n`);
  await locations.updateLocation(place.id, { image: await writeImage(`location-library/${place.id}`, "establishing.png", wideBytes) });
  const project = await store.createProject({ name: `Film still image one ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: place.id })).outcome, "added");
  const panel = await store.addStoryboardPanel(project.id, { beat: "She waits at the rail.", sketchPrompt: "A woman at the far rail of the jetty." });
  const shot = await store.addShot(project.id, { prompt: "She waits at the far rail of the jetty, her collar turned up." });
  const sketchBytes = Buffer.from(`sketch over the place ${place.id}\n`);
  const sketchRef = await writeImage("storyboard/tests", `sketch-${panel.id}.png`, sketchBytes);
  await editStoredProject(project.id, (stored) => {
    stored.storyboardBoard.panels = stored.storyboardBoard.panels.map((entry) => entry.id === panel.id ? {
      ...entry,
      plan: { artifactId: "film-shots", slot: 0, placeId: "jetty", facetId: "rail", presence: { kind: "none" }, composerVersion: "film-panel@13", timing: "frames", composedSha256: "0".repeat(64) },
      art: { runId: "sketch-run", ref: sketchRef, width: 1344, height: 768, sourceSha256: "1".repeat(64), settledAt: "2026-11-22T00:00:00.000Z" },
    } : entry);
    stored.shots.find((entry) => entry.id === shot.id).storyboardPanelId = panel.id;
  });
  accept(project.id, "film.design.place", "jetty", filmPlace(place.id));
  accept(project.id, "film.design.angles", "", { version: 1, places: [{ placeId: "jetty", angles: [] }] });
  return { place, wideBytes, sketchRef, sketchBytes, context: { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) } };
}

const send = (method, context, body) => route[method](new Request("http://sandbox/still-direction", method === "GET" ? undefined : {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}), context);

test("a Film shot whose panel has a drawn sketch drafts, previews and accepts its still with the place's picture as Image 1, never the sketch", async () => {
  const f = await filmShotWithSketch();
  const read = await send("GET", f.context);
  assert.equal(read.status, 200, await read.clone().text());
  const projection = await read.json();
  assert.deepEqual(projection.options.drawing?.ref, f.sketchRef, "the panel's drawn sketch is there to be chosen");
  assert.equal(projection.draft.composition.source, "location", "the Director's draft starts from the place, though a sketch is drawn");

  const previewed = await send("POST", f.context, { expected: projection.expected, draft: projection.draft });
  assert.equal(previewed.status, 200, await previewed.clone().text());
  const { preview } = await previewed.json();
  const accepted = await send("PUT", f.context, { expected: projection.expected, draft: projection.draft, previewSha256: preview.previewSha256 });
  assert.equal(accepted.status, 200, await accepted.clone().text());
  const direction = (await accepted.json()).accepted;

  for (const [what, inputs] of [["the preview the card shows", preview.direction.inputs], ["the accepted direction the render binds", direction.inputs]]) {
    assert.equal(inputs[0].role, "composition", `${what}: Image 1 is the composition`);
    assert.equal(inputs[0].origin.kind, "location", `${what}: Image 1 is the place`);
    assert.equal(inputs[0].origin.locationId, f.place.id);
    assert.equal(inputs[0].sha256, sha(f.wideBytes), `${what}: Image 1 is the place picture's exact bytes`);
    for (const input of inputs) {
      assert.notEqual(input.origin.kind, "drawing", `${what}: no input is the panel's drawing`);
      assert.notEqual(input.sha256, sha(f.sketchBytes), `${what}: no input carries the sketch's bytes`);
      assert.notDeepEqual(input.ref, f.sketchRef, `${what}: no input names the sketch's file`);
    }
  }
});

test("the editor's lens chips do not wait on sketches: Still is next once a built shot waits, and Board is done once every planned shot is built", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/editor/film-editor"] });
  const { filmEditorLensStatus } = await runtime.load("@/components/editor/film-editor");
  const slot = (shot) => ({ shot, panel: { art: null } });
  const unsketched = { shots: [slot({ keyframe: null, clip: null }), slot({ keyframe: { filename: "s2.png" }, clip: null })] };
  assert.equal(filmEditorLensStatus("still", unsketched, false), "next", "a built shot without a still is Still's next step, with nothing sketched");
  assert.equal(filmEditorLensStatus("board", unsketched, false), "done", "every planned shot is built: the board's work is done without sketches");
  const planned = { shots: [slot(null), slot(null)] };
  assert.equal(filmEditorLensStatus("board", planned, false), "next", "planned but not built: Board is next");
  assert.equal(filmEditorLensStatus("still", planned, false), null, "nothing built: Still is not yet");
});
