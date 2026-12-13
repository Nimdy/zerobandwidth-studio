import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  compileWorkflowPackage,
  snapshotIssuedWorkflowPackageCompilation,
  WorkflowPackageCompilationAuthorityError,
  WorkflowPackageCompileError,
} from "@/lib/comfy/workflow-package-server";
import { queueTemplatePrompt } from "@/lib/comfy/client";
import {
  sha256Hex,
  stableJsonSha256,
} from "@/lib/comfy/template-parity";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";

const RAW =
  '{"node":{"class_type":"TestNode","inputs":{"prompt":"template prompt","seed":7}}}\n';

function manifestEntry(raw = RAW) {
  return {
    id: "test-package",
    displayName: "Test package",
    relativePath: "test-package.json",
    expectedRawSha256: sha256Hex(raw),
    provenanceClass: "canonical",
    format: "api",
    operationalStatus: "sovereign",
    artifactRole: "execution",
    declaredSlots: [
      {
        id: "prompt",
        label: "Prompt",
        path: ["node", "inputs", "prompt"],
        valueKind: "text",
        description: "Exact prompt text.",
      },
      {
        id: "seed",
        label: "Seed",
        path: ["node", "inputs", "seed"],
        valueKind: "integer",
        description: "Exact integer seed.",
      },
    ],
    declaredArtifacts: [
      {
        id: "generated-video",
        direction: "output",
        mediaKind: "video",
        cardinality: "one",
        description: "Generated video emitted by the package.",
      },
    ],
    sourceProvenance: {
      label: "Test fixture",
      verification: "repository-pinned",
      upstreamUrl: null,
      upstreamRevision: null,
    },
    publicationTarget: null,
  };
}

async function fixture(t, raw = RAW) {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-package-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "test-package.json"), raw);
  const entry = manifestEntry(raw);
  return {
    options: { templatesRoot: root, manifest: [entry] },
    entry,
    revisionId: `${entry.id}@sha256:${entry.expectedRawSha256}`,
  };
}

async function typedFixture(t) {
  const raw =
    '{"node":{"class_type":"TestNode","inputs":{"strength":0.5,"enabled":true}}}\n';
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-package-types-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "test-package.json"), raw);
  const entry = {
    ...manifestEntry(raw),
    declaredSlots: [
      {
        id: "strength",
        label: "Strength",
        path: ["node", "inputs", "strength"],
        valueKind: "number",
        description: "Finite effect strength.",
      },
      {
        id: "enabled",
        label: "Enabled",
        path: ["node", "inputs", "enabled"],
        valueKind: "boolean",
        description: "Whether the effect is enabled.",
      },
    ],
  };
  return {
    options: { templatesRoot: root, manifest: [entry] },
    revisionId: `${entry.id}@sha256:${entry.expectedRawSha256}`,
  };
}

test("compiles one exact catalog revision from complete slot-id bindings", async (t) => {
  const { options, entry, revisionId } = await fixture(t);
  const compiled = await compileWorkflowPackage(
    {
      artifactId: "test-package",
      expectedRevisionId: revisionId,
      bindings: [
        { slotId: "seed", value: 42 },
        { slotId: "prompt", value: "user prompt" },
      ],
    },
    options,
  );

  assert.equal(compiled.artifactId, "test-package");
  assert.equal(compiled.revisionId, revisionId);
  assert.equal(Object.hasOwn(compiled, "modelManifest"), false);
  assert.deepEqual(compiled.declaredArtifacts, entry.declaredArtifacts);
  assert.notStrictEqual(compiled.declaredArtifacts, entry.declaredArtifacts);
  assert.ok(Object.isFrozen(compiled.declaredArtifacts));
  assert.ok(compiled.declaredArtifacts.every(Object.isFrozen));
  assert.equal(compiled.sourceWorkflow.node.inputs.prompt, "template prompt");
  assert.equal(compiled.sourceWorkflow.node.inputs.seed, 7);
  assert.equal(compiled.workflow.node.inputs.prompt, "user prompt");
  assert.equal(compiled.workflow.node.inputs.seed, 42);
  assert.equal(compiled.receipt.sourceSha256, sha256Hex(RAW));
  assert.equal(
    compiled.receipt.sourceGraphSha256,
    stableJsonSha256(JSON.parse(RAW)),
  );
  assert.equal(
    compiled.receipt.submittedGraphSha256,
    stableJsonSha256(compiled.workflow),
  );
  assert.notEqual(
    compiled.receipt.sourceGraphSha256,
    compiled.receipt.submittedGraphSha256,
  );
  assert.deepEqual(
    compiled.receipt.slots.map((slot) => [slot.name, slot.expected]),
    [
      ["prompt", "user prompt"],
      ["seed", 42],
    ],
  );
});

test("compiler snapshots Qwen's exact graph-bound model manifest without reading model files", async () => {
  const qwen = WORKFLOW_CATALOG_MANIFEST.find(
    (entry) => entry.id === "qwen-image-edit-2511-official-full",
  );
  assert.ok(qwen);
  const testOnlySovereignEntry = { ...qwen, operationalStatus: "sovereign" };

  const compiled = await compileWorkflowPackage(
    {
      artifactId: qwen.id,
      expectedRevisionId: `${qwen.id}@sha256:${qwen.expectedRawSha256}`,
      bindings: [
        { slotId: "referenceImage", value: "run-source.png" },
        { slotId: "prompt", value: "Show the same person in profile." },
        { slotId: "seed", value: 424242 },
        { slotId: "outputPrefix", value: "character-library/test" },
      ],
    },
    { manifest: [testOnlySovereignEntry] },
  );

  assert.equal(
    compiled.modelManifest?.manifestSha256,
    QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
  assert.notStrictEqual(compiled.modelManifest, qwen.modelManifest);
  assert.ok(Object.isFrozen(compiled.modelManifest));
  assert.deepEqual(
    compiled.modelManifest?.artifacts.flatMap((artifact) =>
      artifact.uses.map((use) => [artifact.locator, use.nodeId, use.classType, use.input])),
    [
      [
        "diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors",
        "3",
        "UNETLoader",
        "unet_name",
      ],
      [
        "text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
        "4",
        "CLIPLoader",
        "clip_name",
      ],
      ["vae/qwen_image_vae.safetensors", "5", "VAELoader", "vae_name"],
    ],
  );
  assert.deepEqual(
    snapshotIssuedWorkflowPackageCompilation(compiled).modelManifest,
    compiled.modelManifest,
  );
});

test("Qwen model coverage ignores model-looking text in a declared prompt", async () => {
  const qwen = WORKFLOW_CATALOG_MANIFEST.find(
    (entry) => entry.id === "qwen-image-edit-2511-official-full",
  );
  assert.ok(qwen);

  const compiled = await compileWorkflowPackage(
    {
      artifactId: qwen.id,
      expectedRevisionId: `${qwen.id}@sha256:${qwen.expectedRawSha256}`,
      bindings: [
        { slotId: "referenceImage", value: "run-source.png" },
        { slotId: "prompt", value: "Preserve the subject using model.safetensors" },
        { slotId: "seed", value: 424242 },
        { slotId: "outputPrefix", value: "character-library/test" },
      ],
    },
    { manifest: [{ ...qwen, operationalStatus: "sovereign" }] },
  );

  assert.equal(
    compiled.workflow["8"].inputs.prompt,
    "Preserve the subject using model.safetensors",
  );
  assert.equal(
    compiled.modelManifest?.manifestSha256,
    QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
});

test("only an exact unchanged compiler-issued object carries catalog authority", async (t) => {
  const { options, revisionId } = await fixture(t);
  const compileIssued = () => compileWorkflowPackage(
    {
      artifactId: "test-package",
      expectedRevisionId: revisionId,
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: 42 },
      ],
    },
    options,
  );
  const authorityError = (code) => (error) => {
    assert.ok(error instanceof WorkflowPackageCompilationAuthorityError);
    assert.equal(error.code, code);
    return true;
  };

  const issued = await compileIssued();
  const snapshot = snapshotIssuedWorkflowPackageCompilation(issued);
  assert.deepEqual(snapshot, issued);
  assert.notStrictEqual(snapshot, issued);
  assert.notStrictEqual(snapshot.workflow, issued.workflow);
  snapshot.workflow.node.inputs.prompt = "mutated detached snapshot";
  assert.equal(
    snapshotIssuedWorkflowPackageCompilation(issued).workflow.node.inputs.prompt,
    "user prompt",
  );

  await t.test("spread wrapper", () => {
    assert.throws(
      () => snapshotIssuedWorkflowPackageCompilation({ ...issued }),
      authorityError("unissued-compilation"),
    );
  });
  await t.test("structured clone", () => {
    assert.throws(
      () => snapshotIssuedWorkflowPackageCompilation(structuredClone(issued)),
      authorityError("unissued-compilation"),
    );
  });
  await t.test("top-level package and revision replacement", async () => {
    const drifted = await compileIssued();
    drifted.artifactId = "forged-package";
    drifted.revisionId = `forged-package@sha256:${drifted.receipt.sourceSha256}`;
    assert.throws(
      () => snapshotIssuedWorkflowPackageCompilation(drifted),
      authorityError("compilation-drift"),
    );
  });
  await t.test("top-level artifact declaration replacement", async () => {
    const drifted = await compileIssued();
    drifted.declaredArtifacts = [{
      id: "forged-output",
      direction: "output",
      mediaKind: "video",
      cardinality: "many",
      description: "Structurally valid but not catalog-issued.",
    }];
    assert.throws(
      () => snapshotIssuedWorkflowPackageCompilation(drifted),
      authorityError("compilation-drift"),
    );
  });
  await t.test("nested graph mutation", async () => {
    const drifted = await compileIssued();
    drifted.workflow.node.inputs.prompt = "mutated after compilation";
    assert.throws(
      () => snapshotIssuedWorkflowPackageCompilation(drifted),
      authorityError("compilation-drift"),
    );
  });
  await t.test("nested parity receipt mutation", async () => {
    const drifted = await compileIssued();
    drifted.receipt.slots[0].expected = "mutated receipt binding";
    assert.throws(
      () => snapshotIssuedWorkflowPackageCompilation(drifted),
      authorityError("compilation-drift"),
    );
  });
});

test("a development HMR module copy recognizes an existing compiler-issued capability", async (t) => {
  const { options, revisionId } = await fixture(t);
  const issued = await compileWorkflowPackage(
    {
      artifactId: "test-package",
      expectedRevisionId: revisionId,
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: 42 },
      ],
    },
    options,
  );
  const secondModule = await import(
    `${new URL("../lib/comfy/workflow-package-server.ts", import.meta.url).href}?hmr=${Date.now()}`
  );
  assert.deepEqual(
    secondModule.snapshotIssuedWorkflowPackageCompilation(issued),
    issued,
  );
});

test("requires the caller-selected hash-qualified revision exactly", async (t) => {
  const { options } = await fixture(t);

  await assert.rejects(
    compileWorkflowPackage(
      {
        artifactId: "test-package",
        expectedRevisionId: `test-package@sha256:${"0".repeat(64)}`,
        bindings: [
          { slotId: "prompt", value: "user prompt" },
          { slotId: "seed", value: 42 },
        ],
      },
      options,
    ),
    (error) => {
      assert.ok(error instanceof WorkflowPackageCompileError);
      assert.equal(error.code, "revision-mismatch");
      return true;
    },
  );
});

test("refuses non-execution and non-sovereign catalog entries", async (t) => {
  const { options, entry, revisionId } = await fixture(t);
  const request = {
    artifactId: "test-package",
    expectedRevisionId: revisionId,
    bindings: [
      { slotId: "prompt", value: "user prompt" },
      { slotId: "seed", value: 42 },
    ],
  };
  const cases = [
    {
      name: "visual-editor role",
      manifest: [{ ...entry, artifactRole: "visual-editor" }],
      code: "not-executable-package",
    },
    {
      name: "unverified execution artifact",
      manifest: [{ ...entry, operationalStatus: "unverified" }],
      code: "not-sovereign-package",
    },
  ];

  for (const candidate of cases) {
    await t.test(candidate.name, async () => {
      await assert.rejects(
        compileWorkflowPackage(request, {
          ...options,
          manifest: candidate.manifest,
        }),
        (error) => {
          assert.ok(error instanceof WorkflowPackageCompileError);
          assert.equal(error.code, candidate.code);
          return true;
        },
      );
    });
  }
});

test("requires every declared slot exactly once and rejects unknown bindings", async (t) => {
  const { options, revisionId } = await fixture(t);
  const cases = [
    {
      name: "missing",
      bindings: [{ slotId: "prompt", value: "user prompt" }],
      code: "missing-binding",
    },
    {
      name: "duplicate",
      bindings: [
        { slotId: "prompt", value: "first" },
        { slotId: "prompt", value: "second" },
        { slotId: "seed", value: 42 },
      ],
      code: "duplicate-binding",
    },
    {
      name: "unknown",
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: 42 },
        { slotId: "steps", value: 20 },
      ],
      code: "unknown-binding",
    },
    {
      name: "malformed",
      bindings: [{ slotId: "prompt", value: "user prompt" }, { value: 42 }],
      code: "invalid-bindings",
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, async () => {
      await assert.rejects(
        compileWorkflowPackage(
          {
            artifactId: "test-package",
            expectedRevisionId: revisionId,
            bindings: entry.bindings,
          },
          options,
        ),
        (error) => {
          assert.ok(error instanceof WorkflowPackageCompileError);
          assert.equal(error.code, entry.code);
          return true;
        },
      );
    });
  }
});

test("validates text and integer values before guarded compilation", async (t) => {
  const { options, revisionId } = await fixture(t);
  const cases = [
    {
      name: "text slot",
      bindings: [
        { slotId: "prompt", value: 12 },
        { slotId: "seed", value: 42 },
      ],
    },
    {
      name: "integer slot string",
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: "42" },
      ],
    },
    {
      name: "integer slot float",
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: 4.2 },
      ],
    },
    {
      name: "unsafe integer",
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: Number.MAX_SAFE_INTEGER + 1 },
      ],
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, async () => {
      await assert.rejects(
        compileWorkflowPackage(
          {
            artifactId: "test-package",
            expectedRevisionId: revisionId,
            bindings: entry.bindings,
          },
          options,
        ),
        (error) => {
          assert.ok(error instanceof WorkflowPackageCompileError);
          assert.equal(error.code, "value-kind-mismatch");
          return true;
        },
      );
    });
  }
});

test("compiles finite number and boolean Declared Slot values", async (t) => {
  const { options, revisionId } = await typedFixture(t);

  const compiled = await compileWorkflowPackage(
    {
      artifactId: "test-package",
      expectedRevisionId: revisionId,
      bindings: [
        { slotId: "strength", value: 1.25 },
        { slotId: "enabled", value: false },
      ],
    },
    options,
  );

  assert.equal(compiled.workflow.node.inputs.strength, 1.25);
  assert.equal(compiled.workflow.node.inputs.enabled, false);
});

test("rejects non-finite number and non-boolean slot bindings", async (t) => {
  const { options, revisionId } = await typedFixture(t);
  const cases = [
    { name: "NaN", strength: Number.NaN, enabled: true },
    { name: "positive infinity", strength: Number.POSITIVE_INFINITY, enabled: true },
    { name: "numeric string", strength: "1.25", enabled: true },
    { name: "numeric boolean", strength: 1.25, enabled: 0 },
    { name: "string boolean", strength: 1.25, enabled: "false" },
  ];

  for (const candidate of cases) {
    await t.test(candidate.name, async () => {
      await assert.rejects(
        compileWorkflowPackage(
          {
            artifactId: "test-package",
            expectedRevisionId: revisionId,
            bindings: [
              { slotId: "strength", value: candidate.strength },
              { slotId: "enabled", value: candidate.enabled },
            ],
          },
          options,
        ),
        (error) => {
          assert.ok(error instanceof WorkflowPackageCompileError);
          assert.equal(error.code, "value-kind-mismatch");
          return true;
        },
      );
    });
  }
});

test("snapshots each supplied binding value once", async (t) => {
  const { options, revisionId } = await fixture(t);
  let reads = 0;
  const promptBinding = {
    slotId: "prompt",
    get value() {
      reads += 1;
      return reads === 1 ? "user prompt" : 12;
    },
  };

  const compiled = await compileWorkflowPackage(
    {
      artifactId: "test-package",
      expectedRevisionId: revisionId,
      bindings: [promptBinding, { slotId: "seed", value: 42 }],
    },
    options,
  );

  assert.equal(reads, 1);
  assert.equal(compiled.workflow.node.inputs.prompt, "user prompt");
});

test("the queue guard rejects a Workflow Package mutated after compilation", async (t) => {
  const { options, revisionId } = await fixture(t);
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetches += 1;
    throw new Error("fetch must not run");
  });
  const compiled = await compileWorkflowPackage(
    {
      artifactId: "test-package",
      expectedRevisionId: revisionId,
      bindings: [
        { slotId: "prompt", value: "user prompt" },
        { slotId: "seed", value: 42 },
      ],
    },
    options,
  );
  compiled.workflow.node.inputs.prompt = "mutated after compilation";

  await assert.rejects(
    queueTemplatePrompt(compiled.sourceWorkflow, compiled),
    /Submitted graph changed after compilation/,
  );
  assert.equal(fetches, 0);
});
