import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime,renderedNodes,renderedButton,clickRendered,renderedText } from "./component-runtime.mjs";
import { adoptedAudioNavigation } from "./fixtures/audio-navigation-adopted.mjs";
import { readAudioNavigation } from "@/lib/forensics/audio-navigation-read-server";
const name="@/components/rnd/forensics/audio-navigation-workbench";
const control=(tree,label)=>{const rows=renderedNodes(tree,n=>n.props["aria-label"]===label);assert.equal(rows.length,1,label);return rows[0];};
test("marked interval listens/stops/loops existing whole WAVE and cancels on navigation without inspecting a new selection",async()=>{
  // Actual retained-output reader over a constructed custody fixture; audio
  // element lifecycle is a UI control, not native execution or real sound proof.
  const f=await adoptedAudioNavigation(),view=await readAudioNavigation(f.receipt.id,f.c.id),seal=JSON.stringify(f.receipt),oldFetch=globalThis.fetch,calls=[],anchors=[];
  globalThis.fetch=async(url,init={})=>{calls.push({url,init});assert.equal(init.method??"GET","GET");assert.equal(url,`/api/forensics/audio-navigation/${f.receipt.id}?caseId=${f.c.id}`);return Response.json(view);};
  const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:[name]});try{
    const {AudioNavigationWorkbench}=await runtime.load(name),props={detail:{case:f.c,evidence:[f.evidence],experiments:[f.spec],receipts:[f.receipt],attempts:[f.attempt],acquisitions:[],audit:[]},evidenceId:f.evidence.id,analyzers:[{id:"audio-navigation",available:true}],refresh:async()=>{},onViewReceipt(){},onSelectAnchor:v=>anchors.push(v),onRunInspection(){throw Error("Playback must never admit an inspection");}},draw=()=>runtime.render(AudioNavigationWorkbench,props),flush=async()=>{for(let i=0;i<5;i++){draw();await runtime.flushEffects();}};
    await flush();control(draw(),"Requested start sample").props.onChange({target:{value:"4"}});control(draw(),"Requested audio sample count").props.onChange({target:{value:"2"}});await flush();
    let plays=0,pauses=0;const element={currentTime:0,pause(){pauses++;},async play(){plays++;}};control(draw(),"Governed whole-recording audio display").props.ref.current=element;const rate=view.report.native.sampleRate;
    await clickRendered(renderedButton(draw(),"Listen to marked interval"));await new Promise(r=>setImmediate(r));assert.equal(element.currentTime,4/rate);assert.equal(plays,1);element.currentTime=6/rate;control(draw(),"Governed whole-recording audio display").props.onTimeUpdate({currentTarget:element});assert.ok(pauses>=1);assert.equal(renderedButton(draw(),"Stop marked playback").props.disabled,true);
    control(draw(),"Loop marked audio interval").props.onChange({target:{checked:true}});await clickRendered(renderedButton(draw(),"Listen to marked interval"));await new Promise(r=>setImmediate(r));element.currentTime=6/rate;control(draw(),"Governed whole-recording audio display").props.onTimeUpdate({currentTarget:element});assert.equal(element.currentTime,4/rate,"loop returns to the requested display position");assert.equal(renderedButton(draw(),"Stop marked playback").props.disabled,false);
    control(draw(),"Governed whole-recording audio display").props.onSeeked();element.currentTime=1/rate;control(draw(),"Governed whole-recording audio display").props.onSeeking({currentTarget:element});assert.equal(renderedButton(draw(),"Stop marked playback").props.disabled,true,"manual navigation cancels the marked interval");
    await clickRendered(renderedButton(draw(),"Listen to marked interval"));await new Promise(r=>setImmediate(r));control(draw(),"Requested start sample").props.onChange({target:{value:"2"}});await flush();assert.equal(renderedButton(draw(),"Stop marked playback").props.disabled,true,"editing annotation bounds cancels playback");
    await clickRendered(renderedButton(draw(),"Add finding at audio interval"));assert.equal(anchors.length,1);assert.equal(anchors[0].anchor.startSample,2);assert.equal(anchors[0].anchor.sampleCount,2);assert.match(renderedText(draw()),/OS\/browser playback is not sample-exact/);assert.equal(calls.length,1);assert.equal(JSON.stringify(f.receipt),seal);assert.notEqual(view.report.policy.startSample,4,"draft playback never substitutes the sealed selection");
  }finally{runtime.dispose();globalThis.fetch=oldFetch;}
});
test("marked playback stops from the animation-frame clock without waiting for timeupdate, cancels its watcher and warns of overrun",async()=>{
  const f=await adoptedAudioNavigation(),view=await readAudioNavigation(f.receipt.id,f.c.id),oldFetch=globalThis.fetch,oldRaf=globalThis.requestAnimationFrame,oldCancel=globalThis.cancelAnimationFrame,frames=new Map();let next=0;
  globalThis.fetch=async(url,init={})=>{assert.equal(init.method??"GET","GET");return Response.json(view);};
  globalThis.requestAnimationFrame=cb=>{frames.set(++next,cb);return next;};globalThis.cancelAnimationFrame=id=>{frames.delete(id);};
  const runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:[name]});try{
    const {AudioNavigationWorkbench}=await runtime.load(name),props={detail:{case:f.c,evidence:[f.evidence],experiments:[f.spec],receipts:[f.receipt],attempts:[f.attempt],acquisitions:[],audit:[]},evidenceId:f.evidence.id,analyzers:[{id:"audio-navigation",available:true}],refresh:async()=>{},onViewReceipt(){},onSelectAnchor(){},onRunInspection(){throw Error("Playback must never admit an inspection");}},draw=()=>runtime.render(AudioNavigationWorkbench,props),flush=async()=>{for(let i=0;i<5;i++){draw();await runtime.flushEffects();}return draw();};
    await flush();control(draw(),"Requested start sample").props.onChange({target:{value:"4"}});control(draw(),"Requested audio sample count").props.onChange({target:{value:"2"}});await flush();
    let pauses=0;const element={currentTime:0,pause(){pauses++;},async play(){}};control(draw(),"Governed whole-recording audio display").props.ref.current=element;const rate=view.report.native.sampleRate;
    await clickRendered(renderedButton(draw(),"Listen to marked interval"));await new Promise(r=>setImmediate(r));await flush();
    assert.ok(frames.size>=1,"marked playback watches the display clock every animation frame");
    const before=pauses;element.currentTime=6/rate;for(const [id,cb] of [...frames]){frames.delete(id);cb(0);}
    assert.ok(pauses>before,"the frame watcher stops at the marked end without any timeupdate event");
    await flush();assert.equal(renderedButton(draw(),"Stop marked playback").props.disabled,true);
    assert.equal(frames.size,0,"the frame watcher is cancelled once marked playback stops");
    assert.match(renderedText(control(draw(),"Marked playback timing warning")),/can run slightly past the marked end/);
  }finally{runtime.dispose();globalThis.fetch=oldFetch;globalThis.requestAnimationFrame=oldRaf;globalThis.cancelAnimationFrame=oldCancel;}
});
