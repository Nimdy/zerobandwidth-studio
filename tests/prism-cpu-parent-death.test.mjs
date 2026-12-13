import {test} from 'node:test';import assert from 'node:assert/strict';import {promises as fs} from 'node:fs';import os from 'node:os';import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
test('pinned Linux CPU launcher enforces process exclusion, parent death, and invalid-lock refusal',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'prism-parent-death-'));try{for(const [source,dest]of [['lib/server/bounded_cpu.py','bounded_cpu.py'],['tests/qa/test_prism_cpu_owner.py','test_prism_cpu_owner.py']])await fs.writeFile(path.join(root,dest),await fs.readFile(path.join(process.cwd(),source)));
 const result=await promisify(execFile)('/usr/bin/python3',[path.join(root,'test_prism_cpu_owner.py')],{timeout:15000,maxBuffer:128*1024,env:{...process.env,CUDA_VISIBLE_DEVICES:'',PYTHONDONTWRITEBYTECODE:'1'}});assert.match(result.stderr,/Ran 3 tests/);assert.match(result.stderr,/\nOK\n/);assert.doesNotMatch(result.stderr,/skipped=/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
