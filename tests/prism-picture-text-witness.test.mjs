import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePictureTextWitness,pictureTextWitnessSummary} from '../lib/lab/prism-picture-text-witness.ts';
import {cpuWitness} from './fixtures/prism-picture-text-witness-cpu.mjs';
const fresh=()=>structuredClone(cpuWitness);
test('actual tiny CPU encoder/connector/patchifier/sampler witness round trips with capture linkage',()=>{
 const r=parsePictureTextWitness(fresh());assert.equal(r.status,'witnessed');assert.deepEqual(r.witness.callback,{callbackIndex:0,evaluationIndices:[0]});assert.equal(r.witness.mapping.connectorWitness,'executed-position-preserved');assert.equal(r.witness.capture.status,'captured');assert.equal(r.witness.connector.keyRows,1024);
 const safe=pictureTextWitnessSummary(r);assert.equal(JSON.stringify(safe).includes('hzero'),false);assert.equal('mapping' in safe,false);assert.match(safe.qualification,/unqualified/);
});
test('explicit unknown provenance contains no manufactured witness',()=>{assert.deepEqual(parsePictureTextWitness({status:'unresolved',reason:'multiple real evaluations',witness:null}),{status:'unresolved',reason:'multiple real evaluations',witness:null});assert.throws(()=>parsePictureTextWitness({status:'unresolved',reason:'missing',witness:fresh().witness}));});
for(const [name,change]of[
 ['tokenizer configuration drift',w=>w.encoder.tokenizerSerializationSha256='f'.repeat(64)],
 ['Gemma3 row fiction',w=>w.mapping.tokenizerClass='Gemma3Tokenizer'],
 ['synthetic connector assertion',w=>w.mapping.connectorWitness='cpu-fixture'],
 ['missing actual encoder mask',w=>w.encoder.attentionMask=null],
 ['encoder pad trim drift',w=>w.encoder.rawShape[2]++],
 ['encoder layer/row axis transposed',w=>w.encoder.projectionInputShape.reverse()],
 ['unknown projection',w=>w.encoder.projectionType='unknown'],
 ['removed original row',w=>w.connector.originalRows--],
 ['wrong register expansion',w=>w.connector.registerCount=129],
 ['connector context rows changed',w=>w.connector.output.shape[1]++],
 ['missing prepared context identity',w=>delete w.preparedContext.sha256],
 ['query guides hidden as plain grid',w=>w.grid.outputRows--],
 ['inferred query grid',w=>w.grid.coordinates=null],
 ['unbounded copy',w=>w.grid.coordinates.shape=[1,3,131073,2]],
 ['wrong flatten order',w=>w.grid.order='x-y-t'],
 ['multi-evaluation callback guessed',w=>w.callback.evaluationIndices.push(1)],
 ['captured callback mismatches bridge',w=>w.callback.callbackIndex++],
 ['captured eval mismatches bridge',w=>w.callback.evaluationIndices[0]++],
 ['foreign capture prompt',w=>w.identity.promptId='other'],
 ['different attention block',w=>w.modulePath='transformer_blocks.1.attn2'],
 ['missing bridge bytes',w=>delete w.bridgeSha256],
 ['source drift',w=>w.sources['comfy/model_base.py']='f'.repeat(64)],
 ['missing source pin',w=>delete w.sources['comfy/k_diffusion/sampling.py']],
])test(`closed witness rejects ${name}`,()=>{const r=fresh();change(r.witness);assert.throws(()=>parsePictureTextWitness(r));});
