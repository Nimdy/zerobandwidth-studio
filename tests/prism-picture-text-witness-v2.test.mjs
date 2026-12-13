import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePictureTextWitness,parseUnboundPictureTextWitness,pictureTextWitnessSummary,PICTURE_TEXT_BRIDGE_SOURCE_PINS} from '../lib/lab/prism-picture-text-witness.ts';
import {cpuWitness} from './fixtures/prism-picture-text-witness-cpu.mjs';
// Deliberately synthetic schema consistency controls. Actual V4 tensor/forward proof is a separate fixture.
function fresh(){
 const r=structuredClone(cpuWitness),w=r.witness;delete w.capture;w.schema='cockpit-picture-text-witness/v2';
 w.targetContext={...structuredClone(w.preparedContext),sha256:'a'.repeat(64)};
 const d=w.preparedContext.shape[2];w.contextTransform={kind:'ltx-cross-attention-adaln/v1',owner:{className:'BasicAVTransformerBlock',method:'_apply_text_cross_attention',sourcePath:'comfy/ldm/lightricks/av_model.py',sourceSha256:PICTURE_TEXT_BRIDGE_SOURCE_PINS['comfy/ldm/lightricks/av_model.py']},formula:{symbol:'apply_cross_attention_adaln',sourcePath:'comfy/ldm/lightricks/model.py',sourceSha256:PICTURE_TEXT_BRIDGE_SOURCE_PINS['comfy/ldm/lightricks/model.py']},modulePath:w.modulePath,evaluationIndex:w.callback.evaluationIndices[0],calls:1,rowOrder:'unchanged',input:structuredClone(w.preparedContext),promptScaleShiftTable:{shape:[2,d],dtype:'float32',sha256:'b'.repeat(64)},promptTimestep:{shape:[1,1,2*d],dtype:'float32',sha256:'c'.repeat(64)},output:structuredClone(w.targetContext)};return r;
}
test('V2 preserves separate prepared and changed target context, with exact observed ADaLN operand chain',()=>{
 const r=fresh();assert.notEqual(r.witness.preparedContext.sha256,r.witness.targetContext.sha256);assert.deepEqual(parsePictureTextWitness(r),r);
 const unbound=structuredClone(r);unbound.witness.identity.runId=null;unbound.witness.identity.runBinding='unresolved-until-receipt';assert.deepEqual(parseUnboundPictureTextWitness(unbound),unbound);assert.throws(()=>parsePictureTextWitness(unbound),/authority/);
 const summary=pictureTextWitnessSummary(r);assert.equal(JSON.stringify(summary).includes('hzero'),false);assert.equal('contextTransform' in summary,false);
});
test('Original V1 witness and unresolved result remain byte-for-byte values without inferred transforms',()=>{
 const old=structuredClone(cpuWitness),bytes=JSON.stringify(old);assert.deepEqual(parsePictureTextWitness(old),old);assert.equal(JSON.stringify(old),bytes);assert.equal('targetContext' in old.witness,false);
 assert.deepEqual(parsePictureTextWitness({status:'unresolved',reason:'actual target unavailable',witness:null}),{status:'unresolved',reason:'actual target unavailable',witness:null});
});
for(const [name,change]of[
 ['missing actual target',w=>delete w.targetContext],
 ['missing transform',w=>delete w.contextTransform],
 ['unknown transform',w=>w.contextTransform.kind='identity'],
 ['unknown added field',w=>w.contextTransform.interpolated=true],
 ['unknown witness field',w=>w.assumedRowOrder=true],
 ['foreign owner class',w=>w.contextTransform.owner.className='OtherBlock'],
 ['foreign owner method',w=>w.contextTransform.owner.method='forward'],
 ['foreign owner path',w=>w.contextTransform.owner.sourcePath='arbitrary.py'],
 ['owner bytes changed',w=>w.contextTransform.owner.sourceSha256='f'.repeat(64)],
 ['foreign formula',w=>w.contextTransform.formula.symbol='other'],
 ['foreign formula path',w=>w.contextTransform.formula.sourcePath='arbitrary.py'],
 ['formula bytes changed',w=>w.contextTransform.formula.sourceSha256='f'.repeat(64)],
 ['wrong selected target',w=>w.contextTransform.modulePath='transformer_blocks.1.attn2'],
 ['wrong selected evaluation',w=>w.contextTransform.evaluationIndex=1],
 ['duplicate helper call',w=>w.contextTransform.calls=2],
 ['unobserved helper call',w=>w.contextTransform.calls=0],
 ['reordered rows',w=>w.contextTransform.rowOrder='permuted'],
 ['detached prepared input',w=>w.contextTransform.input.sha256='d'.repeat(64)],
 ['detached observed target',w=>w.contextTransform.output.sha256='d'.repeat(64)],
 ['wrong key count',w=>{w.targetContext.shape[1]--;w.contextTransform.output.shape[1]--;}],
 ['unproven target dtype promotion',w=>{w.targetContext.dtype='bfloat16';w.contextTransform.output.dtype='bfloat16';}],
 ['wrong feature count',w=>{w.targetContext.shape[2]++;w.contextTransform.output.shape[2]++;}],
 ['arbitrary broadcast scale',w=>w.contextTransform.promptScaleShiftTable.shape[0]=1],
 ['token-varying timestep',w=>w.contextTransform.promptTimestep.shape[1]=1024],
 ['extra operand batch',w=>w.contextTransform.promptTimestep.shape[0]=2],
 ['wrong timestep feature count',w=>w.contextTransform.promptTimestep.shape[2]--],
 ['nonfloating operand',w=>w.contextTransform.promptTimestep.dtype='int32'],
 ['unmeasured float64 operand',w=>w.contextTransform.promptTimestep.dtype='float64'],
 ['unmeasured float64 target',w=>{w.targetContext.dtype='float64';w.contextTransform.output.dtype='float64';}],
 ['unknown operand field',w=>w.contextTransform.input.device='cpu'],
 ['sparse operand shape',w=>delete w.contextTransform.promptScaleShiftTable.shape[0]],
])test(`V2 refuses ${name}`,()=>{const r=fresh();change(r.witness);assert.throws(()=>parsePictureTextWitness(r));});

test('V2 capture ties actual backend Q/K source dtype to the observed target context',()=>{
 const r=fresh();r.witness.capture=structuredClone(cpuWitness.witness.capture);assert.deepEqual(parsePictureTextWitness(r),r);r.witness.capture.actual.sourceDtype='bfloat16';assert.throws(()=>parsePictureTextWitness(r),/Target context and captured Q.K dtype differ/);
});
