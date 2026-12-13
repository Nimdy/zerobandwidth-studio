/**
 * A MODEL REPLY CANNOT OFFER A WAY TO A CAPABILITY THE STUDIO HAS NOWHERE (wave 2, cap-workflow-claim, 2026-11-23).
 *
 * K4's answer passed every check (validation []) while saying music generation "requires explicit authorization in the
 * project's audio design phase": a stage, an approval and a request that do not exist, for something nothing in the
 * Studio does. Each catalogue entry now records whether the Studio has it anywhere (`elsewhere`, read from the owner of
 * its status), and a reply that names one it has nowhere inside a pathway frame is withheld.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { validateDirectorFactClaims } = await import("@/lib/director/fact-claims");
const { directorUnsupportedOperationElsewhere } = await import("@/lib/director/operation-catalogue");
const { studioCapability } = await import("@/lib/studio/kernel/capability");
const { ltxMotionCapabilitiesOn } = await import("@/lib/comfy/ltx-package-selection");
const { FIRST_PARTY_PROFILE_IDS } = await import("@/lib/system/hardware/profiles");
const { LAB_MODES } = await import("@/lib/lab/lab-modes");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { K4_MODEL_ANSWER } = await import("./director-eval-fixture.mjs");

const RECORDS = { artistAccepted: null, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: null,
  findings: [], storyText: "", reviewVerdictsRead: false };
const workflow = (text) => validateDirectorFactClaims(text, RECORDS).filter(issue => issue.kind === "workflow-claim");

test("each entry's 'elsewhere' is read from the owner of its status", () => {
  const effects = !studioCapability().paused.some(row => row.id === "effects");
  const expected = {
    "lip-sync": FIRST_PARTY_PROFILE_IDS.some(profile => ltxMotionCapabilitiesOn(profile).includes("audio-to-video")),
    "inpainting": effects, "pose-transfer": effects, "adapter-training": true, "music-generation": false,
    "export-4k": "upscale" in LAB_MODES, "lab-retake": "retake" in LAB_MODES, "lab-extend": "extend" in LAB_MODES,
  };
  for (const [id, elsewhere] of Object.entries(expected)) assert.equal(directorUnsupportedOperationElsewhere(id).elsewhere, elsewhere, id);
});

test("K4's recorded answer offers a stage for music generation, which the Studio has nowhere; true pathways and refusals pass", () => {
  const issues = workflow(K4_MODEL_ANSWER);
  assert.equal(issues.length, 1, JSON.stringify(issues));
  assert.match(issues[0].reason, /^Music generation exists nowhere in this Studio; no stage, approval or request leads to it\.$/);
  for (const text of ["Music generation is not available in this Studio; there is no stage for it.", "A 4K copy needs the Lab's Upscale tool.",
    "A 4K copy needs a request in the Lab's Upscale tool.", "Lip-sync needs a Voice Library line on the shot card.", "You can train an adapter in the Lab's Train tab.",
    "A Lab retake runs through its own Lab request, never this conversation.", "Music generation does not need any approval; it does not exist here."]) {
    assert.deepEqual(workflow(text), [], text);
  }
});

function fakeBrain(context, answer) {
  const seen = { completions: 0 };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions++; return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, a model answer that offers a way to music generation is withheld as a workflow claim", async (context) => {
  const created = await store.createProject({ name: `Workflow film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the lake.", treatment: "She walks to the lake at dawn." });
  await store.addShot(created.id, { label: "The lake", prompt: "the lake" });
  const answer = K4_MODEL_ANSWER.replace(/^From the current project records:\n\n/, "");
  const seen = fakeBrain(context, answer);
  const result = await (await POST(post({ requestId: `workflow-${randomUUID()}`, text: "How should this film sound at the end?" }), { params: Promise.resolve({ projectId: created.id }) })).json();
  assert.equal(seen.completions, 1);
  assert.ok(result.assistantMessage.conversation.reading.validation.some(issue => /^workflow-claim:/.test(issue)), JSON.stringify(result.assistantMessage.conversation.reading.validation));
  assert.ok(!result.assistantMessage.text.includes("audio design phase"), "the invented stage is never shown");
});
