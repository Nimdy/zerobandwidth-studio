import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
const calls=[];let failure=null;
class PrismParityIntakeError extends Error {constructor(message,status=409){super(message);this.status=status;}}
const limit=256*1024;
mock.module('../lib/lab/prism-parity-intake-server.ts',{namedExports:{
 PRISM_PARITY_MAX_BYTES:limit,PrismParityIntakeError,
 ingestPrismParityVerdict:async(id,bytes)=>{calls.push({id,bytes});if(failure)throw failure;return {inserted:true,sourceSha256:'a'.repeat(64),sequence:4};},
}});
const {POST}=await import('../app/api/lab/runs/[id]/prism/parity/route.ts');
const context={params:Promise.resolve({id:'observed-run'})};
test('explicit intake forwards exact UTF-8 bytes without rewriting the private source',async()=>{
 const original=' {"private":"line 1\\nline 2 ☕"}\r\n';const response=await POST(new Request('http://fixture.invalid',{method:'POST',body:original}),context);
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(calls.length,1);assert.equal(calls[0].id,'observed-run');assert.deepEqual(calls[0].bytes,new TextEncoder().encode(original));
});
test('absent and oversized bodies refuse before the intake owner runs',async()=>{
 const count=calls.length;assert.equal((await POST(new Request('http://fixture.invalid',{method:'POST'}),context)).status,400);
 assert.equal((await POST(new Request('http://fixture.invalid',{method:'POST',body:new Uint8Array(limit+1)}),context)).status,413);assert.equal(calls.length,count);
});
test('authority refusal preserves status and unexpected errors do not expose private source',async()=>{
 failure=new PrismParityIntakeError('Receipt authority changed',409);let response=await POST(new Request('http://fixture.invalid',{method:'POST',body:'{}'}),context);assert.equal(response.status,409);
 failure=new Error('private instruction text');response=await POST(new Request('http://fixture.invalid',{method:'POST',body:'{}'}),context);assert.equal(response.status,400);assert.equal((await response.text()).includes('private instruction text'),false);failure=null;
});
