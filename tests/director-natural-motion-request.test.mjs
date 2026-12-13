import {test} from 'node:test';
import assert from 'node:assert/strict';
import {directorCreativeRequest,directorFactRequest,readDirectorFacts,renderDirectorFacts} from '@/lib/director/project-facts';
import {mkProject,mkShot} from './helpers.mjs';
import {validateDirectorFactClaims} from '@/lib/director/fact-claims';

const creative = "I want to fix the motion in Shot 3. The opening image looks right, but the animation didn't. How should we approach this without losing the characters or changing the composition?";
test('natural requests for motion help reach the conversational model instead of the image-status reader',()=>{
 const shot=mkShot({index:3,label:'Instability sensed'});
 for(const text of [creative,
  'How can we keep both characters visible while the man crouches?',
  'Help me revise this animation without changing the opening image.',
  'The image works. Can you improve the movement and preserve the composition?',
  'Vire needs to lower into a crouch and bring his hand close to the crystal without touching it. Kael needs to stay floating to the right. I do not want the view spinning around the room.']){
  assert.equal(directorCreativeRequest(text),true,text);
  assert.equal(directorFactRequest(text,shot),null,text);
 }
 for(const text of ['Which opening stills have I approved?','What is the current image Run?','How many clips are completed?','What hardware is installed?']){
  assert.equal(directorCreativeRequest(text),false,text);
  assert.ok(directorFactRequest(text,shot),text);
 }
});
test('a project handoff includes the next decision even when a Shot is selected',()=>{
 const request=directorFactRequest('Where are we with The Echo in the Hollow? What have we finished, what still needs work, and what should we do next?',mkShot());
 assert.ok(request?.topics.includes('next'));
});
test('KEEP of an opening image cannot validate a claim that its rejected animation is approved',()=>{
 const records={artistAccepted:null,currentChoice:null,pitchTitles:{},validPitchLetters:[],currentProofs:{},historicalProofs:{},currentGrantReusedImages:null,findings:[],storyText:'A human watches a light-being.',reviewVerdictsRead:false,
  retrieval:{shots:[{index:3,still:{receiptBound:true,verdict:{verdict:'approved',actor:'human'}},clip:{receiptBound:true,verdict:null},manualReview:{status:'current',verdict:'reshoot'}}]}};
 assert.ok(validateDirectorFactClaims('Shot 3 motion clip is approved.',records).some(row=>row.kind==='production-review'));
 assert.ok(validateDirectorFactClaims('Shot 3 opening image and motion clip are approved.',records).some(row=>row.kind==='production-review'));
 assert.equal(validateDirectorFactClaims('Shot 3 opening image is approved.',records).length,0);
 assert.equal(validateDirectorFactClaims('Shot 3 opening image is approved, but the motion clip was rejected.',records).length,0);
 assert.equal(validateDirectorFactClaims('Shot 3 motion clip was rejected.',records).length,0);
 assert.equal(validateDirectorFactClaims('Shot 3 motion clip was reviewed and rejected.',records).length,0);
 assert.ok(validateDirectorFactClaims('The artist reviewed Shot 3 motion clip.',records).some(row=>row.kind==='production-review'),'manual review without a typed actor cannot establish artist authorship');
 records.retrieval.shots[0].manualReview.verdict='keep';
 assert.ok(validateDirectorFactClaims('Shot 3 motion clip is approved.',records).some(row=>row.kind==='production-review'),'a manual KEEP has no typed artist identity; old agent rough-cut notes cannot become artist approvals');
 records.retrieval.shots[0].clip.verdict={actor:'human',verdict:'approved'};
 assert.equal(validateDirectorFactClaims('Shot 3 motion clip is approved.',records).length,0);
});
test('ordinary production status explains exact manual clip rejection without exposing technical IDs as required reading',()=>{
 const shot=mkShot({id:'selected-shot',index:3,label:'Instability sensed'}),project=mkProject([shot]);
 const ref={filename:'current.mp4',subfolder:'test',type:'output'};
 const retrieval={projectId:project.id,sourceSha:'a'.repeat(64),shots:[{shotId:shot.id,index:3,label:shot.label,still:{ref:{...ref,filename:'still.png'},runId:'still-run-secret',sha256:'b'.repeat(64),receiptBound:true,verdict:{verdict:'approved'}},clip:{ref,runId:'rejected-run-secret',sha256:'c'.repeat(64),receiptBound:true,verdict:null},manualReview:{source:'shot-review',status:'current',verdict:'reshoot',runId:'rejected-run-secret',artifactSha256:'c'.repeat(64),preferenceId:'review-secret',note:'Framing loses the light-being.',error:null}}],jobs:[],budgets:[],errors:[]};
 const snapshot={question:null,state:{artifacts:[],planningStages:[],proofs:[],proofAuthorizations:[],preference:null,error:null,retrieval}};
 const text=renderDirectorFacts(readDirectorFacts(project,snapshot),{topics:['production'],letter:null,latest:false,historical:false});
 assert.match(text,/0 (?:artist-)?accepted (?:motion )?clips/i);
 assert.match(text,/Instability sensed[^\n]*(?:reject|reshoot)/i);
 assert.doesNotMatch(text,/still-run-secret|rejected-run-secret|review-secret|b{64}|c{64}/);
});
