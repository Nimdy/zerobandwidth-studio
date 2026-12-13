import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { createLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";
import { promptCandidateAcceptanceInput } from "@/lib/projects/prompt-authorship";
import { directorMotionCraftReading } from "@/lib/director/craft-guidance";

const BEFORE = "The man stands beside the floor crystal.";
const ACTION = "The man lowers into a balanced crouch and pauses with his fingertips clear of the crystal.";
const CAMERA = "The view includes the complete hovering light-being on the right.";
const AT = "2026-10-20T10:00:00.000Z";
const fields = {
  initialFraming: { mode: "source-owned" }, action: { mode: "text", text: ACTION },
  interaction: { mode: "not-applicable" }, performance: { mode: "not-applicable" },
  camera: { mode: "text", text: CAMERA }, audio: { mode: "not-applicable" }, atmosphere: { mode: "source-owned" },
};
function fixture(sourceFields = fields) {
  const shot = { ...mkShot({ id: "motion-preview-shot", index: 3, label: "Instability sensed", prompt: "The accepted opening instruction.",
    keyframe: ref("kept-opening.png") }), motionPrompt: BEFORE, keyframeRunId: "kept-opening-run", updatedAt: AT };
  const project = mkProject([shot], { id: "motion-preview-project", updatedAt: AT });
  const candidate = createLtxI2vPromptCandidate({ projectId: project.id, shotId: shot.id, shotRevision: AT, sourcePrompt: BEFORE,
    sourceFields, keyframe: shot.keyframe, keyframeIdentity: { sha256: "a".repeat(64), byteLength: 123 },
    id: "immutable-motion-candidate", issuedAt: AT });
  return { project, candidate };
}
async function mounted(context, respond, sourceFields = fields) {
  const data = fixture(sourceFields), requests = [], saved = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const request = { path: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(request);
    return respond(request, data);
  });
  let runtime = await componentRuntime();
  let { DirectorMotionCandidateReview } = await runtime.load("@/components/director-chat");
  let disabled = false;
  const props = () => ({ ...data, disabled, onSaved: async shot => {
    saved.push(shot); data.project = { ...data.project, shots: data.project.shots.map(row => row.id === shot.id ? shot : row) };
  } });
  const render = () => runtime.render(DirectorMotionCandidateReview, props());
  async function until(predicate) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const tree = render(); if (predicate(tree)) return tree;
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail("The motion review did not reach its expected state.");
  }
  context.after(() => runtime.dispose());
  return { data, requests, saved, render, until, setDisabled: value => { disabled = value; },
    async reconnect() {
      runtime.dispose(); runtime = await componentRuntime();
      ({ DirectorMotionCandidateReview } = await runtime.load("@/components/director-chat"));
    } };
}
function acceptedShot(data) {
  return { ...data.project.shots[0], motionPrompt: data.candidate.motionPrompt, updatedAt: "2026-10-20T10:01:00.000Z",
    promptAuthorship: { version: 1, authorship: "guided", candidateId: data.candidate.id,
      candidateSha256: data.candidate.candidateSha256, acceptedPromptSha256: data.candidate.exactPromptSha256,
      acceptedAt: "2026-10-20T10:01:00.000Z" } };
}

test("Director motion preview preserves exact compiled text and opening without performing an operation", async context => {
  const view = await mounted(context, () => assert.fail("Preview and reconnect must read no mutation API."));
  const tree = view.render();
  assert.equal(view.data.candidate.motionPrompt, `${ACTION} ${CAMERA}`);
  assert.ok(renderedText(tree).includes(view.data.candidate.motionPrompt));
  assert.ok(renderedText(tree).includes(BEFORE));
  assert.equal(renderedButton(tree, "Save motion instruction").props.disabled, false);
  assert.match(renderedText(tree), /generates and approves no image or clip/);
  const images = renderedNodes(tree, node => node.type === "img");
  assert.equal(images.length, 1);
  assert.match(images[0].props.src, /kept-opening.png/);
  assert.equal(new URL(images[0].props.src, "http://sandbox").searchParams.get("w"), "320", "the opening, at most 160 px tall here, is a thumbnail");
  assert.equal(view.requests.length, 0);
  await view.reconnect();
  assert.ok(renderedText(view.render()).includes(view.data.candidate.motionPrompt), "the immutable message candidate renders after reconnect");
  assert.equal(view.requests.length, 0);
});

test("Director motion review shows the shared exact warnings without changing the proposal or disabling Save", async context => {
  const risky = { ...fields, action: { mode: "text", text: "The man turns slowly beside a tripod, breathing, without shoes. The view pans left." } };
  const view = await mounted(context, () => assert.fail("Reading warnings cannot invoke an operation."), risky);
  const before = structuredClone(view.data), expected = directorMotionCraftReading(view.data.project, view.data.project.shots[0], view.data.candidate).advisories;
  assert.deepEqual(new Set(expected.map(row => row.code)), new Set(["camera-equipment", "breathing", "slowly-on-subject", "negation", "camera-elsewhere"]));
  const check = tree => {
    const warnings = renderedNodes(tree, node => node.props["data-prompt-advisory"]);
    assert.deepEqual(warnings.map(node => node.props["data-prompt-advisory"]), expected.map(row => row.code));
    for (const advisory of expected) {
      assert.ok(warnings.some(node => renderedText(node).includes(advisory.match) && renderedText(node).includes(advisory.message)));
    }
    assert.ok(renderedText(tree).includes(view.data.candidate.motionPrompt), "the candidate's complete exact bytes remain displayed");
    assert.equal(renderedButton(tree, "Save motion instruction").props.disabled, false, "craft advice grants no new acceptance policy");
    assert.match(renderedText(tree), /does not guarantee static framing, travel amount or keeping the subject in frame/);
  };
  check(view.render());
  await view.reconnect();
  check(view.render());
  assert.deepEqual(view.data, before);
  assert.equal(view.requests.length, 0);
});

test("source-owned motion review exposes only camera evidence measured on its frozen cast, never a guessed framing verdict", async context => {
  const view = await mounted(context, () => assert.fail("Evidence inspection cannot invoke an operation."));
  const shot = { ...view.data.project.shots[0], castMemberIds: ["wisp"] };
  view.data.project = { ...view.data.project, shots: [shot], castDescriptors: { wisp: { name: "Bandwidth-Wisp" } } };
  const before = structuredClone(view.data), tree = view.render();
  const evidence = renderedNodes(tree, node => node.type === "details" && renderedText(node).includes("Measured camera and framing evidence for this cast"))[0];
  assert.ok(evidence);
  assert.match(renderedText(evidence), /actual framing has not been visually classified/);
  assert.match(renderedText(evidence), /These recorded pairings do not classify this proposal/);
  assert.match(renderedText(evidence), /s02-wide-pushin/);
  assert.equal(renderedButton(tree, "Save motion instruction").props.disabled, false);
  assert.deepEqual(view.data, before);
  view.data.project = { ...view.data.project, castDescriptors: { wisp: { name: "A different human" } } };
  assert.equal(renderedNodes(view.render(), node => node.type === "details" && renderedText(node).includes("Measured camera and framing evidence for this cast")).length, 0);
  assert.equal(view.requests.length, 0);
});

test("explicit Director Save uses the manual exact-candidate proof once and survives reconnect as saved", async context => {
  const view = await mounted(context, (request, data) => {
    assert.equal(request.method, "POST");
    assert.equal(request.path, `/api/projects/${data.project.id}/shots/${data.candidate.shotId}/prompt-candidates/${data.candidate.id}/accept`);
    assert.deepEqual(request.body, promptCandidateAcceptanceInput(data.candidate));
    return Response.json({ outcome: "accepted", shot: acceptedShot(data), provenance: { state: "accepted-unmodified" } });
  });
  const before = structuredClone(view.data.project.shots[0]);
  const button = renderedButton(view.render(), "Save motion instruction");
  button.props.onClick(); button.props.onClick();
  await view.until(tree => /Motion instruction saved/.test(renderedText(tree)));
  assert.equal(view.requests.length, 1, "two immediate clicks cannot submit twice");
  assert.equal(view.saved.length, 1);
  const after = view.data.project.shots[0];
  assert.equal(after.prompt, before.prompt);
  assert.deepEqual(after.keyframe, before.keyframe);
  assert.equal(after.keyframeRunId, before.keyframeRunId);
  assert.equal(after.seed, before.seed);
  assert.deepEqual(after.clip, before.clip);
  assert.equal(after.motionPrompt, view.data.candidate.motionPrompt);
  await view.reconnect();
  const restored = view.render();
  assert.match(renderedText(restored), /Motion instruction saved.*separate authorization/);
  assert.equal(renderedNodes(restored, node => node.type === "button").length, 0, "the saved authoritative candidate pointer prevents replay after refresh");
  assert.equal(view.requests.length, 1, "saving motion never submits a render or model request");
});

test("changed source or disconnected Director cannot save a historical motion proposal", async context => {
  const view = await mounted(context, () => assert.fail("A stale or disconnected proposal cannot be accepted."));
  view.setDisabled(true);
  assert.equal(renderedButton(view.render(), "Save motion instruction").props.disabled, true);
  view.setDisabled(false);
  view.data.project = { ...view.data.project, shots: [{ ...view.data.project.shots[0], keyframe: ref("another-opening.png") }] };
  const tree = view.render();
  assert.equal(renderedButton(tree, "Save motion instruction").props.disabled, true);
  assert.match(renderedText(tree), /changed after this proposal/);
  assert.equal(view.requests.length, 0);
});

test("the existing acceptance owner's busy refusal leaves the proposal and current Shot untouched", async context => {
  const view = await mounted(context, () => Response.json({ outcome: "busy", error: "The Shot has active Run ownership; the exact prompt was not changed." }, { status: 409 }));
  const before = structuredClone(view.data.project);
  renderedButton(view.render(), "Save motion instruction").props.onClick();
  await view.until(tree => renderedNodes(tree, node => node.props.role === "alert").length === 1);
  assert.deepEqual(view.data.project, before);
  assert.equal(view.saved.length, 0);
  assert.match(renderedText(view.render()), /active Run ownership/);
  assert.equal(view.requests.length, 1);
});

test("an earlier acceptance pointer cannot mark later edited motion as the current saved proposal", async context => {
  const view = await mounted(context, () => assert.fail("Inspecting an earlier acceptance cannot write."));
  view.data.project = { ...view.data.project, shots: [{ ...acceptedShot(view.data), motionPrompt: "A later artist instruction.",
    updatedAt: "2026-10-20T10:02:00.000Z" }] };
  const tree = view.render();
  assert.doesNotMatch(renderedText(tree), /Motion instruction saved/);
  assert.match(renderedText(tree), /changed after this proposal/);
  assert.equal(renderedButton(tree, "Save motion instruction").props.disabled, true);
  assert.equal(view.requests.length, 0);
});
