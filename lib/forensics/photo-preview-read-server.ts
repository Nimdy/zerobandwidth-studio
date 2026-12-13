import "server-only";
import { forensicHash } from "./canonical";
import { ForensicError, forensicJsonObject, forensicRecord, forensicSha, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ForensicJsonObject } from "./contracts";
import { getAttempt, getEvidence, getExperimentSpec, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { isPhotoPreviewSpec, PHOTO_PREVIEW_ANCESTRY, PHOTO_PREVIEW_CONVERSION, PHOTO_PREVIEW_LIMITS as LIMITS, type PhotoNativeFrame, type PhotoPreviewView } from "./photo-preview-types";
const invalid = (text: string): never => { throw new ForensicError(text, 409, "photo-preview-integrity"); };
const unavailable = (text: string): never => { throw new ForensicError(text, 409, "photo-preview-unavailable"); };
const same = (a: unknown, b: unknown) => forensicHash(a) === forensicHash(b);
function json(bytes: Buffer): ForensicJsonObject { try { const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); forensicJsonObject(value); return value; } catch { return invalid("Photo preview retained metadata is not bounded object JSON."); } }
function integer(value: unknown, maximum: number, minimum = 0): number { if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) return invalid("Photo preview geometry is unavailable."); return value as number; }
function decimal(value: unknown, positive = false): bigint { if (typeof value !== "string" || !/^(?:0|-?[1-9][0-9]*)$/.test(value) || value.length > 40 || positive && BigInt(value) <= BigInt(0)) return invalid("Photo preview exact timestamp is unavailable."); return BigInt(value); }
function nativeLayout(format: string, width: number, height: number): { bits: number; bytes: number } {
  const packed: Record<string, [number, number]> = { gray: [8,1], gray16le: [16,2], gray16be: [16,2], rgb24: [8,3], rgba: [8,4], rgb48le: [16,6], rgb48be: [16,6], rgba64le: [16,8], rgba64be: [16,8] };
  if (packed[format]) return { bits: packed[format][0], bytes: width * height * packed[format][1] };
  const planar = /^(?:yuvj?(420|422|444)p|yuv(420|422|444)p10le)$/.exec(format);
  if (!planar) return unavailable("This native photo layout is unsupported by the retained display contract.");
  const chroma = planar[1] ?? planar[2], bytes = planar[2] ? 2 : 1;
  const samples = chroma === "420" ? Math.ceil(width/2)*Math.ceil(height/2) : chroma === "422" ? Math.ceil(width/2)*height : width*height;
  return { bits: bytes === 2 ? 10 : 8, bytes: (width*height+2*samples)*bytes };
}
/** Frozen legacy native-frames recipes: both native raw and RGB24 PNG decode the
 * same immutable source independently. No direct raw-to-PNG ancestry is invented. */
export function photoPreviewCommandArguments(frame: Pick<PhotoNativeFrame, "nativePixelFormat">): string[][] {
  const common = ["-nostdin","-hide_banner","-y"], bounds = ["-max_alloc","67108864","-max_pixels","16777216","-threads","1","-filter_threads","1","-filter_complex_threads","1","-copyts","-noautorotate","-protocol_whitelist","file,pipe","-i","{source}","-map","0:0","-an","-sn","-dn"];
  return [
    ["-v","error","-threads","1","-max_alloc","67108864","-max_pixels","16777216","-protocol_whitelist","file,pipe","-show_format","-show_streams","-show_programs","-show_chapters","-of","json","{source}"],
    [...common,"-v","info",...bounds,"-vf","showinfo,select=eq(n\\,0)","-frames:v","1","-fps_mode","passthrough","-c:v","rawvideo","-threads:v","1","-pix_fmt",frame.nativePixelFormat,"-f","image2","-start_number","0","{outputs}/frame-%03d.raw"],
    [...common,"-v","error",...bounds,"-vf","select=eq(n\\,0)","-frames:v","1","-fps_mode","passthrough","-c:v","png","-threads:v","1","-pix_fmt","rgb24","-f","image2","-start_number","0","{outputs}/frame-%03d.png"],
  ];
}
export async function readPhotoPreview(receiptId: string, caseId: string): Promise<PhotoPreviewView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "native-frames" || stored.completion !== "complete") return unavailable("Select a complete same-case native-frames photo receipt.");
  const receipt = parseForensicReceipt(stored), rawSpec = getExperimentSpec(receipt.experimentId);
  if (!rawSpec) return invalid("Photo receipt has no frozen specification.");
  const specification = parseExperimentSpec(rawSpec), attempt = getAttempt(receipt.attemptId);
  if (!isPhotoPreviewSpec(specification)) return unavailable("Photo display supports only native-frames stream 0, exact ordinal 0, from one acquired original.");
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256
      || !same(receipt.inputs, specification.inputs.map(i => i.artifact)) || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || attempt.status !== "succeeded") return invalid("Photo receipt, frozen source and terminal attempt identities disagree.");
  const evidence = getEvidence(specification.inputs[0].evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Photo acquired source differs from its sealed receipt.");
  const original = await readArtifactBytes(evidence.original, LIMITS.maxSourceBytes);
  if (original.length < 3 || original[0] !== 255 || original[1] !== 216 || original[2] !== 255) return unavailable("The acquired original is not a supported JPEG photo.");
  const derivations = listCaseDerivations(caseId).filter(d => d.attemptId === receipt.attemptId);
  const expectedNames = ["report.json","frame-000.raw","frame-000.png",...Array.from({length:3},(_,i)=>[`command-0${i+1}.stdout`,`command-0${i+1}.stderr`]).flat()];
  if (derivations.length !== expectedNames.length || receipt.outputs.length !== expectedNames.length || new Set(receipt.outputs.map(a => a.id)).size !== expectedNames.length) return invalid("Photo preview output closure is incomplete or ambiguous.");
  async function retained(name: string, role: ArtifactRef["role"], maximum: number): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
    const matches = derivations.filter(d => d.outputName === name); if (matches.length !== 1) return invalid("Photo output has no unique retained derivation.");
    const d = matches[0], artifact = d.output;
    if (!expectedNames.includes(name) || d.caseId !== caseId || d.experimentId !== specification.id || d.evidenceId !== evidence!.id || !same(d.analyzer,specification.analyzer) || d.parametersSha256 !== specification.parametersSha256
        || !same(d.parents,[evidence!.original]) || artifact.role !== role || artifact.storage !== "derived" || !receipt.outputs.some(a => same(a,artifact))) return invalid("Photo output differs from the exact source/receipt/derivation ancestry.");
    return { artifact, bytes: Buffer.from(await readArtifactBytes(artifact,maximum)) };
  }
  const retainedReport = await retained("report.json","analysis-report",LIMITS.maxReportBytes), report = json(retainedReport.bytes);
  forensicRecord(report,["frames","nativeDuplicateComparisons","selectedCadence","sceneChangeCues","stream"],"Native photo report");
  if (!Array.isArray(report.frames) || report.frames.length !== 1 || !same(report.nativeDuplicateComparisons,[]) || !same(report.selectedCadence,[]) || !same(report.sceneChangeCues,[])) return invalid("Photo report does not represent exactly the requested native frame.");
  const f = forensicRecord(report.frames[0],["sourceEvidenceId","streamIndex","decodedOrdinal","pts","timeBaseNumerator","timeBaseDenominator","presentationTime","nativePixelFormat","bitDepth","width","height","streamColorDeclarations","orientation","decoderBuild","conversionPath","outputSha256","basename","displayProxy"],"Photo native frame");
  const width=integer(f.width,LIMITS.maxPixels,1),height=integer(f.height,LIMITS.maxPixels,1); if(width*height>LIMITS.maxPixels)return invalid("Photo exceeds the native pixel bound.");
  if (typeof f.nativePixelFormat !== "string") return invalid("Photo native format is missing.");
  const layout=nativeLayout(f.nativePixelFormat,width,height);forensicSha(f.decoderBuild);forensicSha(f.outputSha256);
  if (f.sourceEvidenceId!==evidence.id || f.streamIndex!==0 || f.decodedOrdinal!==0 || f.basename!=="frame-000.raw" || f.bitDepth!==layout.bits || !same(f.conversionPath,["software decode",`native ${f.nativePixelFormat} raw planes; no autorotation/no resize`])) return invalid("Photo frame substituted its source, ordinal, layout or native conversion.");
  const time=forensicRecord(f.presentationTime,["numerator","denominator"],"Photo presentation time"),pts=decimal(f.pts),tbN=decimal(f.timeBaseNumerator,true),tbD=decimal(f.timeBaseDenominator,true);
  if(decimal(time.numerator)!==pts*tbN || decimal(time.denominator,true)!==tbD)return invalid("Photo presentation time differs from retained exact PTS/timebase.");
  forensicJsonObject(f.streamColorDeclarations);const orientation=forensicRecord(f.orientation,["autoRotation","streamSideDataDeclarations","perFrameOrientation"],"Photo orientation");
  if(orientation.autoRotation!==false || orientation.perFrameOrientation!=="unmeasured" || !Array.isArray(orientation.streamSideDataDeclarations))return invalid("Photo orientation substituted a display transformation.");
  if(!same(f.displayProxy,{basename:"frame-000.png",conversion:PHOTO_PREVIEW_CONVERSION,analysisSource:false}))return invalid("Photo display conversion is not the retained RGB24 PNG derivative.");
  const frame=f as unknown as PhotoNativeFrame,raw=await retained("frame-000.raw","native-decoded",LIMITS.maxNativeBytes),png=await retained("frame-000.png","display-proxy",LIMITS.maxPngBytes);
  if(raw.artifact.sha256!==frame.outputSha256 || raw.bytes.length!==layout.bytes)return invalid("Photo native raw identity/byte layout differs.");
  if(png.bytes.length<45 || !png.bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || !png.bytes.subarray(8,16).equals(Buffer.from([0,0,0,13,73,72,68,82])) || png.bytes.readUInt32BE(16)!==width || png.bytes.readUInt32BE(20)!==height || !png.bytes.subarray(24,29).equals(Buffer.from([8,2,0,0,0])) || !png.bytes.subarray(-12).equals(Buffer.from([0,0,0,0,73,69,78,68,174,66,96,130])))return invalid("Photo PNG differs from the explicit full-size RGB24 display domain.");
  const execution=receipt.execution.service as ForensicJsonObject | undefined,resources={ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:300,gpu:false};
  if(!execution || execution.isolation!=="landlock-seccomp-cgroup/v1" || execution.network!=="denied" || execution.error!==null || !same(execution.resources,resources) || !same(specification.resources,resources) || !Array.isArray(execution.commands) || execution.commands.length!==3)return invalid("Photo preview lacks settled CPU execution and resource records.");
  const recipes=photoPreviewCommandArguments(frame),commands=execution.commands as ForensicJsonObject[];
  for(const [index,command] of commands.entries()){
    if(!command || typeof command!=="object" || Array.isArray(command) || command.tool!==(index===0?"ffprobe":"ffmpeg") || command.returnCode!==0 || !same(command.arguments,recipes[index]) || command.stdout!==`command-0${index+1}.stdout` || command.stderr!==`command-0${index+1}.stderr`)return invalid("Photo probe/native/display command recipe or settlement differs.");
    forensicSha(command.executableSha256);if(index>0 && command.executableSha256!==frame.decoderBuild)return invalid("Photo display/native decoder binary pins differ.");
    await retained(command.stdout as string,"analysis-report",LIMITS.maxReportBytes);await retained(command.stderr as string,"analysis-report",LIMITS.maxReportBytes);
  }
  const header=json((await retained("command-01.stdout","analysis-report",LIMITS.maxReportBytes)).bytes);
  const streams=Array.isArray(header.streams)?header.streams.filter(v=>v && typeof v==="object" && !Array.isArray(v) && v.index===0):[];
  if(streams.length!==1 || !same(streams[0],report.stream))return invalid("Photo stream substituted its retained probe declaration.");
  const stream=streams[0] as ForensicJsonObject;
  if(stream.codec_type!=="video" || stream.codec_name!=="mjpeg")return unavailable("Only an acquired JPEG image stream can supply this photo preview.");
  if(stream.width!==width || stream.height!==height || stream.pix_fmt!==frame.nativePixelFormat || typeof stream.time_base!=="string")return invalid("Photo probe and native frame geometry/format differ.");
  if(!same(frame.streamColorDeclarations,Object.fromEntries(["color_range","color_space","color_transfer","color_primaries","chroma_location"].map(k=>[k,stream[k]??null]))) || !same(frame.orientation.streamSideDataDeclarations,stream.side_data_list??[]))return invalid("Photo color/orientation declarations differ from the retained selected stream.");
  const tb=/^(\d+)\/(\d+)$/.exec(stream.time_base);if(!tb || BigInt(tb[1])<=BigInt(0) || BigInt(tb[2])<=BigInt(0) || BigInt(tb[1])*tbD!==BigInt(tb[2])*tbN)return invalid("Photo probe and observed native timebases differ.");
  const log=(await retained("command-02.stderr","analysis-report",LIMITS.maxReportBytes)).bytes.toString("utf8"),observedTb=/config in time_base:\s*(\d+)\/(\d+)/.exec(log);
  const observed=[...log.matchAll(/n:\s*(\d+)\s+pts:\s*(-?\d+).*?fmt:(\S+).*?s:(\d+)x(\d+)/g)].filter(m=>m[1]==="0");
  if(!observedTb || BigInt(observedTb[1])<=BigInt(0) || BigInt(observedTb[2])<=BigInt(0) || BigInt(observedTb[1])*tbD!==BigInt(observedTb[2])*tbN || observed.length!==1 || observed[0][2]!==frame.pts || observed[0][3]!==frame.nativePixelFormat || Number(observed[0][4])!==width || Number(observed[0][5])!==height)return invalid("Photo native frame does not join its actual retained decoder observations.");
  return {schema:"forensic-photo-preview-view/v1",evidence,specification,receipt,reportArtifact:{...retainedReport.artifact,url:`/api/forensics/artifacts/${retainedReport.artifact.id}?caseId=${caseId}`},frame,nativeArtifact:raw.artifact,
    preview:{artifact:png.artifact,url:`/api/forensics/artifacts/${png.artifact.id}?caseId=${caseId}&display=png`,width,height,sourceNativeSha256:frame.outputSha256,conversion:PHOTO_PREVIEW_CONVERSION,displayOnly:true,ancestry:PHOTO_PREVIEW_ANCESTRY}};
}
