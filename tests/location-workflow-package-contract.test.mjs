import { test } from "node:test";
import assert from "node:assert/strict";

import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256 } from "@/lib/comfy/z-image-turbo";
import { WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION } from "@/lib/projects/workflow-package-job-contract";

import {
  assertLocationEstablishingWorkflowPackagePayload,
  compileLocationEstablishingPrompt,
  createLocationEstablishingWorkflowPackagePayload,
  LOCATION_ESTABLISHING_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_EVIDENCE_EPOCH,
  LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH,
  LOCATION_ESTABLISHING_MAX_PIXELS,
  LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH,
  LOCATION_ESTABLISHING_OUTPUT_ROLE,
  LOCATION_ESTABLISHING_PACKAGE_REVISION,
  LOCATION_ESTABLISHING_PROMPT_POLICY,
  locationEstablishingSourceSha256,
  locationEstablishingSourceSnapshot,
  parseLocationEstablishingWorkflowPackageRequest,
} from "@/lib/projects/location-workflow-package-contract";

const SOURCE = {
  id: "location-safe-123",
  name: "Rain Hotel",
  description: "rain-soaked modern hotel courtyard at midnight",
  config: {
    weather: "rain",
    place: "hotel courtyard",
    mood: "lonely",
  },
};

test("strict location establishing request parsing preserves exact explicit intent", () => {
  assert.deepEqual(parseLocationEstablishingWorkflowPackageRequest(""), {
    prompt: null,
    seed: null,
    width: null,
    height: null,
  });
  assert.deepEqual(parseLocationEstablishingWorkflowPackageRequest("  \n"), {
    prompt: null,
    seed: null,
    width: null,
    height: null,
  });
  const exactPrompt = "  user-authored wide frame, preserve these spaces  ";
  assert.deepEqual(
    parseLocationEstablishingWorkflowPackageRequest(JSON.stringify({
      prompt: exactPrompt,
      seed: 0,
      width: 1536,
      height: 1024,
    })),
    {
      prompt: exactPrompt,
      seed: 0,
      width: 1536,
      height: 1024,
    },
  );

  for (const body of [
    "null",
    "[]",
    "{",
    '{"prompt":null}',
    '{"seed":null}',
    '{"width":null,"height":null}',
    '{"prompt":"   "}',
    '{"seed":-1}',
    '{"seed":2147483648}',
    '{"width":1024}',
    '{"width":1000,"height":1024}',
    '{"width":2048,"height":2048}',
    '{"cfg":1}',
    '{"promptPolicy":"wide-empty-photoreal-v2"}',
  ]) {
    assert.throws(
      () => parseLocationEstablishingWorkflowPackageRequest(body),
      /JSON|object|prompt|seed|width|height|pixels|unsupported/i,
      body,
    );
  }
  assert.equal(2048 * 1024, LOCATION_ESTABLISHING_MAX_PIXELS);
});

test("default prompt compiler is public, deterministic, and exact", () => {
  assert.equal(LOCATION_ESTABLISHING_PROMPT_POLICY.id, "wide-empty-photoreal-v2");
  const exactDescription = `  ${SOURCE.description}\r\n`;
  assert.equal(
    compileLocationEstablishingPrompt(exactDescription),
    [exactDescription, ...LOCATION_ESTABLISHING_PROMPT_POLICY.clauses].join(", "),
  );
  assert.doesNotMatch(
    compileLocationEstablishingPrompt(SOURCE.description),
    /\bno (?:text|watermarks?|logos?)\b/i,
  );
  assert.throws(
    () => compileLocationEstablishingPrompt("   "),
    /location description/i,
  );
  for (const control of ["\0", "\u0001", "\u000b", "\u001f", "\u007f"]) {
    assert.throws(
      () => compileLocationEstablishingPrompt(`before${control}after`),
      /location description.*control/i,
    );
  }
  const boundary = "x".repeat(LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH);
  assert.equal(
    compileLocationEstablishingPrompt(boundary).length,
    LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH,
  );
  assert.throws(
    () => compileLocationEstablishingPrompt(`${boundary}x`),
    new RegExp(String(LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH)),
  );
});

test("location establishing defaults bind one exact sovereign Z-Image Recipe", () => {
  const source = locationEstablishingSourceSnapshot(SOURCE);
  const payload = createLocationEstablishingWorkflowPackagePayload({
    source,
    intent: parseLocationEstablishingWorkflowPackageRequest(""),
    generatedSeed: 43,
  });
  assert.equal(
    payload.contractVersion,
    WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  );
  assert.equal(
    payload.modelManifest.manifestSha256,
    Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
  );
  assert.equal(payload.evidenceEpoch, LOCATION_ESTABLISHING_EVIDENCE_EPOCH);
  assert.equal(payload.package.expectedRevisionId, LOCATION_ESTABLISHING_PACKAGE_REVISION);
  assert.equal(payload.output.role, LOCATION_ESTABLISHING_OUTPUT_ROLE);
  assert.equal(payload.resource.sourceSha256, locationEstablishingSourceSha256(source));
  assert.deepEqual(payload.intent, {
    prompt: null,
    seed: null,
    width: null,
    height: null,
  });
  assert.deepEqual(payload.bindings, [
    { slotId: "prompt", value: compileLocationEstablishingPrompt(SOURCE.description) },
    { slotId: "seed", value: 43 },
    { slotId: "width", value: LOCATION_ESTABLISHING_DEFAULT_WIDTH },
    { slotId: "height", value: LOCATION_ESTABLISHING_DEFAULT_HEIGHT },
    { slotId: "outputPrefix", value: `location-library/${SOURCE.id}/establishing` },
  ]);
  assert.deepEqual(assertLocationEstablishingWorkflowPackagePayload(payload), payload);
});

test("location output role cross-links to the pinned production package declaration", async () => {
  const payload = createLocationEstablishingWorkflowPackagePayload({
    source: locationEstablishingSourceSnapshot(SOURCE),
    intent: parseLocationEstablishingWorkflowPackageRequest(""),
    generatedSeed: 43,
  });
  const compilation = await compileWorkflowPackage({
    artifactId: payload.package.artifactId,
    expectedRevisionId: payload.package.expectedRevisionId,
    bindings: payload.bindings,
  });
  assert.deepEqual(
    compilation.declaredArtifacts.filter(
      (artifact) => artifact.id === payload.output.role && artifact.direction === "output",
    ),
    [{
      id: "generated-image",
      direction: "output",
      mediaKind: payload.output.mediaKind,
      cardinality: payload.output.cardinality,
      description: "Generated keyframe image emitted by the workflow.",
    }],
  );
});

test("explicit prompt and settings bypass Recipe prompt compilation byte-for-byte", () => {
  const exactPrompt = "  low eye-level view across the empty lobby  ";
  const intent = parseLocationEstablishingWorkflowPackageRequest(JSON.stringify({
    prompt: exactPrompt,
    seed: 7,
    width: 1536,
    height: 1024,
  }));
  const payload = createLocationEstablishingWorkflowPackagePayload({
    source: locationEstablishingSourceSnapshot(SOURCE),
    intent,
    generatedSeed: 999,
  });
  const values = Object.fromEntries(
    payload.bindings.map((binding) => [binding.slotId, binding.value]),
  );
  assert.equal(values.prompt, exactPrompt);
  assert.equal(values.seed, 7);
  assert.equal(values.width, 1536);
  assert.equal(values.height, 1024);
});

test("source hash and payload validation are stable across config key order", () => {
  const source = locationEstablishingSourceSnapshot(SOURCE);
  const reordered = locationEstablishingSourceSnapshot({
    ...SOURCE,
    config: {
      mood: "lonely",
      place: "hotel courtyard",
      weather: "rain",
    },
  });
  assert.equal(
    locationEstablishingSourceSha256(source),
    locationEstablishingSourceSha256(reordered),
  );

  const payload = createLocationEstablishingWorkflowPackagePayload({
    source,
    intent: parseLocationEstablishingWorkflowPackageRequest(""),
    generatedSeed: 8,
  });
  const candidate = structuredClone(payload);
  candidate.resource.sourceSnapshot.config = {
    mood: "lonely",
    place: "hotel courtyard",
    weather: "rain",
  };
  assert.deepEqual(assertLocationEstablishingWorkflowPackagePayload(candidate), candidate);
});

test("location establishing payload validation rejects every cross-link drift", () => {
  const payload = createLocationEstablishingWorkflowPackagePayload({
    source: locationEstablishingSourceSnapshot(SOURCE),
    intent: parseLocationEstablishingWorkflowPackageRequest(""),
    generatedSeed: 43,
  });
  const cases = [
    (candidate) => { candidate.package.expectedRevisionId = `z-image-turbo@sha256:${"0".repeat(64)}`; },
    (candidate) => { candidate.resource.id = "another-location"; },
    (candidate) => { candidate.resource.sourceSnapshot.name = "Another place"; },
    (candidate) => { candidate.resource.sourceSnapshot.extra = true; },
    (candidate) => { candidate.resource.sourceSnapshot.config.camera = "wide"; },
    (candidate) => { candidate.resource.sourceSnapshot.config.weather = 3; },
    (candidate) => { candidate.intent.extra = true; },
    (candidate) => { candidate.bindings.find((binding) => binding.slotId === "prompt").value += ", painterly"; },
    (candidate) => { candidate.bindings.find((binding) => binding.slotId === "width").value = 512; },
    (candidate) => { candidate.bindings.find((binding) => binding.slotId === "outputPrefix").value = "location-library/other"; },
    (candidate) => { candidate.bindings.push({ slotId: "cfg", value: 1 }); },
    (candidate) => { candidate.output.role = "location-establishing"; },
  ];
  for (const mutate of cases) {
    const candidate = structuredClone(payload);
    mutate(candidate);
    assert.throws(
      () => assertLocationEstablishingWorkflowPackagePayload(candidate),
      /payload|source|config|intent|prompt|dimension|prefix|bind|revision|unsupported|malformed|identity/i,
    );
  }
});

test("unsafe stored location ids cannot become output paths", () => {
  assert.throws(
    () => createLocationEstablishingWorkflowPackagePayload({
      source: locationEstablishingSourceSnapshot({ ...SOURCE, id: "../escape" }),
      intent: parseLocationEstablishingWorkflowPackageRequest(""),
      generatedSeed: 1,
    }),
    /not safe/i,
  );
});
