"""CPU behavior tests for the additive D1c transport and scoped admission."""
import copy
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

import numpy as np

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(HERE))
import spatial_d1c_probe as probe
import spatial_d1c_admission as admission
from protocol import digest


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='d1c-integration-');self.root=pathlib.Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        self.inputs=[self.source('input-'+str(i),str(i).encode()) for i in range(12)]
        self.scope={'schema':'forensic-spatial-d1c-scope/v1','gateCaseId':'11111111-1111-4111-8111-111111111111',
            'trainingCaseId':'22222222-2222-4222-8222-222222222222',
            'campaigns':{'atomic':'33333333-3333-4333-8333-333333333333','deterministic':'44444444-4444-4444-8444-444444444444'},
            'training':{'inputs':[{'sha256':r['sha256'],'byteLength':r['byteLength']} for r in self.inputs[1:9]],
                'parameters':{'policy':{'version':'gaussian-train-policy/v1'},'trainingSha256':self.inputs[1]['sha256'],'datasetSha256':'d'*64}},
            'renderPolicies':[{'version':'spatial-render-policy/v1','mode':'held-out'}],
            'initialSha256':self.inputs[0]['sha256'],'maximumTrainingAttemptsPerMode':3,'maximumRenderAttemptsPerMode':3}
        selectors=[state+'-view-'+str(view) for state in ('initial','500','1000') for view in range(7)]+['zero-visible','cluster-multi-batch']
        cases=[]
        for selector in selectors:
            request={'action':'spatial-d1c-gate','gpuBudgetBytes':8589934592,'parameters':{'version':'forensic-spatial-d1c-gate/v1',
                'selector':selector,**{key:self.inputs[i]['sha256'] for i,key in enumerate(('initialSha256','trainingSha256','historySha256','checkpoint500Sha256','checkpoint1000Sha256'))}}}
            cases.append({'sourceSha256':digest(request),'request':request})
        self.catalog={'schema':'forensic-spatial-d1c-gate-catalog/v1','cases':cases}
        common={'schema':probe.DESCRIPTOR_SCHEMA,'phase':'gate',
            'oracle':self.source('spatial_d1c.py',b'# oracle'), 'bootstrap':self.source('spatial_gsplat_probe.py',b'# bootstrap'),
            'criteria':self.source('criteria.json',{}),'buildManifest':self.source('build.json',{}),
            'diagnosticExtension':self.source('spatial_d1c_native.so',b'new separate native'),
            'catalog':self.source('catalog.json',self.catalog),'scope':self.source('scope.json',self.scope)}
        self.common_files=[v for v in common.values() if isinstance(v,dict)]
        self.base={'prebuiltExtension':{'path':'/production/csrc.so','sha256':'f'*64,'byteLength':123},'candidateRuntime':{'sha256':'c'*64}}
        self.trains={};train_records=[]
        for mode in ('atomic','deterministic'):
            d={**copy.deepcopy(common),'phase':mode,'inputs':[self.inputs[0]],'trainingCapsules':[]}
            c={**copy.deepcopy(self.base),'probePurpose':probe.SCENE_PURPOSE,'d1c':d,'readFiles':self.common_files+[self.inputs[0]]}
            self.trains[mode]=c;train_records.append(self.source(mode+'-capsule.json',c))
        d={**common,'inputs':sorted(self.inputs,key=lambda r:r['sha256']),'trainingCapsules':train_records}
        self.capsule={**self.base,'probePurpose':probe.PURPOSE,'d1c':d,'readFiles':self.common_files+self.inputs+train_records}
        self.gpu=types.SimpleNamespace(tool=self.capsule,environment=digest(self.capsule),d1c_admission=None)
        self.runtime={'maxMemoryAllocatedBytes':128,'maxMemoryReservedBytes':256}
        self.paths=[self.root/name for name in probe.OUTPUTS]
        for path in self.paths:
            fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd)
        self.calls=[]

    def source(self,name,raw):
        raw=json.dumps(raw,sort_keys=True,separators=(',',':')).encode() if isinstance(raw,(dict,list)) else raw
        path=self.root/name;path.write_bytes(raw)
        return {'path':str(path),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}

    def modeled_run(self,passed=True):
        def bootstrap(capsule,controls,checkpoint):
            self.calls.append('bootstrap');return {'runtime':self.runtime}
        def run(request,paths,destination,**kwargs):
            self.calls.append('gate');self.assertEqual(len(paths),12)
            (destination/probe.OUTPUTS[0]).write_text(json.dumps({'schema':'forensic-spatial-d1c-gate/v1','gate':{'passed':passed},'request':request}))
            np.savez_compressed(destination/probe.OUTPUTS[1],raw=np.array([float('nan')]))
            np.savez_compressed(destination/probe.OUTPUTS[2])
        def validate(request,report,arrays):
            self.calls.append('coverage');self.assertEqual(set(arrays),set(probe.OUTPUTS[1:]));self.assertTrue(np.isnan(arrays[probe.OUTPUTS[1]]['raw'][0]))
        def load(name,record):return types.SimpleNamespace(run=bootstrap) if name=='spatial_gsplat_probe' else types.SimpleNamespace(run_gate=run,validate_gate_outputs=validate)
        modules={'spatial_gpu_probe':types.SimpleNamespace(load_pinned=load),
            'torch':types.SimpleNamespace(cuda=types.SimpleNamespace(synchronize=lambda:None,max_memory_allocated=lambda _:256,max_memory_reserved=lambda _:512))}
        with patch.dict(sys.modules,modules),patch.object(probe,'load_diagnostic',return_value=object()):
            return probe.run(self.capsule,{'input':{'sha256':self.catalog['cases'][0]['sourceSha256']}},output_paths=self.paths)

    def proof(self,entry):
        return {'schema':probe.SCHEMA,'purpose':probe.PURPOSE,'stage':'d1c-observation-complete','success':True,
            'bootstrap':{'runtime':self.runtime},'runtime':self.runtime,'cuda':{'deviceCount':1,'synchronized':True},
            'qualification':dict(probe.QUALIFICATION),'d1c':{'descriptor':self.capsule['d1c'],'scope':self.scope,'selection':entry,
                'outputs':[{'basename':name,'sha256':str(i+1)*64,'byteLength':128} for i,name in enumerate(probe.OUTPUTS)],
                'finiteOutputs':True,'nativeDiagnostic':{'module':'spatial_d1c_native',**self.capsule['d1c']['diagnosticExtension']},
                'criteriaCanonicalSha256':digest({}),'buildManifestCanonicalSha256':digest({}),'gatePassed':True},'limitations':['diagnostic only']}

    def records(self):
        rows={}
        for i,entry in enumerate(self.catalog['cases']):
            proof=self.proof(entry);attempt='gate-'+str(i)
            manifest={'completion':'complete','analyzer':{'implementationSha256':'a'*64},'outputs':copy.deepcopy(proof['d1c']['outputs'])}
            rows[attempt]={'attemptId':attempt,'status':'succeeded','gpuHost':{},'gpuProbe':proof,'manifest':manifest,
                'request':{'analyzer':{'id':'spatial-runtime-probe','environmentSha256':self.gpu.environment},'inputs':[{'sha256':entry['sourceSha256']}]}}
        return rows

    def activate(self,records=None):
        records=self.records() if records is None else records;last=records['gate-22']
        request={'receiptSha256':'b'*64,'resultManifestSha256':digest(last['manifest'])}
        with patch('spatial_gsplat_probe.validate',return_value=None):
            value=admission.admit(self.gpu,'a'*64,records,last,request,lambda _:True,{})
        self.gpu.d1c_admission=value;return value

    def select_mode(self,mode):
        self.gpu.tool=self.trains[mode];self.gpu.environment=digest(self.gpu.tool)

    def train_request(self):
        return {'analyzer':{'id':'gaussian-train','environmentSha256':self.gpu.environment},**copy.deepcopy(self.scope['training'])}

    def test_full_adapter_keeps_failed_numerical_gate_as_completed_observation(self):
        proof=self.modeled_run(False)
        self.assertTrue(proof['success']);self.assertFalse(proof['d1c']['gatePassed']);self.assertFalse(proof['qualification']['scientificQualification'])
        self.assertEqual(self.calls,['bootstrap','gate','coverage']);self.assertEqual(proof['d1c']['outputs'],[probe.output_record(p) for p in self.paths])

    def test_full_adapter_preserves_empty_second_npz_and_undefined_raw_storage(self):
        proof=self.modeled_run();self.assertTrue(proof['d1c']['gatePassed'])
        with np.load(self.paths[2]) as a:self.assertEqual(a.files,[])

    def test_unknown_selector_and_future_training_grants_refuse(self):
        with self.assertRaisesRegex(ValueError,'not prospectively frozen'):probe.selection(self.capsule,'0'*64)
        bad=copy.deepcopy(self.trains['atomic']);bad['d1c']['inputs'].append(self.inputs[3]);bad['d1c']['inputs'].sort(key=lambda r:r['sha256']);bad['readFiles'].append(self.inputs[3])
        with self.assertRaisesRegex(ValueError,'only the original initialization'):probe.descriptor(bad,verify=True)

    def test_missing_exact_source_grant_is_an_effective_mutation_guard(self):
        bad=copy.deepcopy(self.capsule);bad['readFiles'].pop()
        with self.assertRaisesRegex(ValueError,'outside exact capsule grants'):probe.descriptor(bad)
        source=pathlib.Path(probe.__file__).read_text();token="require(all(available.get(r['path']) == r for r in rows), 'D1c source is outside exact capsule grants')"
        self.assertEqual(source.count(token),1)
        mutant=types.ModuleType('mutant');exec(compile(source.replace(token,'pass'),probe.__file__,'exec'),mutant.__dict__)
        self.assertEqual(mutant.descriptor(bad),bad['d1c'])

    def test_twenty_three_gates_admit_only_both_frozen_modes_without_qualification(self):
        value=self.activate();self.assertEqual(len(value['gates']),23)
        for mode in ('atomic','deterministic'):
            self.select_mode(mode);self.assertTrue(admission.admitted(self.gpu,'a'*64,'gaussian-train',{}))
            self.assertTrue(admission.admitted(self.gpu,'a'*64,'spatial-render',{}))
            self.assertFalse(admission.admitted(self.gpu,'a'*64,'spatial-runtime-probe',{}))
        self.gpu.environment='0'*64;self.assertFalse(admission.admitted(self.gpu,'a'*64,'gaussian-train',{}))

    def test_gate_fixture_grant_cannot_hide_outside_training_descriptor(self):
        bad=copy.deepcopy(self.trains['atomic']);bad['readFiles'].append(self.inputs[3])
        old=self.capsule['d1c']['trainingCapsules'][0]
        changed=self.source('atomic-capsule.json',bad)
        self.capsule['d1c']['trainingCapsules'][0]=changed
        self.capsule['readFiles']=[changed if row==old else row for row in self.capsule['readFiles']]
        self.gpu.environment=digest(self.capsule)
        with self.assertRaisesRegex(ValueError,'gate-only fixture'):self.activate()
        source=pathlib.Path(admission.__file__).read_text()
        token="require(sorted(capsule['readFiles'],key=lambda r:r['path']) == expected_reads,"
        self.assertEqual(source.count(token),1)
        mutant=types.ModuleType('mutated_admission');exec(compile(source.replace(token,'require(True,'),admission.__file__,'exec'),mutant.__dict__)
        rows=self.records();last=rows['gate-22']
        with patch('spatial_gsplat_probe.validate',return_value=None):
            result=mutant.admit(self.gpu,'a'*64,rows,last,{'receiptSha256':'b'*64,'resultManifestSha256':digest(last['manifest'])},lambda _:True,{})
        self.assertEqual(result['trainingEnvironments']['atomic']['environmentSha256'],digest(bad))

    def test_failed_missing_duplicate_or_unsettled_gate_cannot_admit(self):
        for change in ('failed','missing','duplicate'):
            with self.subTest(change=change):
                records=self.records()
                if change=='failed':records['gate-3']['gpuProbe']['d1c']['gatePassed']=False
                elif change=='missing':del records['gate-3']
                else:records['duplicate']=copy.deepcopy(records['gate-3'])
                with self.assertRaises(ValueError):self.activate(records)
        rows=self.records();last=rows['gate-22']
        with self.assertRaisesRegex(ValueError,'unsettled'):
            admission.admit(self.gpu,'a'*64,rows,last,{'receiptSha256':'b'*64,'resultManifestSha256':digest(last['manifest'])},lambda _:False,{})

    def test_failed_gate_cannot_launch_successor_or_retry(self):
        rows=self.records();rows['gate-3']['gpuProbe']['d1c']['gatePassed']=False
        request=copy.deepcopy(rows['gate-22']['request'])
        with self.assertRaisesRegex(ValueError,'incomplete or stopped'):admission.assert_request(self.gpu,'a'*64,request,rows,{})

    def test_training_requires_admission_exact_inputs_and_three_attempt_bound(self):
        self.select_mode('atomic');request=self.train_request()
        with self.assertRaisesRegex(ValueError,'lacks its exact gate'):admission.assert_request(self.gpu,'a'*64,request,{}, {})
        self.gpu.tool=self.capsule;self.gpu.environment=digest(self.capsule);self.activate();self.select_mode('atomic');request=self.train_request()
        admission.assert_request(self.gpu,'a'*64,request,{}, {})
        bad=copy.deepcopy(request);bad['inputs'][0]['sha256']='0'*64
        with self.assertRaisesRegex(ValueError,'changed original inputs'):admission.assert_request(self.gpu,'a'*64,bad,{}, {})
        rows={str(i):{'request':copy.deepcopy(request),'status':'succeeded'} for i in range(3)}
        with self.assertRaisesRegex(ValueError,'three-attempt'):admission.assert_request(self.gpu,'a'*64,request,rows,{})
        rows={'other':{'request':{'analyzer':{'id':'gaussian-train','environmentSha256':digest(self.trains['deterministic'])}},'status':'failed'}}
        with self.assertRaisesRegex(ValueError,'incomplete or stopped'):admission.assert_request(self.gpu,'a'*64,request,rows,{})

    def test_render_descends_only_from_same_mode_successful_training(self):
        self.activate();self.select_mode('atomic');train=self.train_request()
        source={'sha256':'c'*64,'byteLength':10,'artifactId':'state-0'};state={'basename':'state.json',**source}
        rows={'train':{'request':train,'status':'succeeded','manifest':{'outputs':[state]}}}
        request={'analyzer':{'id':'spatial-render','environmentSha256':self.gpu.environment},'inputs':[source],
            'parameters':{'policy':self.scope['renderPolicies'][0],'datasetSha256':'d'*64,'stateSha256':'c'*64}}
        admission.assert_request(self.gpu,'a'*64,request,rows,{})
        request['parameters']['stateSha256']='e'*64
        with self.assertRaisesRegex(ValueError,'pending successful training'):admission.assert_request(self.gpu,'a'*64,request,rows,{})

    def test_three_identical_state_bytes_use_distinct_parent_artifacts(self):
        self.activate();self.select_mode('deterministic');rows={}
        for index in range(3):
            train=self.train_request();admission.assert_request(self.gpu,'a'*64,train,rows,{})
            rows['train-'+str(index)]={'attemptId':'train-'+str(index),'launchedAt':index*2,'status':'succeeded','request':train,
                'manifest':{'outputs':[{'basename':'state.json','sha256':'c'*64,'byteLength':10}]}}
            render={'analyzer':{'id':'spatial-render','environmentSha256':self.gpu.environment},
                'inputs':[{'artifactId':'state-'+str(index),'sha256':'c'*64,'byteLength':10}],
                'parameters':{'policy':self.scope['renderPolicies'][0],'datasetSha256':'d'*64,'stateSha256':'c'*64}}
            if index:
                repeated=copy.deepcopy(render);repeated['inputs'][0]['artifactId']='state-0'
                with self.assertRaisesRegex(ValueError,'already rendered'):admission.assert_request(self.gpu,'a'*64,repeated,rows,{})
            admission.assert_request(self.gpu,'a'*64,render,rows,{})
            rows['render-'+str(index)]={'attemptId':'render-'+str(index),'launchedAt':index*2+1,'status':'succeeded','request':render}
        self.assertEqual(len(rows),6)

    def test_gate_limits_reach_kernel_and_final_image(self):
        program='''
import pathlib,resource,sys
from unittest.mock import patch
sys.path.insert(0,sys.argv[1]);import proc_cpu,cuda_workload
spec={'cpuSeconds':120,'fileBytes':32*1024**2}
actual=proc_cpu.command_rlimits({'action':'spatial-d1c-gate',**spec})
for key,value in actual:resource.setrlimit(key,(value,value))
with patch.object(cuda_workload,'runtime_data',return_value={'purpose':'spatial-d1c-gate/v1','spec':spec}):assert actual==cuda_workload.inherited_rlimits({})
for key,value in actual:assert resource.getrlimit(key)==(value,value)
pathlib.Path(sys.argv[2]).write_bytes(bytes(5*1024**2))
'''
        result=subprocess.run([sys.executable,'-B','-c',program,str(HERE/'candidate'),str(self.root/'large')],capture_output=True,text=True,timeout=10)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)

    def test_d1c_scene_callback_keeps_original_thousand_step_trace_and_shard_audit(self):
        from test_spatial_scene_workload import BODY
        from spatial_d1c_scene import OUTPUTS
        outputs=[]
        for name in OUTPUTS:
            path=self.root/name
            fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd)
            outputs.append({'path':str(path),'basename':name})
        telemetry=self.root/'observations.jsonl';telemetry.touch(mode=0o600)
        request={'parameters':{'policy':{'iterations':1000,'checkpointEvery':500}}}
        runtime={'spec':{'argv':['python','-I','-B','child.py'],'fileBytes':11*1024**2},
            'workload':{'schema':'forensic-spatial-d1c-workload/v1','action':'gaussian-train',
                'request':{'sha256':'a'*64},'outputs':outputs,'telemetry':{'path':str(telemetry),'basename':telemetry.name}}}
        cuda=types.SimpleNamespace(synchronize=lambda:None,memory_allocated=lambda:1,memory_reserved=lambda:2,
            max_memory_allocated=lambda:3,max_memory_reserved=lambda:4)
        torch=types.SimpleNamespace(cuda=cuda)
        def setup():return torch,None,{'name':'gsplat','original':True}
        def snapshot(step):return {},{'iteration':step}
        def train(torch):
            history=[]
            for i in range(1,1001):
                history.append({'iteration':i,'frameId':'train','loss':.25,'gaussianCount':4096})
                if i in (500,1000):snapshot(i)
        child=types.SimpleNamespace(setup=setup,train=train,snapshot=snapshot,
            io=types.SimpleNamespace(load_arrays=lambda _:self.fail('D1c shards must not use the64-entry v1 checkpoint parser')))
        def execute():
            setup();train(torch)
            for i in range(4):np.savez_compressed(self.root/f'd1c-diagnostics-{i}.npz',**{f'value{j}':np.ones((2,3),np.float32) for j in range(65)})
            (self.root/'d1c-trajectory.jsonl').write_bytes(b'{"finite":1}\n'*1000)
            (self.root/'d1c-training.json').write_text('{"finite":true}')
        old_trace=sys.gettrace();old_argv=sys.argv
        result=BODY.SceneObservation(runtime,child,request).run(execute)
        self.assertIs(sys.gettrace(),old_trace);self.assertIs(sys.argv,old_argv)
        self.assertEqual(result['telemetry']['iterations'],1000);self.assertEqual(result['telemetry']['checkpoints'],2)
        self.assertEqual([r['basename'] for r in result['outputs']],list(OUTPUTS))
        rows=[json.loads(line) for line in telemetry.read_bytes().splitlines()]
        self.assertEqual(len(rows),1004);self.assertEqual(rows[-1]['kind'],'completed')
        self.assertEqual([r['iteration']['iteration'] for r in rows if r['kind']=='iteration'],list(range(1,1001)))


if __name__=='__main__':unittest.main(verbosity=2)
