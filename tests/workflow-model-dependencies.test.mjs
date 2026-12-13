import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  assertWorkflowModelDependenciesCurrent,
  assertWorkflowModelDependencyVerificationMatchesManifest,
  assertWorkflowModelManifestMatchesGraph,
  parseWorkflowModelDependencyVerification,
  parseWorkflowModelDependencyManifest,
  WorkflowModelDependencyError,
} from "@/lib/comfy/workflow-model-dependencies";

const BYTES = Buffer.from("tiny exact model fixture\n");
const LOCATOR = "diffusion_models/tiny.safetensors";
const execFileAsync = promisify(execFile);
const WORKFLOW = Object.freeze({
  model: Object.freeze({
    class_type: "UNETLoader",
    inputs: Object.freeze({ unet_name: "tiny.safetensors" }),
  }),
});

function manifest(overrides = {}) {
  const artifact = {
    role: "diffusion-model",
    locator: LOCATOR,
    byteLength: BYTES.byteLength,
    sha256: sha256Hex(BYTES),
    uses: [{ nodeId: "model", classType: "UNETLoader", input: "unet_name" }],
    ...(overrides.artifact ?? {}),
  };
  const content = {
    version: 1,
    artifacts: overrides.artifacts ?? [artifact],
  };
  return {
    ...content,
    manifestSha256: overrides.manifestSha256 ?? stableJsonSha256(content),
  };
}

async function modelsFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-models-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "diffusion_models"));
  await writeFile(path.join(root, LOCATOR), BYTES);
  return root;
}

function dependencyError(code) {
  return (error) => {
    assert.ok(error instanceof WorkflowModelDependencyError);
    assert.equal(error.code, code);
    return true;
  };
}

test("strict model manifests are content-addressed and match every exact graph use", () => {
  const exact = manifest();
  const parsed = parseWorkflowModelDependencyManifest(exact);

  assert.ok(parsed);
  assert.deepEqual(parsed, exact);
  assert.ok(Object.isFrozen(parsed));
  assert.ok(Object.isFrozen(parsed.artifacts));
  assert.deepEqual(assertWorkflowModelManifestMatchesGraph(exact, WORKFLOW), exact);

  assert.equal(
    parseWorkflowModelDependencyManifest({ ...exact, manifestSha256: "0".repeat(64) }),
    null,
  );
  assert.equal(
    parseWorkflowModelDependencyManifest({ ...exact, surprise: true }),
    null,
  );

  const duplicateRoleContent = {
    version: 1,
    artifacts: [
      exact.artifacts[0],
      {
        ...exact.artifacts[0],
        locator: "vae/tiny.safetensors",
        uses: [{ nodeId: "vae", classType: "VAELoader", input: "vae_name" }],
      },
    ],
  };
  assert.equal(
    parseWorkflowModelDependencyManifest({
      ...duplicateRoleContent,
      manifestSha256: stableJsonSha256(duplicateRoleContent),
    }),
    null,
  );
});

test("graph binding rejects locator, node-class, and undeclared-use drift", async (t) => {
  const cases = [
    {
      name: "model filename drift",
      workflow: {
        model: { class_type: "UNETLoader", inputs: { unet_name: "other.safetensors" } },
      },
      expected: manifest(),
    },
    {
      name: "loader class drift",
      workflow: WORKFLOW,
      expected: manifest({
        artifact: {
          uses: [{ nodeId: "model", classType: "CheckpointLoaderSimple", input: "unet_name" }],
        },
      }),
    },
    {
      name: "undeclared second model",
      workflow: {
        ...WORKFLOW,
        vae: { class_type: "VAELoader", inputs: { vae_name: "tiny-vae.safetensors" } },
      },
      expected: manifest(),
    },
  ];
  for (const candidate of cases) {
    await t.test(candidate.name, () => {
      assert.throws(
        () => assertWorkflowModelManifestMatchesGraph(candidate.expected, candidate.workflow),
        dependencyError("graph-mismatch"),
      );
    });
  }
});

test("graph binding fails closed on an unregistered model loader", () => {
  const workflow = {
    ...WORKFLOW,
    hidden: {
      class_type: "CustomModelLoader",
      inputs: { model_path: "extra.onnx" },
    },
  };

  assert.throws(
    () => assertWorkflowModelManifestMatchesGraph(manifest(), workflow),
    dependencyError("graph-mismatch"),
  );
});

test("graph binding fails closed on an unregistered loader input", () => {
  const workflow = {
    model: {
      class_type: "UNETLoader",
      inputs: {
        unet_name: "tiny.safetensors",
        model_path: "extra.onnx",
      },
    },
  };

  assert.throws(
    () => assertWorkflowModelManifestMatchesGraph(manifest(), workflow),
    dependencyError("graph-mismatch"),
  );
});

test("graph binding recognizes the exact LTX AV and IC-LoRA model loaders", () => {
  const checkpoint = "ltx-2.3-22b-dev-fp8.safetensors";
  const textEncoder = "gemma_3_12B_it_fp4_mixed.safetensors";
  const distilled = "ltx-2.3-distilled.safetensors";
  const ingredients = "ltx-2.3-ingredients.safetensors";
  const workflow = {
    checkpoint: {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: checkpoint },
    },
    audioVae: {
      class_type: "LTXVAudioVAELoader",
      inputs: { ckpt_name: checkpoint },
    },
    textEncoder: {
      class_type: "LTXAVTextEncoderLoader",
      inputs: {
        text_encoder: textEncoder,
        ckpt_name: checkpoint,
        device: "default",
      },
    },
    distilledLora: {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["checkpoint", 0],
        lora_name: distilled,
        strength_model: 0.5,
      },
    },
    ingredientsLora: {
      class_type: "LTXICLoRALoaderModelOnly",
      inputs: {
        model: ["distilledLora", 0],
        lora_name: ingredients,
        strength_model: 1,
      },
    },
  };
  const content = {
    version: 1,
    artifacts: [
      {
        role: "checkpoint",
        locator: `checkpoints/${checkpoint}`,
        byteLength: 1,
        sha256: "1".repeat(64),
        uses: [
          { nodeId: "checkpoint", classType: "CheckpointLoaderSimple", input: "ckpt_name" },
          { nodeId: "audioVae", classType: "LTXVAudioVAELoader", input: "ckpt_name" },
          { nodeId: "textEncoder", classType: "LTXAVTextEncoderLoader", input: "ckpt_name" },
        ],
      },
      {
        role: "text-encoder",
        locator: `text_encoders/${textEncoder}`,
        byteLength: 2,
        sha256: "2".repeat(64),
        uses: [
          { nodeId: "textEncoder", classType: "LTXAVTextEncoderLoader", input: "text_encoder" },
        ],
      },
      {
        role: "distilled-lora",
        locator: `loras/${distilled}`,
        byteLength: 3,
        sha256: "3".repeat(64),
        uses: [
          { nodeId: "distilledLora", classType: "LoraLoaderModelOnly", input: "lora_name" },
        ],
      },
      {
        role: "ingredients-lora",
        locator: `loras/${ingredients}`,
        byteLength: 4,
        sha256: "4".repeat(64),
        uses: [
          { nodeId: "ingredientsLora", classType: "LTXICLoRALoaderModelOnly", input: "lora_name" },
        ],
      },
    ],
  };
  const expected = {
    ...content,
    manifestSha256: stableJsonSha256(content),
  };

  assert.deepEqual(
    assertWorkflowModelManifestMatchesGraph(expected, workflow),
    expected,
  );
});

test("verifier proves exact current local bytes from regular non-symlink files", async (t) => {
  const root = await modelsFixture(t);
  const expected = manifest();

  const verified = await assertWorkflowModelDependenciesCurrent(expected, {
    modelsDir: root,
  });

  assert.equal(verified.manifestSha256, expected.manifestSha256);
  assert.match(verified.verifiedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(verified.artifacts, [{
    role: "diffusion-model",
    locator: LOCATOR,
    byteLength: BYTES.byteLength,
    sha256: sha256Hex(BYTES),
  }]);
  assert.ok(Object.isFrozen(verified));
});

test("verification snapshots are strict and must exactly cover their manifest identities", () => {
  const expectedManifest = manifest();
  const exact = {
    manifestSha256: expectedManifest.manifestSha256,
    verifiedAt: "2026-07-14T12:00:00.000Z",
    artifacts: expectedManifest.artifacts.map(
      ({ role, locator, byteLength, sha256 }) => ({
        role,
        locator,
        byteLength,
        sha256,
      }),
    ),
  };

  const parsed = parseWorkflowModelDependencyVerification(exact);
  assert.deepEqual(parsed, exact);
  assert.ok(Object.isFrozen(parsed));
  assert.deepEqual(
    assertWorkflowModelDependencyVerificationMatchesManifest(exact, expectedManifest),
    exact,
  );
  assert.equal(
    parseWorkflowModelDependencyVerification({ ...exact, hiddenControl: true }),
    null,
  );
  assert.equal(
    parseWorkflowModelDependencyVerification({ ...exact, verifiedAt: "later" }),
    null,
  );
  assert.equal(
    parseWorkflowModelDependencyVerification({
      ...exact,
      artifacts: [
        exact.artifacts[0],
        {
          ...exact.artifacts[0],
          locator: "vae/another.safetensors",
        },
      ],
    }),
    null,
  );
  assert.throws(
    () => assertWorkflowModelDependencyVerificationMatchesManifest(
      {
        ...exact,
        artifacts: [{ ...exact.artifacts[0], sha256: "0".repeat(64) }],
      },
      expectedManifest,
    ),
    dependencyError("invalid-verification"),
  );
});

test("verifier fails closed on byte-length and SHA-256 drift", async (t) => {
  const root = await modelsFixture(t);

  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(
      manifest({ artifact: { byteLength: BYTES.byteLength + 1 } }),
      { modelsDir: root },
    ),
    dependencyError("byte-length-mismatch"),
  );
  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(
      manifest({ artifact: { sha256: "0".repeat(64) } }),
      { modelsDir: root },
    ),
    dependencyError("sha256-mismatch"),
  );
});

test("verifier rejects a final symlink and a parent symlink escape", async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "workflow-model-containment-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const outside = path.join(parent, "outside");
  await mkdir(outside);
  await writeFile(path.join(outside, "tiny.safetensors"), BYTES);

  const finalLinkRoot = path.join(parent, "final-link-root");
  await mkdir(path.join(finalLinkRoot, "diffusion_models"), { recursive: true });
  await symlink(
    path.join(outside, "tiny.safetensors"),
    path.join(finalLinkRoot, LOCATOR),
  );
  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(manifest(), { modelsDir: finalLinkRoot }),
    dependencyError("not-regular-file"),
  );

  const parentLinkRoot = path.join(parent, "parent-link-root");
  await mkdir(parentLinkRoot);
  await symlink(outside, path.join(parentLinkRoot, "diffusion_models"));
  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(manifest(), { modelsDir: parentLinkRoot }),
    dependencyError("path-escape"),
  );
});

test("verifier rejects a hardlinked artifact with an outside-root alias", async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "workflow-model-hardlink-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "models");
  const outside = path.join(parent, "outside");
  await mkdir(path.join(root, "diffusion_models"), { recursive: true });
  await mkdir(outside);
  const outsideFile = path.join(outside, "tiny.safetensors");
  await writeFile(outsideFile, BYTES);
  await link(outsideFile, path.join(root, LOCATOR));

  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(manifest(), { modelsDir: root }),
    dependencyError("not-regular-file"),
  );
});

test("verifier does not block when a dependency becomes a FIFO before open", async (t) => {
  const root = await modelsFixture(t);
  const absolutePath = path.join(root, LOCATOR);
  let fallbackWriterRan = false;
  const fallbackWriter = setTimeout(async () => {
    fallbackWriterRan = true;
    try {
      const handle = await open(
        absolutePath,
        constants.O_WRONLY | constants.O_NONBLOCK,
      );
      await handle.close();
    } catch {
      // The verifier may already have rejected and removed the FIFO.
    }
  }, 100);
  t.after(() => clearTimeout(fallbackWriter));

  try {
    await assert.rejects(
      assertWorkflowModelDependenciesCurrent(manifest(), {
        modelsDir: root,
        afterResolveBeforeOpen: async (candidate) => {
          await rm(candidate);
          await execFileAsync("/usr/bin/mkfifo", [candidate]);
        },
      }),
      dependencyError("not-regular-file"),
    );
  } finally {
    clearTimeout(fallbackWriter);
  }
  assert.equal(fallbackWriterRan, false);
});

test("verifier fails when the opened file reaches EOF before its pre-stat length", async (t) => {
  const root = await modelsFixture(t);

  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(manifest(), {
      modelsDir: root,
      afterPreStatBeforeHash: async (absolutePath) => {
        await writeFile(absolutePath, BYTES.subarray(0, 4));
      },
    }),
    dependencyError("changed-during-verification"),
  );
});

test("post-hash stat comparison rejects mutation before caching an identity", async (t) => {
  const root = await modelsFixture(t);

  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(manifest(), {
      modelsDir: root,
      afterHashBeforePostStat: async (absolutePath) => {
        await appendFile(absolutePath, "mutation");
      },
    }),
    dependencyError("changed-during-verification"),
  );
});

test("cached hashes still require an unchanged current path identity", async (t) => {
  const root = await modelsFixture(t);
  const expected = manifest();
  await assertWorkflowModelDependenciesCurrent(expected, { modelsDir: root });

  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(expected, {
      modelsDir: root,
      afterHashBeforePostStat: async (absolutePath) => {
        await appendFile(absolutePath, "cached mutation");
      },
    }),
    dependencyError("changed-during-verification"),
  );
});

test("aggregate verification revalidates earlier artifacts after later hashes", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-model-aggregate-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "diffusion_models"));
  await mkdir(path.join(root, "vae"));
  const firstBytes = Buffer.from("first exact model bytes");
  const secondBytes = Buffer.from("second exact model bytes");
  const firstPath = path.join(root, "diffusion_models", "first.safetensors");
  const secondPath = path.join(root, "vae", "second.safetensors");
  const replacementPath = path.join(root, "replacement.safetensors");
  await writeFile(firstPath, firstBytes);
  await writeFile(secondPath, secondBytes);
  await writeFile(replacementPath, Buffer.alloc(firstBytes.byteLength, 0x78));
  const content = {
    version: 1,
    artifacts: [
      {
        role: "diffusion-model",
        locator: "diffusion_models/first.safetensors",
        byteLength: firstBytes.byteLength,
        sha256: sha256Hex(firstBytes),
        uses: [{ nodeId: "first", classType: "UNETLoader", input: "unet_name" }],
      },
      {
        role: "vae",
        locator: "vae/second.safetensors",
        byteLength: secondBytes.byteLength,
        sha256: sha256Hex(secondBytes),
        uses: [{ nodeId: "second", classType: "VAELoader", input: "vae_name" }],
      },
    ],
  };
  const expected = { ...content, manifestSha256: stableJsonSha256(content) };

  await assert.rejects(
    assertWorkflowModelDependenciesCurrent(expected, {
      modelsDir: root,
      afterHashBeforePostStat: async (absolutePath) => {
        if (absolutePath === secondPath) {
          await rename(replacementPath, firstPath);
        }
      },
    }),
    dependencyError("changed-during-verification"),
  );
});
