import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import {
  CHARACTER_STUDIO_CAPABILITIES,
  MANAGED_CHARACTER_RENDERING_ENABLED,
  UNPACKAGED_GENERATION_ENABLED,
} from "@/lib/recovery/authority";

const source = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("Character Studio capabilities separate safe inventory from paused generation", () => {
  assert.equal(MANAGED_CHARACTER_RENDERING_ENABLED, false);
  assert.equal(UNPACKAGED_GENERATION_ENABLED, false);

  assert.deepEqual(CHARACTER_STUDIO_CAPABILITIES.inventory, {
    createRecord: true,
    uploadManagedReference: true,
    selectSourceArtifact: true,
    restoreManagedReference: true,
    editMetadata: true,
    linkProjectSnapshot: true,
  });
  assert.deepEqual(CHARACTER_STUDIO_CAPABILITIES.planning, {
    poses: true,
    looks: true,
  });
  assert.ok(
    Object.values(CHARACTER_STUDIO_CAPABILITIES.generation).every(
      (enabled) => enabled === false,
    ),
    "every legacy Character Studio generation capability must remain fail-closed",
  );
});

test("photo-first creation uploads inventory but never silently selects or describes it", () => {
  const library = source("components/character-library.tsx");
  const createStart = library.indexOf("async function handleCreate");
  const createEnd = library.indexOf("const showCreate", createStart);
  const createBody = library.slice(createStart, createEnd);

  assert.ok(createStart >= 0 && createEnd > createStart);
  /*
   * The photo goes to `headshot`, not `front`.
   *
   * This asserted `"front"`, described in the source as a compatibility slot kept
   * separate from the identity source. The consequence was that photo-first
   * creation could never complete: readiness requires
   * `selectedFrom.view === "headshot"` AND byte-equality with `views.headshot`
   * (`lib/projects/character-source.ts:160-164`), and a photo in `front`
   * satisfies neither however many times it is confirmed. Observed 2026-08-19 —
   * the producer uploaded the same file a second time by hand to get past it.
   *
   * The SUBJECT of this test is unchanged and asserted below: creation still
   * never selects the identity authority for you and never runs a VLM over your
   * photo. Only the destination slot moved.
   */
  assert.match(createBody, /uploadCharacterRef\(c\.id, photoFile, "headshot"\)/);
  assert.doesNotMatch(
    createBody.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""),
    /uploadCharacterRef\(c\.id, photoFile, "front"\)/,
  );
  // The subject of this test is SILENCE, and it still holds: creation never
  // picks the identity authority for you, and never runs a VLM over your photo.
  assert.doesNotMatch(createBody, /selectCharacterSource/);
  assert.doesNotMatch(createBody, /describeCharacterFromPhoto/);

  // Generating a headshot from a description the producer typed, behind a button
  // that says so, is not silent — and creation produced an empty card without it
  // from 2026-07-08 until it was restored. It is bounded two ways: only when
  // there is NO photo (a photo-first record already has its image), and failure
  // is advisory so a producer is never stranded on a dead record.
  assert.match(createBody, /if \(!photoFile\) \{/);
  // Retargeted 2026-08-18: the legacy `renderCharacter` route was deleted and the
  // bootstrap now admits through the packaged lane, one view per call.
  assert.match(createBody, /renderCharacterReference\(started\.id, "headshot"\)/);
  const photoBranch = sectionFrom(createBody, "if (photoFile)");
  assert.doesNotMatch(
    photoBranch.slice(0, photoBranch.indexOf("if (!photoFile)")),
    /renderCharacterReference/,
    "a photo-first record must not also generate",
  );

  // The VLM auto-describe is GONE, not merely unwired. It ran a second Qwen
  // model (Qwen3-VL-8B on :8091) over the Source Artifact to fill metadata the
  // producer can simply type, and it belonged to the 2026-07-06 identity push
  // that brought Qwen in to hold a face for LTX 2.3. Asserted absent so it
  // cannot return as a convenience.
  assert.doesNotMatch(library, /describeSelectedSource/);
  assert.doesNotMatch(library, /describeCharacterFromPhoto/);

  assert.match(library, /Create character \+ import source/);
  // Was /Add or generate the Front Headshot and Front Full-Body baselines next/.
  // A photo-first record needs ONE confirmed image, not two; the old toast
  // taught the two-baseline story at the exact moment a producer is deciding
  // what to do next.
  // Wording moved with the slot fix: the photo now lands IN the Front Headshot
  // slot, so the toast names that rather than asking the producer to produce one.
  // The property is unchanged — creation still asks for exactly ONE confirmation
  // and never performs it.
  assert.match(
    library,
    /Confirm it as the identity source next/,
  );
  assert.doesNotMatch(library, /front \+ 3 generated angles|Create & generate 4 views/);
  assert.doesNotMatch(
    library,
    /\bRegionEditModal\b|\bgetTrainedCharacterIds\b/,
  );
});

test("reference controls expose upload, restore, and registered generation without legacy edit callbacks", () => {
  const library = source("components/character-library.tsx");
  const pack = source("components/cast/reference-pack.tsx");

  assert.match(pack, /else if \(writable && canUpload\) onUpload\(view\)/);
  assert.match(pack, /canRestore && !inventoryBusy/);
  assert.match(
    pack,
    /registered roles expose receipt-bound Recipe workbenches/,
  );
  assert.doesNotMatch(pack, /generation is paused|generation paused/);
  assert.doesNotMatch(pack, /onRegenerate|onEdit/);

  assert.match(
    library,
    /canUpload=\{[\s\S]*?uploadManagedReference[\s\S]*?canRestore=\{[\s\S]*?restoreManagedReference/,
  );
  assert.doesNotMatch(library, /View generation \+ region edits paused/);
  assert.doesNotMatch(library, /hit ↻ to regen/);
  assert.match(
    library,
    /Upload or restore inventory to replace them/,
  );
});

test("retired managed-generation entry points are absent from the public Character Studio", () => {
  const library = source("components/character-library.tsx");
  const nav = source("components/nav-links.tsx");
  const commandPalette = source("components/command-palette.tsx");
  const pose = source("components/pose-editor.tsx");
  const scrub = source("components/character-turntable.tsx");
  const types = source("lib/projects/types.ts");

  assert.doesNotMatch(library, /MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE/);
  assert.doesNotMatch(library, /Training \/ LoRA paused|href="\/training"/);
  assert.doesNotMatch(nav, /href:\s*"\/training"|label:\s*"Training"/);
  assert.doesNotMatch(commandPalette, /nav-training|go\("\/training"\)/);
  assert.doesNotMatch(library, /LoRA active|✓ LoRA|\brenderLook\b/);
  assert.doesNotMatch(library, /\bCharacterShots\b|\bCharacterRenderActivity\b/);
  assert.match(library, /\bCharacterPosePanel\b/);
  assert.match(library, /\bVoiceShelf\b/);
  assert.match(library, /\bLooksSection\b/);
  assert.match(library, /Look plans/);
  assert.match(library, /\bCharacterLookWorkbench\b/);
  assert.match(library, /Saving never renders; Generate is a separate action/);
  assert.match(
    library,
    /generate a receipt-bound option from the confirmed Headshot and Full Body/,
  );
  assert.doesNotMatch(library, /new preview generation is paused/);
  assert.doesNotMatch(library, /training datasets|trained LoRA/);
  assert.match(
    library,
    /Stored history is not silently discarded/,
  );


  assert.match(pose, /Include this pose in a future qualified Recipe/);
  // The mounted control/persistence boundary is exercised in character-pose-controls.test.mjs.
  assert.match(pose, /No current generation lane consumes this pose/);
  assert.doesNotMatch(pose, /exact pose locking|Pose ControlNet active/);

  // The Shot archive and the render-activity strip are no longer merely absent
  // from the Studio — their components are deleted. They were unmounted long ago
  // and the files left behind: `CharacterShots` and `CharacterRenderActivity`
  // each had zero usages, and the only callers of their four api-client
  // functions were inside `CharacterShots` itself. A closed loop of dead code.
  //
  // Asserting the files are GONE is strictly stronger than asserting the Studio
  // did not import them, which is what these two lines used to check.
  for (const gone of [
    "components/character-shots.tsx",
    "components/cast/character-render-activity.tsx",
  ]) {
    assert.throws(
      () => source(gone),
      /ENOENT/,
      `${gone} is dead UI and must stay deleted`,
    );
  }
  assert.match(scrub, /four-stop reference scrub/);
  assert.match(scrub, /This is not a true[\s\S]*360° capture/);

  assert.doesNotMatch(types, /Identity \(body\/face\) stays fixed/);
  assert.doesNotMatch(types, /whose LoRA is spliced at render/);
});

test("four-stop scrub uses the managed full-body baseline and never hides missing stops", () => {
  const scrub = source("components/character-turntable.tsx");
  const stopsStart = scrub.indexOf("const STOPS");
  const stopsEnd = scrub.indexOf("];", stopsStart);
  const stops = scrub.slice(stopsStart, stopsEnd);

  assert.match(
    stops,
    /deg: 0, mediaView: "body", poseView: "front", label: "Front Full-Body", mirrored: false/,
  );
  assert.match(
    stops,
    /deg: 90, mediaView: "side", poseView: "side", label: "Side", mirrored: false/,
  );
  assert.match(
    stops,
    /deg: 180, mediaView: "back", poseView: "back", label: "Back", mirrored: false/,
  );
  assert.match(
    stops,
    /deg: 270, mediaView: "side", poseView: "side", label: "Side \(mirrored\)", mirrored: true/,
  );
  assert.doesNotMatch(stops, /mediaView: "front"/);
  assert.doesNotMatch(scrub, /STOPS\.filter/);
  assert.match(scrub, /character\.views\?\.\[active\.mediaView\]/);
  assert.match(scrub, /poseForView\(character\.pose, active\.poseView\)/);
  assert.match(scrub, /VIEW_DIMS\[active\.poseView\]/);
  assert.match(scrub, /Reference not ready/);
  assert.match(scrub, /Front Full-Body, Side, Back, and a mirrored copy of Side/);
});

test("every look-candidate href the UI builds resolves to a route on disk", async () => {
  /*
   * The Compare Look panel showed a broken "New" image beside a fully populated
   * Generation Proof: SHAs, seed, run id, byte count, all correct, and no way to
   * see the candidate the producer was being asked to accept or discard.
   *
   * `outputHref` (character-look-workflow-package-server.ts) had been building
   * /api/characters/{id}/looks/{lookId}/runs/{runId}/output/{sha} since the
   * feature shipped. The route serving it was deleted in f36ec4b on 2026-08-16,
   * and `readCharacterLookRunOutputMedia` survived with zero callers. Nothing
   * noticed for five days, because no test compares a built href to the route
   * tree and `scan-ui-api-calls` proves a CONTROL reaches an endpoint - it
   * cannot see a URL assembled server-side and handed to an <img>.
   *
   * This asserts the join: the path `outputHref` emits must exist as a route
   * directory. It is deliberately structural rather than a string match, so a
   * future rename of either side fails here instead of at a producer's screen.
   */
  const { readdir, readFile } = await import("node:fs/promises");
  const source = await readFile(
    "lib/projects/character-look-workflow-package-server.ts",
    "utf8",
  );
  const start = source.indexOf("function outputHref(");
  assert.ok(start >= 0, "outputHref must exist in the look workflow-package server");
  // Bound on the return array, not the first "\n}" - that one closes the
  // parameter type object and captures none of the path.
  const returnStart = source.indexOf("return [", start);
  const builder = source.slice(returnStart, source.indexOf("].join(", returnStart));
  const segments = [...builder.matchAll(/"([^"]+)"/g)]
    .flatMap((m) => m[1].split("/"))
    .filter((part) => part && part !== "api");
  assert.deepEqual(
    segments,
    ["characters", "looks", "runs", "output"],
    "outputHref's literal path segments changed; update this test and the route together",
  );

  // Walk the route tree along those literals, accepting any [dynamic] between them.
  let dir = "app/api/characters";
  for (const literal of ["looks", "runs", "output"]) {
    const dynamic = (await readdir(dir, { withFileTypes: true }))
      .find((e) => e.isDirectory() && e.name.startsWith("["));
    assert.ok(dynamic, `expected a dynamic segment under ${dir}`);
    dir = `${dir}/${dynamic.name}/${literal}`;
  }
  const leaf = (await readdir(dir, { withFileTypes: true }))
    .find((e) => e.isDirectory() && e.name.startsWith("["));
  assert.ok(leaf, `the look-candidate output route is missing under ${dir}`);

  /*
   * And it must not carry a digit in its segment name. Next 16.2.9 silently
   * refuses to register such a route - the defect that ate five media routes on
   * 2026-08-21, every "show me the generated image" endpoint in the tree.
   */
  assert.doesNotMatch(leaf.name, /\d/, `${dir}/${leaf.name} would not register in Next 16.2.9`);
});
