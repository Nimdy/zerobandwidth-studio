import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

/**
 * AN UNEXPECTED FAILURE ANSWERS IN PLAIN WORDS AND LOGS ITS DETAIL, IN EVERY AREA (completion matrix P0 #12).
 *
 * The character routes were fixed first (tests/character-route-error-text.test.mjs). The same `error instanceof Error ?
 * error.message : "…"` answer stood in about sixty more routes. Each area is represented here by one route driven for
 * real: only the dependency it calls is replaced, and only while the test that asks for it runs (otherwise the real
 * function answers). An unexpected failure answers `{ error }` with a fixed sentence and the route's existing status,
 * and the error itself reaches the server log; a typed refusal still answers in its own words.
 * tests/route-error-text-scan.test.mjs keeps every other route from answering raw text again.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const SECRET = "ENOENT: no such file or directory, open '/home/private-user/.zb-secret/cockpit.db'";
const fail = () => { throw new Error(SECRET); };
/** name -> stand-in, for the running test only. */
const standIns = new Map();
async function replaceable(specifier, names) {
  const real = await import(specifier);
  const overrides = Object.fromEntries(names.map((name) => [name,
    (...args) => (standIns.get(name) ?? real[name])(...args)]));
  const mocked = mock.module(specifier, { namedExports: { ...real, ...overrides } });
  after(() => mocked.restore());
}
await replaceable("@/lib/comfy/client", ["uploadImage", "fetchView"]);
await replaceable("@/lib/brain/client", ["brainChat", "brainHealth"]);
await replaceable("@/lib/lab/lab-extend-server", ["parseLabExtendPlanRequest", "readLabExtendPlan"]);
await replaceable("@/lib/projects/store", ["selectSceneBuilderStudioStyle"]);
await replaceable("@/lib/projects/scene-builder-shot-plan-reconcile", ["reconcileSceneBuilderShotPlanning"]);
await replaceable("@/lib/projects/project-render-state", ["readProjectRenderState"]);
await replaceable("@/lib/projects/still-identity-legibility-server", ["projectStillIdentityLegibility"]);
await replaceable("@/lib/comfy/ffmpeg", ["ffmpegAvailable"]);
await replaceable("@/lib/projects/storyboard-animatic-server", ["exportStoryboardAnimatic"]);
await replaceable("@/lib/projects/location-upload", ["locationImageExtension"]);
await replaceable("@/lib/projects/voice-store", ["getVoice"]);
await replaceable("@/lib/projects/voice-engineer", ["exportVoicePack"]);
await replaceable("@/lib/signal/store-server", ["getTrack"]);
await replaceable("@/lib/signal/compile", ["compileSpec"]);
await replaceable("@/lib/projects/style-demo-server", ["projectStyleDemo"]);
await replaceable("@/lib/training/trigger-check-server", ["checkTrigger"]);
await replaceable("@/lib/adapters/adapter-import-server", ["parseAdapterImportRequest", "importAdapter"]);

const { ComfyError } = await import("@/lib/comfy/client");
const { BrainError } = await import("@/lib/brain/client");
const { LabExtendError } = await import("@/lib/lab/lab-extend-server");
const { SceneBuilderStudioRefusalError } = await import("@/lib/projects/scene-builder-studio");
const { ProjectRenderStateUnavailableError } = await import("@/lib/projects/project-render-state");
const { CompileError } = await import("@/lib/signal/compile");
const { StyleDemoError } = await import("@/lib/projects/style-demo-server");

const comfyUpload = await import("@/app/api/comfy/upload/route");
const comfyView = await import("@/app/api/comfy/view/route");
const brainChatRoute = await import("@/app/api/brain/chat/route");
const setupProposal = await import("@/app/api/studio/setup-proposal/route");
const labExtendPlan = await import("@/app/api/lab/extend/plan/route");
const sceneBuilderStyle = await import("@/app/api/projects/[projectId]/scene-builder/studio/[sessionId]/style/route");
const project = await import("@/app/api/projects/[projectId]/route");
const stillLegibility = await import("@/app/api/projects/[projectId]/shots/[shotId]/still-legibility/route");
const animatic = await import("@/app/api/projects/[projectId]/storyboard-board/animatic/route");
const locationUpload = await import("@/app/api/locations/[id]/upload/route");
const voicePack = await import("@/app/api/voices/export-suno/route");
const signalRender = await import("@/app/api/signal/[trackId]/render/route");
const styleDemo = await import("@/app/api/styles/[id]/demo/route");
const triggerCheck = await import("@/app/api/training/trigger-check/route");
const adapterImport = await import("@/app/api/adapters/import/route");

const json = (method, body) => new Request("http://sandbox/api/x", {
  method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
});
function upload(field, file) {
  const form = new FormData();
  form.set(field, file);
  return new Request("http://sandbox/api/x", { method: "POST", body: form });
}
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "a.png", { type: "image/png" });
const params = (value) => ({ params: Promise.resolve(value) });

/** Installs `stands`, calls the route, and returns the answer with whether the failure itself reached the log. */
async function answer(t, stands, call) {
  const logged = t.mock.method(console, "error", () => undefined);
  for (const [name, standIn] of Object.entries(stands)) standIns.set(name, standIn);
  let response;
  try { response = await call(); } finally { standIns.clear(); }
  const text = await response.text();
  const reachedLog = logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === SECRET));
  return { status: response.status, text, reachedLog };
}

/** The failure's own text never reaches the client, the answer is the given plain body, and the error is logged. */
async function plainFailure(t, stands, call, { status, body }) {
  const got = await answer(t, stands, call);
  assert.equal(got.status, status);
  assert.equal(got.text.includes("private-user"), false, "the failure's own text never reaches the client");
  if (typeof body === "string") assert.equal(got.text, body);
  else assert.deepEqual(JSON.parse(got.text), body);
  assert.ok(got.reachedLog, "the failure itself goes to the server log");
}

/** A typed refusal answers in its own words, with its own status, and is not logged as a failure. */
async function typedRefusal(t, stands, call, { status, error }) {
  const got = await answer(t, stands, call);
  assert.equal(got.status, status);
  assert.equal(JSON.parse(got.text).error, error);
}

/* ---------------------------------------------------------------- comfy */

test("comfy: an upload that fails unexpectedly answers plainly, and ComfyUI's own refusal keeps its words", async (t) => {
  await plainFailure(t, { uploadImage: fail }, () => comfyUpload.POST(upload("image", png())),
    { status: 500, body: { error: "Upload failed." } });
  await typedRefusal(t, { uploadImage: () => { throw new ComfyError("Image upload failed: HTTP 413", 502); } },
    () => comfyUpload.POST(upload("image", png())), { status: 502, error: "Image upload failed: HTTP 413" });
});

test("comfy: the file proxy answers its plain text, not the failure's", async (t) => {
  await plainFailure(t, { fetchView: fail },
    () => comfyView.GET(Object.assign(new Request("http://sandbox/api/comfy/view?filename=a.png&type=output"),
      { nextUrl: new URL("http://sandbox/api/comfy/view?filename=a.png&type=output") })),
    { status: 500, body: "Failed to load clip." });
});

/* ---------------------------------------------------------------- brain */

test("brain: a chat that fails unexpectedly keeps its 502 in plain words; a BrainError keeps its own", async (t) => {
  const body = { topic: "character", messages: [{ role: "user", content: "a tall woman" }] };
  await plainFailure(t, { brainChat: fail }, () => brainChatRoute.POST(json("POST", body)),
    { status: 502, body: { error: "Brain request failed." } });
  await typedRefusal(t, { brainChat: () => { throw new BrainError("Brain did not answer within 1000ms.", 504); } },
    () => brainChatRoute.POST(json("POST", body)), { status: 504, error: "Brain did not answer within 1000ms." });
});

test("studio: the setup assistant still answers 200, with a plain note instead of the failure", async (t) => {
  const got = await answer(t, { brainHealth: async () => true, brainChat: fail },
    () => setupProposal.POST(json("POST", { message: "a short film about rain", draft: {} })));
  assert.equal(got.status, 200);
  assert.equal(got.text.includes("private-user"), false);
  const body = JSON.parse(got.text);
  assert.equal(body.brainOnline, false);
  assert.equal(body.note, "The brain did not answer.");
  assert.ok(got.reachedLog);
});

/* ---------------------------------------------------------------- lab */

test("lab: a plan that fails unexpectedly answers plainly; a LabExtendError keeps its words and status", async (t) => {
  await plainFailure(t, { parseLabExtendPlanRequest: () => ({}), readLabExtendPlan: fail },
    () => labExtendPlan.POST(json("POST", {})), { status: 500, body: { error: "The extension could not be planned." } });
  await typedRefusal(t, { parseLabExtendPlanRequest: () => { throw new LabExtendError("Name a clip in the Lab input store.", 400); } },
    () => labExtendPlan.POST(json("POST", {})), { status: 400, error: "Name a clip in the Lab input store." });
});

/* ---------------------------------------------------------------- projects */

test("projects: a Scene Builder style selection keeps its 409, in plain words or the refusal's own", async (t) => {
  const body = { conceptId: "c", sourceSetSha256: "a".repeat(64), conceptSetSha256: "b".repeat(64) };
  const ids = { projectId: randomUUID(), sessionId: randomUUID() };
  await plainFailure(t, { selectSceneBuilderStudioStyle: fail }, () => sceneBuilderStyle.PATCH(json("PATCH", body), params(ids)),
    { status: 409, body: { error: "Style selection failed." } });
  await typedRefusal(t, { selectSceneBuilderStudioStyle: () => { throw new SceneBuilderStudioRefusalError("The Reference Pack analysis changed before style selection."); } },
    () => sceneBuilderStyle.PATCH(json("PATCH", body), params(ids)),
    { status: 409, error: "The Reference Pack analysis changed before style selection." });
});

test("projects: the project read keeps its 503; the ledger's own reason still names itself", async (t) => {
  const id = randomUUID();
  const found = async () => ({ id, shots: [] });
  await plainFailure(t, { reconcileSceneBuilderShotPlanning: found, readProjectRenderState: fail },
    () => project.GET(json("GET"), params({ projectId: id })),
    { status: 503, body: { error: "Could not read the project's render state." } });
  const reason = "Cockpit Run projection requires an explicit schema migration; cockpit_jobs is missing: stage. GET made no changes.";
  await typedRefusal(t, { reconcileSceneBuilderShotPlanning: found, readProjectRenderState: () => { throw new ProjectRenderStateUnavailableError(reason); } },
    () => project.GET(json("GET"), params({ projectId: id })), { status: 503, error: reason });
});

test("shots: a still's legibility read answers plainly", async (t) => {
  await plainFailure(t, { projectStillIdentityLegibility: fail },
    () => stillLegibility.GET(json("GET"), params({ projectId: randomUUID(), shotId: randomUUID() })),
    { status: 500, body: { error: "The still could not be read." } });
});

test("storyboard: the animatic answers plainly", async (t) => {
  await plainFailure(t, { ffmpegAvailable: async () => true, exportStoryboardAnimatic: fail },
    () => animatic.POST(json("POST"), params({ projectId: randomUUID() })),
    { status: 500, body: { error: "Could not render the animatic." } });
});

/* ---------------------------------------------------------------- library, voices, signal, styles */

test("library: a location image check keeps its 400; the validator's own refusal keeps its words", async (t) => {
  await plainFailure(t, { locationImageExtension: fail },
    () => locationUpload.POST(upload("image", png()), params({ id: randomUUID() })),
    { status: 400, body: { error: "Unsupported location image." } });
  /* No stand-in: the real validator refuses a text file. */
  await typedRefusal(t, {},
    () => locationUpload.POST(upload("image", new File(["words"], "a.txt", { type: "text/plain" })), params({ id: randomUUID() })),
    { status: 400, error: "Location reference must be a PNG, JPEG, or WebP image." });
});

test("voices: a voice pack export answers plainly", async (t) => {
  const voice = { id: "v", label: "take", audio: { filename: "v.wav", subfolder: "", type: "output" } };
  await plainFailure(t, { getVoice: async () => voice, exportVoicePack: fail },
    () => voicePack.POST(json("POST", { voiceIds: ["v"] })), { status: 500, body: { error: "Export failed." } });
});

test("signal: a render keeps its 422; a compile error keeps its words", async (t) => {
  const track = { id: "t", spec: { samples: [] }, controls: { seed: 1 }, render: null };
  await plainFailure(t, { getTrack: async () => track, compileSpec: fail },
    () => signalRender.POST(json("POST", {}), params({ trackId: "t" })), { status: 422, body: { error: "Render failed." } });
  await typedRefusal(t, { getTrack: async () => track, compileSpec: () => { throw new CompileError("Lane 2 has no instrument."); } },
    () => signalRender.POST(json("POST", {}), params({ trackId: "t" })), { status: 422, error: "Lane 2 has no instrument." });
});

test("styles: a demo read answers plainly; a StyleDemoError keeps its words and status", async (t) => {
  await plainFailure(t, { projectStyleDemo: fail }, () => styleDemo.GET(json("GET"), params({ id: randomUUID() })),
    { status: 500, body: { error: "Could not read the demo Run." } });
  await typedRefusal(t, { projectStyleDemo: () => { throw new StyleDemoError("Style not found.", 404); } },
    () => styleDemo.GET(json("GET"), params({ id: randomUUID() })), { status: 404, error: "Style not found." });
});

/* ---------------------------------------------------------------- training, adapters */

test("training: a trigger check keeps its code and answers plainly", async (t) => {
  const request = Object.assign(new Request("http://sandbox/api/training/trigger-check?trigger=bndwdth"),
    { nextUrl: new URL("http://sandbox/api/training/trigger-check?trigger=bndwdth") });
  await plainFailure(t, { checkTrigger: fail }, () => triggerCheck.GET(request),
    { status: 500, body: { error: "The trigger could not be checked.", code: "trigger-check" } });
});

test("adapters: an import keeps its code and answers plainly", async (t) => {
  await plainFailure(t, { parseAdapterImportRequest: () => ({}), importAdapter: fail },
    () => adapterImport.POST(json("POST", {})),
    { status: 500, body: { error: "The adapter could not be imported.", code: "internal" } });
});
