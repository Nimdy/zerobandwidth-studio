import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as recoveryAuthority from "@/lib/recovery/authority";
import {
  RenderBatchError,
  resumeRenderBatch,
  startRenderBatch,
} from "@/lib/projects/render-batch-server";
import { validateShotPatch } from "@/lib/projects/validate";

/**
 * THE FENCE, AFTER THE OWNER LIFTED IT (2026-09-17).
 *
 * These two tests used to assert `PUBLIC_ALPHA_RENDER_BATCH_ENABLED === false`.
 * That pinned a PRODUCT DECISION, and the author of the pause had already
 * written that it was "a product decision, not a technical blocker" belonging to
 * the owner. The owner enabled it after the condition the flag itself named --
 * every keyframe and clip child a sovereign Workflow Package with a complete
 * Generation Receipt -- was audited and found met.
 *
 * So the assertions move off the flag's VALUE and onto the property that is
 * worth keeping either way: the guard is the FIRST thing both entry points do,
 * so a re-pause fails closed before a project is read or a job is created. That
 * is what "fail closed before project lookup or job creation" was really about,
 * and it survives the decision changing in either direction.
 *
 * It changed back on 2026-11-23: the batch is paused again, for different
 * reasons (it drew stills with no accepted still direction and reseeded takes;
 * `lib/recovery/authority.ts`), and the route refuses before reading anything
 * (`tests/review-bypass-routes-retired.test.mjs`).
 */
test("both batch entry points check the fence before reading a project or making a job", () => {
  const source = readFileSync("lib/projects/render-batch-server.ts", "utf8");
  for (const [entry, firstRealWork] of [
    ["startRenderBatch", "getProject("],
    ["resumeRenderBatch", "latestRenderBatch("],
  ]) {
    const at = source.indexOf(`function ${entry}`);
    assert.ok(at > 0, `${entry} must exist`);
    const body = source.slice(at, at + 1200);
    const guard = body.indexOf("PUBLIC_ALPHA_RENDER_BATCH_ENABLED");
    const work = body.indexOf(firstRealWork);
    assert.ok(guard > 0, `${entry} must consult the fence`);
    assert.ok(work > 0, `${entry} must do its real work`);
    assert.ok(guard < work,
      `${entry} must check the fence BEFORE ${firstRealWork} — a re-pause has to refuse before touching anything`);
  }
  /*
   * And the pause must tell the producer why and what to press instead, not
   * refuse blankly. Pinned to the verbs it names, which must be real buttons:
   * a refusal that names a control nobody can find is a dead end.
   */
  const queue = readFileSync("components/project-render-queue.tsx", "utf8");
  assert.match(recoveryAuthority.PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, /^Render batches are paused/);
  for (const verb of ["Generate all stills", "Animate all"]) {
    assert.ok(recoveryAuthority.PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE.includes(verb), `the refusal names ${verb}`);
    assert.match(queue, new RegExp(`\\} ${verb}[{<]`), `${verb} is a button the producer can press`);
  }
});

/*
 * READ THE FLAG, NOT A LITERAL (2026-11-23). The batch was paused again on the
 * security review's decision C (`lib/recovery/authority.ts` says why). Each
 * state has its own observable answer from a project that does not exist, so
 * no worker is ever started here: paused, both entry points refuse with the
 * pause before the lookup; open, they reach it and fail on the project.
 */
test("the fence answers before the project lookup when paused, and lets the lookup happen when open", async () => {
  if (!recoveryAuthority.PUBLIC_ALPHA_RENDER_BATCH_ENABLED) {
    for (const enter of [
      () => startRenderBatch("project-that-does-not-exist", "generate-all"),
      async () => resumeRenderBatch("project-that-does-not-exist"),
    ]) {
      await assert.rejects(
        enter(),
        (error) =>
          error instanceof RenderBatchError
          && error.status === 409
          && error.message === recoveryAuthority.PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE,
        "a paused batch refuses with the pause, before it looks the project up",
      );
    }
    return;
  }
  await assert.rejects(
    startRenderBatch("project-that-does-not-exist", "generate-all"),
    (error) =>
      error instanceof RenderBatchError
      && error.status === 404
      && error.message !== recoveryAuthority.PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE,
    "an enabled batch must get as far as looking the project up",
  );
  /* Resuming a project with no persisted batch reports idle, not a refusal. */
  const resumed = resumeRenderBatch("project-that-does-not-exist");
  assert.equal(resumed.phase, "idle");
  assert.equal(resumed.error, null, "an enabled resume of an absent batch is not an error");
});

test("the mounted artist workspace exposes durable render queues without a legacy batch or keyboard bypass", () => {
  const workspace = readFileSync(new URL("../components/artist-workspace.tsx", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const mount = readFileSync(new URL("../components/project-workspace.tsx", import.meta.url), "utf8");
  assert.match(mount, /<ArtistWorkspace[\s\S]*?\{\.\.\.props\}/);
  assert.doesNotMatch(workspace, /startRenderBatch|resumeRenderBatch|handleBatch/,
    "the removed legacy batch must not have a hidden dispatch owner");
  assert.doesNotMatch(workspace, /key === ["']g["']/,
    "the retired Generate All shortcut must not survive as a bypass");
  assert.match(workspace, /<ProjectRenderQueue[^>]*only="keyframes"/);
  assert.match(workspace, /<ProjectRenderQueue[^>]*only="clips"/);
});

test("ordinary shot UI exposes sovereign LTX without legacy WAN or S2V admission", () => {
  const shotCard = readFileSync(
    new URL("../components/shot-card.tsx", import.meta.url),
    "utf8",
  );

  /*
   * INVERTED 2026-08-19, and the property is stronger for it.
   *
   * This asserted that the "Animate with" select FENCED its WAN options — a
   * `value="cinematic"` LTX option present, the others behind
   * `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED && (`. That select is gone: three of its
   * four options sat behind a hardcoded `false`, so it offered exactly one
   * choice, and picking it wrote the value an unpinned shot already resolves to.
   *
   * So the assertion moves from "WAN is fenced in the UI" to "the UI cannot
   * admit WAN at all". Asserting the ABSENCE of the option is weaker than
   * asserting the presence of a guard, so the live guard is asserted too:
   * `legacyMotionPaused` still gates the render button, which is what stops a
   * shot carrying a stored WAN pin from queuing a graph whose templates ab87ed5
   * deleted.
   */
  assert.match(shotCard, /PUBLIC_ALPHA_LEGACY_MOTION_ENABLED/);
  assert.match(shotCard, /PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE/);
  assert.match(shotCard, /legacyMotionPaused/);
  assert.match(shotCard, /disabled=\{[^}]*legacyMotionPaused/);
  // No selectable WAN or S2V admission remains.
  assert.doesNotMatch(shotCard, /<option value="motion">/);
  assert.doesNotMatch(shotCard, /<option value="lipsync">/);
  assert.doesNotMatch(shotCard, /update\(\s*"motionEngine",[\s\S]{0,80}?"wan"/);
});

test("ordinary shot UI does not advertise paused variations or pose generation authority", () => {
  const shotCard = readFileSync(
    new URL("../components/shot-card.tsx", import.meta.url),
    "utf8",
  );
  assert.match(shotCard, /MULTI_PROMPT_RENDERING_ENABLED/);
  assert.match(
    shotCard,
    /MULTI_PROMPT_RENDERING_ENABLED\s*&&[\s\S]*?setShowVariations\(true\)/,
  );
  assert.match(
    shotCard,
    /MULTI_PROMPT_RENDERING_ENABLED\s*&&\s*showVariations/,
  );
  /*
   * The pose half of this test used to check that the control described itself
   * honestly — "planning only", "not submitted by the current public-alpha
   * keyframe Recipes". That wording was accurate and still misled: it read as
   * harmless metadata, while setting a pose silently refused the Shot on BOTH
   * keyframe lanes. The control and its modal were deleted on 2026-08-18.
   *
   * Careful copy could not have fixed it. A control that makes a Shot
   * unrenderable is not a labelling problem, so the assertion is now that the
   * control is absent rather than that it is well described.
   */
  assert.doesNotMatch(shotCard, /ShotPoseModal|setShowPose/);
  assert.doesNotMatch(shotCard, /next keyframe renders through the pose ControlNet/i);
});

test("a legacy-pinned shot can still be edited: saving clears the pin instead of resending it", () => {
  /*
   * The panel PATCHes motionEngine straight from its draft, and the validator
   * accepts only "ltx" or null. So a Shot carrying a stored "wan" could not save
   * ANY edit -- change its prompt, press Save, get "motionEngine must be 'ltx'
   * or null." -- and there was no way out, because the Animate-with select that
   * could have changed the value was deleted on 2026-08-21.
   *
   * Refusing to RENDER a deleted lane is the point of the fence. Refusing to let
   * the producer edit their way OFF it is just a dead end, and it is the shape
   * of bug that hides forever behind a feature nobody has stored yet: 0 of 10
   * stored Shots carry a WAN pin today, so nothing would have caught it.
   *
   * Behaviour, not a source scan (AGENTS.md 8a): both halves run through the
   * real validator, so this fails if either the panel or the validator moves.
   */
  assert.equal(
    validateShotPatch({ motionEngine: "wan" }),
    "motionEngine must be 'ltx' or null.",
    "the validator must still refuse a WAN pin -- that is the fence",
  );
  for (const cleared of [null, "ltx"])
    assert.equal(
      validateShotPatch({ motionEngine: cleared }),
      null,
      `saving must be able to clear a legacy pin to ${JSON.stringify(cleared)}`,
    );

  // And the panel must actually send a cleared value. This half is a source
  // check because the component needs a DOM to run, so it is deliberately
  // pinned to the expression rather than to prose about it.
  const shotCard = readFileSync("components/shot-card.tsx", "utf8");
  assert.match(
    shotCard,
    /motionEngine: draft\.motionEngine === "ltx" \? "ltx" : null/,
    "the Save PATCH must normalise a legacy pin, not post the draft value back",
  );
});
