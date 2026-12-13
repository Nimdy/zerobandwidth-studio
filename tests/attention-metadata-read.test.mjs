import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {sha256Hex} from '@/lib/comfy/template-parity';
import {readLabPrismMetadataBytes,labPrismTapStampHolds,labPrismTapStampNow} from '@/lib/lab/lab-prism-taps-server';
assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR&&process.env.ZB_TEST_INGREDIENTS_DATA_DIR&&process.env.COCKPIT_DB_PATH,'requires isolated test setup');
const root=await fs.mkdtemp(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR,'attention-read-'));
after(()=>fs.rm(root,{recursive:true,force:true}));
const runId='19000000-0000-4000-8000-000000000001',relative=`${runId}/stage1/picture-text-v1/index.json`;
let serial=0;
async function fixture(){const output=path.join(root,String(serial++)),file=path.join(output,'cockpit-taps',relative);await fs.mkdir(path.dirname(file),{recursive:true});const bytes=Buffer.from('{"exact":25.0}\n');await fs.writeFile(file,bytes);return{output,file,bytes,expected:{sha256:sha256Hex(bytes),bytes:bytes.length}};}
test('same tap owner reads exact bounded metadata bytes and retains nanosecond stamp without writes',async()=>{
 const f=await fixture(),before=await fs.readdir(path.dirname(f.file)),r=await readLabPrismMetadataBytes(runId,relative,f.output,f.expected);
 assert.equal(r.ok,true);assert.deepEqual(r.bytes,f.bytes);assert.equal(r.sha256,f.expected.sha256);assert.equal(labPrismTapStampHolds(r.stamp,await labPrismTapStampNow(relative,f.output)),true);assert.deepEqual(await fs.readdir(path.dirname(f.file)),before);
});
test('metadata reader refuses unlisted/traversal/foreign paths before any open',async t=>{
 const f=await fixture();let calls=0;const original=fs.open;t.mock.method(fs,'open',(...a)=>{calls++;return original(...a);});
 for(const value of ['../manifest.json',`${runId}/stage1/tap/index.json`,relative.replace(runId,'other'),`${runId}/stage1/picture-text-v1/other.json`])assert.equal((await readLabPrismMetadataBytes(runId,value,f.output)).status,400);
 assert.equal(calls,0);
});
test('metadata reader refuses expected hash/size drift and oversized indexes; pruned is unavailable',async()=>{
 const f=await fixture();assert.equal((await readLabPrismMetadataBytes(runId,relative,f.output,{...f.expected,sha256:'0'.repeat(64)})).status,409);
 assert.equal((await readLabPrismMetadataBytes(runId,relative,f.output,{...f.expected,bytes:f.bytes.length+1})).status,409);
 await fs.writeFile(f.file,Buffer.alloc(2*1024*1024+1));assert.equal((await readLabPrismMetadataBytes(runId,relative,f.output)).status,409);
 await fs.unlink(f.file);assert.equal((await readLabPrismMetadataBytes(runId,relative,f.output)).status,410);
});
test('metadata reader rejects symbolic ancestors, symbolic leaves and hard links',async()=>{
 for(const kind of ['ancestor','leaf','hard']){const f=await fixture(),outside=path.join(root,`outside-${serial}.json`);await fs.writeFile(outside,f.bytes);
  if(kind==='ancestor'){const folder=path.dirname(f.file);await fs.rename(folder,folder+'-original');await fs.symlink(folder+'-original',folder);}
  else{await fs.unlink(f.file);if(kind==='leaf')await fs.symlink(outside,f.file);else await fs.link(outside,f.file);}
  assert.equal((await readLabPrismMetadataBytes(runId,relative,f.output)).status,409,kind);
 }
});
test('metadata reader detects a same-size rewrite with a witnessed stamp change during read',async t=>{
 const f=await fixture(),original=fs.open;let changed=false;
 t.mock.method(fs,'open',async(...args)=>{const handle=await original(...args),read=handle.read.bind(handle);handle.read=async(...readArgs)=>{const r=await read(...readArgs);if(!changed){changed=true;await fs.writeFile(f.file,Buffer.alloc(f.bytes.length,32));const stamp=await fs.stat(f.file);await fs.utimes(f.file,stamp.atime,new Date(stamp.mtimeMs+1000));}return r;};return handle;});
 const result=await readLabPrismMetadataBytes(runId,relative,f.output,f.expected);assert.equal(changed,true);assert.equal(result.status,409);assert.match(result.error,/during read/);
});
