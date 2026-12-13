import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixture,projectAll} from './film-projection-writer-fixture.mjs';
import {drawEveryPanel} from './board-drawn-fixture.mjs';
const store=await import('@/lib/projects/store');
const approval=await import('@/lib/projects/board-approval');
const {storyboardBoardFindingsNow}=await import('@/lib/projects/board-lint-context-server');
function acknowledge(project){return storyboardBoardFindingsNow(project).filter(f=>f.severity==='block').map(f=>({code:f.code,panelId:f.scope.kind==='panel'?f.scope.id:null,note:'Fixture review of non-frame craft findings.'}));}
test('real approval writer stamps current recorded Film content and central store reset notices an FPS edit',async()=>{
 // Drawn first, because a board is approved only once every panel is sketched.
 const f=await fixture();await projectAll(f);await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'db.json'),f.project.id);const p=await store.getProject(f.project.id);
 await store.setStoryboardBoardApproval(p.id,true,{acknowledge:acknowledge(p)});
 const accepted=await store.getProject(p.id);assert.equal(accepted.storyboardBoard.approval.contentVersion,'film-board@1');assert.equal(approval.storyboardApprovalState(accepted).approved,true);
 await store.updateProject(p.id,{fps:30});const changed=await store.getProject(p.id);
 assert.equal(changed.storyboardBoard.approval,null);assert.equal(changed.storyboardBoard.approvedAt,null);
});
test('acknowledging craft findings cannot bypass inconsistent Film frame metadata at actual approval',async()=>{
 // Drawn first, so the refusal under test is the frame metadata's, not the undrawn panels'.
 const f=await fixture();await projectAll(f);await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'db.json'),f.project.id);const file=path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'db.json'),db=JSON.parse(await fs.readFile(file,'utf8'));
 // Isolated corrupt-record fixture only. Accepted artifact/source history is real.
 db.projects.find(p=>p.id===f.project.id).storyboardBoard.panels[0].holdSeconds+=1;await fs.writeFile(file,JSON.stringify(db));
 const p=await store.getProject(f.project.id);await assert.rejects(store.setStoryboardBoardApproval(p.id,true,{acknowledge:acknowledge(p)}),e=>e instanceof store.StoryboardBoardConflictError);
 assert.equal(approval.storyboardApprovalState(await store.getProject(p.id)).approved,false);
});
