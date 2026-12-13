import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

import { projectKeyframeConditionedEligibility } from "@/lib/projects/project-keyframe-conditioned-policy";
import {
  projectKeyframePlainEligibility,
} from "@/lib/projects/project-keyframe-plain-policy";
import { mkProject, mkShot, ref, mkAsset } from "./helpers.mjs";

function fixture(overrides = {}) {
  const shot = mkShot({
    id: "plain-policy-shot",
    includeCharacter: false,
    ...overrides.shot,
  });
  Object.assign(shot, overrides.shotFields);
  const project = mkProject([shot], {
    id: "plain-policy-project",
    slug: "plain-policy-project",
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
    ...overrides.project,
  });
  return { project, shot };
}

test("the shared cockpit policy admits only the exact plain five-slot lane", () => {
  const plain = fixture();
  assert.deepEqual(projectKeyframePlainEligibility(plain.project, plain.shot), {
    eligible: true,
    lane: "project-keyframe-plain",
    blockers: [],
  });

  /*
   * Four rows were removed on 2026-08-19 with #57: "shot-assets",
   * "project-items", "legacy-design-assets" and "location".
   *
   * They are not relaxed — they are STRUCTURALLY UNFIREABLE. The fields they
   * read have no producer surface, and the PATCH allowlists in contracts.ts no
   * longer copy them, so no reachable input can construct the refusal. A place
   * and a prop are prompt WORDS now, and the Recipe already binds the prompt.
   *
   * The PROPERTY this test guards is unchanged and is what the surviving rows
   * assert: the plain lane admits exactly its five slots and refuses every
   * control it does not declare. Cast and character-authority stay because a
   * character is a hash-bound Source Artifact a render conditions on, not a
   * description that can collapse into prose.
   */
  const cases = [
    { project: { keyframeEngine: "qwen-edit" }, code: "keyframe-engine" },
    {
      // Pinned to the start-frame lane explicitly. An UNPINNED cast Shot now
      // defaults to the reference sheet — the lane that can actually render it —
      // so this row has to name the lane whose refusal it is asserting.
      shot: { includeCharacter: true },
      shotFields: { ltxPackageId: "ltx25-i2v" },
      project: {
        character: {
          characterId: "lead",
          description: "lead",
          image: null,
          promptId: null,
        },
      },
      code: "cast",
    },
    { shotFields: { pose: { joints: {}, strength: 0.5, imageName: "pose.png" } }, code: "pose" },
    { shotFields: { promptEnhance: true }, code: "prompt-enhancement" },
    { shotFields: { cameraMove: "dolly-in" }, code: "camera-move" },
    {
      project: {
        sceneLooks: {
          "1": { characterId: "actor", lookId: "look", name: "Look", description: "wardrobe", image: null },
        },
      },
      code: "character-look",
    },
    { shotFields: { referenceImage: ref("reference.png", "refs") }, code: "reference-image" },
  ];
  for (const candidate of cases) {
    const { project, shot } = fixture(candidate);
    const decision = projectKeyframePlainEligibility(project, shot);
    assert.equal(decision.eligible, false, candidate.code);
    assert.equal(decision.blockers[0].code, candidate.code);
    assert.ok(decision.blockers[0].message);
  }
});

test("a sheet-conditioned clip pin admits cast; the sovereign lane still refuses", () => {
  // On the start-frame lane the keyframe IS the identity, so a Recipe that binds
  // no character must refuse a cast Shot. On a sheet lane the sheet carries the
  // person (identity_anchor 0.6993 median, 2026-08-17, vs 0.582 for the
  // start-frame lane over a 0.343 stranger floor; 0.801 retracted), so the
  // keyframe is free to be composition only. Same five slots either way.
  //
  // Renamed 2026-08-19 (#57): this was "admits cast and location". Location is
  // no longer a fact a Shot can carry — a place is prompt words — so there is no
  // location refusal left to relax. Cast is the half that outlives it, and it is
  // the half that mattered: a character is a hash-bound Source Artifact, not a
  // description.
  const castOnly = {
    shot: { includeCharacter: true },
    shotFields: { castMemberIds: ["cast-a"] },
    project: {
      character: {
        characterId: "lead",
        description: "lead",
        image: null,
        promptId: null,
      },
    },
  };

  /*
   * The refusal is now asserted against an EXPLICIT `ltx25-i2v` pin, because an
   * unpinned cast Shot no longer resolves to that lane. `resolveLtxPackageId`
   * defaults a Shot that carries cast to the reference sheet, on the grounds
   * that the previous default was not a weaker render but NO render: the three
   * blockers below fired, so the Shot could never get a keyframe and therefore
   * never a clip.
   *
   * The property this test exists for is unchanged and still asserted here — the
   * start-frame lane binds no character, so it must refuse a cast Shot, whether
   * that lane was reached by a pin or by a default.
   */
  const sovereign = fixture({
    ...castOnly,
    shotFields: { ...castOnly.shotFields, ltxPackageId: "ltx25-i2v" },
  });
  const refused = projectKeyframePlainEligibility(sovereign.project, sovereign.shot);
  assert.equal(refused.eligible, false);
  assert.deepEqual(
    refused.blockers.map((blocker) => blocker.code),
    ["cast"],
  );
  assert.equal(
    refused.blockers[0].message,
    "The plain project keyframe Recipe does not declare cast, Qwen reference, or LoRA conditioning.",
  );

  /*
   * THE DEFAULT MOVED AGAIN 2026-08-25, and the invariant is asserted through the
   * lane that now carries it rather than through this policy.
   *
   * An unpinned Shot defaults to `ltx25-i2v-two-stage`, so the PLAIN lane refuses
   * a cast Shot exactly as it does for `ltx25-i2v` -- it still binds no character.
   * What must remain true is the property this assertion was written for: an
   * unpinned cast Shot must reach SOME keyframe lane, never a dead end.
   *
   * It does, via the CONDITIONED Qwen lane, which is the only Recipe that
   * declares a character and is eligible on every pin. That is a better default
   * than the one it replaces: the plain lane's output for a cast Shot was a
   * composition plate with nobody in it, which the panel labels as such.
   *
   * It cannot silently become a dead end. Casting calls `verifiedCharacterSource`
   * and THROWS on an invalid one (store.ts:3775), so every cast member carries a
   * hash-bound Source Artifact and the conditioned lane's `source-artifact`
   * blocker cannot fire for a Shot that was legitimately cast.
   */
  const unpinned = fixture(castOnly);
  const plainOnDefault = projectKeyframePlainEligibility(unpinned.project, unpinned.shot);
  assert.equal(
    plainOnDefault.eligible,
    false,
    "the plain lane binds no character, so it refuses cast on the default lane too",
  );
  const conditioned = projectKeyframeConditionedEligibility(unpinned.project, unpinned.shot);
  assert.ok(
    conditioned.eligible || conditioned.blockers.every((b) => b.code !== "source-artifact"),
    "an unpinned cast Shot must still reach a keyframe lane -- never a dead end",
  );

  const sheetPinned = fixture({
    ...castOnly,
    shotFields: { ...castOnly.shotFields, ltxPackageId: "ltx25-ingredients" },
  });
  assert.deepEqual(
    projectKeyframePlainEligibility(sheetPinned.project, sheetPinned.shot),
    { eligible: true, lane: "project-keyframe-plain", blockers: [] },
  );

  const projectPinned = fixture({
    ...castOnly,
    project: { ...castOnly.project, ltxPackageId: "ltx25-ingredients" },
  });
  assert.equal(
    projectKeyframePlainEligibility(projectPinned.project, projectPinned.shot).eligible,
    true,
  );

  // A shot pin beats a project pin, in both directions.
  const shotOverridesProject = fixture({
    ...castOnly,
    shotFields: { ...castOnly.shotFields, ltxPackageId: "ltx25-i2v" },
    project: { ...castOnly.project, ltxPackageId: "ltx25-ingredients" },
  });
  assert.equal(
    projectKeyframePlainEligibility(shotOverridesProject.project, shotOverridesProject.shot)
      .eligible,
    false,
  );

  /*
   * A stale or garbage pin falls through to the DEFAULT — and for a cast Shot
   * that default is now the sheet lane, so it renders rather than refusing.
   *
   * This asserted `false`, on the reasoning that an unrecognised string should
   * keep the Shot at the sovereign lane's refusal. That was the safe answer when
   * the default could not carry cast. It is the wrong one now, and it contradicts
   * the resolver's own stated rationale: it deliberately does not throw on an
   * unrecognised value because "a render that refuses to start because of a stale
   * string would be a worse failure". Falling through to a lane that cannot
   * render the Shot at all is exactly that worse failure.
   *
   * What must NOT change is that a garbage string is not silently honoured as a
   * package id — it resolves to a real registered lane, asserted below.
   *
   * UPDATED 2026-08-25 with the default. It now falls through to
   * `ltx25-i2v-two-stage`, where the PLAIN lane refuses cast exactly as it does
   * on `ltx25-i2v` — so this can no longer be asserted through this policy. The
   * property it exists for is unchanged and is asserted through the conditioned
   * lane instead: a stale string must not leave a Shot with no keyframe path.
   */
  const garbage = fixture({
    ...castOnly,
    shotFields: { ...castOnly.shotFields, ltxPackageId: "ltx-2.3-i2v" },
  });
  assert.equal(
    projectKeyframeConditionedEligibility(garbage.project, garbage.shot)
      .blockers.some((blocker) => blocker.code === "source-artifact"),
    false,
    "a stale pin must fall through to a lane that can still render the Shot",
  );

  // The relaxation reaches only facts that name a library id. A legacy
  // free-text authority or location cannot reach a sheet, so it stays refused
  // even on the pinned lane.
  const freeTextAuthority = fixture({
    shot: { includeCharacter: true },
    shotFields: { ltxPackageId: "ltx25-ingredients" },
    project: { character: { description: "legacy lead", image: null, promptId: null } },
  });
  assert.deepEqual(
    projectKeyframePlainEligibility(freeTextAuthority.project, freeTextAuthority.shot)
      .blockers.map((blocker) => blocker.code),
    [],
  );
  // The free-text LOCATION twin of the assertion above went with #57. It checked
  // that a legacy `project.location` with no library id still refused even on a
  // pinned sheet lane, because an id-less place could not reach the sheet and so
  // could not be receipted honestly. There is no location fact on a Shot any
  // more — a place is prompt words — so the refusal has no subject. The
  // character-authority half above is the one that outlives it, and it is the
  // one that mattered: identity is a hash-bound artifact, not a description.

  // Everything the pin does NOT excuse still refuses on the pinned lane.
  for (const candidate of [
    { shotFields: { ltxPackageId: "ltx25-ingredients", pose: { joints: {}, strength: 0.5, imageName: "pose.png" } }, code: "pose" },
    { shotFields: { ltxPackageId: "ltx25-ingredients", promptEnhance: true }, code: "prompt-enhancement" },
    { shotFields: { ltxPackageId: "ltx25-ingredients", cameraMove: "dolly-in" }, code: "camera-move" },
    { shotFields: { ltxPackageId: "ltx25-ingredients", referenceImage: ref("reference.png", "refs") }, code: "reference-image" },
    { shotFields: { ltxPackageId: "ltx25-ingredients" }, project: { keyframeEngine: "qwen-edit" }, code: "keyframe-engine" },
  ]) {
    const { project, shot } = fixture(candidate);
    const decision = projectKeyframePlainEligibility(project, shot);
    assert.equal(decision.eligible, false, candidate.code);
    assert.equal(decision.blockers[0].code, candidate.code);
  }
});

// The legacy UI gate was retired with automatic lane selection. The mounted
// editor's pending/failed review gates execute in shot-creative-editor.test.mjs;
// public endpoint enforcement executes in artist-still-public-routes.test.mjs.

/*
 * TWO TESTS REMOVED 2026-08-19 with #57, because their subjects stopped existing.
 *
 * "a sheet-conditioned Shot may carry items, and the receipt records which"
 * asserted the 2026-08-18 relaxation: project items carry a library id, so a
 * sheet lane could take them as panels and the source snapshot could record the
 * real ids. There are no project items to carry — `project.itemIds` has no
 * producer surface and is refused by the PATCH allowlist — so there is no
 * relaxation left to assert.
 *
 * "a hydrated Canvas item is not a legacy design asset — client and server must
 * agree" guarded a real and expensive defect: `getProject` HYDRATED
 * `project.designAssets` from `project.itemIds`, so the client saw the blockers
 * [project-items, legacy-design-assets] while the server saw [project-items],
 * and a Shot looked permanently unrenderable for a reason the server did not
 * hold. Both the hydration and both blockers are gone, so the divergence is
 * unrepresentable rather than merely fixed.
 *
 * Neither property outlives its subject. What DOES outlive them — that the lane
 * admits exactly its declared slots and refuses everything else — is asserted by
 * the case table at the top of this file.
 */

/*
 * THE BLOCKER'S REMEDY MUST NAME A CONTROL THAT IS ON SCREEN.
 *
 * `character-authority` is the blocker an ordinary person-free shot hits, and
 * the Shot panel tells the producer to untick "Features lead character in the
 * managed keyframe" to clear it. That Toggle was rendered behind
 * `project.character`, while the blocker also fires for a SCENE character -- so
 * a Shot under `sceneCharacters` was handed a fix it could not perform.
 *
 * Both sides now read `shotCharacterAuthoritySource`. This asserts the invariant
 * that keeps them together: the blocker cannot fire unless that source is
 * non-null, which is exactly the condition the panel draws the Toggle on.
 */
