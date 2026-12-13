/**
 * JUDGE'S OWN COMPARE, MOUNTED (components/rnd/lab/train/judge-compare.tsx; 2026-11-15, owner: switching to the Compare
 * tab "takes the user to another area ... and then the user has to find its way back"). Fetch intercepted in the
 * verdicts route's answer shapes.
 *
 * What is held:
 *   1. the two takes play side by side, each labelled by its strength above its frame, with the pair's question, the
 *      receipts' word on it and the verdicts already given on exactly these two takes, in the pair's names;
 *   2. Save verdict is off until a choice is made, then posts the one Lab verdict exactly (A then B, the choice, the
 *      note), and only then tells Judge to read again and closes;
 *   3. a refused save keeps the modal open and says why, and nothing tells Judge it was saved;
 *   4. Back to Judge closes without a write; More in Compare hands both takes, A first, to the full tool;
 *   5. F switches Fit and 1:1 for both takes, and the note box keeps its own keys.
 */
import {afterEach,test} from "node:test";
import assert from "node:assert/strict";
import {componentRuntime,clickRendered,renderedButton,renderedNodes,renderedText} from "./component-runtime.mjs";

const T1="11111111-1111-4111-8111-111111111111",T2="22222222-2222-4222-8222-222222222222";
const A={runId:T1,strength:0,name:"LoRA off"},B={runId:T2,strength:1,name:"Full"};
const text=tree=>renderedText(tree).replace(/\s+/g," ");
const EARLIER=[{verdictId:"v0",runA:T1,runB:T2,verdict:"b-better",note:"looks very good",comparison:"controlled",knob:"slot:adapterStrength",createdAt:"2026-11-15T22:46:55.389Z"}];
let restore;afterEach(()=>{restore?.();restore=null;});

async function mount({post=()=>Response.json({verdict:{verdictId:"v1"}},{status:201}),props={}}={}){
 const original=globalThis.fetch,requests=[],events={saved:0,closed:0,compare:[]};
 globalThis.fetch=async(url,init={})=>{
  const request={url:String(url),method:init.method??"GET",body:typeof init.body==="string"?JSON.parse(init.body):null};requests.push(request);
  if(request.method==="POST"&&request.url==="/api/lab/verdicts")return post(request.body);
  if(request.method==="GET"&&request.url.startsWith("/api/lab/verdicts?"))return Response.json({verdicts:EARLIER});
  throw new Error(`unexpected ${request.method} ${request.url}`);
 };
 restore=()=>{globalThis.fetch=original;};
 const runtime=await componentRuntime({mountEffects:true,clientModules:["@/components/rnd/lab/train/judge-compare"]});
 const {JudgeCompare}=await runtime.load("@/components/rnd/lab/train/judge-compare");
 const all={open:true,a:A,b:B,question:"Does it look like Bandwidth? Full should be clearly Bandwidth.",controlled:"Exactly one graph setting differs. Same recorded ordinary workload.",fps:24,
  onClose:()=>{events.closed+=1;},onSaved:()=>{events.saved+=1;},onOpenInCompare:(ids)=>events.compare.push(ids),...props};
 const draw=()=>runtime.render(JudgeCompare,all);
 const settle=async()=>{for(let i=0;i<4;i++){draw();await runtime.flushEffects();}return draw();};
 await settle();return {runtime,draw,settle,requests,events};
}
const posts=client=>client.requests.filter(request=>request.method==="POST");
const note=client=>renderedNodes(client.draw(),node=>node.type==="textarea"&&node.props["aria-label"]==="What you saw")[0];
const root=client=>renderedNodes(client.draw(),node=>node.props?.["data-judge-compare-modal"]!==undefined)[0];
const key=(name,tagName="DIV")=>({key:name,target:{tagName},ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,preventDefault(){},stopPropagation(){}});

test("Judge Compare plays both takes side by side, labelled by strength, with the question, the receipts' word and earlier verdicts in the pair's names",async()=>{
 const client=await mount();try{
  const tree=client.draw();
  assert.deepEqual(renderedNodes(tree,node=>node.type==="video").map(video=>video.props.src),[T1,T2].map(id=>`/api/lab/runs/${id}/playable`));
  const panes=renderedNodes(tree,node=>node.props?.["data-judge-compare-pane"]!==undefined);
  assert.deepEqual(panes.map(pane=>pane.props["data-judge-compare-pane"]),["A","B"]);
  assert.match(text(panes[0]),/A LoRA off strength 0/);assert.match(text(panes[1]),/B Full strength 1/);
  assert.match(text(tree),/Does it look like Bandwidth\?/);assert.match(text(tree),/Exactly one graph setting differs/);
  assert.match(text(tree),/You said: Full better · looks very good/);
  assert.ok(client.requests.some(request=>request.url===`/api/lab/verdicts?a=${T1}&b=${T2}`));
  for(const label of ["LoRA off better","Full better","About the same","Both bad"])renderedButton(tree,label);
  assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});

test("Judge Compare saves the verdict in the pair's names, A then B, then closes and Judge reads its receipts again",async()=>{
 const client=await mount();try{
  assert.equal(renderedButton(client.draw(),"Save verdict").props.disabled,true);
  await clickRendered(renderedButton(client.draw(),"Full better"));await client.settle();
  note(client).props.onChange({target:{value:"her face, hoops and curls"}});await client.settle();
  assert.equal(client.events.saved,0);
  await clickRendered(renderedButton(client.draw(),"Save verdict"));await client.settle();
  assert.deepEqual(posts(client).map(request=>request.body),[{a:T1,b:T2,verdict:"b-better",note:"her face, hoops and curls"}]);
  assert.equal(client.events.saved,1);assert.equal(client.events.closed,1);
 }finally{client.runtime.dispose();}
});

test("Judge Compare keeps a refused verdict open, says why, and tells Judge nothing was saved",async()=>{
 const client=await mount({post:()=>Response.json({error:"Take 22222222 was deleted permanently."},{status:410})});try{
  await clickRendered(renderedButton(client.draw(),"Both bad"));await client.settle();
  await clickRendered(renderedButton(client.draw(),"Save verdict"));await client.settle();
  assert.equal(posts(client).length,1);assert.match(text(client.draw()),/Take 22222222 was deleted permanently\./);
  assert.equal(client.events.saved,0);assert.equal(client.events.closed,0);
 }finally{client.runtime.dispose();}
});

test("Judge Compare's Back to Judge closes without a write, and More in Compare hands both takes, A first, to the full tool",async()=>{
 const client=await mount();try{
  await clickRendered(renderedButton(client.draw(),"More in Compare (wipe, flicker, 4 takes) →"));assert.deepEqual(client.events.compare,[[T1,T2]]);
  await clickRendered(renderedButton(client.draw(),"Back to Judge"));assert.equal(client.events.closed,1);
  assert.equal(posts(client).length,0);assert.equal(client.events.saved,0);
 }finally{client.runtime.dispose();}
 const bare=await mount({props:{onOpenInCompare:undefined}});try{
  assert.equal(renderedNodes(bare.draw(),node=>node.type==="button"&&/More in Compare/.test(renderedText(node))).length,0);
 }finally{bare.runtime.dispose();}
 const none=await mount({props:{a:null,b:null}});try{assert.equal(none.draw(),null);}finally{none.runtime.dispose();}
});

test("Judge Compare's F switches Fit and 1:1 for both takes, and the note box keeps its own keys",async()=>{
 const client=await mount();try{
  renderedButton(client.draw(),"Fit to the window (F)");
  root(client).props.onKeyDown(key("f","TEXTAREA"));await client.settle();renderedButton(client.draw(),"Fit to the window (F)");
  root(client).props.onKeyDown(key("f"));await client.settle();renderedButton(client.draw(),"1:1 · full size (F)");
  for(const video of renderedNodes(client.draw(),node=>node.type==="video"))assert.equal(video.props.style.objectFit,"none");
  root(client).props.onKeyDown(key("F"));await client.settle();renderedButton(client.draw(),"Fit to the window (F)");
  assert.equal(posts(client).length,0);
 }finally{client.runtime.dispose();}
});
