import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { readPhotoPreview } from "@/lib/forensics/photo-preview-read-server";
import { adoptedPhoto, photoCpu, photoId } from "./fixtures/photo-preview-adopted.mjs";

const moduleName="@/components/rnd/forensics/photo-preview";
const text=tree=>renderedText(tree).replace(/\s+/g," ").trim();
// The governed image renders through the zoom/pan ImageViewer (opaque here) or, read-only, a plain <img>; both carry src/width/height/alt/onError.
const images=tree=>renderedNodes(tree,node=>node.type==="img"||node.type==="opaque-component"&&node.props.component==="@/components/rnd/forensics/image-viewer:ImageViewer");
const buttons=tree=>renderedNodes(tree,node=>node.type==="button");
const copied=value=>JSON.parse(JSON.stringify(value)); // Match independent objects in HTTP JSON, not structuredClone aliasing.
async function panel(props){const runtime=await componentRuntime({mountEffects:true,clientModules:[moduleName]}),module=await runtime.load(moduleName);const render=()=>runtime.render(module.PhotoPreview,props);return{runtime,props,render,flush:async()=>{render();await runtime.flushEffects();return render();}};}
async function withFetch(run,responder=()=>Response.json({})){const original=globalThis.fetch,calls=[];globalThis.fetch=async(url,init={})=>{calls.push({url:String(url),init});return responder(String(url),init);};try{await run(calls);}finally{globalThis.fetch=original;}}
function propsFor(f){return{detail:copied(f.detail),evidenceId:f.evidence.id,analyzers:[{id:"native-frames",available:true,resources:{...photoCpu}}],refresh:async()=>{},onViewReceipt(){}};}
function withoutPreview(f){const props=propsFor(f);props.detail.receipts=[];props.detail.experiments=[];props.detail.attempts=[];return props;}

test("photo read-only context displays only the exact governed PNG and opens its preserved receipt without admission",async()=>{
 const f=await adoptedPhoto(),view=await readPhotoPreview(f.receipt.id,f.c.id),props=propsFor(f);props.readOnly=true;let opened="";props.onViewReceipt=id=>{opened=id;};
 await withFetch(async calls=>{const v=await panel(props),tree=await v.flush();assert.equal(calls.length,1);assert.equal(calls[0].url,`/api/forensics/photo/${f.receipt.id}?caseId=${f.c.id}`);assert.equal(calls[0].init.method,undefined);assert.equal(images(tree).length,1);assert.equal(images(tree)[0].props.src,view.preview.url);assert.equal(images(tree)[0].props.width,64);assert.equal(images(tree)[0].props.height,48);
  for(const hash of [f.evidence.original.sha256,view.nativeArtifact.sha256,view.preview.artifact.sha256,f.receipt.receiptSha256])assert.ok(text(tree).includes(hash));assert.equal(buttons(tree).some(b=>renderedText(b).includes("Prepare")),false);assert.equal(renderedNodes(tree,n=>["video","canvas","object","iframe"].includes(n.type)).length,0);
  await clickRendered(renderedButton(tree,"Open photo preview receipt"));assert.equal(opened,f.receipt.id);assert.equal(calls.length,1);v.runtime.dispose();
 },()=>Response.json(view));
});

test("photo preparation uses one explicit existing native-frames admission with the frozen source ordinal policy",async()=>{
 const f=await adoptedPhoto(),props=withoutPreview(f);let release;const admissions=[];props.onRunInspection=(id,parameters)=>{admissions.push({id,parameters});return new Promise(resolve=>{release=resolve;});};
 await withFetch(async calls=>{const v=await panel(props),tree=await v.flush();assert.equal(images(tree).length,0);assert.equal(calls.length,0);const button=renderedButton(tree,"Prepare governed photo preview");assert.equal(button.props.disabled,false);const first=button.props.onClick(),duplicate=button.props.onClick();assert.deepEqual(admissions,[{id:"native-frames",parameters:{streamIndex:0,frameOrdinals:[0]}}]);release();await Promise.all([first,duplicate]);assert.equal(calls.length,0);assert.match(text(v.render()),/One ordinary CPU native-frames inspection admitted/);v.runtime.dispose();});
});

test("standalone preparation reaches the ordinary case-bound experiment route and never an original media URL",async()=>{
 const f=await adoptedPhoto(),props=withoutPreview(f);let refreshed=0;props.refresh=async()=>{refreshed++;};
 await withFetch(async calls=>{const v=await panel(props),tree=await v.flush();await clickRendered(renderedButton(tree,"Prepare governed photo preview"));assert.equal(calls.length,1);const input=JSON.parse(calls[0].init.body);assert.equal(calls[0].url,"/api/forensics/experiments");assert.equal(calls[0].init.method,"POST");assert.deepEqual({...input,idempotencyKey:"generated"},{caseId:f.c.id,evidenceId:f.evidence.id,analyzerId:"native-frames",parameters:{streamIndex:0,frameOrdinals:[0]},idempotencyKey:"generated"});assert.match(input.idempotencyKey,/^[a-f0-9-]{36}$/);assert.equal(refreshed,1);assert.equal(images(v.render()).length,0);v.runtime.dispose();});
});

test("read-only, wrong receipt, unavailable, active and closed contexts cannot start photo preparation",async()=>{
 const f=await adoptedPhoto();
 await withFetch(async calls=>{
  for(const change of [p=>{p.readOnly=true;},p=>{p.pending=true;},p=>{p.detail.case.status="closed";},p=>{p.analyzers[0].available=false;},p=>{p.detail.evidence[0].original.byteLength=33554433;},p=>{p.detail.experiments=[copied(f.spec)];p.detail.attempts=[{...copied(f.attempt),status:"running"}];}]){
   const props=withoutPreview(f);change(props);let admitted=false;props.onRunInspection=async()=>{admitted=true;};const v=await panel(props),tree=await v.flush(),button=buttons(tree).find(b=>renderedText(b)==="Prepare governed photo preview");if(button){assert.equal(button.props.disabled,true);await button.props.onClick();}assert.equal(admitted,false);assert.equal(images(tree).length,0);v.runtime.dispose();
  }
  const props=propsFor(f);props.readOnly=true;props.receiptId=photoId(999);const v=await panel(props),tree=await v.flush();assert.equal(images(tree).length,0);assert.equal(buttons(tree).some(b=>renderedText(b).includes("Prepare")),false);v.runtime.dispose();assert.equal(calls.length,0);
 });
});

test("partial and failed receipts remain unavailable and do not promote their retained outputs into a display",async()=>{
 for(const completion of ["partial","failed"]){const f=await adoptedPhoto({completion});await withFetch(async calls=>{const props=propsFor(f);props.readOnly=true;const v=await panel(props),tree=await v.flush();assert.equal(images(tree).length,0);assert.equal(calls.length,0);assert.equal(buttons(tree).length,0);v.runtime.dispose();});}
});

test("HTTP substitutions of source, raw, display, conversion or URL are refused before any image is rendered",async()=>{
 const f=await adoptedPhoto(),view=await readPhotoPreview(f.receipt.id,f.c.id);
 const mutations=[v=>{v.evidence.original.sha256="f".repeat(64);},v=>{v.nativeArtifact={...v.nativeArtifact,sha256:"f".repeat(64)};},v=>{v.preview.artifact={...v.preview.artifact,id:photoId(999)};},v=>{v.frame.decodedOrdinal=1;},v=>{v.preview.sourceNativeSha256="f".repeat(64);},v=>{v.preview.conversion=["unrecorded transformation"];},v=>{v.preview.url=`/api/forensics/artifacts/${v.evidence.original.id}?caseId=${f.c.id}&display=png`;},v=>{v.preview.url="https://example.invalid/original.jpg";}];
 for(const[index,mutate]of mutations.entries()){const substituted=copied(view),before=JSON.stringify(substituted);mutate(substituted);assert.notEqual(JSON.stringify(substituted),before,`mutation${index} must change transport`);await withFetch(async calls=>{const v=await panel(propsFor(f)),tree=await v.flush();assert.equal(calls.length,1);assert.equal(images(tree).length,0,`mutation${index}`);assert.match(text(tree),/differs from the exact acquired source and sealed native receipt/,`mutation${index}`);assert.equal(buttons(tree).some(b=>renderedText(b).includes("Prepare")),false);v.runtime.dispose();},()=>Response.json(substituted));}
});

test("image-load refusal has no original-file fallback and changing cases aborts a pending photo read",async()=>{
 const f=await adoptedPhoto(),view=await readPhotoPreview(f.receipt.id,f.c.id);
 await withFetch(async calls=>{const v=await panel(propsFor(f)),tree=await v.flush();images(tree)[0].props.onError();assert.equal(images(v.render()).length,0);assert.match(text(v.render()),/retained display PNG could not be loaded/);assert.equal(calls.length,1);v.runtime.dispose();},()=>Response.json(view));
 let release;await withFetch(async calls=>{const props=propsFor(f),v=await panel(props);await v.flush();props.detail={...props.detail,case:{...props.detail.case,id:photoId(900)},evidence:[],experiments:[],receipts:[],attempts:[]};props.evidenceId="";await v.flush();assert.equal(calls[0].init.signal.aborted,true);release(Response.json(view));await v.runtime.flushEffects();assert.equal(images(v.render()).length,0);assert.equal(calls.length,1);v.runtime.dispose();},()=>new Promise(resolve=>{release=resolve;}));
});

test("accepted JPEG and pixel workbenches embed the same governed photo component and preserve the existing execution callback",async()=>{
 const f=await adoptedPhoto(),onRunInspection=async()=>{},props={...withoutPreview(f),onRunInspection};
 for(const[path,exportName]of [["@/components/rnd/forensics/jpeg-workbench","JpegWorkbench"],["@/components/rnd/forensics/pixel-workbench","PixelWorkbench"]]){const runtime=await componentRuntime({clientModules:[path]}),module=await runtime.load(path),tree=runtime.render(module[exportName],props),leaves=renderedNodes(tree,n=>n.type==="opaque-component"&&n.props.component?.endsWith("photo-preview:PhotoPreview"));assert.equal(leaves.length,1);assert.equal(leaves[0].props.detail,props.detail);assert.equal(leaves[0].props.evidenceId,f.evidence.id);assert.equal(leaves[0].props.onRunInspection,onRunInspection);runtime.dispose();}
});

test("a completed NOT_APPLICABLE JPEG inspection of audio does not offer a photo decoder job",async()=>{
 const f=await adoptedPhoto(),props=withoutPreview(f);props.detail.evidence[0].originalFilename="recording.wav";props.detail.evidence[0].declaredMime="audio/wav";
 props.detail.receipts=[{...copied(f.receipt),analyzer:{...f.receipt.analyzer,id:"jpeg-structure"},findings:[{id:"jpeg-applicability",kind:"observation",value:"NOT_APPLICABLE"}]}];
 await withFetch(async calls=>{const p=await panel(props),tree=await p.flush();assert.equal(tree,null);assert.equal(calls.length,0);p.runtime.dispose();});
});

test("the viewer receives the EXIF orientation the latest Metadata receipt for this exact original declares, never applied by default",async()=>{
 const f=await adoptedPhoto(),view=await readPhotoPreview(f.receipt.id,f.c.id),props=propsFor(f);
 const metadata=(n,sealedAt,orientation)=>({...copied(f.receipt),id:photoId(n),analyzer:{id:"metadata",version:"1"},completion:"complete",sealedAt,inputs:[copied(f.evidence.original)],outputs:[],
  findings:[{id:"embedded-metadata",kind:"observation",name:"embedded-metadata",value:[{"IFD0:Orientation":orientation,"IFD0:Make":"Example"}],unit:null,method:"forensics-cpu-reference/v1",scope:{},limitations:[],supportingEvidence:[],contradictingEvidence:[]}]});
 props.detail.receipts=[...props.detail.receipts,metadata(801,"2026-10-27T00:00:00.000Z",3),metadata(802,"2026-10-28T00:00:00.000Z",6)];
 await withFetch(async()=>{const v=await panel(props),tree=await v.flush(),viewer=images(tree);
  assert.equal(viewer.length,1);assert.equal(viewer[0].type,"opaque-component");assert.equal(viewer[0].props.src,view.preview.url);
  assert.equal(viewer[0].props.width,view.frame.width);assert.equal(viewer[0].props.height,view.frame.height);
  assert.equal(viewer[0].props.orientation,6,"the latest complete declaration for this original");assert.match(viewer[0].props.orientationSource,/IFD0:Orientation in Metadata receipt/);
  v.runtime.dispose();},()=>Response.json(view));
 props.detail.receipts=props.detail.receipts.filter(r=>r.analyzer.id!=="metadata");
 await withFetch(async()=>{const v=await panel(props),tree=await v.flush();assert.equal(images(tree)[0].props.orientation,null,"no inspected declaration, no orientation");v.runtime.dispose();},()=>Response.json(view));
});

test("a complete native-frames receipt of a PNG never requests the JPEG-only photo reader, says why and still opens its receipt",async()=>{
 // The governed photo reader refuses every non-JPEG original (HTTP 409), so a request for a PNG keyframe could only fail.
 const f=await adoptedPhoto(),view=await readPhotoPreview(f.receipt.id,f.c.id),asPng=p=>{p.detail.evidence[0].originalFilename="keyframe_00001_.png";p.detail.evidence[0].declaredMime="image/png";return p;};
 let opened="";const props=asPng(propsFor(f));props.onViewReceipt=id=>{opened=id;};
 await withFetch(async calls=>{const v=await panel(props),tree=await v.flush();
  assert.equal(calls.length,0,"no request to the JPEG-only reader");assert.equal(images(tree).length,0);
  assert.match(text(tree),/covers JPEG originals only, so it is not requested for this image\/png source/);
  assert.equal(buttons(tree).some(b=>renderedText(b).includes("Prepare")),false);
  await clickRendered(renderedButton(tree,"Open photo preview receipt"));assert.equal(opened,f.receipt.id);assert.equal(calls.length,0);v.runtime.dispose();
 },()=>Response.json(view));
 const report=asPng(propsFor(f));report.readOnly=true;report.receiptId=f.receipt.id;
 await withFetch(async calls=>{const v=await panel(report),tree=await v.flush();assert.equal(calls.length,0,"report context");assert.match(text(tree),/JPEG originals only/);v.runtime.dispose();},()=>Response.json(view));
 // A PNG-named source that a complete JPEG structure receipt found APPLICABLE is a JPEG hint: the reader is asked and decides.
 const hinted=asPng(propsFor(f));hinted.detail.receipts=[...hinted.detail.receipts,{...copied(f.receipt),id:photoId(803),analyzer:{...f.receipt.analyzer,id:"jpeg-structure"},completion:"complete",inputs:[copied(f.evidence.original)],findings:[{id:"jpeg-applicability",kind:"observation",value:"APPLICABLE"}]}];
 await withFetch(async calls=>{const v=await panel(hinted),tree=await v.flush();assert.equal(calls.length,1);assert.equal(calls[0].url,`/api/forensics/photo/${f.receipt.id}?caseId=${f.c.id}`);assert.equal(images(tree).length,0,"the served view names a JPEG-declared source, so it is refused");v.runtime.dispose();},()=>Response.json(view));
});
