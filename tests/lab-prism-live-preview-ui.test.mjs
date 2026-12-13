import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
const moduleName = "@/components/rnd/lab/prism-live-preview";
const answer = runId => ({ runId, promptId: runId, status: "available", source: "live-unsealed-callback-x0", reason: null, images: [{ step: 2, callbackIndex: 1, sha256: "a".repeat(64), png: "data:image/png;base64,AA==", latentFrames: [0,8,15] }] });

test("live card reads RGB before CPU, hides old Run pictures immediately and cancels late work", async () => {
  const beforeFetch = globalThis.fetch, beforeEvents = globalThis.EventSource, calls = [], streams = [], deferred = [];
  globalThis.EventSource = class { constructor(url) { this.url = url; streams.push(this); } close() { this.closed = true; } };
  globalThis.fetch = async (url, init) => { calls.push({url:String(url),init}); return new Promise(resolve=>deferred.push({url:String(url),resolve})); };
  const runtime = await componentRuntime({mountEffects:true,clientModules:[moduleName]});
  try {
    const {LabPrismLivePreview}=await runtime.load(moduleName);
    const draw=runId=>runtime.render(LabPrismLivePreview,{runId});
    draw("first");await runtime.flushEffects();assert.equal(calls.length,1);
    deferred.shift().resolve(Response.json(answer("first")));await runtime.flushEffects();
    assert.equal(renderedNodes(draw("first"),n=>n.type==="img").length,1,"RGB remains visible while CPU work is pending");
    assert.match(renderedText(draw("first")),/Preparing CPU preview/);
    assert.match(calls[1].url,/depiction=tiny&callback=1&sha256=a{64}/);
    streams[0].onmessage({data:JSON.stringify({type:"progress",data:{prompt_id:"other",node:"1023",value:3}})});assert.equal(calls.length,2);
    streams[0].onmessage({data:JSON.stringify({type:"progress",data:{prompt_id:"first",node:"1023",value:3}})});assert.equal(calls.length,3);
    assert.equal(renderedNodes(draw("second"),n=>n.type==="img").length,0);
    await runtime.flushEffects();assert.equal(streams[0].closed,true);assert.ok(calls.slice(0,3).every(c=>c.init.signal.aborted));
    deferred.shift().resolve(Response.json(answer("first")));deferred.shift().resolve(Response.json(answer("first")));await runtime.flushEffects();
    assert.equal(renderedNodes(draw("second"),n=>n.type==="img").length,0);
    deferred.shift().resolve(Response.json({...answer("second"),images:[],status:"waiting",reason:"Callback missing."}));await runtime.flushEffects();
    assert.match(renderedText(draw("second")),/Callback missing/);
    assert.ok(calls.every(c=>c.url.includes("/preview")&&!c.init.method));
  }finally{runtime.dispose();globalThis.fetch=beforeFetch;globalThis.EventSource=beforeEvents;}
});

test("CPU preview failure preserves RGB and retries only a newly observed callback, never the same source", async () => {
  const beforeFetch=globalThis.fetch,beforeEvents=globalThis.EventSource,calls=[],streams=[],deferred=[];
  globalThis.EventSource=class{constructor(){streams.push(this)}close(){}};
  globalThis.fetch=async(url,init)=>{calls.push({url:String(url),init});return new Promise(resolve=>deferred.push(resolve))};
  const runtime=await componentRuntime({mountEffects:true,clientModules:[moduleName]});
  try{
    const {LabPrismLivePreview}=await runtime.load(moduleName);const draw=()=>runtime.render(LabPrismLivePreview,{runId:"own"});
    const notice=()=>streams[0].onmessage({data:JSON.stringify({type:"progress",data:{prompt_id:"own",node:"1023",value:3}})});
    draw();await runtime.flushEffects();deferred.shift()(Response.json(answer("own")));await runtime.flushEffects();
    deferred.shift()(Response.json({error:"CPU timeout; RGB retained."},{status:503}));await runtime.flushEffects();
    assert.equal(renderedNodes(draw(),n=>n.type==="img").length,1);assert.match(renderedText(draw()),/CPU preview unavailable/);assert.ok(renderedNodes(draw(),n=>/CPU timeout/.test(n.props?.title??"")).length);
    notice();deferred.shift()(Response.json(answer("own")));await runtime.flushEffects();assert.equal(calls.filter(c=>c.url.includes("depiction=tiny")).length,1);
    const two=answer("own");two.images.push({...two.images[0],step:3,callbackIndex:2,sha256:"b".repeat(64)});
    notice();deferred.shift()(Response.json(two));await runtime.flushEffects();
    assert.match(calls.at(-1).url,/callback=2&sha256=b{64}/);
    const improved=structuredClone(two);improved.images[1].tiny={outputFrames:[0,60,120]};
    deferred.shift()(Response.json(improved));await runtime.flushEffects();
    const pictures=renderedNodes(draw(),n=>n.type==="img");assert.equal(pictures[0].props.style.imageRendering,"pixelated");assert.equal(pictures[1].props.style.imageRendering,"auto");
    assert.match(renderedText(draw()),/output frames 0, 60, 120/);assert.match(renderedText(draw()),/not final VAE frames or a face check/);
    assert.equal(calls.filter(c=>c.url.includes("depiction=tiny")).length,2);
  }finally{runtime.dispose();globalThis.fetch=beforeFetch;globalThis.EventSource=beforeEvents;}
});

test("Prism card Stop sends only exact durable job id through queue owner and respects refusal", async () => {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => { calls.push({url,init}); return Response.json({error:"Stop refused."},{status:409}); };
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  try {
    const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
    const run = {runId:"owned",packageId:"ltx25-lab-prism-i2v-two-stage",status:"running",starred:false,seed:1,prompt:"exact",output:null};
    const draw = () => runtime.render(LabRunCard, {run});
    await clickRendered(renderedButton(draw(), "Stop"));
    assert.equal(calls.length,1); assert.equal(calls[0].url,"/api/queue");
    assert.deepEqual(JSON.parse(calls[0].init.body),{action:"kill",jobId:"owned"});
    assert.match(renderedText(draw()),/Stop refused/);
  } finally { runtime.dispose(); globalThis.fetch = original; }
});


test("Stop rejects a 200 no-target response and acknowledges true without claiming a running job stopped", async () => {
  const previous = globalThis.fetch, calls = []; let settle;
  globalThis.fetch = async (url, init) => { calls.push({url,init}); return new Promise(resolve => { settle = resolve; }); };
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  try {
    const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
    let run = {runId:"first",packageId:"ltx25-lab-prism-a2v",status:"running",starred:false,seed:1,prompt:"exact",output:null};
    const draw = () => runtime.render(LabRunCard, {run});
    const refused = clickRendered(renderedButton(draw(), "Stop"));
    assert.equal(renderedButton(draw(), "Stopping…").props.disabled, true);
    settle(Response.json({killed:false})); await refused;
    assert.match(renderedText(draw()), /No active queue item accepted Stop/);
    assert.equal(renderedButton(draw(), "Stop").props.disabled, false);
    const accepted = clickRendered(renderedButton(draw(), "Stop")); settle(Response.json({killed:true})); await accepted;
    assert.equal(run.status,"running"); assert.equal(renderedButton(draw(), "Stop requested").props.disabled,true);
    await renderedButton(draw(), "Stop requested").props.onClick(); assert.equal(calls.length,2,"acknowledged Stop cannot dispatch twice");
    run = {...run,runId:"second"}; assert.equal(renderedButton(draw(), "Stop").props.disabled,false,"acknowledgment belongs to only one Run");
    run = {...run,status:"succeeded"}; assert.equal(renderedNodes(draw(), n => n.type === "button" && /Stop/.test(renderedText(n))).length,0);
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});


test("a terminal Lab card unmounts its pending CPU preview while Stop remains independently usable", async () => {
  const beforeFetch=globalThis.fetch,beforeEvents=globalThis.EventSource,calls=[];let resolveTiny;
  globalThis.EventSource=class{close(){}};
  globalThis.fetch=async(url,init={})=>{calls.push({url:String(url),init});if(url==="/api/queue")return Response.json({killed:true});if(String(url).includes("depiction=tiny"))return new Promise(resolve=>{resolveTiny=resolve});return Response.json(answer("own"));};
  const runtime=await componentRuntime({mountEffects:true,clientModules:["@/components/rnd/lab/run-card",moduleName]});
  try{
    const {LabRunCard}=await runtime.load("@/components/rnd/lab/run-card");let run={runId:"own",packageId:"ltx25-lab-prism-i2v-two-stage",status:"running",starred:false,seed:1,prompt:"exact",output:null};
    const draw=()=>runtime.render(LabRunCard,{run});draw();await runtime.flushEffects();assert.ok(resolveTiny);
    await clickRendered(renderedButton(draw(),"Stop"));assert.equal(renderedButton(draw(),"Stop requested").props.disabled,true);
    assert.ok(calls.some(c=>c.url==="/api/queue"));
    run={...run,status:"succeeded"};draw();await runtime.flushEffects();assert.equal(calls.find(c=>c.url.includes("depiction=tiny")).init.signal.aborted,true);
    resolveTiny(Response.json(answer("own")));await runtime.flushEffects();assert.equal(renderedNodes(draw(),n=>n.props?.["aria-label"]==="Early motion preview").length,0);
  }finally{runtime.dispose();globalThis.fetch=beforeFetch;globalThis.EventSource=beforeEvents;}
});


test("identical tensor hashes at distinct callback indices receive separately attributed CPU depictions", async () => {
  const beforeFetch=globalThis.fetch,beforeEvents=globalThis.EventSource,calls=[],deferred=[];
  globalThis.EventSource=class{close(){}};
  globalThis.fetch=async(url,init)=>{calls.push({url:String(url),init});return new Promise(resolve=>deferred.push(resolve))};
  const runtime=await componentRuntime({mountEffects:true,clientModules:[moduleName]});
  try{
    const {LabPrismLivePreview}=await runtime.load(moduleName);const draw=()=>runtime.render(LabPrismLivePreview,{runId:"own"});
    const two=answer("own");two.images.push({...two.images[0],step:3,callbackIndex:2});
    draw();await runtime.flushEffects();deferred.shift()(Response.json(two));await runtime.flushEffects();
    assert.match(calls.at(-1).url,/callback=1&sha256=a{64}/);
    const first=structuredClone(two);first.images[0].tiny={outputFrames:[0,60,120]};first.images[0].png="data:image/png;base64,AQ==";
    deferred.shift()(Response.json(first));await runtime.flushEffects();
    assert.equal(calls.filter(c=>c.url.includes("depiction=tiny")).length,2);
    assert.match(calls.at(-1).url,/callback=2&sha256=a{64}/);
    const second=structuredClone(two);second.images[1].tiny={outputFrames:[0,60,120]};second.images[1].png="data:image/png;base64,Ag==";
    deferred.shift()(Response.json(second));await runtime.flushEffects();
    const pictures=renderedNodes(draw(),n=>n.type==="img");
    assert.deepEqual(pictures.map(n=>n.props.src),[first.images[0].png,second.images[1].png]);
    assert.match(pictures[0].props.alt,/step 2 CPU decode/);assert.match(pictures[1].props.alt,/step 3 CPU decode/);
    assert.equal(calls.length,3,"one RGB read and exactly one CPU request per callback/hash pair");
  }finally{runtime.dispose();globalThis.fetch=beforeFetch;globalThis.EventSource=beforeEvents;}
});
