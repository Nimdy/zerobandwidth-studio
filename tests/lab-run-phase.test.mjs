/**
 * WHAT A RUNNING TAKE IS DOING, IN WORDS (owner, 2026-12-06): a 20 s take showed "RUNNING · 8M 48S" on its tile and
 * "rendering 100% · node #1111" in the header while it turned its second pass into frames. The words come from the Run's
 * own graph: the part running, which drawing pass of how many, and a percentage only of the part that counted it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { labRunPasses, labRunPhase } from "@/lib/lab/lab-run-phase";

/* The two-stage image-to-video graph of take 0ad7fb92, its classes as its recipe read them. */
const CLASSES = new Map(Object.entries({
  1000: "LoadImage", 1001: "SaveVideo", 1002: "UNETLoader", 1003: "VAELoader", 1005: "CLIPLoader", 1007: "CLIPTextEncode", 1023: "SamplerCustomAdvanced",
  1024: "KSamplerSelect", 1028: "LTXVAudioVAEDecode", 1029: "CreateVideo", 1030: "VAEDecodeTiled", 1104: "LatentUpscaleModelLoader", 1105: "LTXVLatentUpsampler",
  1111: "SamplerCustomAdvanced", 1013: "ComfyMathExpression",
}));
const at = (node, progress = {}) => labRunPhase({ node, progressNode: null, value: null, max: null, classes: CLASSES, ...progress });

test("the drawing passes are the graph's samplers in order, never the sampler picker", () => {
  assert.deepEqual(labRunPasses(CLASSES), ["1023", "1111"]);
});

test("each part of the work is said in words, with which pass of how many", () => {
  assert.deepEqual(at(null), { words: "Getting ready", percent: null });
  assert.equal(at("1002").words, "Loading the models");
  assert.equal(at("1000").words, "Reading your picture");
  assert.equal(at("1007").words, "Reading your words");
  assert.deepEqual(at("1023", { progressNode: "1023", value: 3, max: 8 }), { words: "Drawing, pass 1 of 2", percent: 38 });
  assert.equal(at("1105").words, "Making it larger");
  assert.deepEqual(at("1111", { progressNode: "1111", value: 3, max: 3 }), { words: "Drawing, pass 2 of 2", percent: 100 });
  assert.equal(at("1028").words, "Making its sound");
  assert.equal(at("1029").words, "Saving it");
  assert.equal(at("1013").words, "Working on the next part");
});

test("a finished pass's 100% is never read as the next part's", () => {
  /* The header's "100% · node #1111" moment: pass 2 counted to 3 of 3, and the tiled decode runs now. */
  assert.deepEqual(at("1030", { progressNode: "1111", value: 3, max: 3 }), { words: "Turning it into frames", percent: null });
  /* A decode that counts its own tiles shows its own percentage. */
  assert.deepEqual(at("1030", { progressNode: "1030", value: 1, max: 4 }), { words: "Turning it into frames", percent: 25 });
});

test("one pass is just Drawing, and an unread graph still says something true", () => {
  const one = new Map([["5", "KSampler"]]);
  assert.equal(labRunPhase({ node: "5", progressNode: "5", value: 10, max: 20, classes: one }).words, "Drawing");
  assert.deepEqual(labRunPhase({ node: "5", progressNode: "5", value: 10, max: 20, classes: new Map() }), { words: "Working on the next part", percent: 50 });
});
