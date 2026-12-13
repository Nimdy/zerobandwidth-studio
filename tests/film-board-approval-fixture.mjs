import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { filmPlanFixture, sceneProposal, shotProposal } from './film-plan-fixture.mjs';
import { planningSha } from '../lib/projects/planning/staleness.ts';
export function legacyFilmApprovalControl() {
  const panel = (id, order) => ({ id, order, sceneNumber: order + 1, beat: 'A quiet room', sketchPrompt: 'An empty concrete room with a steel door.', seed: 123, camera: 'static', holdSeconds: 2.25,
    subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: '2026-09-30', updatedAt: '2026-09-30' });
  return { id: 'film-approval-fixture', name: 'Fixture', kind: 'visual', castPolicy: 'ensemble', width: 1344, height: 768, fps: 25, song: null, shots: [],
    storyboardBoard: { version: 1, id: 'board-1', title: 'Fixture board', panels: [panel('panel-1', 0), panel('panel-2', 1)], createdAt: '2026-09-30', updatedAt: '2026-09-30' } };
}
export function filmBoardApprovalFixture() {
  const project = legacyFilmApprovalControl(), material = filmPlanFixture(), planned = compileFilmScenePlan(sceneProposal(material), material);
  if (!planned.ok) throw Error(planned.error); const scenePlan = planned.value;
  const panels = [];
  for (let at = 0; at < material.notes.scenes.length; at++) {
    const result = compileFilmShotPlan(shotProposal(material, at), scenePlan, material); if (!result.ok) throw Error(result.error); const shots = result.value, artifactId = `shots-artifact-${at}`;
    for (const shot of shots.shots) {
      const order = panels.length;
      panels.push({ ...project.storyboardBoard.panels[0], id: `film-panel-${order}`, order, sceneNumber: at + 1, beat: shot.title, sketchPrompt: shot.visual.words, holdSeconds: shot.durationFrames / shots.fps,
        plan: { artifactId, slot: shot.slot, placeId: shot.visual.placeId, facetId: null, presence: shot.visual.presence, composerVersion: 'film@1', timing: 'frames', composedSha256: 'a'.repeat(64) },
        film: { version: 1, timing: 'frames', sourceSha256: shot.sourceSha256, clockSha256: shot.clockSha256, castPolicySha256: shot.castPolicySha256, scenePlanSha256: shots.scenePlanSha256,
          shotPlanSha256: planningSha(shots), artifactId, sceneId: shot.sceneId, shotId: shot.id, slot: shot.slot, fps: shots.fps, startFrame: shot.startFrame, durationFrames: shot.durationFrames,
          dialogue: shot.dialogue, coverageLineIds: shot.coverageLineIds } });
    }
  }
  project.treatment = material.notes.source.treatment; project.brief = material.notes.source.brief;
  project.targetDurationSeconds = material.clock.targetDurationSeconds;
  project.storyboardBoard.panels = structuredClone(panels); return project;
}
