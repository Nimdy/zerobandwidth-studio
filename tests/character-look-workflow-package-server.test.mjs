import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "character-look-package-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { planWorkflowPackageRunInputLocator } = await import(
  "@/lib/comfy/workflow-package-run-input-plan"
);
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const contract = await import("@/lib/projects/character-look-workflow-package-contract");
const server = await import("@/lib/projects/character-look-workflow-package-server");
const decisions = await import("@/lib/projects/character-look-decision-server");
const { readGenerationReceipt } = await import("@/lib/receipts/read");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const RUN_ID = "33333333-3333-4333-8333-333333333333";
const headshot = {
  filename: "headshot.png",
  subfolder: "characters/actor-1",
  type: "output",
};
const body = {
  filename: "body.png",
  subfolder: "characters/actor-1",
  type: "output",
};
const source = contract.characterLookSourceSnapshot({
  version: 1,
  characterId: "actor-1",
  lookId: "look-1",
  plan: {
    name: "Tech coat",
    description: "reflective tech coat with holographic sleeves",
    config: {},
  },
  headshot: { ref: headshot, sha256: "a".repeat(64), byteLength: 100 },
  fullBody: { ref: body, sha256: "b".repeat(64), byteLength: 200 },
  currentImage: null,
});
const character = {
  id: "actor-1",
  name: "Actor",
  description: "Actor",
  image: headshot,
  sourceArtifact: {
    ref: headshot,
    artifactId: `sha256:${"a".repeat(64)}`,
    artifactSha256: "a".repeat(64),
    byteLength: 100,
    selectedFrom: { kind: "managed-view", view: "headshot" },
    selectedAt: "2026-07-18T00:00:00.000Z",
  },
  views: { headshot, body },
  looks: [{
    id: "look-1",
    name: source.plan.name,
    description: source.plan.description,
    config: {},
    image: null,
    promptId: null,
  }],
  promptId: null,
  createdAt: "2026-07-18T00:00:00.000Z",
  updatedAt: "2026-07-18T00:00:00.000Z",
};

function dependencies() {
  const staged = [];
  return {
    staged,
    overrides: {
      projectSource: async () => source,
      assertCurrentSource: async () => source,
      getCharacter: async () => structuredClone(character),
      compile: compileWorkflowPackage,
      randomUuid: () => RUN_ID,
      randomSeed: () => 987_654,
      sourcePath: (ref) => `/fixture/${ref.filename}`,
      async stageInput(input) {
        staged.push(input);
        const plan = planWorkflowPackageRunInputLocator({
          runId: input.runId,
          role: input.role,
          ordinal: input.ordinal,
          sha256: input.expectedSource.sha256,
          extension: input.extension,
        });
        return {
          ...plan,
          mediaKind: input.mediaKind,
          byteLength: input.expectedSource.byteLength,
        };
      },
      async discardInput() {
        return { outcome: "discarded" };
      },
      registerInputBundle({ prepared, receiptEvents }) {
        const db = cockpitDb();
        const at = "2026-07-18T00:00:00.000Z";
        for (const member of prepared) {
          const event = receiptEvents.find((candidate) =>
            candidate.link === "input-artifact"
            && candidate.state === "present"
            && candidate.payload?.role === member.role);
          assert.ok(event);
          db.prepare(
            `INSERT INTO workflow_package_run_inputs (
              run_id, role, ordinal, receipt_event_id, artifact_sha256, byte_length,
              extension, filename, subfolder, relative_path, state, created_at,
              ready_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`,
          ).run(
            member.runId,
            member.role,
            member.ordinal,
            event.eventId,
            member.sha256,
            member.byteLength,
            member.extension,
            member.filename,
            member.subfolder,
            member.relativePath,
            at,
            at,
            at,
          );
        }
      },
      ensureWorker() {},
    },
  };
}

test("one Look command freezes two inputs, prepares receipt, and queues without adopting", async () => {
  const fixture = dependencies();
  const projection = await server.admitCharacterLookWorkflowPackage(
    { characterId: "actor-1", lookId: "look-1" },
    fixture.overrides,
  );

  assert.equal(projection.phase, "queued");
  assert.equal(projection.look.image, null);
  assert.equal(projection.run.id, RUN_ID);
  assert.equal(projection.run.seed, 987_654);
  assert.equal(projection.run.planSha256, contract.characterLookPlanSha256(source.plan));
  assert.deepEqual(
    fixture.staged.map((entry) => entry.role),
    ["source-image", "wardrobe-image"],
  );
  const receipt = readGenerationReceipt(RUN_ID);
  assert.equal(
    receipt.history.filter((event) => event.eventKey.startsWith("initial:")).length,
    9,
  );
  assert.equal(receipt.artifacts.inputs.length, 2);
  const payload = contract.assertCharacterLookWorkflowPackagePayload(
    jobs.getJob(RUN_ID).payload,
  );
  assert.equal(payload.resource.sourceSha256, contract.characterLookSourceSha256(source));
  assert.equal(payload.bindings.find((entry) => entry.slotId === "seed").value, 987_654);
  assert.equal(jobs.getJob(RUN_ID).status, "queued");
});

test("a second click reconnects to the active durable Run instead of double-queueing", async () => {
  const fixture = dependencies();
  const projection = await server.admitCharacterLookWorkflowPackage(
    { characterId: "actor-1", lookId: "look-1" },
    fixture.overrides,
  );
  assert.equal(projection.run.id, RUN_ID);
  assert.equal(projection.phase, "queued");
  assert.equal(fixture.staged.length, 0);
});

test("Use New records the exact Human Verdict before the isolated adoption command", async () => {
  const output = {
    filename: "look.png",
    subfolder: `character-look-previews/${RUN_ID}`,
    type: "output",
  };
  const outputSha256 = "c".repeat(64);
  const outputReceiptEventId = "d".repeat(64);
  let committed = null;
  const result = await decisions.decideCharacterLookRun(
    {
      characterId: "actor-1",
      lookId: "look-1",
      runId: RUN_ID,
      decision: "use-new",
      actor: "character-studio-easy-mode",
    },
    {
      getJob() {
        return { ...jobs.getJob(RUN_ID), status: "succeeded" };
      },
      readCheckpoint() {
        return {
          outputs: [{
            role: "generated-image",
            ordinal: 0,
            state: "present",
            identity: {
              locator: output,
              sha256: outputSha256,
              byteLength: 300,
            },
            latestEvent: { eventId: outputReceiptEventId },
          }],
        };
      },
      identifyArtifact: async () => ({ sha256: outputSha256, byteLength: 300 }),
      assertCurrentSource: async () => source,
      async commitLook(id, input) {
        committed = { id, input };
        return { outcome: "adopted", character: structuredClone(character) };
      },
      async project() {
        return {
          phase: "adopted",
          character: structuredClone(character),
          look: structuredClone(character.looks[0]),
          run: null,
          candidate: null,
          decision: null,
          sourceCurrent: true,
          error: null,
        };
      },
    },
  );

  assert.equal(result.decision, "use-new");
  assert.equal(committed.id, "actor-1");
  assert.deepEqual(committed.input.output, output);
  assert.equal(committed.input.provenance.artifactSha256, outputSha256);
  const verdict = readGenerationReceipt(RUN_ID).links["human-verdict"].latestEvent;
  assert.equal(verdict.payload.decision, "use-new");
  assert.equal(verdict.payload.outputReceiptEventId, outputReceiptEventId);
  assert.equal(verdict.payload.sourceSha256, contract.characterLookSourceSha256(source));
});

/*
 * THE SPARK'S LOOK LANE (owner 2026-09-29: "create the look plans and wire it correctly for the Canvas
 * Studio protecting the 5090 lane"). On the DGX Spark a look is drawn by FLUX.2 klein's two-reference
 * edit; everywhere Qwen runs it is Qwen's, unchanged (test 1 above, on this suite's own profile, and
 * tests/dgx-swimlane-guard.test.mjs for every profile). Break-tested: the pictures handed in Qwen's
 * order (red); the Qwen words bound on the klein lane (red: the contract refuses them); the canvas
 * unbound (red).
 */
test("on the DGX Spark a look is drawn by klein: the Full Body is image 1, the Headshot image 2, the words positive and the plan's own", async () => {
  const KLEIN_RUN = "44444444-4444-4444-8444-444444444444";
  const kleinSource = contract.characterLookSourceSnapshot({ ...source, lookId: "look-klein" });
  const fixture = dependencies();
  const projection = await server.admitCharacterLookWorkflowPackage({ characterId: "actor-1", lookId: "look-klein" }, {
    ...fixture.overrides,
    projectSource: async () => kleinSource,
    assertCurrentSource: async () => kleinSource,
    getCharacter: async () => ({
      ...structuredClone(character),
      looks: [...character.looks, { id: "look-klein", name: source.plan.name, description: source.plan.description, config: {}, image: null, promptId: null }],
    }),
    randomUuid: () => KLEIN_RUN,
    hardwareProfileId: () => "dgx-spark",
  });
  assert.equal(projection.phase, "queued");
  assert.deepEqual(
    fixture.staged.map((entry) => [entry.role, entry.expectedSource.sha256]),
    [["source-image", "b".repeat(64)], ["second-source-image", "a".repeat(64)]],
    "image 1 is the Full Body (re-dressed), image 2 the Headshot (the face)",
  );
  const payload = contract.assertCharacterLookWorkflowPackagePayload(jobs.getJob(KLEIN_RUN).payload);
  assert.deepEqual([payload.recipe.id, payload.recipe.version], ["character-look-klein", "1"]);
  assert.equal(payload.package.artifactId, "flux2-klein-base-4b-edit-two-reference");
  assert.equal(payload.engine, "z-image", "the guardian's family for klein, as the klein views write it");
  assert.equal(contract.characterLookPayloadEngine(payload), "flux2-klein-base");
  const bound = Object.fromEntries(payload.bindings.map((entry) => [entry.slotId, entry.value]));
  assert.deepEqual([bound.width, bound.height], [1216, 1632]);
  assert.ok(bound.prompt.includes(`to: ${source.plan.description}.`), "the plan's description, verbatim");
  assert.match(bound.prompt, /image 1/);
  assert.match(bound.prompt, /image 2/);
  assert.doesNotMatch(bound.prompt, /\b(do not|don't|no|not|without|never|avoid)\b/i, "a negation injects the word it negates");
  assert.equal(bound.prompt, contract.characterLookKleinPrompt(source.plan));

  // The Qwen Recipe's words on the klein lane are refused, and so is a klein payload without its canvas.
  const qwenWords = structuredClone(jobs.getJob(KLEIN_RUN).payload);
  qwenWords.bindings.find((entry) => entry.slotId === "prompt").value = contract.characterLookPrompt(source.plan);
  assert.throws(() => contract.assertCharacterLookWorkflowPackagePayload(qwenWords), /bindings differ/);
  const noCanvas = structuredClone(jobs.getJob(KLEIN_RUN).payload);
  noCanvas.bindings.find((entry) => entry.slotId === "width").value = 1024;
  assert.throws(() => contract.assertCharacterLookWorkflowPackagePayload(noCanvas), /bindings differ/);
  assert.equal(server.characterLookHostRefusal("dgx-spark"), null);
});
