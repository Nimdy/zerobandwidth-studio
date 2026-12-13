import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,symlink,readdir} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {prismFaceFixture} from './prism-face-fixtures.mjs';
import {publishPrismFaceBundle,readPrismFaceBundle,recoverPrismFaceBundle} from '@/lib/lab/prism-face-bundle-server';
async function sandbox(fn){const dir=await mkdtemp(path.join(os.tmpdir(),'prism-bundle-test-'));try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}}
test('immutable exact pixels and attempt cursor replay without inference or directory scans',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture(),record=f.record(),images=f.tiny().frames;const fact=await publishPrismFaceBundle(record,images,()=>{},dir);assert.ok(fact.bundle);assert.deepEqual((await readPrismFaceBundle(fact.bundle.manifestSha256,dir)).observation,fact);assert.deepEqual((await recoverPrismFaceBundle(f.runId,record.attempt.token,dir)).images,images);
 assert.deepEqual(await publishPrismFaceBundle(record,images,()=>{},dir),fact);assert.equal((await readdir(dir)).length,2);assert.equal(await recoverPrismFaceBundle(f.runId,'00000000-0000-4000-8000-000000000000',dir),null);
}));
test('validly shaped false RGB facts and substituted PNG bytes never publish',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture(),record=f.record();record.faces.frames[0].rgbSha256='a'.repeat(64);await assert.rejects(publishPrismFaceBundle(record,f.tiny().frames,()=>{},dir),/RGB identity/);assert.deepEqual(await readdir(dir),[]);
 const images=f.tiny().frames;images[0].png=Buffer.from('not an image').toString('base64');await assert.rejects(publishPrismFaceBundle(f.record(),images,()=>{},dir),/PNG bytes/);assert.deepEqual(await readdir(dir),[]);
}));
test('cache hash corruption and symlink substitution refuse instead of returning other pixels',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture(),record=f.record(),fact=await publishPrismFaceBundle(record,f.tiny().frames,()=>{},dir),file=path.join(dir,`${f.runId}-${fact.bundle.manifestSha256}.bundle.json`);const raw=JSON.parse(await readFile(file,'utf8'));raw.images[0].png=raw.images[1].png.slice(4);await writeFile(file,JSON.stringify(raw));await assert.rejects(readPrismFaceBundle(fact.bundle.manifestSha256,dir),/PNG/);
 await rm(file);const target=path.join(dir,'other.json');await writeFile(target,'{}');await symlink(target,file);await assert.rejects(readPrismFaceBundle(fact.bundle.manifestSha256,dir),/ELOOP/);
}));
test('lease loss before publish leaves no cursor or readable accepted bundle',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture();await assert.rejects(publishPrismFaceBundle(f.record(),f.tiny().frames,()=>{throw Error('lease expired')},dir),/lease expired/);assert.deepEqual(await readdir(dir),[]);
}));
test('a replaced attempt cursor cannot attribute another callback bundle',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture(),record=f.record(),fact=await publishPrismFaceBundle(record,f.tiny().frames,()=>{},dir);const other=f.record(2),second=await publishPrismFaceBundle(other,f.tiny(2).frames,()=>{},dir);const cursor=path.join(dir,`${f.runId}-${record.attempt.token}.cursor.json`);const raw=JSON.parse(await readFile(cursor,'utf8'));raw.manifestSha256=second.bundle.manifestSha256;await writeFile(cursor,JSON.stringify(raw));await assert.rejects(recoverPrismFaceBundle(f.runId,record.attempt.token,dir),/another attempt/);assert.notEqual(fact.bundle.manifestSha256,second.bundle.manifestSha256);
}));

test('cache file ceiling refuses a new pair before it can make existing reads exceed their bound',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture(),record=f.record(),fact=await publishPrismFaceBundle(record,f.tiny().frames,()=>{},dir);
 for(let i=0;i<253;i++)await writeFile(path.join(dir,`unrelated-${i}`),'x');
 await assert.rejects(publishPrismFaceBundle(f.record(2),f.tiny(2).frames,()=>{},dir),/cache is full/);assert.equal((await readdir(dir)).length,255);assert.deepEqual((await readPrismFaceBundle(fact.bundle.manifestSha256,dir)).observation,fact);
}));

test('generation lost during the actual hard-link syscall rolls back only this invocation’s publication',async()=>sandbox(async dir=>{
 const f=await prismFaceFixture(),fs=await import('node:fs'),prior=fs.promises.link;let live=true;fs.promises.link=async(...args)=>{const result=await prior(...args);live=false;return result;};
 try{await assert.rejects(publishPrismFaceBundle(f.record(),f.tiny().frames,()=>{if(!live)throw Error('generation replaced during link')},dir),/generation replaced/);assert.deepEqual(await readdir(dir),[]);}finally{fs.promises.link=prior;}
}));
