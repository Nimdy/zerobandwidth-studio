import { TINY_DECODER_MANIFEST_SHA256, TINY_DECODER_WEIGHTS_SHA256 } from '@/lib/lab/prism-tiny-instrument';
import { PRISM_CPU_LAUNCHER_SHA256 } from '@/lib/server/cpu-ownership-contract';
import { TRAINING_AUDIT_MODELS } from '@/lib/training/training-set-audit';

interface EarlyFacePolicyFields {
 readonly callbackIndices: readonly [1,2];
 readonly frames: readonly [0,60,120];
 readonly latentShape: readonly [1,128,16,17,30];
 readonly decodedShape: readonly [1,121,3,544,960];
 readonly tiny: {readonly manifestSha256: string; readonly weightsSha256: string};
 readonly face: {readonly codeSha256: string; readonly models: Readonly<{'det_10g.onnx':string; '1k3d68.onnx':string}>};
 readonly process: {readonly launcherSha256:string};
}
export interface MeasureOnlyEarlyFacePolicy extends EarlyFacePolicyFields { readonly version:1; readonly mode:'measure-only'; }
export interface StopIfSixZeroPolicy extends EarlyFacePolicyFields { readonly version:2; readonly mode:'stop-if-six-zero'; }
export type EarlyFaceObservationPolicy=MeasureOnlyEarlyFacePolicy|StopIfSixZeroPolicy;
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const keys=(v:Record<string,unknown>,names:readonly string[])=>Object.keys(v).sort().join('\0')===[...names].sort().join('\0');
const same=(a:unknown,b:readonly number[])=>Array.isArray(a)&&a.length===b.length&&Object.keys(a).length===b.length&&b.every((v,i)=>Object.hasOwn(a,i)&&a[i]===v);
function invalid():never{throw new Error('Early face observation requires a closed measure-only or stop-if-six-zero protocol and explicit instrument hashes; no custom criteria, paths, commands or adjustable budgets.');}

/** Historical explicit pins remain readable; execution decides availability without substitution. */
export function parseEarlyFaceObservationPolicy(value:unknown):EarlyFaceObservationPolicy {
 const p=object(value),tiny=object(p?.tiny),face=object(p?.face),models=object(face?.models),process=object(p?.process);
 if(!p||!keys(p,['version','mode','callbackIndices','frames','latentShape','decodedShape','tiny','face','process'])||!((p.version===1&&p.mode==='measure-only')||(p.version===2&&p.mode==='stop-if-six-zero'))
  ||!same(p.callbackIndices,[1,2])||!same(p.frames,[0,60,120])||!same(p.latentShape,[1,128,16,17,30])||!same(p.decodedShape,[1,121,3,544,960])
  ||!tiny||!keys(tiny,['manifestSha256','weightsSha256'])||!hash(tiny.manifestSha256)||!hash(tiny.weightsSha256)
  ||!face||!keys(face,['codeSha256','models'])||!hash(face.codeSha256)||!models||!keys(models,['det_10g.onnx','1k3d68.onnx'])||!hash(models['det_10g.onnx'])||!hash(models['1k3d68.onnx'])
  ||!process||!keys(process,['launcherSha256'])||!hash(process.launcherSha256))invalid();
 return Object.freeze({version:p.version,mode:p.mode,callbackIndices:Object.freeze([1,2] as const),frames:Object.freeze([0,60,120] as const),
  latentShape:Object.freeze([1,128,16,17,30] as const),decodedShape:Object.freeze([1,121,3,544,960] as const),
  tiny:Object.freeze({manifestSha256:tiny.manifestSha256,weightsSha256:tiny.weightsSha256}),
  face:Object.freeze({codeSha256:face.codeSha256,models:Object.freeze({'det_10g.onnx':models['det_10g.onnx'],'1k3d68.onnx':models['1k3d68.onnx']})}),
  process:Object.freeze({launcherSha256:process.launcherSha256})}) as EarlyFaceObservationPolicy;
}

/** The currently offered protocol; never a fallback for a recorded policy. */
export const OFFERED_EARLY_FACE_OBSERVATION_POLICY:EarlyFaceObservationPolicy=parseEarlyFaceObservationPolicy({
 version:1,mode:'measure-only',callbackIndices:[1,2],frames:[0,60,120],latentShape:[1,128,16,17,30],decodedShape:[1,121,3,544,960],
 tiny:{manifestSha256:TINY_DECODER_MANIFEST_SHA256,weightsSha256:TINY_DECODER_WEIGHTS_SHA256},
 face:{codeSha256:'4d197f5d2c53d4fbd589a8c75dc6ed882d95e47af002b763aae09e4359deeade',models:TRAINING_AUDIT_MODELS},
 process:{launcherSha256:PRISM_CPU_LAUNCHER_SHA256},
});

/** Additional explicit action; advisory v1 remains the default and keeps its exact bytes. */
export const OFFERED_EARLY_FACE_STOP_POLICY:EarlyFaceObservationPolicy=parseEarlyFaceObservationPolicy({...OFFERED_EARLY_FACE_OBSERVATION_POLICY,version:2,mode:'stop-if-six-zero'});
export function isInstalledEarlyFacePolicy(value:EarlyFaceObservationPolicy):boolean {
 try { const policy=parseEarlyFaceObservationPolicy(value); const offered=policy.version===1?OFFERED_EARLY_FACE_OBSERVATION_POLICY:OFFERED_EARLY_FACE_STOP_POLICY; return JSON.stringify(policy)===JSON.stringify(offered); } catch { return false; }
}
