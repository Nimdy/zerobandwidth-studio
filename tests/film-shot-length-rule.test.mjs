/**
 * THE FILM'S SHOT LENGTHS (owner, 2026-12-06): "NO SHOTS should ever be below 5.6 seconds"; "they all should be"; "there is
 * always about .6 seconds before motion ... this is why we add .6 seconds to any shot", chosen as whole seconds on screen.
 * A shot plays 5 to 19 whole seconds and its clip is made 0.6 s longer; only the last shot of a story unit takes the odd
 * frames its length leaves. A timing the Director drafted before the rule still reads, but it is never accepted: the card
 * asks the Director to time the shots again, and the accept route refuses it with nothing written.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fixture, projectAll, artifacts, pure } from "./film-projection-writer-fixture.mjs";

const { registerFilmPlanStages } = await import("@/lib/projects/planning/stages/film-plan");
const off = registerFilmPlanStages(); after(off);
const { acceptPlanningStageArtifact } = await import("@/lib/projects/planning/planning-route-server");
const { filmScenePlanOffRuleShots, filmOffRuleSentence, filmOffRuleNote, filmPlanShotBounds } = await import("@/lib/director/film-plan-preview");
const { FILM_CLIP_LEAD_SECONDS, FILM_MIN_TAKE_SECONDS } = await import("@/lib/projects/storyboard-board-types");

const good = (r) => { assert.equal(r.ok, true, r.error); return r.value; };
/** The fixture's timing with its two units' shots as `first` and `second`, read as a stored timing (no Director check). */
function timing(material, first, second) {
  const ids = material.notes.scenes.map((scene) => scene.id), sum = (frames) => frames.reduce((a, b) => a + b, 0);
  return good(pure.recompileFilmScenePlan({ version: 1, scenes: [
    { sceneId: ids[0], intention: "Keep the source scene.", timing: { origin: "declared" }, slots: first.map((durationFrames) => ({ durationFrames, placeId: "hall", intention: "He waits." })) },
    { sceneId: ids[1], intention: "Keep the source scene.", timing: { origin: "proposed", durationFrames: sum(second), reason: "The walk." }, slots: second.map((durationFrames) => ({ durationFrames, placeId: "hall", intention: "She walks on." })) },
  ] }, material));
}

test("a shot plays 5 to 19 whole seconds, its clip 0.6 s longer: the rule reads each shot, numbered as the film plays", () => {
  assert.deepEqual([FILM_CLIP_LEAD_SECONDS, FILM_MIN_TAKE_SECONDS], [0.6, 5.6]);
  assert.deepEqual(filmPlanShotBounds(24), { minFrames: 120, maxFrames: 456 });
  assert.deepEqual(filmPlanShotBounds(25), { minFrames: 125, maxFrames: 475 });
  const plan = { clock: { fps: 25 }, scenes: [{ slots: [{ durationFrames: 150 }, { durationFrames: 151 }] }, { slots: [{ durationFrames: 100 }, { durationFrames: 151 }, { durationFrames: 202 }] }] };
  assert.deepEqual(filmScenePlanOffRuleShots(plan), [{ number: 3, seconds: 4, why: "short" }, { number: 4, seconds: 6.04, why: "odd" }],
    "a unit's last shot takes its odd frames; one in the middle does not");
  assert.deepEqual(filmScenePlanOffRuleShots({ clock: { fps: 25 }, scenes: [{ slots: [{ durationFrames: 80 }] }, { slots: [{ durationFrames: 125 }, { durationFrames: 480 }] }] }),
    [{ number: 3, seconds: 19.2, why: "long" }], "a unit of one shot is that one shot, however short the story makes it");
  assert.deepEqual(filmScenePlanOffRuleShots(null), []);
  const said = filmOffRuleSentence(filmScenePlanOffRuleShots(plan));
  assert.equal(said, "Shot 3 (4 s) plays under 5 s; shot 4 (6.04 s) is not whole seconds. Every Film shot plays 5 to 19 whole seconds, and its clip is made 0.6 s longer for the still moment before anything moves: a 5.6 s take at the shortest.");
  assert.match(filmOffRuleNote(filmScenePlanOffRuleShots(plan)), /Time the shots again: every shot 5 to 19 s, each as long as its action needs, every shot but a source scene's last in whole seconds/);
});

test("a timing drafted before the rule is refused at accept in the artist's words, nothing is written, and one inside it accepts", async () => {
  const f = await fixture(); await projectAll(f);
  const stands = artifacts.currentAcceptedPlanningArtifact(f.project.id, "film.scenes", "");
  const draft = (content) => artifacts.createPlanningDraft({ projectId: f.project.id, kind: "film.scenes", key: "", schemaVersion: 1, passVersion: "film-scenes@5", origin: "brain", inputs: stands.inputs, content });
  const old = draft(timing(f.material, [83, 218], [151, 302]));
  await assert.rejects(acceptPlanningStageArtifact(f.project.id, "film-scenes", { artifactId: old.id }),
    (error) => error.status === 409 && /^Shot 1 \(3\.32 s\) plays under 5 s; shot 3 \(6\.04 s\) is not whole seconds\. .* Ask the Director to time the shots again\. Nothing was accepted\.$/.test(error.message));
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, "film.scenes", "").id, stands.id, "the accepted timing stands");
  assert.equal(artifacts.getPlanningArtifact(old.id).status, "draft");
  const inside = draft(timing(f.material, [150, 151], [175, 278]));
  const accepted = await acceptPlanningStageArtifact(f.project.id, "film-scenes", { artifactId: inside.id });
  assert.equal(accepted.body.artifact.id, inside.id);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, "film.scenes", "").id, inside.id);
  /* Accepting the accepted version again (the projection's retry) is never refused for an old rule. */
  await acceptPlanningStageArtifact(f.project.id, "film-scenes", { artifactId: inside.id });
});
