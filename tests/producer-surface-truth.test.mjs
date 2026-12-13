/**
 * Three controls on the producer path that described themselves wrongly.
 *
 * Found on 2026-08-23 by auditing the components no closed set covers. All
 * three are the shape that accounted for six of the eleven defects the owner
 * found by hand-driving the app: the control is wired, the route exists, the
 * render succeeds -- and the words next to it describe something else.
 *
 * RULE 8. Comments are stripped before matching, because each fix left the old
 * wording in place as the note explaining why it changed. Absence checks are the
 * exception, not the method: everything expressible as "X must be PRESENT" is
 * written that way.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

async function source(file) {
  return fs.readFile(path.join(process.cwd(), file), "utf8");
}

function stripComments(text) {
  /*
   * ORDER MATTERS HERE, and getting it wrong fails silently.
   *
   * This used to strip JSX comments FIRST, with a pattern anchored on an opening
   * brace, an opening comment marker, a lazy body, a closing comment marker and
   * a closing brace. A preceding JSX comment then matched forward to the NEXT
   * closing-marker-plus-brace, swallowing every line of real code in between. An
   * ordinary block comment sitting between two JSX comments is enough to trigger
   * it.
   *
   * The damage runs in both directions and neither is visible: an assert.match
   * fails against code that IS present, and an assert.doesNotMatch PASSES
   * against code that IS present. Caught 2026-08-23 when a correct fix failed
   * its own test, then again immediately when the comment explaining the fix
   * contained a closing comment marker and terminated itself.
   *
   * Stripping block comments first handles both forms, because a JSX comment
   * contains an ordinary one. The leftover braces do not affect matching.
   */
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

test("a reference tile only promises the evidence-only workbench when it opens one", async () => {
  /*
   * In Advanced mode every tile read "Recipe Candidate", titled "Open the
   * evidence-only … Recipe Candidate workbench". True for body/side/back with a
   * confirmed source. False for headshot and both 3/4 views, which fall through
   * to a z-image render -- and on headshot that render REPLACES the bound
   * identity photograph and returns the character to an unconfirmed state.
   *
   * The pack receives a bare callback and could not tell the two apart, so it
   * guessed from `mode`. It is now told.
   */
  const pack = stripComments(await source("components/cast/reference-pack.tsx"));

  assert.match(
    pack,
    /managedReferenceOpensWorkbench/,
    "the pack must be TOLD whether the callback opens a workbench, not guess from the studio mode",
  );
  assert.match(
    pack,
    /opensWorkbench\s*\?[\s\S]{0,400}?Recipe Candidate/,
    "the Recipe Candidate label must be conditional on actually opening one",
  );
  assert.match(
    pack,
    /REPLACE the bound identity photograph/,
    "a headshot re-render must say what it replaces, in the control's own title",
  );

  const library = stripComments(await source("components/character-library.tsx"));
  assert.match(
    library,
    /derivedViewOpensWorkbench/,
    "the routing decision must be a named predicate the label can share, not inlined in the handler",
  );
});

test("the Full Body tile does not offer a render it cannot get, and the pack has one unlock rule", async () => {
  /*
   * 2026-09-05. With the body selected as the source (registry 14's own path)
   * the Full Body tile read "Regenerate" and fell through to the z-image TEXT
   * lane, which would have overwritten the adopted Qwen body with a
   * text-drawn stranger and no confirm dialog. The admission refuses it now
   * (`fullBodyRenderRefusal`, one rule for server and studio) and the studio
   * says so where the button was, BEFORE spending a click.
   */
  const library = stripComments(await source("components/character-library.tsx"));
  const handler = library.match(/async function generateDerivedView\([\s\S]*?\n  \}\n/)?.[0] ?? "";
  assert.ok(handler.length > 0, "generateDerivedView is present");
  const workbench = handler.indexOf("openManagedReferenceWorkbench(target)");
  const refusal = handler.indexOf("fullBodyRenderRefusal(character)");
  const fallthrough = handler.indexOf("void generateView(target)");
  assert.ok(workbench > 0 && refusal > workbench && fallthrough > refusal, "the body refusal sits AFTER the workbench route and BEFORE the text-lane fallthrough");
  assert.match(handler.slice(refusal, fallthrough), /toast\(refusal, "warn"\);\s*return false;/, "a refused body render returns false, so the pack keeps its dialog open");
  // On the Spark a full-figure turn's own reason comes first: there the route is never the text lane (2026-09-28).
  assert.match(library, /bodyRenderRefusal=\{\s*derivedViewOpensWorkbench\("body"\)\s*\? null\s*: managedReferenceFullFigureBlock\("body"\) \?\? fullBodyRenderRefusal\(character\)/, "the baseline card is told the reason only when the route would be the text lane");
  assert.match(library, /\{bodyRenderRefusal \? null : \(\s*<Button[\s\S]{0,200}?onGenerate\("body"\)/, "the baseline card hides the body button behind the reason");
  assert.match(library, /managedReferenceBlocked=\{\{\s*body: derivedViewOpensWorkbench\("body"\)\s*\? undefined\s*: managedReferenceFullFigureBlock\("body"\) \?\? fullBodyRenderRefusal\(character\)/, "the pack is told the same reason");

  const pack = stripComments(await source("components/cast/reference-pack.tsx"));
  assert.match(pack, /managedReferenceBlocked\?\.\[view\]/, "the pack reads the blocked reason per view");
  assert.match(pack, /\{registeredRecipe && blockedReason && \(/, "and renders it in place of the button");
  assert.equal((pack.match(/baselineReady\s*\|\|\s*view === "headshot"/g) ?? []).length, 1, "ONE unlock expression, shared by the tile and the lightbox");
  assert.match(pack, /const generationUnlockedFor = \(view: CharacterReferenceView\): boolean =>[\s\S]{0,400}?managedReferenceOpensWorkbench\?\.\[view\]/, "a position is offered when its Recipe opens a workbench, whatever the selected source");
});

test("replacing a confirmed identity photograph asks first", async () => {
  /*
   * Un-confirmation on replacement is DELIBERATE and stays: character-source.ts
   * calls it "evidence discipline", because every managed reference is generated
   * from that image. What was missing is that nothing said so before spending
   * the render.
   */
  const library = stripComments(await source("components/character-library.tsx"));
  const guard = library.match(
    /target === "headshot" && character\.sourceArtifact[\s\S]{0,900}?confirmDialog\(\{[\s\S]{0,900}?\}\)/,
  );
  assert.ok(guard, "a headshot render over a bound source must confirm first");
  assert.match(guard[0], /unconfirmed state/, "the dialog must name the consequence, not just ask");
  assert.match(guard[0], /version history/, "and say the current photograph is recoverable");

  // Collapse the JSDoc line prefixes before matching: the sentence wraps, and a
  // regex written as one line silently fails on a comment that is merely
  // reflowed. That is the same trap rule 8 is about, one level down.
  const sourceModule = (await source("lib/projects/character-source.ts"))
    .replace(/\n\s*\*\s?/g, " ");
  assert.match(
    sourceModule,
    /Replacing the headshot returns the character to a truthful confirmation step/,
    "the behaviour the dialog describes must still be the documented one -- if this changes, the dialog is lying",
  );
});

test("storyboard import says it fills the BOARD, because it no longer writes shots", async () => {
  /*
   * This used to assert the caption named both arms of an Append/Replace
   * confirm over the SHOT list, and that the store still did
   * `project.shots = []` -- the destructive arm it warned about.
   *
   * Both are gone. `createShotsFromStoryboard` was the second door into the
   * shot list and enforced none of the board processor's gates; an import now
   * fills the board, and the only thing that creates shots is building an
   * approved board. So the caption's job changed: it has to say where the
   * panels land and what they arrive WITHOUT, since a panel with no shot size
   * draws wide.
   */
  const panel = stripComments(await source("components/storyboard-import.tsx"));

  assert.match(panel, /storyboard board/i, "the caption must say where this lands");
  assert.match(panel, /not\s*\{?"?\s*the timeline|not the\s*timeline/i, "and that it is not the timeline");
  assert.match(panel, /no camera move and no shot size/i, "and what the panels arrive without");
  assert.doesNotMatch(
    panel, /your existing Shots are kept/,
    "the flat promise the old confirm dialog contradicted must not return",
  );
  assert.doesNotMatch(
    panel, /Auto-build/,
    "the control no longer builds anything; it imports panels",
  );

  const store = stripComments(await source("lib/projects/store.ts"));
  assert.doesNotMatch(
    store, /export async function createShotsFromStoryboard/,
    "and the shot-writing door the old caption warned about must stay deleted",
  );
});

test("an establishing render with no typed seed reaches the server's random seed", async () => {
  /*
   * The panel held useState(0) and sent seed: 0 every time. The server resolves
   * `input.intent.seed ?? randomSeed()`, and `0 ?? x` is `0` -- ?? only falls
   * through on null/undefined -- so randomSeed() was unreachable and every
   * establishing image for a location came back identical. "Render establishing
   * again" was a guaranteed no-op that still spent a render and the location's
   * active-run 409 window.
   */
  const { parseLocationEstablishingWorkflowPackageRequest: parse } = await import(
    "@/lib/projects/location-workflow-package-contract"
  );
  const base = { prompt: "a quiet room", width: 1024, height: 1024 };

  assert.equal(
    parse(JSON.stringify(base)).seed,
    null,
    "an omitted seed must reach the server as null, which is what makes randomSeed() reachable",
  );
  assert.equal(
    parse(JSON.stringify({ ...base, seed: 0 })).seed,
    0,
    "and 0 must still be honoured as a real, reproducible seed",
  );

  const panel = stripComments(await source("components/location-library.tsx"));
  assert.match(
    panel,
    /useState<number \| null>\(null\)/,
    "the panel must start with no seed rather than a legitimate one",
  );
  assert.match(
    panel,
    /seed === null \? \{\} : \{ seed \}/,
    "and OMIT the key entirely when unset -- sending seed: null would be a different contract",
  );
  assert.match(
    panel,
    /seed === null\s*\|\|/,
    "an absent seed must pass validation, or the render button never enables",
  );
});
