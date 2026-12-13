import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("the recovered Actor workspace separates managed writes from preserved evidence", () => {
  const library = source("components/character-library.tsx");
  const pack = source("components/cast/reference-pack.tsx");
  const types = source("lib/projects/types.ts");

  assert.match(library, /const \[selectedId, setSelectedId\]/);
  assert.match(library, /const \[createOpen, setCreateOpen\]/);
  assert.match(library, /<ReferencePack/);
  assert.match(library, /Actor assets/);
  assert.doesNotMatch(library, /MANAGED_CHARACTER_RENDERING_ENABLED/);
  assert.doesNotMatch(library, /\bCharacterShots\b|\bCharacterRenderActivity\b/);

  assert.match(pack, /A present image is inventory, not proof of likeness/);
  assert.match(pack, /Current reference facts/);
  assert.match(pack, /Current; adoption proof unavailable/);
  assert.match(pack, /ArrowLeft/);
  assert.match(pack, /ArrowRight/);
  assert.match(pack, /<Portal>/);
  assert.match(pack, /generated · review pending/);
  assert.match(pack, /3q-left/);
  assert.match(pack, /3q-right/);
  assert.match(library, /RegisteredCharacterManagedReferenceWorkbench/);
  /*
   * REPOINTED AGAIN 2026-08-19, and this is the third position these buttons
   * have held — so the reasoning is recorded rather than the literal.
   *
   * Was (2026-08-16): every tile called `generateView`, the z-image route,
   * because the Qwen package is ~30 GB and minutes per view and "any edit made
   * it stale and unrunnable". The cost is real. The staleness claim is not:
   * `candidateMatchesObservation` returning false produces `state: "stale"`
   * with a reason, and the workbench treats "stale" identically to "ready" and
   * re-issues (character-side-profile-workbench.tsx:417). Only a change between
   * preview and accept is a hard 409.
   *
   * And z-image was never a substitute for these three views. Its Recipe declares
   * NO LoadImage, so it renders `character.description`, not the character — a
   * different person for anyone created from a photograph, and nothing at all for
   * a character with no description.
   *
   * Now: derived views go to the conditioned lane when there is a confirmed
   * source to condition on, and to z-image otherwise. Asserted as the POLICY,
   * not as the presence or absence of a call, because the previous form pinned a
   * literal `generateView("body")` that a routing helper legitimately replaced —
   * and because a `doesNotMatch` on a call name is tripped by this codebase own
   * comments explaining the call (handoff contract 8).
   */
  assert.match(library, /function generateDerivedView\(/);
  /*
   * The routing decision moved into `derivedViewOpensWorkbench` on 2026-08-23 so
   * the BUTTON could say which of the two things it does -- the pack receives a
   * bare callback and was labelling every Advanced tile as the evidence-only
   * workbench, including the ones that fire a render. These assertions used to
   * require `baseline.identityConfirmed` and the workbench call within 160
   * characters of each other, which encoded the inlining rather than the
   * property. Same property, asserted through the predicate.
   */
  assert.match(
    library,
    /function derivedViewOpensWorkbench[\s\S]{0,600}?characterManagedReferenceSourceReady\(definition, character\)/,
    "the routing predicate must gate on the Recipe's own source rule (the resolved Image 1, allowed, byte-current), not on the headshot being selected",
  );
  assert.doesNotMatch(
    library.match(/function derivedViewOpensWorkbench[\s\S]{0,600}?\n  \}/)?.[0] ?? "",
    /identityConfirmed/,
    "the headshot-only gate is gone from the routing predicate",
  );
  assert.match(
    library,
    /derivedViewOpensWorkbench\(target\)[\s\S]{0,160}?openManagedReferenceWorkbench\(target\)/,
    "derived views must reach the conditioned lane once a source is confirmed",
  );
  assert.match(
    library,
    // The `void` went on 2026-08-27 so the acceptance result can propagate to
    // the pack, which closes its inspect dialog only once the workbench takes
    // over. The routing is what this asserts; the discard was incidental.
    /body: \(\) => generateDerivedView\("body"\)/,
    "the pack tiles must go through the routing policy, not straight to a lane",
  );
  assert.match(
    library,
    /managedReferenceOpensWorkbench=\{\{/,
    "and the pack must be told which action each tile performs, rather than guessing from the studio mode",
  );
  assert.match(pack, /preserved · read-only/);
  assert.match(pack, /isCharacterView/);
  assert.match(pack, /registeredRecipe/);

  // `body` joined CharacterView on 2026-08-16 so the Front Full-Body renders on
  // z-image instead of the ~30 GB Qwen lane. It carries the same framing `front`
  // always had, because before Qwen `front` WAS the full-body front.
  assert.match(
    types,
    /export type CharacterView = "front" \| "side" \| "back" \| "headshot" \| "body";/,
  );
  assert.doesNotMatch(library, /ActorReadiness|useIdentityHealth|\/health/);
  assert.match(library, /<CharacterReferenceDetail/);
  assert.doesNotMatch(library, /heroZoom|setHeroZoom/);
  assert.match(pack, /export function CharacterReferenceDetail/);
  /*
   * REPOINTED 2026-11-16 (the character card, owner: "it needs to have more data and look cutting edge"). The
   * detail was a hand-made `role="dialog"` at max-w-5xl with its own Escape listener; it is now the shared Modal
   * (Esc, the backdrop, the focus trap and the scroll lock are the Modal's), as wide as the window allows and 86vh
   * tall, so with the Modal's gutters it fits 1920×1080 with no page scroll, and the picture is still contained when
   * fitted. Fit, 1:1 and the filmstrip are held by tests/character-reference-card.test.mjs.
   */
  assert.match(
    pack,
    /<Modal open onClose=\{onClose\}[\s\S]*?w-\[min\(96vw,1640px\)\][\s\S]*?lg:h-\[86vh\][\s\S]*?object-contain/,
  );
  assert.doesNotMatch(pack, /similarity|identity score|referenceCoverage/i);
});

test("the Actor workspace separates Source Artifact authority from inventory and legacy history", () => {
  const library = source("components/character-library.tsx");
  const pack = source("components/cast/reference-pack.tsx");

  assert.match(library, /Source Artifact/);
  assert.match(library, /hash-bound/);
  assert.match(library, /Existing views are preserved[\s\S]*not identity authority/);
  assert.match(library, /Use \$\{VIEW_LABEL\[candidate\.view\]\} as source/);
  assert.match(library, /selected Source Artifact does not move/);

  assert.match(pack, /uploaded artifact/);
  assert.match(pack, /isRestorableCharacterReferenceVersion\(version\)/);
  assert.match(pack, /Restore is reversible; Source Artifact stays unchanged/);
  assert.match(pack, /Read-only preserved history/);
});

test("project cast surfaces show frozen snapshots with honest source-record comparison", () => {
  const badge = source("components/cast/source-snapshot-badge.tsx");
  const strip = source("components/cast/cast-strip.tsx");

  assert.match(badge, /compareCharacterSourceSnapshot/);
  assert.match(badge, /recorded hash matches/);
  assert.match(badge, /library source differs/);
  assert.match(badge, /snapshot source unbound/);
  assert.match(badge, /library source unbound/);
  assert.match(badge, /comparison unavailable/);
  assert.match(badge, /server work re-checks local bytes/);
  assert.doesNotMatch(
    badge,
    /newer|outdated|identity drift|bytes (?:are )?verified/i,
  );

  assert.match(strip, /shotCharacterSnapshotResolutions\(project, shot\)/);
  assert.match(strip, /snapshot\?\.image \?\? snapshot\?\.sourceArtifact\?\.ref/);
  assert.match(strip, /<CharacterSourceSnapshotBadge/);
  assert.doesNotMatch(
    strip,
    /\.map\(\(id\) => libs\.characters\.find[\s\S]{0,120}\.filter/,
  );

});
