import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

/**
 * THE ROUTE-SERVERS A ROUTE DELEGATES TO ANSWER IN PLAIN WORDS AND LOG THE DETAIL (completion matrix P0 #18).
 *
 * PR #271 fixed the route files under app/api; the routes that delegate their whole answer to a lib route-server
 * (the Editor, the timeline, the song reader, the Lab's viewers, the planning routes, two admission boundaries) still
 * answered `error instanceof Error ? error.message : "…"`. Each boundary is driven here with the failure injected
 * where it would really arise (a file system or SQLite error naming a host path), and a typed refusal is checked to
 * keep its words and status. tests/route-error-text-scan.test.mjs keeps every lib file that builds a Response from
 * answering raw text again.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const SECRET = "SQLITE_CANTOPEN: unable to open database file /home/private-user/.zb-secret/cockpit.db";
const raw = () => { throw new Error(SECRET); };
const rawAsync = async () => { throw new Error(SECRET); };
const standIns = new Map();
async function replaceable(specifier, names) {
  const real = await import(specifier);
  const overrides = Object.fromEntries(names.map((name) => [name,
    (...args) => (standIns.get(name) ?? real[name])(...args)]));
  const mocked = mock.module(specifier, { namedExports: { ...real, ...overrides } });
  after(() => mocked.restore());
}
await replaceable("@/lib/projects/store", ["getProjectReadOnly"]);

const { labPixelsResponse, resetLabPixelsCache } = await import("@/lib/lab/viz/pixels-server");
const { LabMediaError } = await import("@/lib/lab/lab-media-server");
const { editAudioImportResponse } = await import("@/lib/projects/edit-audio-import-server");
const { labPrismAttentionResponse, recordLabPrismAttention } = await import("@/lib/lab/lab-prism-attention-server");
const { timelineCommandResponse } = await import("@/lib/projects/timeline-edit-server");
const { TimelineEditMediaError } = await import("@/lib/projects/timeline-edit-media");
const { labPosterResponse, resetLabPosterGate } = await import("@/lib/lab/lab-poster-server");
const { labPrismDeriveResponse } = await import("@/lib/lab/lab-prism-derive-server");
const { beatMeasureResponse } = await import("@/lib/projects/beat-measure-server");
const { planningResponse } = await import("@/lib/projects/planning/planning-route-server");
const { PlanningError } = await import("@/lib/projects/planning/artifact-store");
const { PlanningRefusalError } = await import("@/lib/projects/planning/staleness");
const { editExportResponse, EditExportError } = await import("@/lib/projects/edit-export-server");
const { songReadingResponse } = await import("@/lib/projects/song-reading-server");
const { labPlayableResponse } = await import("@/lib/lab/lab-playable-server");
const { editSequenceResponse } = await import("@/lib/projects/edit-sequence-server");
const { EditSequenceRefusalError } = await import("@/lib/projects/edit-sequence-state");
const { beatCutResponse } = await import("@/lib/projects/beat-cut-server");
const { createCharacterSideProfileRouteHandlers } = await import("@/lib/projects/character-side-profile-candidate-route-server");
const { createProjectKeyframeWorkflowPackageRouteHandlers } = await import("@/lib/projects/project-keyframe-workflow-package-route-server");
const { ProjectKeyframeWorkflowPackageContractError } = await import("@/lib/projects/project-keyframe-workflow-package-contract");

/** Calls the boundary with the console's error log captured, and returns the answer and whether the failure was logged. */
async function answer(t, call, stands = {}) {
  const logged = t.mock.method(console, "error", () => undefined);
  for (const [name, standIn] of Object.entries(stands)) standIns.set(name, standIn);
  let response;
  try { response = await call(); } finally { standIns.clear(); }
  const text = await response.text();
  const reachedLog = logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === SECRET));
  logged.mock.restore();
  return { status: response.status, text, reachedLog };
}

/** The failure's own text never reaches the client, the answer is the given body, and the failure is logged. */
async function plainFailure(t, call, { status, error }, stands) {
  const got = await answer(t, call, stands);
  assert.equal(got.status, status);
  assert.equal(got.text.includes("private-user"), false, "the failure's own text never reaches the client");
  assert.equal(JSON.parse(got.text).error, error);
  assert.ok(got.reachedLog, "the failure itself goes to the server log");
}

/** A typed refusal answers in its own words, with its own status. */
async function typedRefusal(t, call, { status, error }, stands) {
  const got = await answer(t, call, stands);
  assert.equal(got.status, status);
  assert.equal(JSON.parse(got.text).error, error);
}

const RUN_ID = "0f3a6d0e-5b1c-4a7e-9c2d-1e8f7a6b5c4d";
/** A finished Lab clip, as the store lists it. */
const finishedClip = () => ({ runId: RUN_ID, status: "succeeded", purgedAt: null, lastError: null,
  output: { mediaKind: "video", sha256: "a".repeat(64), byteLength: 1024, ref: { filename: "take.mp4", subfolder: "lab", type: "output" } } });

test("lab pixels: an unreadable take answers plainly; the media prober's own refusal keeps its words", async (t) => {
  resetLabPixelsCache();
  await plainFailure(t, () => labPixelsResponse(RUN_ID, "meta", null, { readRun: finishedClip, probe: rawAsync }),
    { status: 502, error: "The take could not be read." });
  resetLabPixelsCache();
  await typedRefusal(t, () => labPixelsResponse(RUN_ID, "meta", null, { readRun: finishedClip, probe: async () => { throw new LabMediaError("That file has no video stream."); } }),
    { status: 502, error: "That file has no video stream." });
});

test("lab poster: the cache and the decode answer plainly; the media prober's own refusal keeps its words", async (t) => {
  const request = { runId: RUN_ID, width: null, ifNoneMatch: null };
  await plainFailure(t, () => labPosterResponse(request, { readRun: finishedClip, cacheDir: raw }),
    { status: 500, error: "The poster cache is unavailable." });
  const decoding = { readRun: finishedClip, cacheDir: () => "/sandbox-posters", readFile: async () => null, hashFile: async () => "a".repeat(64) };
  resetLabPosterGate();
  await plainFailure(t, () => labPosterResponse(request, { ...decoding, probe: rawAsync }), { status: 502, error: "The poster could not be drawn." });
  resetLabPosterGate();
  await typedRefusal(t, () => labPosterResponse(request, { ...decoding, probe: async () => { throw new LabMediaError("The clip has no video frames."); } }),
    { status: 502, error: "The clip has no video frames." });
});

test("lab playable: a failed proxy answers plainly; the media prober's own refusal keeps its words", async (t) => {
  await plainFailure(t, () => labPlayableResponse(RUN_ID, { readRun: finishedClip, probe: rawAsync }),
    { status: 502, error: "The clip could not be made playable." });
  await typedRefusal(t, () => labPlayableResponse(randomUUID(), { readRun: finishedClip, probe: async () => { throw new LabMediaError("The clip has no video frames."); } }),
    { status: 502, error: "The clip has no video frames." });
});

test("lab prism attention: the read answers plainly and records a plain reason; the recorder's own refusal keeps its words", async (t) => {
  await plainFailure(t, async () => labPrismAttentionResponse(RUN_ID, raw), { status: 409, error: "The Run's attention evidence could not be read." });
  const logged = t.mock.method(console, "error", () => undefined);
  const failed = await recordLabPrismAttention(RUN_ID, { readReceipt: raw });
  assert.deepEqual(failed.skipped, ["stage1: its evidence could not be read", "stage2: its evidence could not be read"]);
  assert.ok(logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === SECRET)));
  const refused = await recordLabPrismAttention(RUN_ID, { readReceipt: () => ({ status: "unavailable" }) });
  assert.deepEqual(refused.skipped, ["stage1: Attention adoption: receipt unavailable", "stage2: Attention adoption: receipt unavailable"]);
});

test("lab prism derive: an unreadable receipt answers plainly; the derivation's own refusal keeps its words and status", async (t) => {
  const query = { kind: "index", stage: null, step: null, arm: null, of: null };
  await plainFailure(t, () => labPrismDeriveResponse(RUN_ID, query, null, { readTaps: raw }), { status: 500, error: "The Prism could not derive that." });
  await typedRefusal(t, () => labPrismDeriveResponse(RUN_ID, query, null, { readTaps: () => null }),
    { status: 404, error: "That Lab Run's receipt holds no Prism taps." });
});

test("editor: sequence, export, sound import, timeline, beats, beat cut and song reading answer plainly; their typed refusals keep their words", async (t) => {
  await plainFailure(t, () => editSequenceResponse(rawAsync), { status: 422, error: "Edit operation failed." });
  await typedRefusal(t, () => editSequenceResponse(async () => { throw new EditSequenceRefusalError("There is no earlier edit to undo."); }),
    { status: 422, error: "There is no earlier edit to undo." });

  await plainFailure(t, () => editExportResponse(rawAsync), { status: 422, error: "The export failed." });
  await typedRefusal(t, () => editExportResponse(async () => { throw new EditExportError(409, "Another export of this cut is running."); }),
    { status: 409, error: "Another export of this cut is running." });

  const sound = () => {
    const form = new FormData();
    form.set("audio", new File([new Uint8Array([1, 2, 3, 4])], "hit.wav", { type: "audio/wav" }));
    return new Request("http://sandbox/api/x", { method: "POST", body: form });
  };
  const projectId = `project-${randomUUID()}`;
  await plainFailure(t, () => editAudioImportResponse(sound(), projectId), { status: 422, error: "The sound could not be imported." }, { getProjectReadOnly: rawAsync });
  await typedRefusal(t, () => editAudioImportResponse(sound(), projectId), { status: 404, error: "Project not found." }, { getProjectReadOnly: async () => null });

  await plainFailure(t, () => timelineCommandResponse(rawAsync), { status: 422, error: "Timeline command failed." });
  await typedRefusal(t, () => timelineCommandResponse(async () => { throw new TimelineEditMediaError("Variable-frame-rate video is not supported by timeline frame edits."); }),
    { status: 422, error: "Variable-frame-rate video is not supported by timeline frame edits." });

  await plainFailure(t, () => beatMeasureResponse(rawAsync), { status: 422, error: "The beats could not be measured." });
  await plainFailure(t, () => beatCutResponse(rawAsync), { status: 422, error: "The cut could not be snapped to the beat." });
  await plainFailure(t, () => songReadingResponse(rawAsync), { status: 422, error: "The song could not be read." });
});

test("planning: an unexpected failure answers plainly; a planning refusal keeps its words, a PlanningError its status too", async (t) => {
  await plainFailure(t, () => planningResponse(rawAsync), { status: 500, error: "The planning request failed." });
  await typedRefusal(t, () => planningResponse(async () => { throw new PlanningRefusalError("The Film version was made from earlier inputs. Refresh it before deciding or editing it; its history remains unchanged."); }),
    { status: 500, error: "The Film version was made from earlier inputs. Refresh it before deciding or editing it; its history remains unchanged." });
  await typedRefusal(t, () => planningResponse(async () => { throw new PlanningError("note must be a string.", 400); }), { status: 400, error: "note must be a string." });
});

test("character side profile: an unknown failure is no longer echoed (its opt-in was removed); the service's refusal keeps its words", async (t) => {
  const handlers = createCharacterSideProfileRouteHandlers({ project: rawAsync });
  const got = await answer(t, () => handlers.GET(new Request("http://sandbox/api/x"), { params: Promise.resolve({ id: "side-actor" }) }));
  assert.equal(got.status, 500);
  assert.equal(got.text.includes("private-user"), false, "the side-profile caller used to echo an unknown failure's own text");
  assert.match(JSON.parse(got.text).error, /^Character .+ evidence could not be projected\.$/);
  assert.ok(got.reachedLog, "the failure itself goes to the server log");
});

test("project keyframe admission: an unexpected failure answers plainly; the contract's refusal keeps its words", async (t) => {
  const context = { params: Promise.resolve({ projectId: "project", shotId: "shot" }) };
  const post = (handlers) => handlers.POST(new Request("http://sandbox/api/x", { method: "POST", body: "{}" }), context);
  await plainFailure(t, () => post(createProjectKeyframeWorkflowPackageRouteHandlers({ parseRequest: () => ({}), admit: rawAsync })),
    { status: 500, error: "Failed to admit the project-keyframe Run." });
  await typedRefusal(t, () => post(createProjectKeyframeWorkflowPackageRouteHandlers({ parseRequest: () => { throw new ProjectKeyframeWorkflowPackageContractError("invalid-request", "The request body must be empty or name the direction revision."); } })),
    { status: 400, error: "The request body must be empty or name the direction revision." });
});
