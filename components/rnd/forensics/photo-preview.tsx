"use client";
import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import { isPhotoPreviewSpec, PHOTO_PREVIEW_ANCESTRY, PHOTO_PREVIEW_CONVERSION, PHOTO_PREVIEW_LIMITS, PHOTO_PREVIEW_POLICY, type PhotoPreviewView } from "@/lib/forensics/photo-preview-types";
import { ImageViewer } from "./image-viewer";
import { isOrientation, type Orientation } from "./image-viewer-geometry";
import type { MediaAnchorFocus, MediaAnchorSelection } from "./investigator-media-selection";
import styles from "./photo-preview.module.css";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA=/^[a-f0-9]{64}$/;
function same(a:unknown,b:unknown):boolean { if(a===null || b===null || typeof a!=="object" || typeof b!=="object")return a===b;if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]));const keys=Object.keys(a).sort();return same(keys,Object.keys(b).sort())&&keys.every(k=>same((a as Record<string,unknown>)[k],(b as Record<string,unknown>)[k])); }
/** Only a server-verified, sealed native-frames PNG may become an image URL. */
export function photoPreviewUrl(view:PhotoPreviewView):string|null {
  try {
    const {evidence,specification:s,receipt:r,frame:f,nativeArtifact:n,preview:p}=view;
    if(view.schema!=="forensic-photo-preview-view/v1" || !UUID.test(evidence.caseId) || !UUID.test(r.id) || r.caseId!==evidence.caseId || r.completion!=="complete" || r.analyzer.id!=="native-frames" || !isPhotoPreviewSpec(s)
      || s.caseId!==evidence.caseId || r.experimentId!==s.id || r.specSha256!==s.specSha256 || !same(r.analyzer,s.analyzer) || !same(s.inputs[0].artifact,evidence.original) || s.inputs[0].evidenceId!==evidence.id || !same(r.inputs,[evidence.original])
      || f.sourceEvidenceId!==evidence.id || f.streamIndex!==0 || f.decodedOrdinal!==0 || !SHA.test(f.outputSha256) || f.outputSha256!==n.sha256 || n.role!=="native-decoded" || n.storage!=="derived" || !r.outputs.some(a=>same(a,n))
      || !Number.isSafeInteger(f.width) || !Number.isSafeInteger(f.height) || f.width<1 || f.height<1 || f.width*f.height>PHOTO_PREVIEW_LIMITS.maxPixels || f.orientation.autoRotation!==false
      || !p || !UUID.test(p.artifact.id) || !SHA.test(p.artifact.sha256) || p.artifact.role!=="display-proxy" || p.artifact.storage!=="derived" || !r.outputs.some(a=>same(a,p.artifact)) || p.sourceNativeSha256!==f.outputSha256
      || p.width!==f.width || p.height!==f.height || p.displayOnly!==true || p.ancestry!==PHOTO_PREVIEW_ANCESTRY || !same(p.conversion,PHOTO_PREVIEW_CONVERSION))return null;
    const url=`/api/forensics/artifacts/${p.artifact.id}?caseId=${evidence.caseId}&display=png`;
    return p.url===url?url:null;
  }catch{return null;}
}
/** The EXIF orientation the latest complete Metadata receipt for this exact original
 * declares. A declaration only: display may follow it, native measurements never do. */
export function declaredOrientation(detail:ForensicCaseView,evidenceId:string):{orientation:Orientation|null;source?:string} {
  const evidence=detail.evidence.find(e=>e.caseId===detail.case.id&&e.id===evidenceId);
  const receipt=evidence&&detail.receipts.filter(r=>r.caseId===detail.case.id&&r.analyzer.id==="metadata"&&r.completion==="complete"&&r.inputs.some(a=>same(a,evidence.original))).sort((a,b)=>b.sealedAt.localeCompare(a.sealedAt))[0];
  const items=receipt?.findings.find(f=>f.id==="embedded-metadata")?.value;
  if(!receipt||!Array.isArray(items))return {orientation:null};
  for(const item of items){
    if(!item||typeof item!=="object"||Array.isArray(item))continue;
    const record=item as Record<string,unknown>;
    for(const key of ["IFD0:Orientation","XMP-tiff:Orientation"])if(isOrientation(record[key]))return {orientation:record[key] as Orientation,source:`${key} in Metadata receipt ${receipt.id.slice(0,8)}`};
  }
  return {orientation:null};
}
export interface PhotoPreviewProps {
  detail:ForensicCaseView; evidenceId:string; readOnly?:boolean; receiptId?:string; analyzers?:readonly ForensicAnalyzerStatus[]; pending?:boolean;
  refresh?:()=>Promise<void>; onViewReceipt?:(id:string)=>void;
  onRunInspection?:(analyzerId:string,parameters:Record<string,unknown>)=>Promise<void>;
  onSelectAnchor?:(selection:MediaAnchorSelection)=>void; focusAnchor?:MediaAnchorFocus|null;
}
export function PhotoPreview({detail,evidenceId,readOnly=false,receiptId,analyzers=[],pending=false,refresh,onViewReceipt,onRunInspection,onSelectAnchor,focusAnchor}:PhotoPreviewProps) {
  const evidence=detail.evidence.find(e=>e.caseId===detail.case.id&&e.id===evidenceId),native=analyzers.find(a=>a.id==="native-frames");
  const specs=detail.experiments.filter(s=>s.caseId===detail.case.id&&s.analyzer.id==="native-frames"&&s.inputs.some(i=>i.evidenceId===evidenceId));
  const candidates=detail.receipts.filter(r=>r.caseId===detail.case.id&&r.analyzer.id==="native-frames"&&(!readOnly||r.completion==="complete")&&specs.some(s=>s.id===r.experimentId&&isPhotoPreviewSpec(s)&&s.inputs[0].evidenceId===evidenceId&&same(s.inputs[0].artifact,evidence?.original))).sort((a,b)=>b.sealedAt.localeCompare(a.sealedAt));
  const [choice,setChoice]=useState(""),[view,setView]=useState<PhotoPreviewView|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[imageFailed,setImageFailed]=useState(false),[message,setMessage]=useState("");
  const inFlight=useRef(false),selected=receiptId!==undefined?candidates.find(r=>r.id===receiptId):candidates.find(r=>r.id===choice)??candidates.find(r=>r.completion==="complete")??candidates[0],selectedId=selected?.id??"";
  const current=view?.evidence.id===evidenceId&&view.evidence.caseId===detail.case.id&&view.receipt.id===selectedId?view:null,url=current&&photoPreviewUrl(current);
  const orientation=declaredOrientation(detail,evidenceId);
  const focus=focusAnchor?.anchor.kind==="image-region"&&focusAnchor.source.evidenceId===evidenceId&&same(focusAnchor.source.artifact,evidence?.original)?focusAnchor:null;
  useEffect(()=>{if(focus&&!readOnly&&candidates.some(r=>r.id===focus.anchor.receipt.receiptId&&r.receiptSha256===focus.anchor.receipt.receiptSha256))setChoice(focus.anchor.receipt.receiptId);},[focus?.token]);
  const imageFocus=focus?.anchor.kind==="image-region"&&current&&focus.anchor.receipt.receiptId===current.receipt.id&&focus.anchor.receipt.receiptSha256===current.receipt.receiptSha256&&same(focus.anchor.nativeArtifact,current.nativeArtifact)&&same(focus.anchor.displayArtifact,current.preview.artifact)?{token:focus.token,region:{left:focus.anchor.rectangle.x,top:focus.anchor.rectangle.y,right:focus.anchor.rectangle.x+focus.anchor.rectangle.width,bottom:focus.anchor.rectangle.y+focus.anchor.rectangle.height}}:null;
  const hintedJPEG=!!evidence&&(evidence.declaredMime?.toLowerCase()==="image/jpeg"||/\.jpe?g$/i.test(evidence.originalFilename)||detail.receipts.some(r=>r.analyzer.id==="jpeg-structure"&&r.completion==="complete"&&r.findings.some(f=>f.id==="jpeg-applicability"&&f.value==="APPLICABLE")&&r.inputs.some(a=>same(a,evidence.original))));
  const active=detail.attempts.some(a=>["queued","running"].includes(a.status)&&specs.some(s=>s.id===a.experimentId));
  const canPrepare=!readOnly&&!!evidence&&hintedJPEG&&evidence.original.byteLength<=PHOTO_PREVIEW_LIMITS.maxSourceBytes&&detail.case.status==="open"&&native?.available===true&&native.resources.gpu===false&&!active&&!busy&&!pending&&(!selected||selected.completion!=="complete");
  // The governed reader serves JPEG originals only (photo-preview-read-server). A native-frames receipt of another image
  // (a PNG keyframe) is still listed and openable, but its display is never requested: that request could only be refused.
  useEffect(()=>{setView(null);setError("");setImageFailed(false);if(!selectedId||selected?.completion!=="complete"||!hintedJPEG)return;const controller=new AbortController();
    void fetch(`/api/forensics/photo/${selectedId}?caseId=${detail.case.id}`,{cache:"no-store",signal:controller.signal}).then(async response=>{const value=await response.json();if(!response.ok)throw Error(typeof value.error==="string"?value.error:"Governed photo preview unavailable.");const found=value as PhotoPreviewView;if(!evidence||!same(found.evidence,evidence)||!same(found.receipt,selected)||!photoPreviewUrl(found))throw Error("Governed photo preview differs from the exact acquired source and sealed native receipt.");if(!controller.signal.aborted)setView(found);}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:String(e));});
    return()=>controller.abort();
  },[detail.case.id,evidenceId,selectedId,selected?.receiptSha256,hintedJPEG]);
  async function prepare(){if(!canPrepare||inFlight.current)return;inFlight.current=true;setBusy(true);setError("");setMessage("");try{const parameters={streamIndex:PHOTO_PREVIEW_POLICY.streamIndex,frameOrdinals:[...PHOTO_PREVIEW_POLICY.frameOrdinals]};
    if(onRunInspection)await onRunInspection("native-frames",parameters);
    else {const response=await fetch("/api/forensics/experiments",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({caseId:detail.case.id,evidenceId,analyzerId:"native-frames",parameters,idempotencyKey:crypto.randomUUID()})});const value=await response.json();if(!response.ok)throw Error(typeof value.error==="string"?value.error:"Photo display preparation refused.");await refresh?.();}
    setChoice("");setMessage("One ordinary CPU native-frames inspection admitted. History retains cancellation, settlement and its sealed receipt.");
  }catch(e){setError(e instanceof Error?e.message:String(e));}finally{inFlight.current=false;setBusy(false);}}
  if(!evidence||!hintedJPEG&&!candidates.length)return null;
  return <section aria-label="Governed photo preview" className={styles.preview} data-source-evidence-id={evidenceId} data-source-sha256={evidence.original.sha256}>
    <div className={styles.heading}><div><span>Preserved photo · display derivative</span><strong>{evidence.originalFilename}</strong></div><label>Recorded photo display<Select aria-label="Governed photo preview receipt" size="sm" value={selectedId} disabled={receiptId!==undefined} onChange={e=>setChoice(e.target.value)}><option value="">No governed display recorded</option>{candidates.map(r=><option key={r.id} value={r.id}>{r.completion} · {r.id.slice(0,8)}</option>)}</Select></label></div>
    {current&&url&&!imageFailed?<figure className={readOnly?styles.figure:styles.viewerFigure} data-native-sha256={current.frame.outputSha256} data-display-sha256={current.preview.artifact.sha256}>{readOnly?<img src={url} alt={`Governed display of acquired photo ${evidence.originalFilename}; stream 0, native ordinal 0`} width={current.preview.width} height={current.preview.height} onError={()=>setImageFailed(true)}/>:<ImageViewer src={url} width={current.preview.width} height={current.preview.height} alt={`Governed display of acquired photo ${evidence.originalFilename}; stream 0, native ordinal 0`} orientation={orientation.orientation} orientationSource={orientation.source} onError={()=>setImageFailed(true)} focusRegion={imageFocus} onAddRegion={onSelectAnchor?region=>onSelectAnchor({source:{evidenceId,artifact:evidence.original},anchor:{kind:"image-region",receipt:{receiptId:current.receipt.id,receiptSha256:current.receipt.receiptSha256},streamIndex:0,nativeOrdinal:0,nativeArtifact:current.nativeArtifact,displayArtifact:current.preview.artifact,nativeWidth:current.frame.width,nativeHeight:current.frame.height,coordinate:"native-stored-raster-pixel-edges;half-open",rectangle:{x:region.left,y:region.top,width:region.right-region.left,height:region.bottom-region.top}}}):undefined}/>}<figcaption>Stream 0 · ordinal 0 · {current.frame.width} × {current.frame.height} · {current.frame.nativePixelFormat}<br/>Full-resolution RGB24 PNG display derivative of the same native frame, not scaled. It is a converted view, not a measurement; native measurements use the stored orientation.</figcaption></figure>:<div role="status" className={styles.unavailable}><strong>Governed photo preview unavailable</strong><p>{imageFailed?"The retained display PNG could not be loaded. Native identities remain preserved.":error||active?error||"An ordinary native-frames inspection is active; use existing History controls.":selected?.completion==="complete"&&!hintedJPEG?`The governed photo display covers JPEG originals only, so it is not requested for this ${evidence.declaredMime||"non-JPEG"} source. Its native-frames receipt and native identities remain preserved; open the receipt for them.`:selected?.completion==="complete"?"Verifying retained source, native frame, display and command identities…":selected?`The ${selected.completion} receipt supplies no verified display preview.`:readOnly?"No matching complete governed photo display is available in this report context. No decoder is started here.":"Prepare the existing CPU native-frames display derivative explicitly. The browser will not decode the original JPEG."}</p></div>}
    <div className={styles.actions}>{!readOnly&&(!selected||selected.completion!=="complete")&&<button type="button" disabled={!canPrepare} onClick={prepare}>{busy?"Admitting photo display…":"Prepare governed photo preview"}</button>}{selected&&onViewReceipt&&<button type="button" onClick={()=>onViewReceipt(selected.id)}>Open photo preview receipt</button>}{message&&<p role="status">{message}</p>}</div>
    {evidence.original.byteLength>PHOTO_PREVIEW_LIMITS.maxSourceBytes&&<p className={styles.note}>This photo-display reader supports acquired JPEGs up to 32 MiB; the original remains preserved.</p>}
    {current&&<details><summary>Photo source, native, display and receipt identities</summary><dl>{[["Evidence",evidence.id],["Original SHA-256",evidence.original.sha256],["Native raw SHA-256",current.nativeArtifact.sha256],["Display PNG SHA-256",current.preview.artifact.sha256],["Native receipt SHA-256",current.receipt.receiptSha256],["FFmpeg SHA-256",current.frame.decoderBuild],["Conversion",current.preview.conversion.join(" → ")]].map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl><p>The native raw and PNG are separate governed decodes of the same immutable JPEG, stream and ordinal. They share the acquired-original parent. The display is not a measurement, proof of capture time, shared origin or authenticity.</p></details>}
  </section>;
}
