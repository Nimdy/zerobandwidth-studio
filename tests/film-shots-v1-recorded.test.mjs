import test from 'node:test';
import assert from 'node:assert/strict';
import { recompileFilmScenePlan, compileFilmShotPlan, readFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { createFilmShotProposal, readFilmShotProposal, composeRecordedFilmShotProposal } from '../lib/projects/planning/film-shot-proposal.ts';
import { planningJsonValue, planningSha } from '../lib/projects/planning/staleness.ts';
import { filmPlanFixture, legacySceneProposal, shotProposal } from './film-plan-fixture.mjs';

/*
 * A VERSION-1 SHOT LIST READS, COMPOSES AND PROJECTS BYTE FOR BYTE AS BEFORE THE BLOCKING (2026-11-19, P1). These hashes
 * were recorded by running this file against main at fc93540, before version 2 existed: the compiled plan, the whole
 * recorded proposal (plan, preview words, seeds, notes) and every projected panel. A reader change that moves one byte
 * of any of them fails here.
 */
const RECORDED = {
  plan: '23486c697af12ff9d4a86d155da4bc1372041795cf8b5787a4c92eb764c72ef1',
  proposal: 'cb4cd3743bddb0c01f2e6ec3e37292b2a2b37219274da6347dd3db0e8dc5fa50',
  panels: '7acbb97c955608cc432454aa9aae15e7a3fc8f6df37be4ad593985eea56b3623',
};
const ok = (result) => { assert.equal(result.ok, true, result.error ?? JSON.stringify(result.errors)); return result.value; };
const sha = (value) => planningSha(planningJsonValue(value));

test('a recorded version-1 Film shot list reads, composes and projects byte-identically', () => {
  /* The fixture as it was when these were recorded (5.02 s, holds under the later 5.6 s floor), read as a stored timing. */
  const m = filmPlanFixture(25, null, { declared: '5.02' });
  const plan = ok(recompileFilmScenePlan(legacySceneProposal(m), m));
  const shots = ok(compileFilmShotPlan(shotProposal(m), plan, m));
  // Every proposal stored before film-panel@2 (2026-11-19) was composed by film-panel@1, and is read and recomposed by it.
  const proposal = ok(createFilmShotProposal(shots, plan, m, { runSeed: 9, names: ['Zero'], wardrobeReferenceSha256ByCharacter: {} }, 'film-panel@1'));
  const stored = JSON.parse(JSON.stringify(proposal));
  assert.deepEqual(ok(readFilmShotPlan(stored.plan, plan, m)), shots);
  assert.deepEqual(ok(readFilmShotProposal(stored, plan, m)), proposal);
  const composed = composeRecordedFilmShotProposal(stored, plan, m, 'film-shots-artifact-1');
  assert.equal(composed.ok, true, JSON.stringify(composed.errors));
  const panels = composed.shots.map((row) => row.panel);
  assert.deepEqual({ plan: sha(shots), proposal: sha(proposal), panels: sha(panels) }, RECORDED);
  assert.equal(shots.version, 1);
  assert.equal(Object.hasOwn(shots, 'blocking') || Object.hasOwn(shots, 'blockingSha256') || shots.shots.some((shot) => Object.hasOwn(shot, 'continuity')), false);
});
