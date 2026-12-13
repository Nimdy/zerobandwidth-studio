import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { artistDirection, artistIdentityInput } from "./artist-direction-fixture.mjs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { directorMotionCraftReading } from "@/lib/director/craft-guidance";
import { applyAdvisories, COMPOSITION_RULES, MOTION_PROMPT_RULES } from "@/lib/projects/prompt-advisories";
import { artistAuthoredInstruction } from "@/lib/projects/artist-still-direction";
import { CAMERA_MOVE_EVIDENCE } from "@/lib/projects/camera-move-evidence";

test("the shared Director craft reading uses existing warning and cast evidence values without changing source-owned inputs", () => {
  const shot = { ...mkShot({ castMemberIds: ["wisp"] }), motionPrompt: "She turns slowly beside a tripod, breathing, without shoes." };
  const project = mkProject([shot], { castDescriptors: { wisp: { name: "Bandwidth-Wisp" } } });
  const before = structuredClone(project), result = directorMotionCraftReading(project, shot);
  assert.deepEqual(result.advisories, applyAdvisories(shot.motionPrompt, MOTION_PROMPT_RULES));
  const expected = Object.values(CAMERA_MOVE_EVIDENCE).filter(row => row.measuredOnCast.includes("Bandwidth-Wisp"));
  assert.deepEqual(result.cameraFramingEvidence.map(row => row.provenance), expected.map(row => row.provenance));
  assert.ok(result.cameraFramingEvidence.length > 0);
  assert.match(result.openingFraming, /has not been visually classified/);
  assert.deepEqual(project, before);
  assert.deepEqual(directorMotionCraftReading(project, { ...shot, castMemberIds: [] }).cameraFramingEvidence, []);
  assert.deepEqual(directorMotionCraftReading({ ...project, castDescriptors: {} }, shot).cameraFramingEvidence, []);
});

test("Director still review renders the same composed-instruction warnings as Advanced and preserves every exact byte and image identity", async context => {
  const text = "Use Image 1 for the composition, viewpoint, placement and pose.\n\nA tight two-shot shows both in profile, breathing, without coats. The reflection of him appears beside boots hanging at his side, in the input picture.";
  const review = { messageId: "still-review", projectId: "craft-project", shotId: "craft-shot", shotNumber: 2, label: "Opening",
    engine: "flux2-klein-base", width: 1920, height: 1088, seed: 42,
    preview: { previewSha256: "b".repeat(64), direction: artistDirection([artistIdentityInput], text) } };
  const before = structuredClone(review), expected = applyAdvisories(artistAuthoredInstruction(text), COMPOSITION_RULES);
  assert.deepEqual(new Set(expected.map(row => row.code)), new Set(["negation", "tight-two-shot", "profile-pair", "reference-talk", "transformed-copy", "wardrobe-modifier", "breathing"]));
  context.mock.method(globalThis, "fetch", () => assert.fail("Displaying still warnings cannot issue a request."));
  const runtime = await componentRuntime({ clientModules: ["@/components/director/still-direction-review"] });
  context.after(() => runtime.dispose());
  const { DirectorStillDirectionReviewCard } = await runtime.load("@/components/director/still-direction-review");
  for (const historical of [false, true]) {
    const tree = runtime.render(DirectorStillDirectionReviewCard, { review, historical });
    const warnings = renderedNodes(tree, node => node.props["data-prompt-advisory"]);
    assert.deepEqual(warnings.map(node => node.props["data-prompt-advisory"]), expected.map(row => row.code));
    for (const advisory of expected) assert.ok(warnings.some(node => renderedText(node).includes(advisory.match) && renderedText(node).includes(advisory.message)));
    assert.ok(renderedText(tree).includes(text));
    assert.ok(renderedText(tree).includes(artistIdentityInput.sha256));
    assert.ok(renderedText(tree).includes(review.preview.previewSha256));
    assert.equal(renderedNodes(tree, node => node.type === "img").length, 1);
    const [input] = renderedNodes(tree, node => node.type === "img"), [source] = renderedNodes(tree, node => node.type === "a");
    const shown = new URL(input.props.src, "http://sandbox").searchParams, opened = new URL(source.props.href, "http://sandbox").searchParams;
    assert.equal(shown.get("w"), "320", "an ordered input, a third of the card wide, is a thumbnail");
    assert.deepEqual([opened.get("filename"), opened.get("w")], [shown.get("filename"), null], "its link opens the exact source file");
    assert.equal(renderedNodes(tree, node => node.type === "button").length, 0);
  }
  assert.deepEqual(review, before);
});
