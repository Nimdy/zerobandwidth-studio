/**
 * TRAIN JUDGE, MOUNTED (components/rnd/lab/train/judge-stop.tsx; redesigned 2026-11-13, owner: "a new user will still be
 * like [what] am I doing"). Fetch intercepted in the routes' answer shapes, fed the real Text → Video offer for the Spark.
 *
 * What is held:
 *   1. three stages with their progress, and a ladder of four strengths (LoRA off, Light, Medium, Full) for the chosen
 *      checkpoint and test scene; opening, choosing and refreshing only read;
 *   2. Open in Text → Video hands over the exact recipe the real T2V validator accepts, at that slot's strength;
 *   3. Make this take posts exactly judgeTakeRequest for that strength, with Judge's tags, and only on the click; the
 *      bulk button makes the missing required takes (not the optional Light); a refused recipe, a missing offer and a
 *      missing trigger disable both and say why; a failed POST says how many were queued;
 *   4. a take on its way shows in its slot, and once it settles the receipts are read again and it takes its place;
 *   5. the suggested comparisons open Judge's own Compare OVER the page (never a switch to the Compare tab; owner
 *      2026-11-15: "it takes the user to another area"), the weaker take as A, with the pair's question and the
 *      receipts' word on it; a saved verdict reads the receipts again; "More in Compare" still reaches the full tool;
 *      the verdict shows in strength names and a both-bad verdict says what to do; any two takes can still be ticked;
 *   6. late and failed reads never show another checkpoint's takes.
 */
import {afterEach,test} from "node:test";
import assert from "node:assert/strict";
import {componentRuntime,clickRendered,renderedButton,renderedNodes,renderedText} from "./component-runtime.mjs";
import {labModeOffers} from "@/lib/lab/lab-package-bindings";
import {checkLabAdapterHandoff} from "@/lib/lab/lab-adapter-picker";
import {adapterLoraName} from "@/lib/adapters/adapter-registry";

const RUN="aaaaaaaa-1111-4111-8111-111111111111", SHA="a".repeat(64), OLD="b".repeat(64);
const T1="11111111-1111-4111-8111-111111111111",T2="22222222-2222-4222-8222-222222222222",T3="33333333-3333-4333-8333-333333333333",T4="44444444-4444-4444-8444-444444444444";
const offer=labModeOffers("dgx-spark").find(entry=>entry.mode==="t2v");
const target=offer.engines.flatMap(engine=>engine.packages).find(entry=>entry?.packageId==="ltx25-lab-t2v-two-stage-adapter");
const values=Object.fromEntries(target.slots.filter(slot=>slot.rule.group!=="subject").map(slot=>[slot.id,slot.house]));
const WORDS="  example_subject waits\r\nbeside the exact window.  ";
const text=tree=>renderedText(tree).replace(/\s+/g," ");
const registry=(trigger="example_subject")=>[SHA,OLD].map((sha,index)=>({sha256:sha,subject:"Bandwidth",trigger,state:"candidate",provenance:{trainingRunId:RUN,checkpointStep:index?900:1000}}));
const take=(id,strength,sha=SHA,createdAt="2026-09-30T12:00:00.000Z")=>({runId:id,createdAt,adapterSha256:sha,strength,seed:424242,recipe:{packageId:target.packageId,revisionId:target.revisionId}});
function evaluation(sha=SHA,{takes=true,prepare=true,judgments=[],extra=[]}={}){
 const slotValues={...values,width:1920,height:1088,durationSeconds:5,fps:24,saveCrf:23,stage2Seed:42};
 const cells=[0,1].map(index=>({index,label:index?"Other words":"Original words",prompt:index?"example_subject turns once.":WORDS,seed:index?77:424242,takes:takes&&index===0?[take(T1,0,sha),take(T2,1,sha),take(T3,0.5,sha),...extra]:[],prepare:prepare?{packageId:target.packageId,expectedRevision:target.revisionId,prompt:index?"example_subject turns once.":WORDS,negativePrompt:null,seed:index?77:424242,slotValues,sourceRunId:takes?T2:null}:null,preparationRefusal:prepare?null:"No registered checkpoint for this run yet."}));
 return {version:1,runId:RUN,checkpoint:{sha256:sha,step:sha===OLD?900:1000,state:"candidate"},cells,pairs:[{a:T1,b:T2,comparison:{verdict:"controlled",label:"Exactly one graph setting differs.",differences:[{knob:"slot:adapterStrength",kind:"binding",a:"0",b:"1",counted:true}],seeds:{a:"424242",b:"424242"}},controlledStrength:true,scope:"Same recorded ordinary workload."}],judgments,coverage:{completedTakes:takes?3:0,distinctSeeds:takes?1:0,controlledStrengthPairs:takes?1:0,judgedPairs:judgments.length},limits:["No likeness score inferred."]};
}
let restore;afterEach(()=>{restore?.();restore=null;});
async function mount({answer=(url)=>Response.json(evaluation(new URL(url,"http://fixture").searchParams.get("checkpoint")??SHA)),rows=()=>[],post=()=>Response.json({runs:[{runId:T4,status:"queued"}]},{status:202}),adapters=registry(),props={}}={}){
 const original=globalThis.fetch,requests=[],opened=[],improved=[],used=[];
 globalThis.fetch=async(url,init={})=>{
  const request={url:String(url),method:init.method??"GET",body:typeof init.body==="string"?JSON.parse(init.body):null};requests.push(request);
  if(request.url==="/api/adapters")return Response.json({adapters});
  if(request.url.startsWith("/api/lab/runs?")){const found=rows();return found instanceof Promise?found:Response.json({runs:found});}
  if(request.url==="/api/lab/runs"&&request.method==="POST")return post(request.body);
  assert.equal(request.method,"GET",`only Make posts: ${request.method} ${request.url}`);
  return answer(request.url);
 };
 restore=()=>{globalThis.fetch=original;};
 const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:["@/components/rnd/lab/train/judge-stop","@/components/rnd/lab/train/train-ui","@/components/rnd/lab/train/use-train-data"]});
 const {JudgeStop}=await runtime.load("@/components/rnd/lab/train/judge-stop");
 const all={summary:{run:{runId:RUN,subjectName:"Bandwidth"},status:"succeeded"},offer,onOpenTool:(...args)=>opened.push(args),onImproveSet:()=>improved.push(true),onUse:()=>used.push(true),...props};
 const draw=()=>runtime.render(JudgeStop,all);
 const settle=async()=>{for(let i=0;i<5;i++){draw();await runtime.flushEffects();}return draw();};
 await settle();return {runtime,draw,settle,requests,opened,improved,used};
}
function control(client,label){const found=renderedNodes(client.draw(),node=>node.props?.["aria-label"]===label);assert.equal(found.length,1,label);return found[0];}
async function choose(client,label,value){control(client,label).props.onChange({target:{value}});await client.settle();}
const slot=(client,strength)=>{const [node]=renderedNodes(client.draw(),node=>node.props?.["data-judge-slot"]===strength);assert.ok(node,`slot ${strength}`);return node;};
const posts=client=>client.requests.filter(request=>request.method==="POST");
const tagsFor=(strength,cell=0,sha=SHA)=>["judge","judge-aaaaaaaa1111",`judge-${sha.slice(0,12)}-c${cell}-s${Math.round(strength*100)}`];

test("Judge shows three stages and a ladder of four strengths for the checkpoint and scene; reading never admits",async()=>{
 const client=await mount();try{
  const tree=client.draw();
  assert.match(text(tree),/Make the takes 2 of 3 made/);assert.match(text(tree),/Compare them 0 of 2 compared/);assert.match(text(tree),/Choose in Use/);
  assert.deepEqual([0,0.5,0.75,1].map(strength=>slot(client,strength).props["data-state"]),["made","made","missing","made"]);
  assert.match(text(slot(client,0)),/LoRA off strength 0/);assert.match(text(slot(client,0.5)),/Light strength 0\.5 optional/);assert.match(text(slot(client,0.75)),/Medium .*Not made yet\./);
  assert.match(text(tree),/Step 1000 · the last save/);assert.match(text(tree),/Does it look like Bandwidth\?/);
  assert.equal(renderedButton(client.draw(),"Make the 1 missing take").props.disabled,false);
  assert.equal(posts(client).length,0);assert.equal(client.opened.length,0);
 }finally{client.runtime.dispose();}
});

test("Judge's Open in Text → Video hands over the exact recipe the real T2V validator accepts, at that slot's strength",async()=>{
 const client=await mount();try{
  await choose(client,"Checkpoint to judge",OLD);assert.ok(client.requests.some(r=>r.url.endsWith(`?checkpoint=${OLD}`)));
  await clickRendered(control(client,"Open the LoRA off take in Text → Video"));
  assert.equal(client.opened.length,1);const [tab,handoff]=client.opened[0];assert.equal(tab,"t2v");assert.equal(handoff.adapterSha256,OLD);assert.equal(handoff.adapterStrength,0);
  assert.equal(checkLabAdapterHandoff(handoff,offer),null);assert.equal(handoff.recipe.prompt,WORDS);assert.equal(handoff.recipe.negativePrompt,null);assert.equal(handoff.recipe.seed,424242);
  assert.deepEqual(handoff.recipe.slotValues,{...evaluation(OLD).cells[0].prepare.slotValues,adapter:adapterLoraName(OLD),adapterStrength:0});assert.equal(Object.hasOwn(handoff.recipe,"sourceRunId"),false);
  await choose(client,"Judging cell","1");await clickRendered(control(client,"Open the Medium take in Text → Video"));
  const other=client.opened[1][1];assert.equal(checkLabAdapterHandoff(other,offer),null);assert.equal(other.recipe.prompt,"example_subject turns once.");assert.equal(other.recipe.seed,77);assert.equal(other.adapterStrength,0.75);
  await clickRendered(renderedButton(client.draw(),"Improve training set"));assert.equal(client.improved.length,1);
  await clickRendered(renderedButton(client.draw(),"Go to step 5 · Use"));assert.equal(client.used.length,1);
  assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge's Make this take posts exactly the Text → Video request at that strength, tagged, and only on the click",async()=>{
 const {judgeHandoff,judgeTakeRequest}=await import("@/lib/training/training-judge");
 const client=await mount();try{
  assert.equal(posts(client).length,0,"opening never renders");
  await clickRendered(control(client,"Make the Medium take"));await client.settle();
  assert.equal(posts(client).length,1);
  const expected=JSON.parse(JSON.stringify({...judgeTakeRequest(judgeHandoff(evaluation().cells[0].prepare,SHA,0.75)),tags:tagsFor(0.75)}));
  assert.deepEqual(posts(client)[0].body,expected);
  assert.deepEqual(posts(client)[0].body,{mode:"t2v",packageId:target.packageId,expectedRevision:target.revisionId,prompt:WORDS,negativePrompt:null,inputs:[],slotValues:{...evaluation().cells[0].prepare.slotValues,adapter:adapterLoraName(SHA),adapterStrength:0.75},seeds:[424242],tags:tagsFor(0.75)});
  assert.equal(checkLabAdapterHandoff(judgeHandoff(evaluation().cells[0].prepare,SHA,0.75),offer),null);
 }finally{client.runtime.dispose();}
});

test("Judge's bulk button makes the missing required takes in order, never the optional Light, and a failure says how many queued",async()=>{
 let calls=0;const client=await mount({answer:()=>Response.json(evaluation(SHA,{takes:false})),post:()=>++calls===2?Response.json({error:"The GPU worker is held."},{status:409}):Response.json({runs:[{runId:T4,status:"queued"}]},{status:202})});try{
  assert.match(text(client.draw()),/0 of 3 made/);
  await clickRendered(renderedButton(client.draw(),"Make the 3 missing takes"));await client.settle();
  assert.deepEqual(posts(client).map(request=>request.body.slotValues.adapterStrength),[0,0.75]);
  assert.match(text(client.draw()),/1 of 3 queued; the rest were not\. The GPU worker is held\./);
 }finally{client.runtime.dispose();}
 const again=await mount({answer:()=>Response.json(evaluation(SHA,{takes:false}))});try{
  await clickRendered(renderedButton(again.draw(),"Make the 3 missing takes"));await again.settle();
  assert.deepEqual(posts(again).map(request=>[request.body.slotValues.adapterStrength,request.body.tags[2]]),[[0,tagsFor(0)[2]],[0.75,tagsFor(0.75)[2]],[1,tagsFor(1)[2]]]);
 }finally{again.runtime.dispose();}
});

for(const [name,options,words] of [
 ["no Text → Video offer",{props:{offer:null}},/Text → Video is not offered on this machine/],
 ["a refused preparation",{answer:()=>Response.json(evaluation(SHA,{takes:false,prepare:false}))},/No registered checkpoint for this run yet\./],
 ["words without the checkpoint's trigger",{adapters:registry("other_word")},/answers to "other_word"/],
]) test(`Judge refuses to make a take with ${name}, says why, and posts nothing`,async()=>{
 const client=await mount(options);try{
  assert.match(text(client.draw()),words);
  const makes=renderedNodes(client.draw(),node=>node.type==="button"&&(/^Make the /.test(node.props?.["aria-label"]??"")||/missing take/.test(text(node))));
  assert.ok(makes.length>=2,"the slot buttons and the bulk button are shown");
  for(const button of makes){assert.equal(button.props.disabled,true,text(button));button.props.onClick?.();}
  await client.settle();assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge shows a take on its way in its slot, and reads the receipts again once it settles so it takes its place",async()=>{
 let status="queued",settled=false;
 const client=await mount({
  rows:()=>[{runId:T4,status,lastError:null,tags:tagsFor(0.75),createdAt:"2026-09-30T13:00:00.000Z"}],
  answer:()=>Response.json(evaluation(SHA,{extra:settled?[take(T4,0.75,SHA,"2026-09-30T13:00:00.000Z")]:[]})),
 });try{
  assert.equal(slot(client,0.75).props["data-state"],"rendering");assert.match(text(slot(client,0.75)),/Waiting in the queue…/);
  assert.match(text(client.draw()),/2 of 3 made · 1 rendering/);
  const reads=()=>client.requests.filter(request=>request.url.includes("/evaluation")).length;const before=reads();
  status="succeeded";settled=true;
  await clickRendered(renderedButton(client.draw(),"Refresh takes"));await client.settle();
  assert.ok(reads()>before+1,"the settled take triggers another receipt read");
  assert.equal(slot(client,0.75).props["data-state"],"made");assert.match(text(client.draw()),/3 of 3 made/);
  assert.match(text(client.draw()),/Every take is made: compare them below\./);assert.equal(renderedNodes(client.draw(),node=>node.type==="button"&&/missing take/.test(text(node))).length,0,"no bulk button once every take is made");
  assert.equal(renderedNodes(slot(client,0.75),node=>node.type==="video")[0].props.src,`/api/lab/runs/${T4}/playable`);
  assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge gives a take at a strength outside the ladder its own tile, in order, without asking for it",async()=>{
 const client=await mount({answer:()=>Response.json(evaluation(SHA,{extra:[take(T4,0.9)]}))});try{
  assert.deepEqual(renderedNodes(client.draw(),node=>node.props?.["data-judge-slot"]!==undefined).map(node=>node.props["data-judge-slot"]),[0,0.5,0.75,0.9,1]);
  assert.match(text(slot(client,0.9)),/Strength 0\.9 strength 0\.9 optional/);assert.equal(renderedNodes(slot(client,0.9),node=>node.type==="video")[0].props.src,`/api/lab/runs/${T4}/playable`);
  assert.match(text(client.draw()),/2 of 3 made/);assert.equal(control(client,"Open the Strength 0.9 take in Text → Video").props.disabled,false);
 }finally{client.runtime.dispose();}
});

test("Judge never lets a superseded read of its takes on their way put an older state back",async()=>{
 let reads=0,release;const late=new Promise(resolve=>{release=resolve;});
 const client=await mount({rows:()=>++reads===2?late:[]});try{
  await clickRendered(renderedButton(client.draw(),"Refresh takes"));await client.settle();
  await clickRendered(renderedButton(client.draw(),"Refresh takes"));await client.settle();
  assert.ok(reads>=3,"a newer read was made while the older one was pending");
  release(Response.json({runs:[{runId:T4,status:"running",lastError:null,tags:tagsFor(0.75),createdAt:"2026-09-30T13:00:00.000Z"}]}));await client.settle();
  assert.equal(slot(client,0.75).props["data-state"],"missing");assert.doesNotMatch(text(client.draw()),/rendering/);
 }finally{client.runtime.dispose();}
});

const modal=client=>{const found=renderedNodes(client.draw(),node=>node.props?.component==="@/components/rnd/lab/train/judge-compare:JudgeCompare");assert.equal(found.length,1,"one Judge Compare");return found[0].props;};

test("Judge's comparisons open over Judge weaker take first, a saved verdict re-reads the receipts, and the full Compare is one press further",async()=>{
 const client=await mount();try{
  assert.equal(modal(client).open,false);
  assert.equal(renderedButton(client.draw(),"Compare Medium and Full").props.disabled,true);assert.match(text(client.draw()),/Needs the Medium take/);
  await clickRendered(renderedButton(client.draw(),"Compare LoRA off and Full"));await client.settle();
  assert.deepEqual(client.opened,[],"no switch to another tab");
  const open=modal(client);assert.equal(open.open,true);
  assert.deepEqual([open.a.runId,open.a.name,open.a.strength],[T1,"LoRA off",0]);assert.deepEqual([open.b.runId,open.b.name,open.b.strength],[T2,"Full",1]);
  assert.match(open.question,/Does it look like Bandwidth\?/);assert.match(open.controlled,/^Only the LoRA strength differs between these two takes: their receipts agree on everything else/,"a controlled strength pair is said in plain words");assert.equal(open.fps,24);
  const reads=()=>client.requests.filter(request=>request.url.includes("/evaluation")).length,before=reads();
  open.onSaved();await client.settle();assert.ok(reads()>before,"a saved verdict reads the receipts again");
  open.onClose();await client.settle();assert.equal(modal(client).open,false);
  await clickRendered(renderedButton(client.draw(),"Compare LoRA off and Full"));await client.settle();
  modal(client).onOpenInCompare([T1,T2]);await client.settle();
  assert.deepEqual(client.opened,[["compare",{runIds:[T1,T2]}]]);assert.equal(modal(client).open,false);
  assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
 const verdict=(kind)=>[{verdictId:"v1",runA:T1,runB:T2,verdict:kind,note:"",comparison:"controlled",knob:"slot:adapterStrength",createdAt:"2026-09-30T14:00:00.000Z"}];
 const judged=await mount({answer:()=>Response.json(evaluation(SHA,{judgments:verdict("b-better")}))});try{
  assert.match(text(judged.draw()),/You said: Full better/);assert.match(text(judged.draw()),/1 of 2 compared/);
 }finally{judged.runtime.dispose();}
 const bad=await mount({answer:()=>Response.json(evaluation(SHA,{judgments:verdict("both-bad")}))});try{
  assert.match(text(bad.draw()),/You said: both bad/);assert.match(text(bad.draw()),/this save point has not learned Bandwidth well enough for this scene/);
 }finally{bad.runtime.dispose();}
});

test("Judge still lets the artist tick any two takes, opens them over the page, and clears that on another scene",async()=>{
 const client=await mount();try{
  assert.equal(renderedButton(client.draw(),"Compare and save verdict").props.disabled,true);
  for(const id of [T1,T2]){control(client,`Compare take ${id.slice(0,8)}`).props.onChange({target:{checked:true}});await client.settle();}
  assert.equal(control(client,`Compare take ${T3.slice(0,8)}`).props.disabled,true);
  for(const id of [T2,T1]){control(client,`Compare take ${id.slice(0,8)}`).props.onChange({target:{checked:false}});await client.settle();}
  for(const id of [T2,T1]){control(client,`Compare take ${id.slice(0,8)}`).props.onChange({target:{checked:true}});await client.settle();}
  await clickRendered(renderedButton(client.draw(),"Compare and save verdict"));await client.settle();
  assert.deepEqual(client.opened,[],"no switch to another tab");const open=modal(client);assert.equal(open.open,true);
  assert.deepEqual([open.a.runId,open.a.name,open.b.runId,open.b.name],[T1,"LoRA off",T2,"Full"],"the weaker strength is A whichever was ticked first");assert.equal(open.question,null);
  await choose(client,"Judging cell","1");assert.equal(renderedButton(client.draw(),"Compare and save verdict").props.disabled,true);
  assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge with no finished takes shows no video or invented verdict, and every slot can be made",async()=>{
 const client=await mount({answer:()=>Response.json(evaluation(SHA,{takes:false}))});try{
  assert.equal(renderedNodes(client.draw(),node=>node.type==="video").length,0);assert.match(text(client.draw()),/No completed take matches/);assert.match(text(client.draw()),/No verdict recorded/);
  assert.equal(renderedButton(client.draw(),"Compare and save verdict").props.disabled,true);
  for(const name of ["LoRA off","Light","Medium","Full"])assert.equal(control(client,`Make the ${name} take`).props.disabled,false,name);
  assert.equal(client.opened.length,0);assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge ignores a late prior checkpoint response after the artist selects another checkpoint",async()=>{
 let release;const pending=new Promise(resolve=>{release=resolve;});
 const client=await mount({answer:url=>url.endsWith(`?checkpoint=${OLD}`)?pending:Response.json(evaluation())});try{
  await choose(client,"Checkpoint to judge",OLD);assert.equal(renderedNodes(client.draw(),node=>node.type==="video").length,0);
  await choose(client,"Checkpoint to judge",SHA);assert.equal(control(client,"Checkpoint to judge").props.value,SHA);
  release(Response.json(evaluation(OLD)));await client.settle();assert.equal(control(client,"Checkpoint to judge").props.value,SHA);
  await clickRendered(control(client,"Open the Full take in Text → Video"));assert.equal(client.opened[0][1].adapterSha256,SHA);
 }finally{client.runtime.dispose();}
});

test("Judge failed reads clear old evidence and explicit Refresh can recover without an admission",async()=>{
 let fail=false;const client=await mount({answer:()=>fail?Response.json({error:"Receipt unavailable"},{status:503}):Response.json(evaluation())});try{
  fail=true;await clickRendered(renderedButton(client.draw(),"Refresh takes"));await client.settle();assert.match(text(client.draw()),/Receipt unavailable/);assert.equal(renderedNodes(client.draw(),node=>node.type==="video").length,0);
  fail=false;await clickRendered(renderedButton(client.draw(),"Refresh takes"));await client.settle();assert.doesNotMatch(text(client.draw()),/Receipt unavailable/);assert.equal(renderedNodes(client.draw(),node=>node.type==="video").length,6);
  assert.equal(client.opened.length,0);assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge videos use actual playable metadata and never assign the nine-frame sprite as a native poster",async()=>{
 const client=await mount();try{
  const videos=renderedNodes(client.draw(),node=>node.type==="video");assert.equal(videos.length,6,"three in the ladder, three under Compare any two");
  assert.deepEqual(videos.map(video=>video.props.src),[T1,T3,T2,T1,T2,T3].map(id=>`/api/lab/runs/${id}/playable`));
  for(const video of videos){assert.equal(video.props.poster,undefined);assert.equal(video.props.preload,"metadata");assert.equal(video.props.controls,true);}
  assert.equal(client.opened.length,0);assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});
