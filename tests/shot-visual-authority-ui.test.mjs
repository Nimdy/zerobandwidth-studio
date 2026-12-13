import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const shotCard = readFileSync(new URL("../components/shot-card.tsx", import.meta.url), "utf8");
const timeline = readFileSync(new URL("../components/timeline-view.tsx", import.meta.url), "utf8");

test("shot cards label continuation keyframes as planning targets, not clip openings", () => {
  assert.match(shotCard, /shotVisualAuthority\(\{\s*\.\.\.shot,\s*boundaryMode: draft\.boundaryMode,/s);
  assert.match(shotCard, /visualAuthority\.openingSourceLabel/);
  assert.match(shotCard, /Opening frame authority: previous clip final frame/);
  /*
   * REWORDED 2026-08-25. The line still has to say the generated keyframe is the
   * PLANNING TARGET rather than the opening, which is what this test is for --
   * but it now also answers the question a producer actually asked when they hit
   * this: they re-rendered the keyframe twice trying to make it "pull" the
   * previous clip's final frame.
   */
  assert.match(shotCard, /planning\s*\n?\s*target for where this shot ends up/);
  assert.match(
    shotCard,
    /generating one is optional and does not change/,
    "the producer must be told a keyframe is not required on a continuation shot",
  );
  /*
   * And the frame the clip WILL open on is shown, seeked from the previous clip.
   * A panel that names an opening authority and then displays the one image that
   * is not it reads as the handoff having failed.
   */
  assert.match(shotCard, /Opens on this frame/);
  assert.match(shotCard, /viewUrl\(previousSameSceneShot\.clip\)/);
  assert.match(shotCard, /poster=\{clipPoster\}/);
});

test("timeline draft preview does not use a mismatched generated keyframe poster for continuation clips", () => {
  assert.match(timeline, /Continues from previous shot/);
  assert.match(timeline, /!previewAuthority\?\.openingUsesPreviousFinalFrame/);
  assert.match(timeline, /authority\.openingUsesPreviousFinalFrame/);
});

test("timeline transport explicitly starts an already-mounted draft clip", () => {
  assert.match(timeline, /autoPlay from false→true does not start an already-mounted/);
  assert.match(timeline, /video\.dataset\.clip !== preview\.clip\.filename/);
  assert.match(timeline, /void video\.play\(\)\.catch/);
});

/*
 * ONE EDITOR FOR boundaryMode. Until 2026-09-02 the card had two -- the select
 * below and a row of three quick buttons writing the same field through
 * `setBoundaryModeNow` -- and this test pinned the second one into place. #59
 * (PR 2) deleted the duplicate; the select is the one writer until the frame
 * drawer's "Continue from previous" replaces it. The assertion is now the
 * rule: the select exists, and no second writer does.
 */
test("shot card exposes ONE producer boundary editor before rendering, not two", () => {
  assert.match(shotCard, /Boundary before this shot/);
  assert.match(shotCard, /update\(\s*"boundaryMode",/, "the select is the editor");
  assert.match(shotCard, /value="continue-from-last-frame"/, "and it offers the previous-final-frame boundary");
  assert.doesNotMatch(shotCard, /setBoundaryModeNow/, "the quick-button writer is gone");
  assert.doesNotMatch(shotCard, /↪ Use previous final frame/);
  assert.doesNotMatch(shotCard, /Make this shot start from its own generated keyframe\./, "the quick Fresh-cut button's title is gone; the keyframe button of that name is a different control");
});

test("shot card blocks true extension until an extension package exists", () => {
  assert.match(shotCard, /LTX_EXTENSION_UNAVAILABLE_MESSAGE/);
  assert.match(shotCard, /value="extend-previous-clip" disabled/);
  assert.match(shotCard, /True clip extension is not available yet/);
  assert.match(shotCard, /draft\.boundaryMode === "extend-previous-clip"/);
});

test("continuation keyframes are generated as targets unless the user asks for a fresh cut", () => {
  assert.match(shotCard, /Generate planning keyframe/);
  assert.match(shotCard, /New keyframe/);
  assert.match(shotCard, /Fresh cut keyframe/);
  assert.match(shotCard, /handleRenderStage\("keyframe", true, undefined, "hard-cut"\)/);
});

test("a continuation shot cannot generate a keyframe that would change nothing", () => {
  /*
   * The lane extracts the previous clip's final frame at admission, so a keyframe
   * on a continuation shot is only the planning target. A producer who did not
   * know that spent two renders trying to make the keyframe "pull" the handoff
   * frame -- which no number of attempts could do, because the keyframe is not
   * the opening on this boundary.
   *
   * All FOUR keyframe controls are gated, not just the obvious one: the first
   * conditioned run, the first plain run, and both re-render buttons. Gating one
   * leaves the others as a way to spend GPU on nothing.
   *
   * DISABLED, not hidden. A hidden button reads as a missing feature; the
   * producer needs to see the control and be told which boundary turns it back on.
   */
  const gated = shotCard.split("keyframeIsPlanningOnly").length - 1;
  assert.ok(
    gated >= 5,
    `every keyframe control must be gated on the continuation boundary, found ${gated} uses`,
  );
  assert.match(shotCard, /const keyframeIsPlanningOnly = visualAuthority\.openingUsesPreviousFinalFrame/);

  // The reason must name the way out, or a disabled button is just a dead end.
  // Since 2026-09-02 (#59) the way out is the boundary select, not the deleted quick button.
  assert.match(shotCard, /Choose a hard cut under Boundary before this shot to open on this shot's own keyframe\./);
  assert.match(shotCard, /cannot change what the clip opens on/);
});

test("EVERY READER OF project.storyboardBoard IS FED BY THE BOARD'S OWN NOTIFICATION", () => {
  /*
   * A producer re-drew a panel, opened Shots, and saw the OLD sketch beside the
   * NEW keyframe. The two lanes agreed; the screen said they did not. The
   * keyframe refreshed because the shot card polls its own projection, and the
   * sketch did not, because `StoryboardBoard` owns its board locally -- for a
   * good reason, so a poll cannot clobber an edit in progress -- and nothing
   * copied a settled board back out.
   *
   * `project-workspace.tsx` carried a comment asserting that nothing else in
   * the workspace read `project.storyboardBoard`. True when written. False from
   * the moment the shot card started reading it to show each Shot its
   * originating sketch. NO SCANNER HERE CAN SEE THAT: a second reader of an
   * existing prop is not a new module, not a new control, not a new route, and
   * both copies typecheck. AGENTS.md 8a, arriving through a prop instead of a
   * duplicated function.
   *
   * So the invariant is pinned as a COUNT rather than as the presence of one
   * call: if a third reader appears, this still holds, and if the notification
   * is removed to "simplify", this fails.
   */
  const workspace = readFileSync(
    new URL("../components/artist-workspace.tsx", import.meta.url),
    "utf8",
  );
  const board = readFileSync(
    new URL("../components/storyboard/storyboard-board.tsx", import.meta.url),
    "utf8",
  );

  assert.match(
    workspace,
    /<StoryboardBoard[\s\S]{0,400}?onBoardChanged=\{[\s\S]{0,200}?storyboardBoard[\s\S]{0,120}?\}/,
    "the workspace must copy a settled board into the project it hands to every tab",
  );

  /*
   * And the board must route its writes through ONE setter, because thirteen
   * call sites each remembering to notify is the arrangement that drifts. This
   * asserts the shape that makes forgetting impossible rather than counting the
   * call sites, which would need updating whenever a control is added.
   */
  assert.match(
    board,
    /const setBoard = useCallback\(/,
    "board writes must funnel through one notifying setter",
  );
  assert.ok(
    !/\bsetLocalBoard\(/.test(board.replace(/const setBoard = useCallback\([\s\S]*?\n  \);/, "")),
    "nothing outside that setter may write the board directly",
  );
});

test("THE STORYBOARD SKETCH IS A THUMBNAIL, and it opens in the lightbox", () => {
  /*
   * It shipped as `w-full` with no height cap, so a 1184x880 drawing rendered
   * at the full width of the shot panel and pushed every control that matters
   * below the fold -- on the densest surface in the product. The owner's words
   * were "way too … big ... taking up way too much room".
   *
   * The sketch is PLANNING CONTEXT here, not the shot's artwork. What a
   * producer needs from it on this card is "yes, that is the beat I drew",
   * which a thumbnail answers; the drawing itself is one click away through the
   * global lightbox already mounted in the root layout, which opens any
   * `img[data-zoom]` full-scale. No new component, no per-card wiring.
   */
  const block = shotCard.slice(
    shotCard.indexOf("{storyboardSketch && ("),
    shotCard.indexOf("{conditionedKeyframeEligibility.advisories.map"),
  );
  assert.ok(block.length > 0, "the sketch block must still exist");

  assert.match(block, /\bdata-zoom\b/, "clicking it must open the full drawing");
  assert.match(block, /\bw-28\b/, "it must be a fixed narrow thumbnail");
  assert.doesNotMatch(
    block, /className="[^"]*\bw-full\b/,
    "a full-width sketch is the regression this pins",
  );
  /*
   * And the intrinsic size must be declared, so the row does not reflow when
   * the image loads -- every other thumbnail on this card does the same.
   */
  assert.match(block, /width=\{storyboardSketch\.width\}/);
  assert.match(block, /aspectRatio/);
});

test("THE PANEL EDITOR DISCLOSES THE PROMPT IT WILL ACTUALLY SUBMIT", () => {
  /*
   * The disclosure is captioned "Submitted to the sketch lane" and composed the
   * prompt with the fidelity argument left `undefined` -- i.e. always the
   * default. On a `loose` or `rendered` board that HID a sentence which is
   * submitted and is inside the hashed source token, under a caption promising
   * the composition in full.
   *
   * This project has already had to correct one caption that told a producer
   * the box was "the only text the lane submits" when it was not. A disclosure
   * that is quietly partial is worse than none, because it is believed.
   */
  const editor = readFileSync(
    new URL("../components/storyboard/storyboard-panel-editor.tsx", import.meta.url),
    "utf8",
  );
  const board = readFileSync(
    new URL("../components/storyboard/storyboard-board.tsx", import.meta.url),
    "utf8",
  );

  /*
   * ASSERTED BY ARITY, because the first version of this guard was defeated by
   * the very defect it existed to catch.
   *
   * It asserted `doesNotMatch(/composeStoryboardSketchPrompt\([^)]*undefined/)`
   * and a match on the first three argument names. When `sketchMedium` was
   * added to the composer, this call omitted it BY ARITY -- there is no literal
   * `undefined` in the source -- so both assertions passed while the
   * disclosure showed the graphite clause on a colour board and dropped the
   * palette sentence that IS submitted and IS inside the hashed source token.
   *
   * That is AGENTS.md rule 8 in its own costume: a source-text guard satisfied
   * by what it happens to match rather than by what is true. Counting the
   * composer's own parameters and requiring the call to pass all of them fails
   * on the NEXT argument someone adds, instead of on the one that was known
   * when the test was written.
   */
  const composer = readFileSync(
    new URL("../lib/projects/storyboard-board-types.ts", import.meta.url),
    "utf8",
  );

  /** Split an argument list on top-level commas only. */
  const topLevelArgs = (text) => {
    const parts = [];
    let depth = 0;
    let current = "";
    for (const char of text) {
      if ("([{".includes(char)) depth += 1;
      else if (")]}".includes(char)) depth -= 1;
      if (char === "," && depth === 0) { parts.push(current); current = ""; continue; }
      current += char;
    }
    if (current.trim()) parts.push(current);
    return parts.map((part) => part.trim()).filter(Boolean);
  };

  /** The body of the first balanced (...) after `name(`. */
  const balanced = (text, name) => {
    const start = text.indexOf(`${name}(`);
    assert.notEqual(start, -1, `${name}( not found`);
    let depth = 0;
    for (let i = start + name.length; i < text.length; i += 1) {
      if (text[i] === "(") depth += 1;
      else if (text[i] === ")") {
        depth -= 1;
        if (depth === 0) return text.slice(start + name.length + 1, i);
      }
    }
    throw new Error(`unbalanced ${name}(`);
  };

  const declared = topLevelArgs(
    /* Strip comments first: the composer documents each parameter above it, and
     * rule 8 is that a source scanner reads prose as code.
     *
     * The SEGMENTED composer declares the parameters (2026-09-24, design §8.0):
     * `composeStoryboardSketchPrompt` is now `(...args: Parameters<typeof
     * composeStoryboardSketchPromptSegments>)`, the join of its segments, so the
     * list the disclosure must match lives there. Counting the wrapper's one
     * rest parameter would pass any call at all. */
    balanced(composer, "export function composeStoryboardSketchPromptSegments")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, ""),
  );
  const passed = topLevelArgs(balanced(editor, "composeStoryboardSketchPrompt"));

  assert.ok(declared.length >= 5, `the composer should declare 5+ parameters, saw ${declared.length}`);
  assert.equal(
    passed.length, declared.length,
    `the disclosure passes ${passed.length} of the composer's ${declared.length} arguments, so it is `
    + "composing something other than what the lane submits. Declared:\n  "
    + declared.map((d) => d.split(/[:=]/)[0].trim()).join("\n  ")
    + "\nPassed:\n  " + passed.join("\n  "),
  );
  assert.doesNotMatch(
    editor,
    /composeStoryboardSketchPrompt\([^)]*undefined/,
    "the disclosure must not compose with a placeholder argument",
  );

  /*
   * AND EVERY PICTURE AXIS INSIDE THE OBJECT ARGUMENT, because arity alone does
   * not see them.
   *
   * The 4th argument is an object literal standing in for
   * `StoryboardPanelPicture`, whose fields are all optional -- so tsc is silent
   * if one is dropped, the argument COUNT is unchanged, and the arity check
   * above passes while the composed string loses a clause. That literal has
   * already drifted twice (`shotSize` added, then the other two axes), so this
   * is the live channel, not a hypothesis. The submit path passes the panel
   * itself and picks up a new axis for free; this call cannot, so the axes are
   * enumerated from the vocabulary rather than from memory.
   */
  const pictureArgument = passed.find((argument) => argument.startsWith("{"));
  assert.ok(pictureArgument, `no picture object in the composer call: ${passed.join(" | ")}`);
  for (const axis of ["shotSize", "subjectPlacement", "subjectPosture"]) {
    assert.ok(
      new RegExp(`\\b${axis}\\b`).test(pictureArgument),
      `the disclosure drops ${axis} from its picture argument, so it composes a different `
      + `string than the lane submits: ${pictureArgument}`,
    );
  }

  /*
   * EVERY CALL SITE, not just this one.
   *
   * The guard checked the panel editor's single call and nothing else, while
   * `storyboard-style-bakeoff.tsx` makes FOUR more to the same composer -- and
   * it uses them to match ledger bytes back to looks, so a dropped argument
   * there makes recovered arms vanish or attach to the WRONG look, silently,
   * with this test still green.
   *
   * Enumerated from the tree rather than listed, so a fifth caller cannot be
   * added without either passing every argument or failing here.
   */
  /*
   * DISCOVERED, not listed -- which is what the paragraph above always claimed
   * and was not doing. The array named two files by hand, so when the style
   * bake-off stopped composing sketch prompts (its medium axis was unreachable
   * and is deleted) this failed on "should contain at least one call" for a
   * file that correctly has none, while a NEW caller anywhere else would still
   * have gone unchecked. Both halves were wrong in the same list.
   *
   * Scanning the surfaces means the guard tracks the tree: every file that
   * calls the composer is checked, and a fifth caller is covered the moment it
   * exists.
   */
  const callSites = readdirSync(new URL("../components/storyboard/", import.meta.url))
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => [
      `../components/storyboard/${file}`,
      readFileSync(new URL(`../components/storyboard/${file}`, import.meta.url), "utf8"),
    ])
    .filter(([, body]) => body.includes("composeStoryboardSketchPrompt("));
  /*
   * And the composer must still be disclosed SOMEWHERE. Without this the scan
   * above passes vacuously on the day the last caller is removed, which is the
   * failure mode the hand-written list was reaching for.
   */
  assert.ok(callSites.length > 0, "no storyboard surface composes the sketch prompt any more");
  for (const [name, body] of callSites) {
    let cursor = 0;
    let seen = 0;
    for (;;) {
      const at = body.indexOf("composeStoryboardSketchPrompt(", cursor);
      if (at === -1) break;
      cursor = at + 1;
      seen += 1;
      const args = topLevelArgs(balanced(body.slice(at), "composeStoryboardSketchPrompt"));
      assert.equal(
        args.length, declared.length,
        `${name} call ${seen} passes ${args.length} of the composer's ${declared.length} arguments, `
        + `so it composes a different string than the lane submits: ${args.join(" | ")}`,
      );
    }
    assert.ok(seen > 0, `${name} should contain at least one call`);
  }

  /* And the board must actually hand down each board-level axis it composes with. */
  for (const [prop, source] of [
    ["sketchFidelity", "storyboardBoardSketchFidelity"],
    ["sketchMedium", "storyboardBoardSketchMedium"],
  ]) {
    assert.ok(
      passed.some((argument) => argument === prop),
      `the disclosure must compose with the board's real ${prop}`,
    );
    assert.match(
      board,
      new RegExp(`${prop}=\\{${source}\\(board\\)\\}`),
      `and the board must pass ${prop}`,
    );
  }
});

test("A FIELD EDIT NEVER DESTROYS AN AUTHORED CHARACTER DESCRIPTION", () => {
  /*
   * `setField` live-compiled the description on EVERY keystroke,
   * unconditionally. So a producer who typed their own description -- the only
   * place a character that is NOT a person can be described at all -- lost it
   * the moment anyone touched a dropdown, with no undo and nothing on screen.
   *
   * Measured 2026-08-28 on a luminous wisp: `/measure` returned skinTone "warm
   * brown", hairColor "blue" and gender "woman" at `confidence: "measured"`,
   * for a translucent figure with no skin and no hair. Accepting those compiles
   * to "late 30s woman, warm brown skin, blue hair, green eyes" and the
   * authored being is gone, with every word its reference lane needs.
   *
   * The server writer already takes this care -- it recompiles only on an
   * explicit `overwrite` or when the description is empty. This asserts the
   * client half matches, because a guard on one side of a pair is the shape
   * that drifts.
   */
  const library = readFileSync(
    new URL("../components/character-library.tsx", import.meta.url),
    "utf8",
  );
  const store = readFileSync(
    new URL("../lib/projects/character-store.ts", import.meta.url),
    "utf8",
  );

  const setField = library.slice(
    library.indexOf("function setField("),
    library.indexOf("function clearPhoto("),
  );
  assert.ok(setField.length > 0, "setField must still exist");

  /*
   * The ownership test itself: compile only while the description is still
   * exactly what the compiler last produced, or empty.
   */
  assert.match(
    setField,
    /descriptionAfterBuilderChange\(current, c, next\)/,
    "a field edit must only recompile a description the compiler still owns (the one rule in character-config.ts; tests/character-description-ownership.test.mjs holds every caller)",
  );
  assert.doesNotMatch(
    setField,
    /setDescription\(compileCharacter\(next\)\);/,
    "the unconditional live-compile is the regression this pins",
  );

  /* And the server half it mirrors. */
  assert.match(
    store,
    /if \(input\.overwrite \|\| !character\.description\.trim\(\)\) \{/,
    "the store must still recompile only on explicit overwrite or an empty description",
  );
});
