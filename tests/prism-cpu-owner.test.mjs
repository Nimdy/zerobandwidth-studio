import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execCockpitPython } from '@/lib/server/cockpit-python';
const root=process.cwd(), folder=fs.mkdtempSync(path.join(os.tmpdir(),'prism-cpu-entry-'));
const source=fs.readFileSync(path.join(root,'lib/server/bounded_cpu.py'));
fs.mkdirSync(path.join(folder,'lib/server'),{recursive:true});fs.writeFileSync(path.join(folder,'lib/server/bounded_cpu.py'),source);
const script=path.join(folder,'fixture.py');fs.writeFileSync(script,`import os,pathlib,signal,sys,time,json\nif sys.argv[1]=='echo':\n print(json.dumps({'data':list(sys.stdin.buffer.read()),'cuda':os.environ['CUDA_VISIBLE_DEVICES'],'nice':os.getpriority(os.PRIO_PROCESS,0)}))\nelse:\n signal.signal(signal.SIGTERM,signal.SIG_IGN)\n pathlib.Path(sys.argv[2]).write_text(str(os.getpid()))\n time.sleep(30)\n`);
const previous={python:process.env.COCKPIT_PYTHON,tmp:process.env.TMPDIR};process.env.COCKPIT_PYTHON='/usr/bin/python3';process.env.TMPDIR=folder;process.chdir(folder);
after(()=>{process.chdir(root);for(const [key,value]of [['COCKPIT_PYTHON',previous.python],['TMPDIR',previous.tmp]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}fs.rmSync(folder,{recursive:true,force:true});});
async function pid(file){for(let i=0;i<200;i++){if(fs.existsSync(file))return Number(fs.readFileSync(file,'utf8'));await new Promise(r=>setTimeout(r,10));}throw new Error('Actual child never reached fixture');}
const options={cpuOwnership:'prism-preview',niceness:10,timeout:5000,maxBuffer:1024,killSignal:'SIGKILL'};
test('actual neutral TS entry launches pinned owner, preserves binary stdin and bounded CPU runtime',async()=>{
 const result=await execCockpitPython([script,'echo'],{...options,stdin:new Uint8Array([0,255,1,10])});assert.deepEqual(JSON.parse(result.stdout),{data:[0,255,1,10],cuda:'',nice:10});
});
test('actual TS entry refuses competing instrument, then abort resolves only after owner exits and releases lock',async()=>{
 const controller=new AbortController(),marker=path.join(folder,'first.pid');const first=execCockpitPython([script,'wait',marker],{...options,signal:controller.signal});const rejected=assert.rejects(first,error=>error.name==='AbortError');let child;
 try{child=await pid(marker);await assert.rejects(execCockpitPython([script,'echo'],{...options,stdin:new Uint8Array()}),/Another Prism CPU observation is active/);controller.abort();await rejected;assert.throws(()=>process.kill(child,0),error=>error.code==='ESRCH');const next=await execCockpitPython([script,'echo'],{...options,stdin:new Uint8Array([2])});assert.deepEqual(JSON.parse(next.stdout).data,[2]);}
 finally{controller.abort();if(child)try{process.kill(child,'SIGKILL');}catch{}}
});
test('actual TS launcher pin refuses altered code before fixture and timeout releases ownership',async()=>{
 const launcher=path.join(folder,'lib/server/bounded_cpu.py');fs.appendFileSync(launcher,'\n# altered\n');try{await assert.rejects(execCockpitPython([script,'echo'],options),/launcher bytes differ/);}finally{fs.writeFileSync(launcher,source);}
 const marker=path.join(folder,'timeout.pid');await assert.rejects(execCockpitPython([script,'wait',marker],{...options,timeout:1500}),error=>error.killed&&error.signal==='SIGKILL');const child=Number(fs.readFileSync(marker,'utf8'));assert.throws(()=>process.kill(child,0),error=>error.code==='ESRCH');await execCockpitPython([script,'echo'],{...options,stdin:new Uint8Array()});
});
