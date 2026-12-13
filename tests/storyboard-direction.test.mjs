import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseStoryboard } from "@/lib/projects/storyboard";
import { readShotDirectionV1 } from "@/lib/projects/shot-direction";

const BOARD = `# Core Concept
A restrained night crossing.

## 0:00–0:05 — Pier crossing
She crosses the wet pier while the city flickers behind her.
Camera: **slow push-in** from   wide to medium
Mood: _lonely_, suspended, electric
`;

test("storyboard Camera and Mood become one planning-only beat, never a render camera move", () => {
  const parsed = parseStoryboard(BOARD);

  assert.equal(parsed.shots.length, 1);
  assert.equal(parsed.shots[0].camera, "slow push-in from wide to medium");
  assert.equal(parsed.shots[0].mood, "lonely, suspended, electric");
  assert.equal(parsed.shots[0].cameraMove, "");
  assert.doesNotMatch(parsed.shots[0].prompt, /slow push-in|lonely, suspended, electric/i);
  assert.deepEqual(parsed.shots[0].direction, {
    version: 1,
    source: "markdown-storyboard",
    beats: [
      {
        id: "beat-1",
        order: 1,
        timing: { basis: "shot-fraction", start: 0, end: 1 },
        actionText: "She crosses the wet pier while the city flickers behind her.",
        cameraText: "slow push-in from wide to medium",
        moodText: "lonely, suspended, electric",
      },
    ],
  });
});

test("planning direction validation accepts V1 and rejects unsupported or invalid timing", () => {
  const direction = parseStoryboard(BOARD).shots[0].direction;

  assert.deepEqual(readShotDirectionV1(direction), direction);
  assert.equal(readShotDirectionV1({ ...direction, version: 2 }), null);
  assert.equal(
    readShotDirectionV1({
      ...direction,
      beats: [
        {
          ...direction.beats[0],
          timing: { basis: "shot-fraction", start: 0.8, end: 0.2 },
        },
      ],
    }),
    null,
  );

  const second = {
    ...direction.beats[0],
    id: "beat-2",
    order: 2,
    timing: { basis: "shot-fraction", start: 0.5, end: 1 },
  };
  assert.equal(
    readShotDirectionV1({
      ...direction,
      beats: [
        { ...direction.beats[0], timing: { basis: "shot-fraction", start: 0, end: 0.6 } },
        second,
      ],
    }),
    null,
    "overlapping beats must fail closed",
  );
  assert.equal(
    readShotDirectionV1({
      ...direction,
      beats: [direction.beats[0], { ...second, id: direction.beats[0].id }],
    }),
    null,
    "duplicate beat ids must fail closed",
  );
  assert.equal(
    readShotDirectionV1({
      ...direction,
      beats: [direction.beats[0], { ...second, order: 1 }],
    }),
    null,
    "duplicate or non-sequential order must fail closed",
  );
  assert.equal(
    readShotDirectionV1({
      ...direction,
      beats: [{
        ...direction.beats[0],
        actionText: " ",
        cameraText: "",
        moodText: "",
      }],
    }),
    null,
    "an empty planning beat must fail closed",
  );
  assert.equal(
    readShotDirectionV1({ ...direction, hiddenPrompt: "inject me" }),
    null,
    "undeclared planning fields must fail closed",
  );
});

test("storyboard preview shows Camera and Mood as planning-only direction", () => {
  const source = readFileSync(
    new URL("../components/storyboard-import.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /Planning only/);
  assert.match(source, /s\.camera/);
  assert.match(source, /s\.mood/);
  assert.match(source, /not submitted/i);
});

test("storyboard preview imports Panels before building Shots and makes Scene grouping explicit", () => {
  const source = readFileSync(
    new URL("../components/storyboard-import.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /Preview Shots/);
  assert.match(source, /fills the board with one or more Panels from each block/);
  assert.match(source, /# Scene N/);
  assert.match(source, /group following\s+Shots into scenes/);
  assert.match(source, /Scene grouping is/);
  assert.match(source, /created only by explicit/);
  assert.doesNotMatch(source, /Preview scenes/);
  assert.doesNotMatch(source, /builds a scene for each block/);
  assert.doesNotMatch(source, /Could not build scenes/);
});

test("a reloaded Shot card exposes a collapsed, validated planning beat", () => {
  const source = readFileSync(
    new URL("../components/shot-card.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /readShotDirectionV1\(shot\.direction\)/);
  assert.match(source, /<details/);
  assert.match(source, /Planning only/);
  assert.match(source, /not submitted/i);
  assert.match(source, /beat\.cameraText/);
  assert.match(source, /beat\.moodText/);
});
