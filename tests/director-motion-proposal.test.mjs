import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-motion-proposal-"));
const dataDir = path.join(sandbox, "data");
const outputDir = path.join(sandbox, "outputs");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { startRoomPass } = await import("@/lib/brain/room-pass");
const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const IMAGE = Buffer.from("an immutable synthetic opening image\n");
const IMAGE_SHA = createHash("sha256").update(IMAGE).digest("hex");
const keyframe = ref("opening.png", "motion-proposal");
const revision = "2026-10-20T12:00:00.000Z";
const instruction = "The light form remains right of the human and the floor crystal.";
const motion = "The light form ripples while the human watches the crystal.";
const nextMotion = "The human reaches above the crystal while the light form hovers beside his palm.";
const text = "Suggest revised motion for Shot 3: the human crouches, his hand stops short of the crystal, and the light being stays separate.";
const fields = {
  initialFraming: { mode: "source-owned" },
  action: { mode: "text", text: "The human lowers into a crouch, bringing his hand close to the crystal and stopping with a visible gap." },
  interaction: { mode: "text", text: "The light form hovers distinctly to his right, fully visible and separated from the crystal." },
  performance: { mode: "not-applicable" },
  camera: { mode: "text", text: "The view eases forward slightly, ending with the human, light form and crystal visible." },
  audio: { mode: "not-applicable" },
  atmosphere: { mode: "source-owned" },
};
const reply = "I suggest revising only the motion instruction and keeping the opening image. Review the exact proposal before saving it; no animation is authorized.";
const followup = "That would repeat the failed pull-back. The five-second test also rotated the view and brought Luma too close to the crystal. Keep Luma on Arin's right, fully visible at chest height with dark air beneath him, and keep the crystal fixed in the floor. Arin should lower from standing into a balanced crouch and pause with his fingertips visibly separated from the crystal. Only Shot 4 should guide his hand. Please prepare a corrected motion instruction for me to review, without rendering or changing the opening image. I don't want to rewrite technical prompts myself.";
// The recorded advice-only answer's wording, with synthetic fixture cast names.
const recordedAdvice = "The current motion instruction for Shot 3 'Instability Sensed' fails because it causes Luma to disappear and mispositions Arin's hand relative to the crystal. The proposed revision must preserve the opening still, maintain Luma’s full visibility at chest height on Arin’s right, and keep the crystal fixed in the floor. The motion should show Arin lowering from standing into a balanced crouch, with his fingertips clearly separated from the crystal, and no movement of Luma toward the crystal. The camera must remain stable—no pull-back, no rotation—and the dark air beneath Luma must stay visible. Only Shot 4 should handle the hand-guiding action, ensuring continuity and avoiding overlap or visual conflict. This revision directly addresses the manual review’s concerns: Luma’s disappearance, hand overlap, and profile drift.";

beforeEach(async () => {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(path.join(outputDir, keyframe.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, keyframe.subfolder, keyframe.filename), IMAGE);
  const shot = { ...mkShot({ id: "motion-shot", index: 3, label: "Instability", prompt: instruction, keyframe,
    castMemberIds: ["human", "light"] }), motionPrompt: motion, createdAt: revision, updatedAt: revision };
  const next = { ...mkShot({ id: "following-shot", index: 4, label: "Guidance", prompt: "The hand is near the crystal." }),
    motionPrompt: nextMotion, createdAt: revision, updatedAt: revision };
  const project = mkProject([shot, next], { id: "motion-project", name: "Crystal chamber", kind: "visual", castPolicy: "ensemble",
    brief: "Earlier outline: a human and a light being meet.", treatment: "A human reaches toward a crystal while a light being guides his hand.", createdAt: revision, updatedAt: revision,
    castDescriptors: { human: { name: "Arin" }, light: { name: "Luma" } } });
  await fs.writeFile(path.join(dataDir, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
});

async function answer(raw, overrides = {}) {
  const project = await store.getProjectReadOnly("motion-project");
  const calls = [];
  const observations = [];
  const outcomes = [];
  const result = await answerDirectorConversation({ project, text, focusShot: project.shots[0], turns: [], fieldSummary: "Existing opening and saved motion.", onExecution: patch => observations.push(patch), ...overrides.input }, {
    health: async () => true, contextTokens: async () => 16384,
    countTokens: async messages => Math.ceil(messages.map(row => row.content).join("\n").length / 4),
    listCharacters: async () => [], staleSketchPanelIds: async () => [],
    planningTable: async () => ({ body: { stages: [] } }), planningBuild: async () => ({ outcome: "blocked" }),
    startPass: (identity, dependencies) => {
      const pass = startRoomPass(identity, dependencies);
      return { ...pass, finish: outcome => { outcomes.push(outcome); pass.finish(outcome); } };
    },
    brain: async (messages, options) => {
      calls.push({ messages, options });
      const answer = typeof raw === "string" ? raw : JSON.stringify(raw);
      options.onProgress?.({ pieces: 1, answerText: answer, model: "fixture-chat" });
      await overrides.duringBrain?.(); return answer;
    },
  });
  return { result, calls, project, observations, outcomes };
}

test("general motion advice stays a plain 4B conversation with no renderer proposal or planning job", async () => {
  const before = await store.getProjectReadOnly("motion-project");
  const { result, calls, observations } = await answer(reply);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.jsonSchema, undefined, "ordinary conversation is never a structured renderer-field author");
  assert.equal(result.text, reply);
  assert.equal(result.motionCandidate, undefined);
  assert.equal(result.motionProposalError, undefined);
  /* Progress only (S1 delivery): the live record counts the reply as it forms and carries none of its words; the finished reply is the message. */
  assert.ok(observations.some(row => row.phase === "generating" && row.answerChars > 0), "plain conversation retains existing live reply progress");
  assert.ok(observations.every(row => !row.answerPreview), "no word of the reply is written before it is checked");
  assert.ok(!calls[0].messages[0].content.includes("FORMAT_ONLY_FIELD_EXAMPLE_JSON"));
  assert.deepEqual(await store.getProjectReadOnly(before.id), before);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM planning_jobs WHERE project_id = ?").get(before.id).n, 0);
  assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, "db.json"), "utf8")).promptCandidates?.length ?? 0, 0);
});

test("explicit motion drafting cannot fall back to a 4B completion when its canonical planning owner is bypassed", async () => {
  for (const text of [followup, "Please draft a corrected motion instruction for this shot.", "Prepare motion for Shot 4."]) {
    const { result, calls } = await answer(reply, { input: { text } });
    assert.equal(calls.length, 0, "only the explicit canonical specialist path may draft renderer fields");
    assert.equal(result.source, "failed");
    assert.equal(result.motionCandidate, undefined);
    assert.match(result.text, /planning|specialist|35B/i);
  }
});

test("questions about writing a motion instruction remain ordinary conversational advice", async () => {
  for (const text of ["How should I write a motion instruction?", "Explain how to prepare a motion prompt."]) {
    const { result, calls } = await answer(reply, { input: { text } });
    assert.equal(calls.length, 1, "asking how is advice, not an instruction to spend a specialist completion");
    assert.equal(calls[0].options.jsonSchema, undefined);
    assert.equal(result.source, "director");
    assert.equal(result.motionCandidate, undefined);
  }
});

test("general motion advice reads the current focused sources and following Shot without specialist formatting", async () => {
  const before = await store.getProjectReadOnly("motion-project");
  const snapshot = { messages: [], question: null, summary: "Current Shot motion review.", state: {
    planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
  } };
  const { readDirectorStateRetrieval } = await import("@/lib/director/project-conversation-server");
  snapshot.state.retrieval = await readDirectorStateRetrieval(before, snapshot);
  const row = snapshot.state.retrieval.shots.find(row => row.shotId === before.shots[0].id);
  const note = "The hand overlaps the crystal and the light being disappears. " + "Keep opening metadata. ".repeat(40);
  row.manualReview = { source: "shot-review", status: "current", verdict: "reshoot", note, recordedAt: revision,
    clipFilename: "old.mp4", runId: "rejected-motion", artifactSha256: "b".repeat(64), preferenceId: "typed-review", error: null };
  const { result, calls, outcomes } = await answer(reply, { input: { production: snapshot } });
  assert.equal(calls.length, 1);
  const prompt = calls[0].messages[0].content;
  assert.ok(prompt.includes(motion)); assert.ok(prompt.includes(nextMotion));
  assert.ok(!prompt.includes("FORMAT_ONLY_FIELD_EXAMPLE_JSON"));
  const { DIRECTOR_RECORDS_DATA_LEAD } = await import("@/lib/director/pack-labels");
  const reading = JSON.parse(prompt.split("\n").find(line => line.startsWith(DIRECTOR_RECORDS_DATA_LEAD)).slice(DIRECTOR_RECORDS_DATA_LEAD.length));
  assert.deepEqual(reading.sourceStory, { field: "treatment", text: before.treatment });
  assert.equal(reading.focusedShot.manualReview.noteExcerpt.text, note.slice(0, 700));
  assert.equal(outcomes[0].result.sections.find(row => row.id === "focus").status, "whole");
  assert.equal(result.motionCandidate, undefined);
});

test("unrelated creative advice and source-attribution checks remain on the existing conversational path", async () => {
  const plain = await answer("A proposed color idea is a small amber highlight.", { input: { text: "Suggest one color idea for this shot." } });
  assert.equal(plain.calls.length, 1); assert.equal(plain.calls[0].options.jsonSchema, undefined);
  assert.equal(plain.result.motionCandidate, undefined);
  const attributed = await answer("The source story specifies that the camera remains stable.");
  assert.equal(attributed.result.source, "withheld");
  assert.ok(attributed.result.reading.validation.some(issue => issue.startsWith("source-detail:")));
});

test("motion target eligibility separates contextual mentions from explicit other-Shot and multi-Shot requests", async () => {
  const { directorMotionProposalRequested, parseDirectorMotionReply } = await import("@/lib/director/motion-proposal");
  const project = await store.getProjectReadOnly("motion-project"), focus = project.shots[0];
  for (const text of [
    "Prepare motion for Shot 3.", "Please draft corrected motion for this shot.",
    "Unlike Shot 4, fix this motion without changing the opening.",
    "Revise motion for Shot 3; do not change Shot 4.",
    "Shot 3 crouches, only Shot 4 guides his hand. Suggest revised motion.",
    "Prepare revised motion for this Shot before Shot 4.",
    "Improve this motion for continuity with Shot 4.",
  ]) assert.equal(directorMotionProposalRequested(project, focus, text), true, text);
  for (const text of [
    "Fix animation in Shot 4.", "Prepare motion for Shot 4.", "Revise Shot 4 motion.",
    "Please draft corrected motion for Shot 4.",
    "For Shot 4, prepare corrected motion.", "Only Shot 4 should be changed. Prepare motion.",
    "Only Shot 4 needs new motion.", "Only Shot 4 should be adjusted. Prepare motion.",
    "Only Shot 4 should change its motion.", "Only Shot 4 should have its motion revised.",
    "Fix Shot 4 then Shot 3 motion.", "Revise Shots 3-4 motion.", "Prepare motion for Shots 3 and 4.",
    "Revise Shots 3 to 4 motion.", "Revise Shots 3 through 4 motion.", "Revise Shots 3—4 motion.",
    "Improve Shot 3 motion and Shot 4 motion.", "Fix animation in Shot 99.",
  ]) assert.equal(directorMotionProposalRequested(project, focus, text), false, text);
  const namedReply = "Arin and Luma can remain separate; review these proposed words before saving.";
  assert.equal(parseDirectorMotionReply(JSON.stringify({ reply: namedReply, motionProposal: { fields } }), project, focus).reply, namedReply,
    "names in plain conversation remain allowed; only renderer fields are name-free");
});

test("a failed model reply saves a typed refusal's words and never an untyped failure's text (P0 #18)", async (t) => {
  const logged = t.mock.method(console, "error", () => undefined);
  const SECRET = "connect ECONNREFUSED /home/private-user/.zb-secret/brain.sock";
  const raw = await answer(reply, { duringBrain: () => { throw new TypeError(SECRET); } });
  assert.equal(JSON.stringify(raw.result).includes("private-user"), false, "not in the answer, its evidence or its reading");
  assert.equal(JSON.stringify(raw.outcomes).includes("private-user"), false, "not in the room pass's recorded summary");
  assert.match(raw.result.text, /The language model did not answer\./);
  assert.equal(raw.result.reading.error, "The language model did not answer.");
  assert.ok(logged.mock.calls.some(call => call.arguments.includes("director reading: model call failed")), "the failure goes to the server log");
  const { BrainError } = await import("@/lib/brain/client");
  const typed = await answer(reply, { duringBrain: () => { throw new BrainError("Brain did not answer within 180 s.", 504); } });
  assert.match(typed.result.text, /Brain did not answer within 180 s\./, "a typed refusal keeps its words");
  assert.equal(typed.result.reading.error, "Brain did not answer within 180 s.");
});
