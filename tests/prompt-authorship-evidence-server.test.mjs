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

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-prompt-evidence-"));
const dataDir = path.join(sandbox, "data");
const outputDir = path.join(sandbox, "comfy-output");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const {
  parsePromptAuthorshipEvidence,
  resolvePromptAuthorshipEvidence,
} = await import("@/lib/projects/prompt-authorship-evidence-server");
const {
  acceptPromptCandidate,
  issueLtxI2vPromptCandidate,
} = await import("@/lib/projects/prompt-candidate-server");
const { getProject, updateShot } = await import("@/lib/projects/store");

const projectId = "prompt-evidence-project";
const shotId = "prompt-evidence-shot";
const revision = "2026-07-13T23:15:00.000Z";
const keyframe = ref("prompt-evidence-source.png", "keyframes");
const sourcePrompt = "The producer's exact prompt before guidance.";
const fields = {
  initialFraming: { mode: "source-owned" },
  action: { mode: "text", text: "She crosses the room and stops at the open doorway." },
  interaction: { mode: "not-applicable" },
  performance: { mode: "not-applicable" },
  camera: { mode: "static" },
  audio: { mode: "silence" },
  atmosphere: { mode: "source-owned" },
};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function seed(prompt = sourcePrompt) {
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(outputDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outputDir, keyframe.subfolder), { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(
    path.join(outputDir, keyframe.subfolder, keyframe.filename),
    Buffer.from("receipt-complete prompt evidence keyframe\n", "utf8"),
  );
  const shot = {
    ...mkShot({ id: shotId, prompt, keyframe }),
    createdAt: revision,
    updatedAt: revision,
  };
  const project = mkProject([shot], {
    id: projectId,
    slug: projectId,
    createdAt: revision,
    updatedAt: revision,
  });
  await fs.writeFile(
    path.join(dataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }, null, 2),
    "utf8",
  );
  return shot;
}

async function acceptGuided() {
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields });
  assert.equal(issued.outcome, "issued");
  const accepted = await acceptPromptCandidate(
    projectId,
    shotId,
    promptCandidateAcceptanceInput(issued.candidate),
  );
  assert.equal(accepted.outcome, "accepted");
  return { candidate: issued.candidate, shot: accepted.shot };
}

function assertDeepFrozen(value) {
  if (value === null || typeof value !== "object") return;
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

beforeEach(() => seed());

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(sandbox, { recursive: true, force: true });
});

test("legacy Exact authorship resolves from the already-read Shot and round-trips strictly", async () => {
  const shot = (await getProject(projectId)).shots[0];
  const evidence = await resolvePromptAuthorshipEvidence(projectId, shot);

  assert.deepEqual(evidence, {
    version: 1,
    projectId,
    shotId,
    kind: "exact",
    state: "exact",
    currentPromptSha256: sha256(sourcePrompt),
  });
  assertDeepFrozen(evidence);
  assert.deepEqual(parsePromptAuthorshipEvidence(structuredClone(evidence)), evidence);
  assert.equal(parsePromptAuthorshipEvidence({ ...evidence, hidden: true }), null);
});

test("same-text Guided adoption returns the exact pointer and complete immutable candidate", async () => {
  const compilation = compileLtxI2vGuideV1(fields);
  assert.equal(compilation.ok, true);
  await seed(compilation.exactPrompt);
  const { candidate, shot } = await acceptGuided();

  const evidence = await resolvePromptAuthorshipEvidence(projectId, shot);
  assert.equal(evidence.kind, "guided");
  assert.equal(evidence.state, "accepted-unmodified");
  assert.equal(evidence.currentPromptSha256, candidate.exactPromptSha256);
  assert.deepEqual(evidence.acceptance, shot.promptAuthorship);
  assert.deepEqual(evidence.candidate, candidate);
  assert.equal(evidence.candidate.diff.changed, false);
  assert.notStrictEqual(evidence.acceptance, shot.promptAuthorship);
  assert.notStrictEqual(evidence.candidate, candidate);
  assert.notStrictEqual(evidence.candidate.sourceFields, candidate.sourceFields);
  assertDeepFrozen(evidence);
  assert.deepEqual(parsePromptAuthorshipEvidence(structuredClone(evidence)), evidence);
});

test("a later Exact edit preserves complete Guided acceptance evidence with a new current hash", async () => {
  const { candidate, shot: accepted } = await acceptGuided();
  const manualPrompt = "  The producer's later exact edit stays byte-preserved.\r\n ";
  const edited = await updateShot(projectId, shotId, { prompt: manualPrompt });
  assert.notEqual(edited.prompt, accepted.prompt);

  const evidence = await resolvePromptAuthorshipEvidence(projectId, edited);
  assert.equal(evidence.kind, "guided");
  assert.equal(evidence.state, "modified-after-guidance");
  assert.equal(evidence.currentPromptSha256, sha256(manualPrompt));
  assert.equal(evidence.acceptance.acceptedPromptSha256, candidate.exactPromptSha256);
  assert.equal(evidence.candidate.exactPrompt, candidate.exactPrompt);
  assertDeepFrozen(evidence);
  assert.deepEqual(parsePromptAuthorshipEvidence(structuredClone(evidence)), evidence);
});

test("Guided resolution fails closed for cross-project, cross-Shot, and malformed pointers", async () => {
  const { shot } = await acceptGuided();
  await assert.rejects(
    () => resolvePromptAuthorshipEvidence("foreign-project", shot),
    /project|cross-link|belong/i,
  );
  await assert.rejects(
    () => resolvePromptAuthorshipEvidence(projectId, { ...shot, id: "foreign-shot" }),
    /shot|cross-link|belong/i,
  );
  await assert.rejects(
    () => resolvePromptAuthorshipEvidence(projectId, {
      ...shot,
      promptAuthorship: { ...shot.promptAuthorship, candidateSha256: "f".repeat(64) },
    }),
    /pointer|cross-link|guided/i,
  );
});

test("missing immutable Guided evidence fails closed without an Exact fallback", async () => {
  const { shot } = await acceptGuided();
  const file = path.join(dataDir, "db.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  db.promptCandidates = [];
  await fs.writeFile(file, JSON.stringify(db, null, 2), "utf8");

  await assert.rejects(
    () => resolvePromptAuthorshipEvidence(projectId, shot),
    /candidate evidence is missing.*no exact fallback/i,
  );
});

test("stored candidate tamper and strict-parser tamper never fall back to Exact", async () => {
  const { shot } = await acceptGuided();
  const validEvidence = await resolvePromptAuthorshipEvidence(projectId, shot);
  const file = path.join(dataDir, "db.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  db.promptCandidates[0].sourcePrompt = "tampered without matching hashes";
  await fs.writeFile(file, JSON.stringify(db, null, 2), "utf8");

  await assert.rejects(
    () => resolvePromptAuthorshipEvidence(projectId, shot),
    /candidate|guided|malformed/i,
  );
  assert.equal(
    parsePromptAuthorshipEvidence({
      ...structuredClone(validEvidence),
      currentPromptSha256: "f".repeat(64),
    }),
    null,
  );
  assert.equal(
    parsePromptAuthorshipEvidence({
      ...structuredClone(validEvidence),
      candidate: {
        ...structuredClone(validEvidence.candidate),
        exactPrompt: "tampered candidate text",
      },
    }),
    null,
  );
  assert.equal(
    parsePromptAuthorshipEvidence({
      ...structuredClone(validEvidence),
      acceptance: {
        ...structuredClone(validEvidence.acceptance),
        candidateId: "different-candidate",
      },
    }),
    null,
  );
});

test("resolver consumes the supplied Shot and reads only immutable candidate storage", async () => {
  const source = await fs.readFile(
    new URL("../lib/projects/prompt-authorship-evidence-server.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /readStoredLtxI2vPromptCandidate/);
  assert.doesNotMatch(source, /\bgetProject\b|\breadDb\b/);
  assert.match(
    source,
    /resolvePromptAuthorshipEvidence\([\s\S]+?projectId: string,[\s\S]+?shot: Pick<Shot/,
  );
});
