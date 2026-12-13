import test from 'node:test';
import assert from 'node:assert/strict';
import { mkProject, mkShot, ref } from './helpers.mjs';
import { projectDirectorConversation } from '@/lib/director/project-conversation-server';
import { planningSha } from '@/lib/projects/planning/staleness';
import { readDirectorFacts, renderDirectorFacts } from '@/lib/director/project-facts';
import { directorFilmStateReading } from '@/lib/director/context-pack';

function fixture() {
  const project = {...mkProject(Array.from({length:7},(_,i) => ({...mkShot({id:`shot-${i+1}`,index:i+1,label:`Opening ${i+1}`,keyframe:ref(`still-${i+1}.png`)}),keyframeRunId:`run-${i+1}`}))),id:'production-review',kind:'visual',song:null};
  const artifact = {id:'accepted-shots',projectId:project.id,kind:'film.shots',key:'scene',schemaVersion:1,version:3,passVersion:'fixture',inputs:{},inputsSha:'a'.repeat(64),content:{},contentSha:planningSha({}),findings:[],metrics:{},origin:'brain',model:'Recorded35B',roomPassId:'room',planningJobId:'planner',status:'accepted',locked:false,decidedBy:'artist',decisionId:'decision',createdAt:'2026-10-19T10:00:00Z',decidedAt:'2026-10-19T10:01:00Z',stale:false};
  const stage = {stage:'film-shots',kind:'film.shots',order:9,applicable:true,keys:[{key:'scene',sceneNumber:1,orphaned:false,jobs:[],acceptedId:artifact.id,acceptedVersion:artifact.version,status:'accepted',stale:false}],keysError:null};
  return {project,artifacts:[artifact],stages:[stage],messages:[]};
}

test('selected Shot media replaces obsolete board-build guidance without approving or changing an output', () => {
  const input=fixture(),before=structuredClone(input),snapshot=projectDirectorConversation(input);
  assert.equal(snapshot.question,null,'media review is not a text-planning acceptance');
  assert.equal(snapshot.state.production.stillCount,7);
  assert.equal(snapshot.state.production.clipCount,0);
  assert.deepEqual(snapshot.state.production.shots.map(s=>[s.index,s.stillRunId,s.still]),input.project.shots.map(s=>[s.index,s.keyframeRunId,s.keyframe]));
  assert.match(snapshot.summary,/7 production Shots; 7 current opening images; 0 current clips/);
  assert.match(snapshot.summary,/Which openings need changes before animation/);
  assert.doesNotMatch(snapshot.summary,/approve and build the storyboard/);
  assert.match(snapshot.state.production.nextStep,/separate bounded authorization/);
  assert.deepEqual(input,before,'reading current images cannot accept, edit, render or spend budget');
  const changed=structuredClone(input); changed.project.shots[0].keyframe=ref('replacement.png');changed.project.shots[0].keyframeRunId='replacement-run';
  const refreshed=projectDirectorConversation(changed);
  assert.equal(refreshed.state.production.shots[0].stillRunId,'replacement-run');
  assert.equal(refreshed.state.production.shots[0].still.filename,'replacement.png');
});

test('ordinary next-step answers and the conversational model receive the same current production review', () => {
  const input=fixture(),snapshot=projectDirectorConversation(input),before=structuredClone({input,snapshot});
  const answer=renderDirectorFacts(readDirectorFacts(input.project,snapshot),{topics:['next'],letter:null,latest:false,historical:false});
  assert.match(answer,/7.*opening images.*0.*clips/);
  assert.ok(answer.includes(snapshot.state.production.nextStep));
  assert.doesNotMatch(answer,/next planning stage/,'accepted planning cannot be offered again as the next production step');
  for(const detailed of [false,true]) {
    const reading=directorFilmStateReading({project:input.project,production:snapshot,message:'Recommend what to do next.'},detailed);
    assert.deepEqual([reading.productionReview.stillCount,reading.productionReview.clipCount,reading.productionReview.shotCount],[7,0,7]);
    assert.equal(reading.productionReview.nextStep,snapshot.state.production.nextStep);
  }
  assert.deepEqual({input,snapshot},before,'factual and model context reads cannot accept or generate');
});

test('missing images and actual clips are reported separately without inventing readiness', () => {
  const input=fixture();input.project.shots[1].keyframe=null;
  const missing=projectDirectorConversation(input).state.production;
  assert.equal(missing.stillCount,6);assert.match(missing.nextStep,/missing/);
  input.project.shots[0].clip=ref('take.mp4');input.project.shots[0].clipRunId='clip-run';
  const rendered=projectDirectorConversation(input).state.production;
  assert.equal(rendered.clipCount,1);assert.equal(rendered.shots[0].clipRunId,'clip-run');
  assert.equal(rendered.cut.edit.enabled,false);assert.equal(rendered.cut.master,null);
  assert.match(rendered.nextStep,/1 of 7/);assert.match(rendered.nextStep,/Some Shots still need footage/);
  assert.doesNotMatch(rendered.nextStep,/before editing|export is ready|release-approved/);
  const empty=fixture();empty.project.shots=[];assert.equal(projectDirectorConversation(empty).state.production,undefined);
});

test('agent clip review stays distinct from owner approval in factual project recovery', () => {
  const input=fixture(),snapshot=projectDirectorConversation(input);
  snapshot.state.retrieval={projectId:input.project.id,shots:[{shotId:input.project.shots[0].id,index:1,label:'Opening 1',
    still:{receiptBound:true,verdict:{actor:'human',verdict:'approved'}},
    clip:{receiptBound:true,verdict:{actor:'agent',verdict:'approved'}},
    manualReview:{status:'current',verdict:'keep'}}]};
  const facts=readDirectorFacts(input.project,snapshot);
  const answer=renderDirectorFacts(facts,{topics:['production','review'],letter:null,latest:false,historical:false});
  assert.match(answer,/0 artist-accepted motion clips/);
  assert.match(answer,/agent|simulated filmmaker/i);
  assert.match(answer,/owner.*pending|artist.*pending|not.*owner|not.*artist/i);
  assert.doesNotMatch(answer,/motion clip approved by the artist/);
  snapshot.state.retrieval.shots[0].clip.verdict.verdict='rejected';
  snapshot.state.retrieval.shots[0].manualReview.verdict='reshoot';
  const rejected=renderDirectorFacts(readDirectorFacts(input.project,snapshot),{topics:['review'],letter:null,latest:false,historical:false});
  assert.match(rejected,/agent|simulated filmmaker/i);
  assert.doesNotMatch(rejected,/rejected by the artist|artist rejected/i);
});
