/** Retained custody contract fixture. No media decoding or native execution. */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { videoInspectionCommandArguments } from "@/lib/forensics/video-inspection-read-server";
import { inspectionReport, inspectionInput, inspectionRaw, inspectionRetained, inspectionPNG } from "./video-inspection-contract.mjs";
export async function printVideoFixture() {
  const c=store.createForensicCase({title:"Synthetic retained video pair for print contract"}),buildIdentity={fixture:"no native execution; existing readback contract only"};
  const evidence=await store.acquireEvidence({caseId:c.id,originalFilename:"synthetic-video.bin",declaredMime:null,sourceMethod:"upload",buildSha:forensicHash(buildIdentity),buildIdentity,hostQualification:{fixture:true}},(async function*(){yield Buffer.alloc(1000,42);})());
  const report=inspectionReport(),now=new Date().toISOString(),analyzer={id:"video-inspection",version:"1",implementationSha256:"b".repeat(64),environmentSha256:"c".repeat(64)};
  report.input={evidenceId:evidence.id,sha256:evidence.original.sha256,byteLength:evidence.original.byteLength};
  const material={schema:"forensic-experiment/v1",id:randomUUID(),caseId:c.id,inputs:[{evidenceId:evidence.id,artifact:evidence.original,role:"source",ordinal:0}],analyzer,parameters:report.policy,parametersSha256:forensicHash(report.policy),resources:forensicAnalyzerResources("video-inspection"),createdAt:now};
  const spec=store.createExperimentSpec({...material,specSha256:forensicHash(material)}),attempt=store.createExperimentAttempt({schema:"forensic-attempt/v1",id:randomUUID(),experimentId:spec.id,caseId:c.id,jobId:randomUUID(),status:"queued",createdAt:now,updatedAt:now,details:{fixture:true}});store.transitionAttempt(attempt.id,"queued","running");
  const execution={isolation:"landlock-seccomp-cgroup/v1",network:"denied",error:null,resources:spec.resources,commands:[{tool:"ffprobe",returnCode:0,executableSha256:report.decoder.ffprobeSha256,stdout:report.retained.header.basename},{tool:"ffprobe",returnCode:0,executableSha256:report.decoder.ffprobeSha256,stdout:report.retained.frameProbe.basename},{tool:"ffmpeg",returnCode:0,executableSha256:report.decoder.ffmpegSha256,stderr:report.retained.decoderLog.basename},{tool:"ffmpeg",returnCode:0,executableSha256:report.decoder.ffmpegSha256},{tool:"video_inspection",returnCode:0,scriptSha256:report.methodSourceSha256}]};execution.commands.forEach((c,i)=>c.arguments=videoInspectionCommandArguments(report)[i]);
  const scratch=await createAttemptScratch(attempt.id),outputs=[],byName={};
  async function adopt(name,bytes,role,parents=[evidence.original]){await writeFile(path.join(scratch.outputs,name),bytes);const a=await store.adoptDerivedArtifact({caseId:c.id,evidenceId:evidence.id,experimentId:spec.id,attemptId:attempt.id,analyzer,parametersSha256:spec.parametersSha256,parents,role,expected:{sha256:forensicByteHash(bytes),byteLength:bytes.length}},name);outputs.push(a);byName[name]=a;return a;}
  for(const f of report.frames)await adopt(f.basename,inspectionRaw(f.selectedIndex),"native-decoded");
  for(const p of report.previews)await adopt(p.basename,inspectionPNG(p.selectedIndex),"display-proxy",[byName[report.frames[p.selectedIndex].basename]]);
  for(const [key,bytes]of Object.entries(inspectionRetained()))await adopt(report.retained[key].basename,bytes,"analysis-report");
  await adopt("inspection-input.json",Buffer.from(JSON.stringify(inspectionInput(report))),"analysis-report");await adopt("report.json",Buffer.from(JSON.stringify(report)),"analysis-report");
  const receipt=await store.sealForensicReceipt({schema:"forensic-receipt/v1",id:attempt.id,caseId:c.id,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:[evidence.original],analyzer,environmentSha256:analyzer.environmentSha256,execution:{service:execution},outputs,findings:[],limitations:["Synthetic print/readback fixture, not native execution or forensic qualification."],completion:"complete",sealedAt:now},undefined,{status:"succeeded",details:{fixture:true}});
  const selection={schema:"forensic-case-report-selection/v1",caseId:c.id,title:"Synthetic governed video pair print",receipts:[{receiptId:receipt.id,receiptSha256:receipt.receiptSha256,findingIds:[]}],notes:[],knownTransformations:[],includeOriginals:false};
  return {caseRecord:c,evidence,spec,attempt,receipt,report,execution,byName,selection};
}
