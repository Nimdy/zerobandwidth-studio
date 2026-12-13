import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readLabPrismTapBytes} from '../lib/lab/lab-prism-taps-server.ts';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'prism-bounded-tap-'));
after(()=>fs.rm(root,{recursive:true,force:true}));
const id='fixture-run',relative=id+'/stage1/video/file.safetensors',absolute=path.join(root,'cockpit-taps',relative);
const sha=b=>createHash('sha256').update(b).digest('hex');
test('tap owner validates listed and observed bounds before allocation, then hashes exact regular bytes',async()=>{
 await fs.mkdir(path.dirname(absolute),{recursive:true});const bytes=Buffer.alloc(1024*1024,7);await fs.writeFile(absolute,bytes);
 const value={files:[{path:relative,sha256:sha(bytes),bytes:bytes.length}]};
 const good=await readLabPrismTapBytes(value,id,relative,root,{maxBytes:bytes.length});assert.equal(good.ok,true);assert.deepEqual(good.bytes,bytes);
 assert.equal((await readLabPrismTapBytes(value,id,relative,root,{maxBytes:1024})).status,409);
 // Old unbounded fs.readFile accepted these bytes because SHA matched, ignoring the recorded size.
 assert.equal((await readLabPrismTapBytes({files:[{...value.files[0],bytes:4}]},id,relative,root)).status,409);
 await fs.link(absolute,absolute+'.hardlink');assert.equal((await readLabPrismTapBytes(value,id,relative,root)).status,409);await fs.unlink(absolute+'.hardlink');
 await fs.unlink(absolute);assert.equal((await readLabPrismTapBytes(value,id,relative,root)).status,410);
});
