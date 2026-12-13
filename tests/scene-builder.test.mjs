import { test } from "node:test";
import assert from "node:assert/strict";

import {
  compileSceneBuilderStoryboard,
  parseSceneBuilderVisionJson,
  sceneBuilderImageExtension,
} from "@/lib/projects/scene-builder";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import { parseStoryboard } from "@/lib/projects/storyboard";

const TRACK_ONE = JSON.stringify({
  concept: "Source before syntax",
  visualStyle: "dark cinematic signal space",
  motifs: ["signal core", "data streams"],
  scenes: [
    {
      sceneNumber: 1,
      start: "0:00",
      end: "0:48",
      title: "The Void",
      description: "A single signal core waits in a dark field.",
      camera: "slow push toward the core",
      mood: "quiet anticipation",
      color: "black and cold blue",
      confidence: 0.96,
    },
    {
      sceneNumber: 2,
      start: "0:48",
      end: "1:36",
      title: "First Distinction",
      description: "The signal divides and illuminates flowing data streams.",
      camera: "wide orbital move",
      mood: "awakening",
      colorPalette: "cyan and violet",
      confidence: 0.91,
    },
  ],
});

test("uploaded-board extraction compiles into the existing Scene/Shot parser", () => {
  const extraction = parseSceneBuilderVisionJson(TRACK_ONE, { kind: "project" });
  const text = compileSceneBuilderStoryboard(extraction);
  const parsed = parseStoryboard(text);

  assert.equal(extraction.scenes.length, 2);
  assert.match(text, /# Scene 1 - The Void/);
  assert.match(text, /## 0:00-0:48 - The Void/);
  /*
   * Three Shots per 48-second Scene, not five. The importer and the Scene
   * Builder now share one planning ceiling (the measured-safe take), so a Scene
   * is cut only where the model horizon forces it -- 48s over 16.04s is three.
   * The five came from the retired 10s `MAX_SCENE_SECONDS`.
   */
  assert.equal(parsed.shots.length, 6, "each 48-second Scene is cut into three renderable Shots");
  assert.deepEqual(new Set(parsed.shots.slice(0, 3).map((shot) => shot.sceneNumber)), new Set([1]));
  assert.deepEqual(new Set(parsed.shots.slice(3).map((shot) => shot.sceneNumber)), new Set([2]));
  assert.ok(parsed.shots.every((shot) => shot.end - shot.start <= LTX25_MEASURED_SAFE_SECONDS + 0.001));
  assert.ok(parsed.shots.every((shot) => shot.cameraMove === ""));
});

test("single-Scene analysis inherits the selected Scene range instead of inventing timing", () => {
  const extraction = parseSceneBuilderVisionJson(
    JSON.stringify({
      scenes: [{
        title: "Replacement",
        description: "A revised composition with the subject crossing the frame.",
        camera: "locked medium",
        confidence: 0.8,
      }],
    }),
    { kind: "scene", sceneNumber: 4, start: 90, end: 112 },
  );
  assert.deepEqual(
    extraction.scenes.map(({ sceneNumber, start, end }) => ({ sceneNumber, start, end })),
    [{ sceneNumber: 4, start: 90, end: 112 }],
  );
  assert.ok(parseStoryboard(compileSceneBuilderStoryboard(extraction)).shots.every(
    (shot) => shot.sceneNumber === 4,
  ));
});

test("full-board extraction rejects overlapping timing instead of silently guessing", () => {
  assert.throws(
    () => parseSceneBuilderVisionJson(JSON.stringify({
      scenes: [
        { sceneNumber: 1, start: 0, end: 12, description: "First." },
        { sceneNumber: 2, start: 10, end: 20, description: "Second." },
      ],
    }), { kind: "project" }),
    /overlaps Scene 1/,
  );
});

test("planning-board upload validates declared image types and signatures", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(sceneBuilderImageExtension("image/png", png), "png");
  assert.throws(() => sceneBuilderImageExtension("image/jpeg", png), /does not match/);
  assert.throws(() => sceneBuilderImageExtension("application/pdf", png), /PNG, JPEG, or WebP/);
});
