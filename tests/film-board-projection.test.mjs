import test from 'node:test';
import assert from 'node:assert/strict';
import { filmBoardProjectionErrors, filmPanelMetadataForShot } from '../lib/projects/planning/film-board-projection.ts';
import { createFilmShotProposal, composeRecordedFilmShotProposal } from '../lib/projects/planning/film-shot-proposal.ts';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { planningSha } from '../lib/projects/planning/staleness.ts';
import { filmBoardApprovalFixture } from './film-board-approval-fixture.mjs';
import { filmPlanFixture, sceneProposal, shotProposal } from './film-plan-fixture.mjs';
const good = r => { assert.equal(r.ok, true, r.error); return r.value; };
function fixture() {
  const project = filmBoardApprovalFixture(), material = filmPlanFixture(), scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  const panels = [];
  const records = material.notes.scenes.map((scene, at) => { const plan = good(compileFilmShotPlan(shotProposal(material, at), scenePlan, material));
    const content = good(createFilmShotProposal(plan,scenePlan,material,{runSeed:7,names:[],wardrobeReferenceSha256ByCharacter:{}})), id=`shots-artifact-${at}`;
    const composed=composeRecordedFilmShotProposal(content,scenePlan,material,id);assert.equal(composed.ok,true);
    for(const shot of composed.shots){const order=panels.length;panels.push({...project.storyboardBoard.panels[0],...shot.panel,id:`projected-${order}`,order});}
    return { material, scenePlan, artifact: { id, projectId:project.id, kind:'film.shots', key:scene.id, status:'accepted', content, contentSha:planningSha(content) } }; });
  project.storyboardBoard.panels=panels;
  return { project: structuredClone(project), records: structuredClone(records) };
}
test('the exact accepted source, frames and unvoiced dialogue project without fabricating audio', () => {
  const {project,records} = fixture(); assert.deepEqual(filmBoardProjectionErrors(project, records), []);
  const {artifact} = records[0], shot = artifact.content.plan.shots[0], metadata = filmPanelMetadataForShot(artifact.content.plan, shot, artifact.id);
  const {draftInstructions,...projectedMetadata}=project.storyboardBoard.panels[0].film; assert.ok(draftInstructions); assert.deepEqual(metadata, projectedMetadata); assert.equal(metadata.dialogue[0].status, 'unvoiced'); assert.equal(Object.hasOwn(metadata, 'voiceLine'), false);
  assert.throws(() => filmPanelMetadataForShot(artifact.content.plan, structuredClone(shot), artifact.id), 'a detached shot is not silently asserted to belong to a plan');
});
test('structurally valid but relabeled dialogue and speaker metadata cannot become an accepted projection', () => {
  for (const change of [p => { p.film.dialogue[0].line.text = p.film.dialogue[0].line.text.toUpperCase(); },
    p => { p.film.dialogue[0].speakerBinding = {origin:'artist',characterId:'person-1'}; },
    p => { p.film.dialogue[0].line.speakerText = p.film.dialogue[0].line.speakerText.toLowerCase(); }]) {
    const {project,records} = fixture(); change(project.storyboardBoard.panels[0]);
    const errors = filmBoardProjectionErrors(project, records);
    assert.ok(errors.some(e => e.reason.includes('exact accepted shot artifact')), JSON.stringify(errors));
  }
});
test('missing final shots/scenes and changed ordered cast cannot shorten or recast a Film silently', () => {
  for (const change of [f => { f.project.storyboardBoard.panels.pop(); }, f => { f.records.pop(); },
    f => { f.project.storyboardBoard.panels[0].plan.presence = {kind:'none'}; },
    f => { f.project.storyboardBoard.panels[0].plan.placeId = 'other-room'; }]) {
    const f = fixture(); change(f); assert.ok(filmBoardProjectionErrors(f.project, f.records).length);
  }
});
test('artifact project, accepted status, kind, content hash and source reader all govern metadata authority', () => {
  for (const change of [r => {r.artifact.projectId='other';}, r => {r.artifact.status='superseded';}, r => {r.artifact.kind='plan.shots';},
    r => {r.artifact.contentSha='d'.repeat(64);}, r => {r.artifact.content.plan.shots[0].dialogue[0].line.text += 'x';r.artifact.contentSha=planningSha(r.artifact.content);},
    r => {r.artifact.content.plan.shots[0].dialogue[0].speakerBinding={origin:'artist',characterId:'not-in-presence'};r.artifact.contentSha=planningSha(r.artifact.content);}]) {
    const f=fixture(); change(f.records[0]); assert.ok(filmBoardProjectionErrors(f.project,f.records).length);
  }
});
