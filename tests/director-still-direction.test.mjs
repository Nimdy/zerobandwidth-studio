import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { projectStillDirection, previewStillDirection, acceptStillDirection } from "@/lib/projects/artist-still-direction-server";
import { typedDirectorStillDirectionCommand as typed, executeDirectorStillDirectionCommand as execute } from "@/lib/director/still-direction-commands";

const prefix = text => `As the simulated filmmaker, ${text}`;
const actual125 = prefix("I have inspected the actual four storyboard drawings. Preserve them as rough concept history, not approved identity references or production conditioning images. The first two draw a generic mechanical figure rather than Morn; the third omits Morn, lights the beacon prematurely and adds an extraneous hand; the fourth duplicates Elira and omits Morn. Those defects must not carry into the production stills.\n\nPrepare Shot 1's exact opening still using Outer Landing as the location reference, followed by Elira's selected complete clothed full-figure source and Morn's selected complete mechanical-body source, in that order. Use the accepted photographic treatment, current Shot 1 instruction and seed, with the complete knee-high Morn separate from Elira and her hands free. Use the actual approved sources rather than a storyboard drawing. Show the exact instruction and all three ordered image identities for review. Do not save or render anything yet.");
function harness(withReference=false) {
  const shot = mkShot({ id:"opening",index:1,prompt:"A keeper reaches toward the brass latch.",castMemberIds:[] });
  if(withReference){shot.keyframe={filename:"plate.png",subfolder:"tests",type:"output"};shot.keyframeRunId="preserved-run";}
  let project = mkProject([shot]);
  let writes=0, review;
  const directionDeps = { getProject:async()=>project,readArtifact:async()=>({sha256:"a".repeat(64),byteLength:123}),now:()=>"2026-10-21T12:00:00Z",
    commit:async(pid,sid,expected,direction,verify)=>{await verify();writes++;project={...project,shots:[{...project.shots[0],stillDirection:direction}]};return {outcome:"saved",project};} };
  const deps = {getProject:async()=>project,projectDirection:async(...a)=>{const value=await projectStillDirection(...a,directionDeps);return withReference?{...value,draft:{...value.draft,composition:{source:"plate",text:value.draft.composition.text}}}:value;},previewDirection:(...a)=>previewStillDirection(...a,directionDeps),
    acceptDirection:(...a)=>acceptStillDirection(...a,directionDeps),maintain:async(pid,sid,label,fn)=>fn(),readArtifact:directionDeps.readArtifact,
    messages:async()=>[{id:"shown",role:"assistant",conversation:{stillDirectionReview:review}},{id:"user",role:"user",text:prefix("Save this exact opening still instruction for Shot 1.")}],
    request:()=>({input:{text:prefix("Save this exact opening still instruction for Shot 1."),stillDirection:{messageId:"shown",shotId:"opening",previewSha256:review?.preview.previewSha256}}})};
  return {deps,shot,get project(){return project;},get writes(){return writes;},setReview(value){review=value;},change(){project={...project,shots:[{...project.shots[0],seed:9999}]};}};
}
test("natural preview and Save use an exact displayed still binding; questions never authorize",()=>{
  assert.deepEqual(typed(prefix("Show me Shot 1's opening still instruction using Lantern Room.")),{kind:"preview-still-direction",shotNumber:1,locationName:"Lantern Room"});
  const review={messageId:"shown",shotId:"opening",shotNumber:1,preview:{previewSha256:"a".repeat(64)}};
  assert.equal(typed(prefix("Save this exact opening still instruction for Shot 1."),review).kind,"save-still-direction");
  for(const text of ["Should I save this opening still instruction?","Maybe save this opening still instruction.","Save this opening still instruction and render it.","Save this motion instruction."])assert.equal(typed(text,review),null,text);
  assert.throws(()=>typed("Save this exact opening still instruction.") ,/review/i);
  assert.throws(()=>typed("Save this exact opening still instruction for Shot 2.",review),/another Shot/i);
});
test("Chat previews verbatim without a save, then delegates explicit approval to the shared direction owner",async()=>{
  const h=harness();
  const shown=await execute({projectId:h.project.id,requestId:"preview",userMessageId:"preview-user",assistantMessageId:"shown",command:{kind:"preview-still-direction",shotNumber:1}},
    {...h.deps,messages:async()=>[{id:"preview-user",role:"user",text:prefix("Show me Shot 1's opening still instruction.")}]});
  h.setReview(shown.stillDirectionReview);
  assert.equal(h.writes,0);assert.equal(shown.stillDirectionReview.preview.direction.exactInstruction,h.shot.prompt);
  const command=typed(prefix("Save this exact opening still instruction for Shot 1."),shown.stillDirectionReview);
  const input={projectId:h.project.id,requestId:"save",userMessageId:"user",assistantMessageId:"saved",command};
  await execute(input,h.deps);assert.equal(h.writes,1);assert.equal(h.project.shots[0].stillDirection.exactInstruction,h.shot.prompt);
  const replay=await execute({...input,recovering:true},h.deps);assert.equal(replay.replayed,true);assert.equal(h.writes,1);
});
test("source drift, request rebinding and changed image bytes cannot save or silently replay",async()=>{
  const h=harness(), shown=await execute({projectId:h.project.id,requestId:"preview",userMessageId:"preview-user",assistantMessageId:"shown",command:{kind:"preview-still-direction",shotNumber:1}},
    {...h.deps,messages:async()=>[{id:"preview-user",role:"user",text:"Show me Shot 1's opening still instruction."}]});
  h.setReview(shown.stillDirectionReview);const command=typed("Save this exact opening still instruction for Shot 1.",shown.stillDirectionReview);
  const input={projectId:h.project.id,requestId:"save",userMessageId:"user",assistantMessageId:"saved",command};
  await assert.rejects(execute(input,{...h.deps,request:()=>({input:{text:prefix("Save this exact opening still instruction for Shot 1."),stillDirection:{...command.binding,previewSha256:"b".repeat(64)}}})}),/recorded request/i);
  h.change();await assert.rejects(execute(input,h.deps),/changed/i);assert.equal(h.writes,0);
});
test("lost acknowledgement observes only the saved exact direction and rechecks every actual image byte",async()=>{
  const h=harness(true),shown=await execute({projectId:h.project.id,requestId:"preview",userMessageId:"preview-user",assistantMessageId:"shown",command:{kind:"preview-still-direction",shotNumber:1}},
    {...h.deps,messages:async()=>[{id:"preview-user",role:"user",text:"Show me Shot 1's opening still instruction."}]});
  h.setReview(shown.stillDirectionReview);assert.equal(shown.stillDirectionReview.preview.direction.inputs.length,1);
  const command=typed("Save this exact opening still instruction for Shot 1.",shown.stillDirectionReview);
  const input={projectId:h.project.id,requestId:"save",userMessageId:"user",assistantMessageId:"saved",command};
  await execute(input,h.deps);assert.equal(h.writes,1);
  await assert.rejects(execute({...input,recovering:true},{...h.deps,readArtifact:async()=>({sha256:"b".repeat(64),byteLength:123})}),/image changed/i);
  assert.equal(h.writes,1);assert.equal(h.project.shots[0].keyframeRunId,"preserved-run");
});

function namedHarness(){
  const refs=Object.fromEntries(['elira','morn','outer','lantern'].map(name=>[name,{filename:`${name}.png`,subfolder:'fixture',type:'output'}]));
  const shas={elira:'a'.repeat(64),morn:'b'.repeat(64),outer:'c'.repeat(64),lantern:'d'.repeat(64)};
  const source=name=>({ref:refs[name],artifactId:`sha256:${shas[name]}`,artifactSha256:shas[name],byteLength:123,provenance:'source-upload',selectedFrom:{kind:'managed-view',view:'body'},selectedAt:'2026-10-21T00:00:00Z'});
  const shot={...mkShot({id:'opening',index:1,prompt:'Photographic wide view. The complete knee-high mechanical creature stays separate from the woman, whose hands are free.',castMemberIds:['morn','elira']}),stillEngine:'flux2-klein-base'};
  let project=mkProject([shot],{castDescriptors:{elira:{name:'Elira',sourceArtifact:source('elira')},morn:{name:'Morn',sourceArtifact:source('morn')}},
    locationDescriptors:{outer:{name:'Outer Landing',image:refs.outer,artifactSha256:shas.outer,byteLength:123},lantern:{name:'Lantern Room',image:refs.lantern,artifactSha256:shas.lantern,byteLength:123}},
    storyboardBoard:{panels:[],casting:[{kind:'place',officialId:'outer',name:'Outer Landing'},{kind:'place',officialId:'lantern',name:'Lantern Room'}]}});
  let writes=0;
  const direct={getProject:async()=>project,readArtifact:async ref=>({sha256:shas[ref.filename.slice(0,-4)],byteLength:123}),now:()=> '2026-10-21T12:00:00Z',
    commit:async(pid,sid,expected,direction,verify)=>{await verify();writes++;project={...project,shots:[{...project.shots[0],stillDirection:direction}]};return {outcome:'saved',project};}};
  const deps={getProject:direct.getProject,projectDirection:(...args)=>projectStillDirection(...args,direct),previewDirection:(...args)=>previewStillDirection(...args,direct),acceptDirection:(...args)=>acceptStillDirection(...args,direct),maintain:async(pid,sid,label,fn)=>fn(),readArtifact:direct.readArtifact};
  const forTurn=(text,review)=>({...deps,messages:async()=>[...(review?[{id:review.messageId,role:'assistant',conversation:{stillDirectionReview:review}}]:[]),{id:'user',role:'user',text}],request:()=>({input:{text,...(review?{stillDirection:{messageId:review.messageId,shotId:review.shotId,previewSha256:review.preview.previewSha256}}:{})}})});
  return {refs,shas,shot,get project(){return project;},get writes(){return writes;},forTurn};
}
test('actual Chat125 prepares the unchanged instruction and exact named source order without drawing, save or generation',async()=>{
  const h=namedHarness(),before=structuredClone(h.project),command=typed(actual125);
  assert.deepEqual(command,{kind:'preview-still-direction',shotNumber:1,locationName:'Outer Landing',identityNames:['Elira','Morn']});
  const result=await execute({projectId:h.project.id,requestId:'actual125',userMessageId:'user',assistantMessageId:'shown',command},h.forTurn(actual125));
  assert.equal(result.stillDirectionReview.preview.direction.exactInstruction,h.shot.prompt);
  assert.deepEqual(result.stillDirectionReview.preview.direction.inputs.map(row=>row.ref),[h.refs.outer,h.refs.elira,h.refs.morn]);
  assert.deepEqual(result.stillDirectionReview.preview.direction.inputs.map(row=>row.sha256),[h.shas.outer,h.shas.elira,h.shas.morn]);
  assert.deepEqual(result.stillDirectionReview.orderedInputLabels,['Outer Landing','Elira','Morn']);
  assert.equal(result.stillDirectionReview.engine,'flux2-klein-base');assert.equal(result.stillDirectionReview.seed,h.shot.seed);
  assert.deepEqual(h.project,before);assert.equal(h.writes,0);
  const wrong=actual125.replace("Morn's selected", "Unknown's selected");
  await assert.rejects(execute({projectId:h.project.id,requestId:'wrong-source',userMessageId:'user',assistantMessageId:'shown',command:typed(wrong)},h.forTurn(wrong)),/exact.*cast|named.*cast/i);
  assert.equal(h.writes,0);
});
test('quoted still revision is a source-bound read-only preview, preserving literal bytes and the original Shot',async()=>{
  const h=namedHarness(),show=actual125,displayed=(await execute({projectId:h.project.id,requestId:'show',userMessageId:'user',assistantMessageId:'shown',command:typed(show)},h.forTurn(show))).stillDirectionReview;
  const words='  Photographic wide view.\nThe complete mechanical creature remains knee-high.  ';
  const text=prefix(`Preview Shot 1's opening still instruction with these exact words: “${words}” Do not save or render anything yet.`);
  const command=typed(text,displayed);
  const result=await execute({projectId:h.project.id,requestId:'quoted',userMessageId:'user',assistantMessageId:'quoted-preview',command},h.forTurn(text,displayed));
  assert.equal(result.stillDirectionReview.preview.direction.exactInstruction,words);
  assert.deepEqual(result.stillDirectionReview.preview.direction.inputs,displayed.preview.direction.inputs);
  assert.equal(h.project.shots[0].prompt,h.shot.prompt);assert.equal(h.writes,0);
  for(const bad of ['Maybe save this exact opening still instruction.','Save this exact opening still instruction unless the source changed.','Save this exact opening still instruction and render it.'])assert.equal(typed(prefix(bad),displayed),null);
  assert.throws(()=>typed(prefix('Preview Shot 1 opening still instruction with better words.'),displayed),/exact quoted|exact words/i);
});
