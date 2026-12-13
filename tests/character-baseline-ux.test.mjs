import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const library = readFileSync(
  new URL("../components/character-library.tsx", import.meta.url),
  "utf8",
);
const referencePack = readFileSync(
  new URL("../components/cast/reference-pack.tsx", import.meta.url),
  "utf8",
);

test("Character Studio presents one confirmable identity source, not two mandatory baselines", () => {
  assert.match(library, /Front Headshot/);
  // The Front Full-Body slot still EXISTS and is still offered — it is simply
  // no longer required. Keeping the label asserted guards the slot; the
  // doesNotMatch pair below guards the policy.
  assert.match(library, /Front Full-Body/);
  assert.match(library, /characterBaselineReadiness/);
  // The alarm badge is gone: "Setup required" fired on a record one upload from
  // usable. Readiness is now named after the ONE thing it waits for.
  assert.match(library, /Needs an identity source/);
  assert.match(library, /Identity source/);
  assert.doesNotMatch(library, /Setup required/);
  assert.match(library, /Advanced/);
  assert.match(library, /Easy/);
});

test("the reference pack offers the four sheet panels, and storage still knows seven", () => {
  // The four are the Ingredients sheet panels: a close-up plus front/side/back
  // turnarounds, which is what the adapter card asks for. ¾ left/right belong to
  // no role set and were non-uploadable "generated view" tiles.
  assert.match(
    referencePack,
    /CHARACTER_REFERENCE_PACK_VIEWS: CharacterReferenceView\[\] = \[\s*"headshot",\s*"body",\s*"side",\s*"back",\s*\]/,
  );
  // The grid renders the PACK list...
  assert.match(referencePack, /\{CHARACTER_REFERENCE_PACK_VIEWS\.map\(\(view\) => \{/);
  // ...while the full list survives, because hero resolution and inspect-modal
  // navigation must be able to name a view that has no tile. Trimming the full
  // list made an imported-source hero resolve as "headshot".
  for (const view of ["3q-left", "3q-right", "front"]) {
    assert.ok(
      referencePack.includes(`"${view}"`),
      `${view} must remain known to storage even without a tile`,
    );
  }
  assert.match(referencePack, /const available = CHARACTER_REFERENCE_VIEWS\.filter/);
});

test("the two-baseline gate is gone from the Studio and cannot return quietly", () => {
  // These exact strings were the gate. `docs/FEATURE_MATRIX.md` claimed the
  // requirement for weeks after the cast path stopped enforcing it, and it took
  // a test to remove — prose alone drifts. Same treatment here, in the other
  // direction: assert the gating language is ABSENT so it cannot come back as a
  // one-line "fix".
  assert.doesNotMatch(library, /Add both the Front Headshot and Front Full-Body/);
  assert.doesNotMatch(
    library,
    /Confirm the Front Headshot and Front Full-Body before generating/,
  );
  assert.doesNotMatch(library, /Confirm both required baselines/);
  assert.doesNotMatch(
    referencePack,
    /Front Headshot \+ Front Full-Body are required/,
  );
});

test("Easy reference inventory hides internal candidate and measurement language", () => {
  assert.match(referencePack, /mode === "advanced"/);
  assert.match(referencePack, /Generate/);
  assert.match(referencePack, /Ready/);
  assert.match(referencePack, /Imported source/);
  assert.doesNotMatch(referencePack, /mode === "easy"[^]*generated · unmeasured/);
});
