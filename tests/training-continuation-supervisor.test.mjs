import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { FAKE_TRAINER, sandbox, runFolder, writeSpec, startSupervisor, readJson, readJsonl } from './training-fixtures.mjs';
const proof={bootstrapSha256:'a'.repeat(64),guardSha256:'b'.repeat(64),configSha256:'c'.repeat(64),checkpointSha256:'d'.repeat(64),optimizerSha256:'e'.repeat(64),nextStep:10,targetSteps:12};
for(const mode of ['matched','missing','different','duplicate']) {
test(`continuation supervisor protocol ${mode} preserves execution identity and completion authority`,async()=>{
 const root=await sandbox('continuation-'+mode),runDir=await runFolder(root,{steps:12,saveEvery:100});const runner=path.join(root,'protocol.py');const reported=mode==='different'?{...proof,guardSha256:'f'.repeat(64)}:proof;
 await fs.writeFile(runner,`import json,runpy,sys\n${mode==='missing'?'':`print('COCKPIT_CONTINUATION_RESTORED '+${JSON.stringify(JSON.stringify(reported))},flush=True)\n`.repeat(mode==='duplicate'?2:1)}sys.argv=[${JSON.stringify(FAKE_TRAINER)},sys.argv[1]]\nrunpy.run_path(sys.argv[0],run_name='__main__')\n`);
 const spec=await writeSpec(runDir,{launchId:'continuation-'+mode,argv:['python3',runner,path.join(runDir,'config.json')],maxSteps:12,fake:{step_s:.001,load_s:.01},saveSettleS:.1});spec.continuation=proof;await fs.writeFile(path.join(runDir,'supervisor-spec.json'),JSON.stringify(spec));
 const exit=await startSupervisor(runDir).exited;const result=await readJson(path.join(runDir,'result.json'));
 assert.equal(result.outcome,mode==='matched'?'completed':'error');assert.equal(exit.code,mode==='matched'?0:1);assert.deepEqual(result.continuationRestore,mode==='matched'?proof:null);assert.match(await fs.readFile(path.join(runDir,'DONE'),'utf8'),new RegExp(`status=${result.outcome} launch=continuation-${mode}`));
 const events=(await readJsonl(path.join(runDir,'events.jsonl'))).filter(e=>e.kind==='continuation-restored');assert.equal(events.length,mode==='missing'?0:mode==='duplicate'?2:1);if(mode==='matched')assert.deepEqual(events[0].detail,proof);
});
}
