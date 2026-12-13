import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const [page, workspaceMount, workspace, shotCard, ltxPanel, sceneDetail, types] = await Promise.all([
  readFile(new URL("../app/projects/[projectId]/page.tsx", import.meta.url), "utf8"),
  readFile(new URL("../components/project-workspace.tsx", import.meta.url), "utf8"),
  readFile(new URL("../components/artist-workspace.tsx", import.meta.url), "utf8"),
  readFile(new URL("../components/shot-card.tsx", import.meta.url), "utf8"),
  readFile(new URL("../components/ltx-shot-configuration.tsx", import.meta.url), "utf8"),
  readFile(new URL("../components/scene-detail.tsx", import.meta.url), "utf8"),
  readFile(new URL("../lib/projects/types.ts", import.meta.url), "utf8"),
]);

test("verified package metadata crosses the Server-to-Client seam explicitly", () => {
  /*
   * INVERTED 2026-08-18. This asserted the SINGULAR read, and its comment
   * defended it: "This briefly read a SET of packages, when 2.3 was still a
   * selectable lane; with one lane the set collapses back to a single read."
   * That stopped being true when the lane became routable again — three packages
   * are selectable now (ltx25-i2v, ltx25-i2v-two-stage, ltx25-ingredients) — and
   * the stale assertion held the collapse in place.
   *
   * The cost was not cosmetic. An ingredients-pinned shot rendered ltx25-i2v's
   * displayName, revision hash, graph facts, capability audit AND slot list, so
   * the panel described one Recipe's identity over another Recipe's render — and
   * offered that package's editable dials, which the ingredients lane then
   * dropped. The revision id a producer would quote in a bug report was fiction.
   */
  assert.match(page, /readLtxShotWorkflowPackages\(\)/);
  assert.match(page, /ltxWorkflowPackages=\{ltxWorkflowPackages\}/);
  assert.match(workspace, /ltxWorkflowPackages: LtxShotWorkflowPackages/);
  assert.match(workspaceMount, /<ArtistWorkspace[\s\S]*?\{\.\.\.props\}/,
    "the page's ProjectWorkspace mount must forward its server props to the active owner");
  const source = ts.createSourceFile("artist-workspace.tsx", workspace, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const calls = [];
  function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === "ShotCard") calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(calls.length > 0, "the active workspace must actually mount the motion ShotCard");
  for (const call of calls) {
    const binding = call.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === "ltxWorkflowPackages");
    assert.ok(binding?.initializer && ts.isJsxExpression(binding.initializer));
    assert.equal(binding.initializer.expression?.getText(source), "ltxWorkflowPackages", "every mounted ShotCard receives the verified server metadata");
  }
  assert.match(shotCard, /ltxWorkflowPackages: LtxShotWorkflowPackages/);
  // The shot selects ITS OWN package by the id already resolved for the render,
  // so the panel and the lane can never disagree about which Recipe is bound.
  assert.match(shotCard, /projectLtxShotConfiguration\(ltxWorkflowPackages\[ltxPackageId\]/);
});

test("every input the shot panel READS is one the shot card SUPPLIES", () => {
  /*
   * THE BRIDGE'S LANDING FRAME WAS READ BY THE PANEL AND SUPPLIED BY NOBODY.
   *
   * `LtxShotBindingInput.endImage` was declared, validated by tsc, given its
   * own `case "endImage"` in `ltx25BindingFor` and a message naming the two
   * ways to have no successor — and no caller ever passed it. So every bridge
   * shot's panel read "no following shot to land on", including the ones with
   * a keyframed successor sitting in the same scene. The RENDER was never
   * affected: `render-job-server` resolves `journeySuccessor` itself. Only the
   * producer was told the wrong thing, which is why nothing caught it.
   *
   * That is the fifth defect of this exact shape in this tree, so this test
   * inverts the question. Rather than asserting one prop is present, it reads
   * the panel projection for EVERY optional field its binding cases consume,
   * and asserts the shot card's call site supplies each. A sixth one cannot be
   * added silently.
   */
  const shotSource = ts.createSourceFile("shot-card.tsx", shotCard, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let bindingArgument = null;
  (function visit(node) {
    if (ts.isCallExpression(node)
      && node.expression.getText(shotSource) === "projectLtxShotConfiguration"
      && node.arguments[1]
      && ts.isObjectLiteralExpression(node.arguments[1])) bindingArgument = node.arguments[1];
    ts.forEachChild(node, visit);
  })(shotSource);
  assert.ok(bindingArgument, "the shot card must build the panel's binding input as an object literal");

  const supplied = new Map(
    bindingArgument.properties
      .filter((property) => ts.isPropertyAssignment(property))
      .map((property) => [property.name.getText(shotSource), property.initializer.getText(shotSource)]),
  );

  /*
   * The fields the panel's own binding cases read off the input, each with the
   * resolver its value must come from. `journeySuccessor` and `msrCastReferences`
   * are named rather than merely "something truthy" because the field docs say
   * the projection is deliberately NOT handed the project, so it cannot
   * disagree with the worker about which shot comes next — a hand-rolled
   * equivalent would pass a presence check and still drift.
   */
  for (const [field, mustMention] of [
    ["endImage", "journeySuccessor"],
    ["msrReferences", "msrCastReferences"],
    ["keyframe", "shot.keyframe"],
    ["ingredientsReferenceSheet", "ingredientsReferenceSheet"],
  ]) {
    assert.ok(supplied.has(field), `the panel reads ${field} and the shot card does not supply it`);
    assert.match(supplied.get(field), new RegExp(mustMention.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${field} must be resolved with ${mustMention}, the same way the render resolves it`);
  }
});

test("a failed admission reclaims every input it froze", async () => {
  /*
   * Read from the source, because the only behavioural witness is a file that
   * is NOT there. The bridge's closing frame was promoted into ComfyUI's input
   * directory at admission and never reclaimed when no Run was created, so a
   * failed bridge admission stranded a full-size PNG with nothing to collect
   * it. The keyframe and the MSR subjects were always reclaimed; the end frame
   * and the song are the two that were added later, and the song is up to
   * 100 MB a time.
   */
  const server = await readFile(new URL("../lib/projects/render-job-server.ts", import.meta.url), "utf8");
  const cleanup = server.slice(server.indexOf("if (frozenReferenceSnapshot) {"));
  for (const reclaimed of [
    "removeInputFile(frozenReferenceSnapshot.frozenKeyframe)",
    "removeInputFile(subject.frozen)",
    "removeInputFile(frozenEndKeyframe)",
    "removeInputFile(frozenAudioSlice.frozenSong)",
  ]) {
    assert.ok(cleanup.includes(reclaimed), `a failed admission must reclaim it: ${reclaimed}`);
  }
});

test("the shot panel cannot admit WAN, and a stored WAN pin still refuses", () => {
  /*
   * REWRITTEN 2026-08-19. This asserted the "Animate with" select's four options
   * and the labels inside them — `<option value="cinematic">`, the
   * `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED && (` fence around automatic/motion/
   * lipsync, and the "Stored WAN motion selection" text.
   *
   * The select is gone. Three of its four options sat behind a hardcoded
   * `false`, so it offered exactly one choice, and choosing it wrote
   * `motionEngine: "ltx"` — the value an unpinned shot already resolves to. WAN
   * is not a dependency of LTX 2.5; it was a second lane the cockpit carried
   * while 2.3 could not do long takes.
   *
   * Two properties outlive it and are asserted here:
   *
   *  1. `motionEngine: shot.motionEngine ?? null` — a historical Automatic stays
   *     null in the draft rather than being rewritten to a value the producer
   *     never chose.
   *  2. A shot carrying a stored WAN or S2V pin still REFUSES, because
   *     `legacyMotionPaused` gates the render button. Removing a control must
   *     not quietly enable the lane it used to fence.
   */
  assert.match(shotCard, /motionEngine: shot\.motionEngine \?\? null/);
  assert.match(shotCard, /disabled=\{[^}]*legacyMotionPaused/);
  assert.match(
    shotCard,
    /resolveMotionEngine\(draft\.motionEngine, draft\.durationSeconds\) === "ltx"/,
  );
  const code = shotCard.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  assert.doesNotMatch(code, /<option value="motion">/);
  assert.doesNotMatch(code, /<option value="lipsync">/);
  assert.doesNotMatch(code, /<option value="automatic">/);
});

test("LTX exposes only declared slots and fixed facts; managed controls stay outside its branch", () => {
  assert.match(ltxPanel, /configuration\.slots\.map/);
  assert.match(ltxPanel, /Workflow-owned fixed facts/);
  // \s+ because JSX wraps prose across source lines; the wrapping is not a contract.
  assert.match(ltxPanel, /These are visible facts,\s+not editable Shot\s+controls/);
  // The facts themselves come from the package, not from a hardcoded 2.3 contract.
  assert.match(ltxPanel, /configuration\.graphFacts/);
  assert.doesNotMatch(ltxPanel, /LTX_REFERENCE_GRAPH_CONTRACT/);

  /*
   * This used to slice the LTX branch at the literal "Managed engine
   * configuration", the heading of the PUBLIC_ALPHA_LEGACY_MOTION_ENABLED
   * branch. That branch was deleted on 2026-08-21: the flag is a hardcoded
   * false, so its 137 lines of WAN and lip-sync controls could not be reached
   * and the shot they configured could not render.
   *
   * The slice now ends at the arm that replaced it, the notice a shot pinned to
   * the deleted engine actually sees. Anchored on the JSX boundary rather than
   * on prose, because copy is edited and a scanner that reads prose as contract
   * is how five guards on this project have flagged their own comments.
   */
  const ltxBranchStart = shotCard.indexOf("<LtxShotConfigurationPanel");
  const pausedBranchStart = shotCard.indexOf("This shot is pinned to a deleted engine", ltxBranchStart);
  assert.ok(ltxBranchStart >= 0, "the LTX panel must be mounted");
  assert.ok(pausedBranchStart > ltxBranchStart, "the paused-engine notice must follow the LTX branch");
  const ltxBranch = shotCard.slice(ltxBranchStart, pausedBranchStart);

  /*
   * And the deleted branch must not come back. Asserting the identifiers rather
   * than the heading: a control that reads a WAN dial is the thing that matters,
   * not what the section was called.
   */
  const shotCardCode = shotCard.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  for (const forbidden of ["s2vSampling", "ti2vSteps", "motionSecPerSegment", "Managed engine configuration"]) {
    assert.doesNotMatch(shotCardCode, new RegExp(forbidden));
  }
  /*
   * `"<QualityPicker"` was the first entry here. The five-rung QUALITY ladder was
   * deleted on 2026-08-18, so the component does not exist to leak into this
   * branch — asserting its absence inside one branch is now weaker than the fact,
   * which is checked once for the whole file below.
   */
  assert.doesNotMatch(shotCard, /QualityPicker/);
  for (const forbiddenControl of [
    'label="Camera move"',
    'label="Prompt enhance"',
    'label="Negative prompt"',
    'label="LTX prose"',
  ]) {
    assert.doesNotMatch(ltxBranch, new RegExp(forbiddenControl));
  }

  /*
   * This asserted the managed Quality field was FENCED behind
   * PUBLIC_ALPHA_LEGACY_MOTION_ENABLED so it could not appear on an LTX Shot.
   * The field is gone entirely — the QUALITY ladder was deleted on 2026-08-18,
   * because every rung's payload (ti2v, s2v, ti2vSteps, s2vSampling, the
   * per-segment second counts) configured WAN, and its own picker rendered a
   * paragraph telling the producer the tiers changed nothing on LTX. A control
   * that cannot appear beats a control fenced from appearing, and the absence is
   * asserted for the whole file above.
   */
  assert.match(
    shotCard,
    // The structural contract: on the LTX branch the producer sees the package's
    // recipe. The `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED ? <QualityPicker` arm that
    // followed it is gone with the QUALITY ladder, so the ternary now falls
    // straight to the paused-motion notice. The recipe TEXT is now
    // package-derived (2.3 prints its fixed 5.04s take; 2.5 prints the submitted
    // geometry and duration), so this no longer pins the 2.3 wording.
    /\{usesLtxReference \? \([\s\S]*?recipe[\s\S]*?\) : \(/,
  );
  /*
   * This asserted the armed clip render passed `usesLtxReference ? undefined :
   * armTier` — i.e. that an LTX Run never carried a managed quality tier. The
   * tier argument is gone with the QUALITY ladder, so no call site can pass one
   * on any lane. Asserted as the absence, which is the stronger claim.
   */
  assert.doesNotMatch(shotCard, /armTier/);
  assert.match(
    shotCard,
    /disabled=\{[\s\S]*?enhancing[\s\S]*?legacyMotionPaused[\s\S]*?usesLtxReference && !ltxCanQueue[\s\S]*?\}/,
  );
});

test("no project-level surface can invent an LTX override behind the Shot panel", () => {
  /*
   * This read components/director-panel.tsx and pinned its dirty-tracking: it
   * patched only the fields the producer had actually touched, so it could not
   * silently write an `ltxAudioDefault` a Shot never asked for.
   *
   * That panel was deleted on 2026-08-18. Fourteen project fields sat in it and
   * only two reached a live render; the Shot panel owns every dial that does.
   * The property survives as the stronger one: the Shot panel is now the only
   * place an LTX dial is written, so there is no second writer to keep honest.
   */
  assert.doesNotMatch(workspace, /ltxAudioDefault|DirectorPanel/);
  assert.match(shotCard, /ltxKeyframeStrength/);
});

test("the scene inspector cannot write legacy LTX audio controls and shows the raw slot", () => {
  assert.doesNotMatch(sceneDetail, /ltxAudio|setAudioMode|ltxVideoOnly/);
  assert.doesNotMatch(sceneDetail, /patchShot/);
  assert.match(sceneDetail, /exactLtxPrompt = shot\.motionPrompt\?\.trim\(\) \? shot\.motionPrompt : shot\.prompt/);
  assert.match(sceneDetail, /visiblePrompt = isLtxMotion \? exactLtxPrompt : composed/);
  assert.match(sceneDetail, /exact LTX declared slot/);
  assert.match(sceneDetail, /lintPrompt\(exactLtxPrompt, "ltx-motion"\)/);
});

test("the keyframe prompt is editable, not a read-only paragraph", () => {
  // Every Scene-Builder-adopted shot rendered its opening frame from text no
  // surface could change: this was a read-only <p> inside a <details>, and the
  // only Textarea for the same field sat behind PUBLIC_ALPHA_LEGACY_MOTION_ENABLED,
  // which is false. Showing a value the producer cannot correct is worse than
  // not showing it at all.
  assert.match(ltxPanel, /onKeyframePromptChange/);
  assert.match(
    ltxPanel,
    /value=\{keyframePrompt\}[\s\S]{0,200}onChange=\{\(event\) => onKeyframePromptChange/,
    "the keyframe prompt must be bound to a real editor",
  );
  assert.doesNotMatch(
    ltxPanel,
    /<p[^>]*>\s*\{keyframePrompt\}/,
    "the keyframe prompt must not be rendered as a read-only paragraph",
  );
  // It patches `prompt`, never `motionPrompt` — on a separated shot `prompt` IS
  // the keyframe text while the clip lane submits `motionPrompt`. Editing one
  // must never rewrite the other.
  assert.match(shotCard, /onKeyframePromptChange=\{\(value\) => update\("prompt", value\)\}/);
});

test("guided authorship targets the field the lane submits, on every shot", async () => {
  const snapshot = await readFile(
    new URL("../lib/projects/ltx-reference-snapshot.ts", import.meta.url),
    "utf8",
  );
  const store = await readFile(new URL("../lib/projects/store.ts", import.meta.url), "utf8");
  const server = await readFile(
    new URL("../lib/projects/prompt-candidate-server.ts", import.meta.url),
    "utf8",
  );

  // Issuance and staleness must read the SUBMITTED field. Guiding a producer on
  // `prompt` while the lane renders `motionPrompt` advises on text the graph
  // never sees.
  assert.match(server, /sourcePrompt: resolvedLtxMotionPrompt\(shot\)/);
  assert.match(store, /resolvedLtxMotionPrompt\(shot\) !== candidate\.sourcePrompt/);

  /*
   * Acceptance writes back to that same field, and it must decide by LANE.
   *
   * This asserted the fork was `if (shot.motionPrompt?.trim())` — emptiness — and
   * that was exactly wrong for the Shot most at risk. A sheet-pinned Shot whose
   * second box has never been typed in has `motionPrompt` null, so an accepted
   * MOTION candidate landed in `prompt`, replacing the KEYFRAME description. The
   * measured cost of that condition is identity_anchor 0.218, below the 0.343
   * stranger floor.
   *
   * The fork is now `ltxShotUsesSeparatedPrompts`, the same predicate the Shot
   * panel uses to decide whether to show two boxes — so the field written is
   * always the field the producer was typing into.
   */
  assert.match(store, /const separated = ltxShotUsesSeparatedPrompts\(\{/);
  /*
   * Tightened 2026-08-19: the separated arm now writes BOTH boxes.
   *
   * It used to put `candidate.exactPrompt` — all seven guided fields joined —
   * into `motionPrompt` alone, so a producer's framing and atmosphere described
   * the START FRAME and were submitted as CLIP text while the keyframe box
   * stayed empty. The compiler returns the same text split by which stage it
   * describes, and each half now lands where it is read.
   *
   * The property this test guards is unchanged and is stronger for it: guided
   * authorship targets the field the lane submits.
   */
  assert.match(store, /if \(separated\) \{\s*shot\.motionPrompt = candidate\.motionPrompt;/);
  assert.match(store, /if \(candidate\.keyframePrompt\.trim\(\)\) shot\.prompt = candidate\.keyframePrompt;/);
  assert.doesNotMatch(
    store.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""),
    /if \(shot\.motionPrompt\?\.trim\(\)\) \{\s*shot\.motionPrompt = candidate\.exactPrompt;/,
    "acceptance must fork on the lane, never on whether the field happens to be empty",
  );

  // Authorship is no longer voided by the presence of a motion prompt. That
  // branch is why the guided panel — and so the camera grammar — was unreachable
  // on storyboard-derived shots.
  assert.doesNotMatch(
    snapshot,
    /shot\.motionPrompt\?\.trim\(\)\s*\?\s*null\s*:\s*shot\.promptAuthorship/,
  );
  assert.match(snapshot, /const currentAuthorship = shot\.promptAuthorship \?\? null;/);

  // And the panel renders for every shot, not just unseparated ones.
  assert.doesNotMatch(ltxPanel, /separatedPromptStages \? \([\s\S]{0,400}<LtxGuidedPromptPanel/);
});

test("the camera and framing vocabularies are offered as presets, not recalled from memory", async () => {
  const guided = await readFile(
    new URL("../components/ltx-guided-prompt.tsx", import.meta.url),
    "utf8",
  );
  // Seven camera moves, matching the arrow grammar in the owner's storyboards.
  // "Track" joined them 2026-09-17: the board had the move and carried a measured
  // refutation for it, but no chip offered it, so half that evidence could never
  // fire. See tests/camera-move-pairing-block.test.mjs.
  for (const label of ["Static", "Pull back", "Push in", "Orbit", "Track", "Drift", "Handheld"]) {
    assert.match(guided, new RegExp(`label: "${label}"`), `missing camera preset: ${label}`);
  }
  // Five framings. Identity survives at close-up/portrait/medium and is
  // approximate at full-body/wide, so this is a creative decision, not a default.
  for (const label of ["Close-up", "Portrait", "Medium", "Full body", "Wide"]) {
    assert.match(guided, new RegExp(`label: "${label}"`), `missing framing preset: ${label}`);
  }
  // They write plain text into the EXISTING signed fields — no new contract.
  assert.match(guided, /setGuideField\("camera", \{ mode: "text", text \}\)/);
  assert.match(guided, /setGuideField\("initialFraming", \{ mode: "text", text \}\)/);

  // Prompt-leak guard: florid camera language is what gets typeset into a frame.
  // Every preset phrase must avoid the words most likely to render as a caption.
  /*
   * Two of the camera presets READ the board's move vocabulary instead of
   * carrying a literal (2026-09-02), so the preset and the board cannot drift
   * apart in wording. The leak check therefore runs over the literals here AND
   * over every phrase the vocabulary can hand the preset.
   */
  /*
   * The keyed sentences moved into `camera-move-evidence.ts` on 2026-09-17, so
   * the COMPILER can recognise the same strings and refuse a pairing this rig
   * measured as broken. The anti-drift property is unchanged and now covers
   * three surfaces instead of two: panel, board and compiler quote one string.
   */
  const evidenceSource = await readFile(
    new URL("../lib/projects/camera-move-evidence.ts", import.meta.url),
    "utf8",
  );
  for (const move of ["pull-back", "push-in", "lateral-tracking"]) {
    assert.match(
      evidenceSource,
      new RegExp(`storyboardCameraMove\\("${move}"\\)\\.clipPhrase`),
      `the ${move} chip sentence reads the board's phrase`,
    );
    assert.match(guided, new RegExp(`CAMERA_MOVE_CHIP_SENTENCES\\[?["\\.]${move}`),
      `the ${move} preset reads the shared sentence rather than a retyped copy`);
  }
  assert.doesNotMatch(guided, /text: "(Close-up on|Head-and-shoulders|Medium shot|Full-body shot|Wide shot)/,
    "no second copy of a framing sentence the compiler matches on");

  const { STORYBOARD_CAMERA_MOVES } = await import("../lib/projects/storyboard-board-types.ts");
  const { CAMERA_MOVE_CHIP_SENTENCES, FRAMING_TIER_CHIP_SENTENCES } =
    await import("../lib/projects/camera-move-evidence.ts");
  /* The leak sweep must still see every phrase a chip can hand the producer,
   * wherever it now lives — otherwise moving a sentence quietly shrinks it. */
  const phrases = [
    ...[...guided.matchAll(/text: "([^"]+)"/g)].map((m) => m[1]),
    ...Object.values(CAMERA_MOVE_CHIP_SENTENCES),
    ...Object.values(FRAMING_TIER_CHIP_SENTENCES),
    ...STORYBOARD_CAMERA_MOVES.map((move) => move.clipPhrase).filter((phrase) => typeof phrase === "string"),
  ];
  assert.ok(phrases.length >= 9 + 12, "expected all camera and framing phrases");
  for (const phrase of phrases) {
    assert.doesNotMatch(
      phrase,
      /\b(shot of|title|caption|text|subtitle|frame border|cinematic masterpiece)\b/i,
      `preset phrase risks an on-screen caption: ${phrase}`,
    );
  }
});

test("a cast Shot leads with the lane that can actually render the character", () => {
  /*
   * WHAT WENT WRONG, observed live 2026-08-19. A producer cast a hash-bound actor
   * onto a Shot, pressed the primary keyframe button, and got a photograph of
   * somebody else — a stranger walking on a beach.
   *
   * It was not a bug in the sampler or the binding. `templates/z-image-turbo.json`
   * declares ZERO LoadImage nodes: the plain keyframe Recipe reads prompt text and
   * nothing else, so it cannot see a reference image and was never going to render
   * that actor. The UI offered it first, called it "Generate plain keyframe", and
   * the producer reasonably read that as "make my keyframe".
   *
   * The conditioned Qwen lane DOES condition on the character's hash-bound image.
   * It had been unreachable until f861260 removed a gate whose key no surface
   * could turn, so for a long time the blind lane was the only one on offer.
   *
   * So on a cast Shot: z-image is never the primary still (it is a composition
   * plate). When the panel has a drawing, from-sketch leads (Image 1 the
   * sketch, Image 2 the character). When there is no drawing, the one-input
   * character workbench leads. Ranked by shotStillActions so Generate-all and
   * this card cannot disagree (2026-09-06: they did, and the stills were a
   * stranger).
   */
  const source = shotCard.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");

  // The plain lane must never call itself something a producer reads as
  // "make my character" while a character is cast.
  assert.match(source, /castCarriesIdentity/);
  assert.match(source, /Composition plate \(no character\)/);
  assert.match(source, /will NOT render the cast character/);
  assert.match(source, /shotStillActions/);
  assert.match(source, /Make still from this sketch/);

  const fromSketch = source.indexOf("Make still from this sketch");
  const conditioned = source.indexOf("Generate keyframe with this character");
  const plate = source.indexOf("Composition plate (no character)");
  assert.ok(fromSketch > 0 && conditioned > fromSketch, "the drawing is offered before the character workbench");
  assert.ok(plate > conditioned, "the composition plate stays last");
});

test("the blocked-Run reason has exactly one source, not one per surface", () => {
  /*
   * On 2026-08-21 the sentence "Complete every declared LTX slot before starting
   * the Run." existed in THREE copies inside shot-card.tsx: the click handler,
   * the Start-render button's title, and the red banner beside it.
   *
   * It names neither the slot nor the reason, while the blocking slot's own
   * `note` explains itself two panels down. Fixing the handler alone left the
   * other two, and the producer kept seeing the old sentence from the banner -
   * a fix that looked applied and was not, which is worse than no fix.
   *
   * Asserting the SHAPE that prevents it: one derived `ltxBlockedReason`, and no
   * second literal in the executable source. Comments may still quote the old
   * string, because recording why it went is the point - so comments are
   * stripped before matching, per this project's rule that source scanners read
   * prose as code.
   */
  const code = shotCard.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const literals = code.match(/"Complete every declared LTX slot before starting the Run\."/g) ?? [];
  assert.equal(
    literals.length,
    1,
    `the fallback sentence must have ONE source; found ${literals.length}`,
  );
  assert.match(code, /const ltxBlockedReason = useMemo\(/);
  // Every surface that reports a blocked Run reads that one value.
  assert.ok(
    (code.match(/ltxBlockedReason/g) ?? []).length >= 4,
    "the derived reason must feed the handler, the button title and the banner",
  );
});
