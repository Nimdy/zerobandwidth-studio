import { createHash } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { mkProject, mkShot, ref } from "./helpers.mjs";
import {
  compileLtxI2vGuideV1,
  promptCandidateAcceptanceInput,
} from "@/lib/projects/prompt-authorship";
import { pickShotEdit } from "@/lib/projects/contracts";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-prompt-candidate-"));
const dataDir = path.join(sandbox, "data");
const inputDir = path.join(sandbox, "comfy-input");
const outputDir = path.join(sandbox, "comfy-output");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const {
  acceptPromptCandidate,
  getLtxI2vPromptCandidate,
  getShotPromptAuthorship,
  issueLtxI2vPromptCandidate,
} = await import("@/lib/projects/prompt-candidate-server");
const { getProject, updateShot } = await import("@/lib/projects/store");

const projectId = "prompt-project";
const shotId = "guided-shot";
const shotRevision = "2026-07-13T22:30:00.000Z";
const keyframe = ref("guided-source.png", "keyframes");
const sourcePrompt = "Producer exact prompt before guidance.";
const sourceBytes = Buffer.from("exact guided keyframe bytes\n", "utf8");
const sourceSha256 = createHash("sha256").update(sourceBytes).digest("hex");
const fields = {
  initialFraming: { mode: "source-owned" },
  action: { mode: "text", text: "She walks toward the doorway and stops at the threshold." },
  interaction: { mode: "text", text: "Her hand pushes the curtain aside." },
  performance: { mode: "not-applicable" },
  camera: { mode: "text", text: "The camera tracks backward and settles in a medium shot." },
  audio: { mode: "text", text: "Soft room ambience and distant traffic continue throughout." },
  atmosphere: { mode: "source-owned" },
};

async function seed() {
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(inputDir, { recursive: true, force: true });
  await fs.rm(outputDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outputDir, keyframe.subfolder), { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(path.join(outputDir, keyframe.subfolder, keyframe.filename), sourceBytes);
  const shot = {
    ...mkShot({ id: shotId, prompt: sourcePrompt, keyframe }),
    createdAt: shotRevision,
    updatedAt: shotRevision,
  };
  const project = mkProject([shot], {
    id: projectId,
    slug: "prompt-project",
    createdAt: shotRevision,
    updatedAt: shotRevision,
  });
  await fs.writeFile(
    path.join(dataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }, null, 2),
    "utf8",
  );
}

beforeEach(seed);

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(sandbox, { recursive: true, force: true });
});

test("issuing a Guided candidate preserves the Exact Shot and returns immutable preview evidence", async () => {
  const result = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });

  assert.equal(result.outcome, "issued");
  const { candidate } = result;
  assert.match(candidate.id, /^[0-9a-f-]{36}$/);
  assert.match(candidate.candidateSha256, /^[a-f0-9]{64}$/);
  assert.equal(candidate.projectId, projectId);
  assert.equal(candidate.shotId, shotId);
  assert.equal(candidate.shotRevision, shotRevision);
  assert.equal(candidate.state, "candidate");
  assert.equal(candidate.authorship, "guided");
  assert.equal(candidate.sourcePrompt, sourcePrompt);
  assert.equal(candidate.keyframe.sha256, sourceSha256);
  assert.equal(candidate.keyframe.byteLength, sourceBytes.byteLength);
  assert.deepEqual(candidate.diff, {
    before: sourcePrompt,
    after: candidate.exactPrompt,
    changed: true,
  });
  assert.deepEqual(await getLtxI2vPromptCandidate(candidate.id), candidate);

  const project = await getProject(projectId);
  const shot = project.shots.find((value) => value.id === shotId);
  assert.equal(shot.prompt, sourcePrompt);
  assert.equal(shot.updatedAt, shotRevision);
  assert.equal(shot.promptAuthorship, undefined);
});

test("explicit acceptance atomically adopts the exact preview and preserves the immutable candidate", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const beforeAcceptance = await getLtxI2vPromptCandidate(issued.candidate.id);

  const accepted = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );

  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.shot.prompt, issued.candidate.exactPrompt);
  assert.deepEqual(accepted.shot.promptAuthorship, {
    version: 1,
    authorship: "guided",
    candidateId: issued.candidate.id,
    candidateSha256: issued.candidate.candidateSha256,
    acceptedPromptSha256: issued.candidate.exactPromptSha256,
    acceptedAt: accepted.shot.promptAuthorship.acceptedAt,
  });
  assert.deepEqual(accepted.provenance, {
    authorship: "guided",
    state: "accepted-unmodified",
    candidateId: issued.candidate.id,
    candidateSha256: issued.candidate.candidateSha256,
    acceptedPromptSha256: issued.candidate.exactPromptSha256,
    acceptedAt: accepted.shot.promptAuthorship.acceptedAt,
    profileId: issued.candidate.profileId,
    compilerId: issued.candidate.compilerId,
  });
  assert.deepEqual(await getLtxI2vPromptCandidate(issued.candidate.id), beforeAcceptance);

  const persisted = await getProject(projectId);
  assert.deepEqual(
    persisted.shots.find((value) => value.id === shotId),
    accepted.shot,
  );
});

test("a later Exact edit stays legal and changes Guided provenance without erasing acceptance", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const accepted = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );
  assert.equal(accepted.outcome, "accepted");
  const acceptedPointer = structuredClone(accepted.shot.promptAuthorship);

  const manualPrompt = "  Producer manually changes the accepted prompt.\r\n  ";
  const edited = await updateShot(projectId, shotId, { prompt: manualPrompt });

  assert.equal(edited.prompt, manualPrompt);
  assert.deepEqual(edited.promptAuthorship, acceptedPointer);
  assert.deepEqual(await getShotPromptAuthorship(projectId, shotId), {
    authorship: "guided",
    state: "modified-after-guidance",
    candidateId: issued.candidate.id,
    candidateSha256: issued.candidate.candidateSha256,
    acceptedPromptSha256: issued.candidate.exactPromptSha256,
    acceptedAt: acceptedPointer.acceptedAt,
    profileId: issued.candidate.profileId,
    compilerId: issued.candidate.compilerId,
  });
});

test("duplicate persisted candidate identity fails closed instead of choosing evidence", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const file = path.join(dataDir, "db.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  db.promptCandidates.push(structuredClone(db.promptCandidates[0]));
  await fs.writeFile(file, JSON.stringify(db, null, 2), "utf8");

  assert.equal(await getLtxI2vPromptCandidate(issued.candidate.id), null);
  const accepted = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );
  assert.equal(accepted.outcome, "invalid");
  assert.match(accepted.reason, /stored prompt candidate evidence is malformed/i);
});

test("acceptance rejects a stale source prompt without overwriting the producer edit", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const changed = "Producer changed the Exact prompt after preview.";
  await updateShot(projectId, shotId, { prompt: changed });

  const result = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );

  assert.equal(result.outcome, "stale");
  const shot = (await getProject(projectId)).shots.find((value) => value.id === shotId);
  assert.equal(shot.prompt, changed);
  assert.equal(shot.promptAuthorship, undefined);
});

test("acceptance rejects changed keyframe bytes even when the locator is unchanged", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  await fs.writeFile(
    path.join(outputDir, keyframe.subfolder, keyframe.filename),
    Buffer.from("different keyframe bytes\n", "utf8"),
  );

  const result = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );

  assert.equal(result.outcome, "stale");
  assert.match(result.reason, /keyframe/i);
  const shot = (await getProject(projectId)).shots.find((value) => value.id === shotId);
  assert.equal(shot.prompt, sourcePrompt);
  assert.equal(shot.promptAuthorship, undefined);
});

test("acceptance rejects altered preview proof and active Run ownership", async () => {
  let issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const altered = await acceptPromptCandidate(projectId, shotId, {
    ...promptCandidateAcceptanceInput(issued.candidate),
    sourceFieldsSha256: "f".repeat(64),
  });
  assert.equal(altered.outcome, "invalid");
  assert.equal((await getProject(projectId)).shots[0].prompt, sourcePrompt);

  await seed();
  issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  await updateShot(projectId, shotId, { status: "queued", promptId: "active-run" });
  const busy = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );
  assert.equal(busy.outcome, "busy");
  assert.equal(busy.shot.prompt, sourcePrompt);
  assert.equal(busy.shot.promptAuthorship, undefined);
});

test("acceptance replay is idempotent and generic browser edits cannot forge provenance", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const proof = promptCandidateAcceptanceInput(issued.candidate);
  const first = await acceptPromptCandidate(projectId, shotId, proof);
  assert.equal(first.outcome, "accepted");

  const replay = await acceptPromptCandidate(projectId, shotId, proof);
  assert.equal(replay.outcome, "already-accepted");
  assert.deepEqual(replay.shot.promptAuthorship, first.shot.promptAuthorship);
  assert.deepEqual(replay.provenance, first.provenance);

  assert.deepEqual(
    pickShotEdit({
      prompt: "A legitimate Exact edit.",
      promptAuthorship: {
        version: 1,
        authorship: "guided",
        candidateId: "forged",
      },
    }),
    { prompt: "A legitimate Exact edit." },
  );
});

test("byte-identical candidate adoption still records explicit Guided provenance", async () => {
  const compilation = compileLtxI2vGuideV1(fields);
  assert.equal(compilation.ok, true);
  await updateShot(projectId, shotId, { prompt: compilation.exactPrompt });

  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  assert.equal(issued.candidate.diff.changed, false);
  assert.equal(issued.candidate.diff.before, issued.candidate.diff.after);

  const accepted = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );
  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.shot.prompt, issued.candidate.exactPrompt);
  assert.equal(accepted.provenance.authorship, "guided");
  assert.equal(accepted.provenance.state, "accepted-unmodified");
  assert.equal(accepted.shot.promptAuthorship.candidateId, issued.candidate.id);
});

test("Shot authorship resolution rejects cross-Shot and cross-project candidate pointers", async () => {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const pointer = {
    version: 1,
    authorship: "guided",
    candidateId: issued.candidate.id,
    candidateSha256: issued.candidate.candidateSha256,
    acceptedPromptSha256: issued.candidate.exactPromptSha256,
    acceptedAt: issued.candidate.issuedAt,
  };
  const file = path.join(dataDir, "db.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  db.projects[0].shots.push({
    ...mkShot({ id: "wrong-shot", prompt: issued.candidate.exactPrompt, keyframe }),
    promptAuthorship: pointer,
  });
  db.projects.push(mkProject([{
    ...mkShot({ id: "foreign-shot", prompt: issued.candidate.exactPrompt, keyframe }),
    promptAuthorship: pointer,
  }], { id: "foreign-project", slug: "foreign-project" }));
  await fs.writeFile(file, JSON.stringify(db, null, 2), "utf8");

  assert.equal(await getShotPromptAuthorship(projectId, "wrong-shot"), null);
  assert.equal(await getShotPromptAuthorship("foreign-project", "foreign-shot"), null);
});

test("legacy Shots remain Exact and malformed issue bodies create no candidate", async () => {
  assert.deepEqual(await getShotPromptAuthorship(projectId, shotId), {
    authorship: "exact",
    state: "exact",
  });
  const malformed = await issueLtxI2vPromptCandidate(projectId, shotId, {
    fields,
    assistantText: "unversioned hidden input",
  });
  assert.equal(malformed.outcome, "invalid");
  assert.equal((await getProject(projectId)).shots[0].prompt, sourcePrompt);
});
