import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");
const { labInsertTriggerAt, LAB_ADAPTER_PICKER_URL } = await import("@/lib/lab/lab-adapter-picker");

const OFFERS = labModeOffers("dgx-spark");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const I2V = OFFERS.find((offer) => offer.mode === "i2v");
const revisionOf = (packageId) => OFFERS.flatMap((offer) => offer.engines.flatMap((engine) => engine.packages)).find((entry) => entry?.packageId === packageId).revisionId;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const SHA = "ab".repeat(32);
const ADAPTER = {
  sha256: SHA,
  byteLength: 327287760,
  locator: `loras/cockpit/${SHA}.safetensors`,
  subject: "Bandwidth",
  engineFamily: "ltx25-22b",
  baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
  trigger: "probe",
  licence: "ltx-2.x-community",
  state: "candidate",
  stateReason: "imported",
  stateChangedAt: "2026-09-28T12:00:00.000Z",
  provenance: { path: "ai-toolkit/runs/smoke-int8convrot-f1/smoke-int8convrot-f1.safetensors", trainingRunId: "smoke-int8convrot-f1", checkpointStep: 30, datasetSha256: null, recipeSha256: null },
  header: { headerLength: 132040, tensors: 960, ranks: [32], dtypes: ["BF16"], targets: 480, audioTargets: 0, metadata: {} },
  keyMap: { source: "ComfyUI v0.34.0", bases: [] },
  importedAt: "2026-09-28T12:00:00.000Z",
};
const RUN_ID = "11111111-2222-4333-8444-555555555555";

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(adapters) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof body === "string" ? JSON.parse(body) : body ?? null });
    if (String(url) === LAB_ADAPTER_PICKER_URL) return Response.json({ adapters });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (String(url) === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: "b".repeat(64), ref: { filename: "b.png", subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1080 } });
    if (String(url) === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID, status: "queued", seed: 1, packageId: "x" }] }, { status: 202 });
    if (String(url) === `/api/lab/runs/${RUN_ID}`) return Response.json({ run: { runId: RUN_ID, status: "queued", packageId: "x", seed: 1, starred: false, createdAt: "2026-09-28T12:00:00Z", startedAt: null, finishedAt: null, relation: null }, intent: null, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function mount(mode, adapters = [ADAPTER], props = {}) {
  const requests = intercept(adapters);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"] });
  const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
  const draw = () => runtime.render(LabVideoTab, { mode, offer: mode === "i2v" ? I2V : T2V, offers: OFFERS, onOpenRun() {}, onCompare() {}, ...props });
  draw();
  await runtime.flushEffects();
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  return { runtime, draw, requests, settle: async () => { draw(); await runtime.flushEffects(); return draw(); } };
}

const field = (tree, predicate, label) => {
  const [node] = renderedNodes(tree, predicate);
  assert.ok(node, `no ${label}`);
  return node;
};
const promptBox = (client, mode) => field(client.draw(), (node) => node.props?.id === `lab-${mode}-prompt`, "prompt box");
const picker = (client) => field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Who's in it", "Who's in it");
const posted = (client) => client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
const insertButton = (client) => renderedNodes(client.draw(), (node) => node.type === "button" && /^Insert .*bndwdth.* at the cursor$/.test(text(node).trim()));

async function type(client, mode, value) {
  promptBox(client, mode).props.onChange({ target: { value, selectionStart: value.length, selectionEnd: value.length } });
  return client.settle();
}


/* The attention lane routes to v4's ComfyUI v0.45.0 runtime revision (2026-11-11). */
const ID="ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045";
const PROMPT="  probe walks\r\n😀  ";
const SPANS=' [{ "text":"probe", "startUtf16":2,"endUtf16":7 }] ';
const SELECTION={attentionSpans:SPANS,attentionStage1Block:0,attentionStage1Callback:0,attentionStage1Rows:' [0, 7] ',attentionStage2Block:47,attentionStage2Callback:2,attentionStage2Rows:'[8]'};
const input=(c,id)=>field(c.draw(),n=>n.props?.id===`lab-t2v-selection-${id}`,id);
const change=async(c,id,value)=>{input(c,id).props.onChange({target:{value:String(value)}});await c.settle();};
const lane=async(c,value)=>{field(c.draw(),n=>n.type==='select'&&n.props['aria-label']==='Lane','Lane').props.onChange({target:{value}});await c.settle();};
async function prepare(c){await type(c,'t2v',PROMPT);picker(c).props.onChange({target:{value:SHA}});await c.settle();await lane(c,'attention');}
async function fill(c){for(const [id,value] of Object.entries(SELECTION))await change(c,id,value);}
test('attention form requires seven explicit selections and submits exact JSON only on Render',async()=>{
 const c=await mount('t2v');try{
  assert.equal(renderedNodes(c.draw(),n=>n.props?.['aria-label']==='Sparse attention selection').length,0);
  await prepare(c);assert.equal(posted(c).length,0);
  for(const id of Object.keys(SELECTION))assert.equal(input(c,id).props.value,'',id);
  assert.equal(renderedButton(c.draw(),'Render').props.disabled,true);
  for(const [id,value] of Object.entries(SELECTION)){await change(c,id,value);if(id!=='attentionStage2Rows')assert.equal(renderedButton(c.draw(),'Render').props.disabled,true,id);}
  assert.equal(renderedButton(c.draw(),'Render').props.disabled,false);
  assert.equal(renderedNodes(c.draw(),n=>n.type==='input'&&n.props.type==='checkbox').length,0,'no early-face policy offered here');
  await clickRendered(renderedButton(c.draw(),'Render'));assert.equal(posted(c).length,1);
  const b=posted(c)[0].body;assert.equal(b.packageId,ID);assert.equal(b.expectedRevision,revisionOf(ID));assert.equal(b.prompt,PROMPT);assert.equal(b.earlyFaceObservation,undefined);
  for(const [id,value]of Object.entries(SELECTION))assert.equal(b.slotValues[id],value,id);
  assert.equal(b.slotValues.adapter,`cockpit/${SHA}.safetensors`);
 }finally{c.runtime.dispose();}
});
test('attention prompt edits and shortened ladder invalidate rather than rewriting selection; leaving clears all seven values',async()=>{
 const c=await mount('t2v');try{await prepare(c);await fill(c);
  await type(c,'t2v','x'+PROMPT);assert.equal(input(c,'attentionSpans').props.value,SPANS);assert.equal(renderedButton(c.draw(),'Render').props.disabled,true);
  await type(c,'t2v',PROMPT);assert.equal(renderedButton(c.draw(),'Render').props.disabled,false);
  // Explicit numeric zero exists only after entry; clearing it must not coerce to zero.
  await change(c,'attentionStage1Block','');assert.equal(input(c,'attentionStage1Block').props.value,'');assert.equal(renderedButton(c.draw(),'Render').props.disabled,true);
  await change(c,'attentionStage1Block',0);
  await clickRendered(field(c.draw(),n=>n.type==='button'&&text(n).startsWith('Levers ·'),'Levers')); await c.settle();
  const {LTX25_LAB_STAGE2_LADDERS}=await import('@/lib/comfy/ltx25-lab-packages');
  const ladder=field(c.draw(),n=>n.props?.id==='lab-t2v-knob-stage2Ladder','stage2 ladder');
  const short=LTX25_LAB_STAGE2_LADDERS.find(x=>(x.sigmas.match(/[-+]?(?:\d*\.*\d+)/g)||[]).length===3);
  ladder.props.onChange({target:{value:String(LTX25_LAB_STAGE2_LADDERS.indexOf(short))}});await c.settle();assert.equal(input(c,'attentionStage2Callback').props.value,'2');assert.equal(input(c,'attentionStage2Callback').props.max,1);assert.equal(renderedButton(c.draw(),'Render').props.disabled,true);
  await change(c,'attentionStage2Callback',1);assert.equal(renderedButton(c.draw(),'Render').props.disabled,false);
  await lane(c,'two-stage');await lane(c,'attention');for(const id of Object.keys(SELECTION))assert.equal(input(c,id).props.value,'');assert.equal(posted(c).length,0);
 }finally{c.runtime.dispose();}
});
test('new-seed and one-change constructors retain raw selection strings; JSON ladder values are not split into numbers',async(t)=>{
 const runtime=await componentRuntime({clientModules:['@/components/rnd/lab/change-one-thing']});t.after(()=>runtime.dispose());
 const {labNewSeedBody}=await runtime.load('@/components/rnd/lab/use-lab-run-actions');
 const {labChangeOneThingRequest}=await runtime.load('@/components/rnd/lab/change-one-thing');
 const {labLadderArmsFromForm,labLadderKnobChoices}=await import('@/lib/lab/lab-ladder-form');
 const intent={mode:'t2v',packageId:ID,expectedRevision:revisionOf(ID),prompt:PROMPT,negativePrompt:null,inputs:[],slotValues:SELECTION,seed:77};
 assert.deepEqual(labNewSeedBody(intent,RUN_ID,424242).slotValues,SELECTION);
 assert.deepEqual(labChangeOneThingRequest(RUN_ID,intent,'seed',{seed:424242}).slotValues,SELECTION);
 const offered=OFFERS.flatMap(o=>o.engines.flatMap(e=>e.packages)).find(p=>p?.packageId===ID);
 for(const id of ['attentionSpans','attentionStage1Rows']){
  const choice=labLadderKnobChoices(ID,offered.slots).find(x=>x.knob===`slot:${id}`);
  const raw=id==='attentionSpans'?SPANS:' [0, 7] ';
  const parsed=labLadderArmsFromForm({choice,packageId:ID,picked:[],typed:raw,baseValue:'different'});
  assert.equal(parsed.arms[0].value,raw);assert.equal(parsed.arms.length,1);
  assert.match(labLadderArmsFromForm({choice,packageId:ID,picked:[],typed:'[invalid]',baseValue:'different'}).refusal,/JSON array/);
 }
});

test('mounted ladder JSON control sends one exact array per arm only after explicit Preview',async(t)=>{
 const requests=[],before=globalThis.fetch;
 globalThis.fetch=async(url,init={})=>{url=String(url);requests.push({url,method:init.method??'GET',body:init.body?JSON.parse(init.body):null});
  if(url==='/api/lab/ladders?limit=50')return Response.json({ladders:[],templates:[]});
  if(url.startsWith('/api/lab/runs?ids='))return Response.json({runs:[{runId:RUN_ID,mode:'t2v',packageId:ID,seed:77,status:'succeeded',promptPreview:PROMPT,tags:[],output:null}]});
  if(url===`/api/lab/runs/${RUN_ID}`)return Response.json({run:{runId:RUN_ID,mode:'t2v',packageId:ID,seed:77,status:'succeeded',prompt:PROMPT,output:null},intent:{slotValues:SELECTION}});
  if(url==='/api/lab/ladders'&&init.method==='POST')return Response.json({error:'synthetic planner boundary, no admission'},{status:400});
  throw Error(`Unexpected ${init.method??'GET'} ${url}`);};t.after(()=>{globalThis.fetch=before;});
 const runtime=await componentRuntime({mountEffects:true,clientModules:['@/components/rnd/lab/ladders-tab']});t.after(()=>runtime.dispose());
 const {LabLaddersTab}=await runtime.load('@/components/rnd/lab/ladders-tab');
 const draw=()=>runtime.render(LabLaddersTab,{offers:OFFERS,baseRunIds:[RUN_ID],onOpenRun(){},onCompare(){}});
 const settle=async()=>{draw();await runtime.flushEffects();return draw();};await settle();await settle();await settle();
 await clickRendered(field(draw(),n=>n.type==='button'&&n.props?.role==='radio'&&renderedText(n).trim().startsWith('Another setting'),'Another setting'));await settle();
 field(draw(),n=>n.props?.['aria-label']==='Knob to step','Knob').props.onChange({target:{value:'slot:attentionStage1Rows'}});await settle();
 const box=field(draw(),n=>n.type==='textarea'&&n.props['aria-label']==='JSON values to try','JSON ladder control');box.props.onChange({target:{value:' [1, 2] \n [3] '}});await settle();
 assert.equal(requests.filter(x=>x.method==='POST').length,0);await clickRendered(renderedButton(draw(),'Check the plan'));
 const posts=requests.filter(x=>x.method==='POST');assert.equal(posts.length,1);assert.equal(posts[0].body.dryRun,true);assert.deepEqual(posts[0].body.arms,[{knob:'slot:attentionStage1Rows',value:' [1, 2] '},{knob:'slot:attentionStage1Rows',value:' [3] '}]);
 assert.equal(renderedNodes(draw(),n=>n.type==='button'&&/^Start \d+ renders$/.test(renderedText(n).trim())).length,0,'a refused plan offers no Start');
});
