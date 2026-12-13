"use client";
import { useEffect,useState } from "react";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabPrismPreview } from "@/lib/lab/lab-prism-preview";
/** Explicit detail read. It never starts inference, repairs historical Runs, or decides Stop. */
export function LabEarlyFaceObservations({run}:{run:LabRunListing}){
 const [opened,setOpened]=useState(false),[answer,setAnswer]=useState<LabPrismPreview|null>(null),[error,setError]=useState<{runId:string;message:string}|null>(null);
 useEffect(()=>{setOpened(false);setAnswer(null);setError(null);},[run.runId]);
 useEffect(()=>{
  if(!opened||!run.earlyFaceObservation?.requested)return;let current=true;const abort=new AbortController();
  void fetch(`/api/lab/runs/${encodeURIComponent(run.runId)}/preview`,{cache:"no-store",signal:abort.signal}).then(async response=>{const body=await response.json();if(!response.ok)throw new Error(body.error??`Observation read answered ${response.status}`);if(body.runId!==run.runId||body.owner!=="workflow-worker"||!body.observation)throw new Error("The response is not this Run's recorded worker observation.");if(current){setAnswer(body);setError(null);}}).catch(failure=>{if(current)setError({runId:run.runId,message:failure instanceof Error?failure.message:"Recorded observation unavailable."});});
  return()=>{current=false;abort.abort();};
 },[opened,run.runId,run.status,run.earlyFaceObservation?.revision,run.earlyFaceObservation?.stop?.decisionEventId,run.earlyFaceObservation?.stop?.request.state]);
 if(!run.earlyFaceObservation?.requested)return <p className="text-2xs text-muted">Early face measurements were not requested for this Run.</p>;
 const own=answer?.runId===run.runId?answer:null;
 return <details className="rounded border border-line p-2" open={opened} onToggle={event=>setOpened(event.currentTarget.open)}>
  <summary className="cursor-pointer text-meta">Early face measurements</summary>
  <div className="space-y-3 pt-2 text-2xs">
   <p className="text-muted">Approximate CPU frames, not final video. A detector result is not identity, frontalness, or a Stop recommendation. Reproduce and New seed preserve this Run’s exact requested instrument.</p>
   {error?.runId===run.runId&&<p role="alert">{error.message}</p>}
   {!own&&<p>Reading recorded observations…</p>}
   {own?.reason&&<p>{own.reason}</p>}
   {own?.observation?.stop?.mode==="stop-if-six-zero"&&<div className="space-y-1 rounded border border-line p-2">
    <p>Explicit Stop policy: all six approximate frames must have measured zero faces. Unavailable measurements continue rendering.</p>
    <p>{own.observation.stop.decision?"Six-zero decision recorded.":"No six-zero Stop decision recorded."} {own.observation.stop.requestState==="set-by-policy"?"Stop requested by policy.":own.observation.stop.requestState==="already-requested"?"Stop was already requested; this policy did not set the flag.":own.observation.stop.requestState==="pending"?"Decision recorded; no policy Stop request recorded.":own.observation.stop.requestState==="terminal-before-request"?"No policy Stop request was recorded before this Run finished.":"No policy Stop request recorded."}</p>
    {own.observation.stop.requestStateDerived&&<p>Request status is derived from the retained pending decision and the final Run outcome.</p>}
    <p>Run outcome: {own.observation.stop.outcome}. A decision or request flag does not prove that Comfy received an interrupt. A completed output is retained; this is not a face-quality or parity verdict.</p>
   </div>}
   {own?.observation?.callbacks.map(callback=><p key={callback.callbackIndex}>Step {callback.callbackIndex+1}: {callback.status}{callback.reason?` · ${callback.reason}`:""}</p>)}
   {own?.observation?.reports.map(report=><div key={report.callbackIndex} className="space-y-1">
    <p>Step {report.samplerStep} · {report.status}</p>
    {own.images.filter(image=>image.callbackIndex===report.callbackIndex).map(image=><img key={image.callbackIndex} src={image.png} alt={`Recorded approximate step ${image.step}, output frames 0, 60, 120`} className="h-auto w-full object-contain" />)}
    {report.faces?.frames.map(frame=><div key={frame.frame} className="space-y-1">
     <p>Frame {frame.frame} · {frame.width}×{frame.height}: {frame.status==="unavailable"?`unavailable · ${frame.reason}`:frame.faces.length?`${frame.faces.length} detector result(s)`:"detector returned no faces in this approximate frame"}</p>
     {frame.faces.map((face,index)=><p key={index} className="break-words font-mono">Box {index+1}: [{face.box.join(", ")}] · size {face.widthPx}×{face.heightPx} px · confidence {face.confidence} · {face.poseDeg?`yaw ${face.poseDeg.yaw}°, pitch ${face.poseDeg.pitch}°, roll ${face.poseDeg.roll}°`:"pose unavailable"}</p>)}
    </div>)}
    <p className="break-all text-muted">Policy SHA256 {report.authority.policySha256} · callback {report.callbackIndex} · source {report.tap?.sha256??"unavailable"}</p>
   </div>)}
  </div>
 </details>;
}
