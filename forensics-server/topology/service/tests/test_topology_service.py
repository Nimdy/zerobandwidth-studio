"""Real Topology dispatch, retained authority and source assembly; computation is modeled."""
import copy
import hashlib
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name,path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def ident(n): return '00000000-0000-4000-8000-%012d' % n


def exercise(directory):
    root = pathlib.Path(directory)
    assembler = load('topology_test_assembler',HERE/'assemble_fixture.py')
    assembled = assembler.assemble(root/'assembly'); tree = pathlib.Path(assembled['output'])
    sys.path.insert(0,str(tree))
    import server
    import spatial_topology_contract as contract
    from protocol import canonical, digest, resources, Refusal
    def file(name, value):
        raw = value if isinstance(value,bytes) else canonical(value).encode()
        p = root/name; p.write_bytes(raw)
        return {'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    images = [{'evidenceId':ident(10+i),'artifactId':ident(20+i),'storage':'derived','role':'spatial-train-image',
               'ordinal':i,'sha256':hashlib.sha256(('TRAIN'+str(i)).encode()).hexdigest(),'byteLength':6} for i in range(7)]
    camera = {'authorityType':'GENERATOR_GROUND_TRUTH','admissionId':ident(30),'admissionSha256':'a'*64,'datasetId':ident(31),'datasetSha256':'b'*64}
    projection = file('training.json',{'datasetSha256':camera['datasetSha256'],'scope':'generator-ground-truth-camera-conditional-appearance-holdout','frames':[{'displaySha256':r['sha256']} for r in images]})
    views = {mode:[{'frameId':ident(60 if mode=='held-out' else 61)+':'+str(i),'split':mode,'width':512,'height':384,'camera':{
        'model':'PINHOLE','params':[400,400,256,192],'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[0,0,0],'center':[0,0,0]}} for i in range(count)] for mode,count in (('held-out',4),('validation',1))}
    freeze = {'schema':'forensic-spatial-topology-freeze/v1','experimentId':ident(40),'caseId':ident(41),'cameraAuthority':camera,
        'training':{'inputs':images,'parameters':{'policy':contract.POLICY,'trainingSha256':projection['sha256'],'datasetSha256':camera['datasetSha256']}},
        'renderPolicies':[{'version':'spatial-render-policy/v1','mode':m,'frameIds':[v['frameId'] for v in rows],'camera':None,'background':[0,0,0]} for m,rows in views.items()],
        'renderViews':views,'evaluationTargets':{m:[{'frameId':v['frameId'],'targetSha256':hashlib.sha256(v['frameId'].encode()).hexdigest(),'masks':[]} for v in rows] for m,rows in views.items()},
        'evaluationPolicy':{'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4},
        'consistencyPolicy':{'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'},'criteria':{'modeled':True},
        'design':{'designId':'f5-topology-fixed4096-one128-event500-20261003','designSha256':'7183180745ad628e548e49c81bf95ee39a604e3868d017a9e346dba6fc49490a','reportSha256':'72585741b63474ff4eb28c074b41fd383ca3dfb6e4db1e3d37d39728d2112a74'},'trainingAttempts':contract.TRAINING_ATTEMPTS,
        'science':{'schema':'forensic-spatial-topology-science/v1','experimentId':ident(40),'policy':contract.POLICY,'cameraAuthority':camera,'topologyDiagnosticSha256':hashlib.sha256(b'modeled diagnostic').hexdigest()},'buildManifest':{'diagnosticExtension':{'sha256':hashlib.sha256(b'modeled diagnostic').hexdigest()},'productionExtensionSha256':'d'*64},'sourcePins':{'model':'c'*64}}
    d = {'schema':'forensic-spatial-topology-capsule/v1','oracle':file('oracle.py',b'modeled source'),
         'bootstrap':file('child.py',b'other modeled source'),'freeze':file('freeze.json',freeze),
         'trainingProjection':projection,'diagnosticExtension':file('diagnostic.so',b'modeled diagnostic'),'inputs':[]}
    tool = {'probePurpose':contract.PURPOSE,'topology':d,'script':d['bootstrap'],'prebuiltExtension':{'sha256':'d'*64},
            'readFiles':[d[k] for k in ('oracle','bootstrap','freeze','trainingProjection','diagnosticExtension')]}
    inventory = types.SimpleNamespace(gpu=types.SimpleNamespace(tool=tool,environment='e'*64,scene_admission=None),implementation='f'*64,environment='1'*64,unchanged=lambda:None)
    inventory.registry = lambda: {'analyzers':[{'id':name,'version':'1','implementationSha256':inventory.implementation,
        'environmentSha256':inventory.gpu.environment if resources(name)['gpu'] else inventory.environment,'available':True} for name in contract.STAGES]}
    # The real descriptor rejects withheld pixels even when introduced as an
    # apparently ordinary capsule readFile outside the numerical input list.
    withheld=copy.deepcopy(tool)
    withheld['readFiles'].append({'path':str(root/'held-out.png'),
        'sha256':freeze['evaluationTargets']['held-out'][0]['targetSha256'],'byteLength':1})
    try:contract.descriptor(withheld,verify=True)
    except Refusal as error:assert 'withheld image pixels' in str(error)
    else:raise AssertionError('Withheld pixels entered the training capsule')
    source=(tree/'spatial_topology_contract.py').read_text()
    grant_guard="require(not forbidden & {r['sha256'] for r in tool.get('readFiles', [])}, 'Topology capsule grants withheld image pixels')"
    namespace=dict(vars(contract));assert source.count(grant_guard)==1
    exec(compile(source.replace(grant_guard,'pass'),str(tree/'mutated-grants.py'),'exec'),namespace)
    namespace['descriptor'](withheld,verify=True)
    launched=[]
    class Thread:
        def __init__(self,**kwargs): self.kwargs=kwargs
        def start(self): launched.append(self.kwargs)
    def service(path):
        with patch.object(server,'Inventory',return_value=inventory): return server.Service(path,'modeled capsule')
    def train(index, attempt):
        chosen=contract.TRAINING_ATTEMPTS[index]
        params=copy.deepcopy(freeze['training']['parameters'])
        return {'version':1,'action':'execute','attemptId':ident(attempt),'leaseToken':ident(attempt+100),'specSha256':'2'*64,
            'analyzer':{'id':'gaussian-train','version':'1','implementationSha256':inventory.implementation,'environmentSha256':inventory.gpu.environment},
            'inputs':copy.deepcopy(images),'parameters':{**params,'topology':{
                'experimentId':freeze['experimentId'],'freezeSha256':d['freeze']['sha256'],'stage':'train','controlPrefixSha256':None if chosen['arm']=='fixed' else digest({'schema':'forensic-spatial-topology-control-prefix/v1','modeled':True}),**chosen}},'resources':resources('gaussian-train')}
    def complete(s, attempt, failed=False):
        row=s.records[ident(attempt)]; row['status']='failed' if failed else 'succeeded'
        outputs=[]
        if row['request']['analyzer']['id']=='gaussian-train' and row['request']['parameters']['topology']['arm']=='fixed':
            directory=s.root/'scratch'/row['attemptId']/'outputs';directory.mkdir(parents=True,exist_ok=True)
            event={'schema':'forensic-spatial-topology-event/v1','controlPrefixMaterial':{'schema':'forensic-spatial-topology-control-prefix/v1','modeled':True}}
            def artifact(name,value):
                raw=canonical(value).encode();(directory/name).write_bytes(raw)
                return {'basename':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
            eref=artifact('topology-event.json',event)
            numerical={'action':'gaussian-train','gpuBudgetBytes':8589934592,'parameters':row['request']['parameters']}
            report={'schema':'forensic-spatial-topology-training/v1','success':True,'scientificQualification':False,
                    'request':numerical,'requestCanonicalSha256':digest(numerical),'cameraAuthority':camera,
                    'controlPrefixSha256':digest(event['controlPrefixMaterial']),'event':{'report':eref}}
            outputs=[artifact('topology-training.json',report),eref]
        row['manifest']={'completion':'failed' if failed else 'complete','outputs':outputs, 'execution':copy.deepcopy(row['topologyContext'])}
        s.active=None; s.save(row)
        return row
    def refuse(fn):
        try: fn()
        except (Refusal,FileNotFoundError): return
        raise AssertionError('Expected authority refusal was not reached')
    with patch('spatial_gpu_runtime.host_fingerprint',return_value={'modeled':'host'}),patch.object(server.threading,'Thread',Thread):
        s=service(root/'state'); assert not (s.root/'topology-execution-admissions').exists()
        s.dispatch(train(0,1)); assert len(launched)==1
        row=complete(s,1); authority_path=s.root/'topology-execution-admissions'/row['topologyAuthorityFile']['basename']
        before=authority_path.read_bytes(),authority_path.stat().st_ino,authority_path.stat().st_ctime_ns
        assert json.loads(before[0])['topologyFreeze']==freeze
        restarted=service(s.root); restarted.public(restarted.records[ident(1)])
        assert before==(authority_path.read_bytes(),authority_path.stat().st_ino,authority_path.stat().st_ctime_ns)
        wrong_prefix=train(1,90);wrong_prefix['parameters']['topology']['controlPrefixSha256']='9'*64
        refuse(lambda:restarted.dispatch(wrong_prefix))
        # Removing the comparison admits a caller-selected hash despite valid C0
        # evidence; this reaches the actual dispatch writer, not a mock parser.
        source=(tree/'spatial_topology_contract.py').read_text()
        prefix_guard="require(b['controlPrefixSha256'] == control_prefix(root,previous,f,d), 'Topology request spoofed the completed control prefix')"
        assert source.count(prefix_guard)==1
        namespace=dict(vars(contract));exec(compile(source.replace(prefix_guard,'pass'),str(tree/'mutated-prefix.py'),'exec'),namespace)
        isolated=service(root/'prefix-mutation');isolated.dispatch(train(0,91));complete(isolated,91)
        with patch.object(contract,'assert_request',namespace['assert_request']):isolated.dispatch(wrong_prefix)
        assert isolated.records[ident(90)]['status']=='launching'
        # Report byte drift and a hash-consistent but inconsistent canonical
        # prefix both refuse before any adaptive launch.
        controlled=service(root/'prefix-bytes');controlled.dispatch(train(0,92));c0=complete(controlled,92)
        report_path=controlled.root/'scratch'/ident(92)/'outputs/topology-training.json'
        saved_report=report_path.read_bytes();report_path.write_bytes(saved_report+b' ')
        refuse(lambda:controlled.dispatch(train(1,93)))
        report_path.write_bytes(saved_report)
        tampered=json.loads(saved_report);tampered['controlPrefixSha256']='9'*64
        raw=canonical(tampered).encode();report_path.write_bytes(raw)
        next(o for o in c0['manifest']['outputs'] if o['basename']=='topology-training.json').update(sha256=hashlib.sha256(raw).hexdigest(),byteLength=len(raw))
        controlled.save(c0)
        refuse(lambda:controlled.dispatch(wrong_prefix))
        # Fresh attempt IDs cannot repeat a completed stage or exceed the two bound repetitions.
        refuse(lambda:restarted.dispatch(train(0,2)))
        restarted.dispatch(train(1,3)); complete(restarted,3)
        assert len(restarted.records)==2
        refuse(lambda:restarted.dispatch(train(1,4)))
        wrong=train(2,5);wrong['parameters']['topology']['repeatIndex']=2;refuse(lambda:restarted.dispatch(wrong))
        for i in (2,):
            restarted.dispatch(train(i,10+i));complete(restarted,10+i)
        assert len(restarted.records)==3
        refuse(lambda:restarted.dispatch(train(2,20)))
        assert before==(authority_path.read_bytes(),authority_path.stat().st_ino,authority_path.stat().st_ctime_ns)
        # All eighteen prospective stage identities traverse the real dispatcher.
        # Counts remain separate even when independent parents expose equal bytes.
        full=service(root/'full-sequence'); sequence=200; parents={}
        def output(name, token):
            return {'basename':name,'sha256':hashlib.sha256(token.encode()).hexdigest(),'byteLength':len(token)}
        def wire(outputs, roles):
            return [{'evidenceId':ident(5000+i),'artifactId':ident(6000+i),'storage':'derived','ordinal':i,
                     'role':roles[i],'sha256':o['sha256'],'byteLength':o['byteLength']} for i,o in enumerate(outputs)]
        def descendant(index, action, params, outputs, roles):
            req=train(index,sequence)
            req['analyzer'].update(id=action,environmentSha256=inventory.gpu.environment if resources(action)['gpu'] else inventory.environment)
            req['resources']=resources(action);req['inputs']=wire(outputs,roles)
            req['parameters']={**params,'datasetSha256':camera['datasetSha256'],'topology':{**req['parameters']['topology'],'stage':contract.STAGES[action],'checkpoint':1000}}
            return req
        for index,chosen in enumerate(contract.TRAINING_ATTEMPTS):
            full.dispatch(train(index,sequence));row_full=complete(full,sequence);sequence+=1
            n=chosen['arm']+str(chosen['repeatIndex'])
            states=[output('state-001000.json','state'+str(n)),output('gaussians-001000.npz','tensors'+str(n))]
            row_full['manifest']['outputs']+=states;full.save(row_full)
            for mode in ('held-out','validation'):
                params={'stateSha256':states[0]['sha256'],'views':views[mode],
                        'policy':next(v for v in freeze['renderPolicies'] if v['mode']==mode)}
                req=descendant(index,'spatial-render',params,states,['spatial-gaussian-state','spatial-gaussian-tensors'])
                if n!='fixed0':
                    foreign=copy.deepcopy(req);foreign['parameters']['stateSha256']=parents['fixed0'][0]['sha256'];foreign['inputs']=wire(parents['fixed0'],['spatial-gaussian-state','spatial-gaussian-tensors'])
                    refuse(lambda:full.dispatch(foreign))
                full.dispatch(req);r=complete(full,sequence);sequence+=1
                rendered=[output('render.json',mode+str(n))];r['manifest']['outputs']=rendered;full.save(r)
                refuse(lambda:full.dispatch({**req,'attemptId':ident(sequence),'leaseToken':ident(sequence+100)}))
                targets=freeze['evaluationTargets'][mode]
                target_outputs=[{'sha256':t['targetSha256'],'byteLength':1} for t in targets]
                params={'renderSha256':rendered[0]['sha256'],'targets':targets,'policy':freeze['evaluationPolicy'],
                        'datasetCounts':{'registered':12,'train':7,'validation':1,'heldOut':4,'rejected':0}}
                req=descendant(index,'spatial-evaluate',params,rendered+target_outputs,['spatial-render']+['spatial-eval-target']*len(targets))
                full.dispatch(req);r=complete(full,sequence);sequence+=1
                evaluated=[output('evaluation.json','evaluation'+mode+str(n))];r['manifest']['outputs']=evaluated;full.save(r)
                if mode=='held-out':held_evaluation=evaluated
            req=descendant(index,'scene-consistency',{'policy':freeze['consistencyPolicy'],'evaluationSha256s':[held_evaluation[0]['sha256']]},held_evaluation,['spatial-evaluation'])
            full.dispatch(req);complete(full,sequence);sequence+=1;parents[n]=states
        assert len(full.records)==18 and sequence==218
        service(full.root)  # Revalidate all retained launches and their one authority.
        # Retained context cannot be rewritten while claiming the same public admission.
        bad=copy.deepcopy(row); bad['topologyContext']['topologyFreeze']['criteria']={'changed':True}
        refuse(lambda:contract.verify_row(s.root,bad))
        bad=copy.deepcopy(row); bad['manifest']['execution']['sceneExecutionAdmission']={'old':True}
        refuse(lambda:contract.verify_row(s.root,bad))
        for field in ('topologyContext','topologyAuthorityFile'):
            bad=copy.deepcopy(row); del bad[field]; refuse(lambda:contract.verify_row(s.root,bad))
        for field in ('capacityContext','d3Context','d1cContext'):
            bad=copy.deepcopy(row);bad[field]={};refuse(lambda:contract.verify_row(s.root,bad))
        saved=authority_path.read_bytes(); authority_path.unlink()
        refuse(lambda:service(s.root))
        refuse(lambda:contract.persist_authority(s.root,row['topologyContext'],s.records))
        authority_path.write_bytes(saved); authority_path.chmod(0o600)
        refuse(lambda:service(s.root))
        # Real dispatch rejects changed recipes/grants before any launch/publication.
        for label,mutate in (
            ('recipe',lambda r:r['parameters']['policy'].update(iterations=2000)),
            ('extra-input',lambda r:r['inputs'].append({**r['inputs'][0],'ordinal':7})),
            ('freeze',lambda r:r['parameters']['topology'].update(freezeSha256='9'*64)),
            ('resource',lambda r:r['resources'].update(timeoutSeconds=1799))):
            fresh=service(root/label); req=train(0,10); mutate(req)
            refuse(lambda:fresh.dispatch(req)); assert not fresh.records and not (fresh.root/'topology-execution-admissions').exists()
        # A failed previous attempt stops the next stage. Removing precisely that
        # guard makes the real dispatcher launch it, proving guard reachability.
        stopped=service(root/'stop'); stopped.dispatch(train(0,30)); complete(stopped,30,failed=True)
        refuse(lambda:stopped.dispatch(train(1,31)))
        source=(tree/'spatial_topology_contract.py').read_text()
        guard="require(all(r.get('status') == 'succeeded' and r.get('manifest',{}).get('completion') == 'complete' for r in previous), 'A Topology attempt is incomplete or stopped')"
        assert source.count(guard)==1
        namespace=dict(vars(contract)); exec(compile(source.replace(guard,'pass'),str(tree/'mutated-contract.py'),'exec'),namespace)
        with patch.object(contract,'assert_request',namespace['assert_request']): stopped.dispatch(train(1,31))
        assert stopped.records[ident(31)]['status']=='launching'
    # Actual Runner allocates every extra before calculating its unchanged file
    # cap. Only the final GPU process call is modeled; exact workload/grants are real.
    import runtime
    import spatial_topology_scene
    import spatial_candidate_scene
    inventory.gpu.unchanged=lambda:None
    tool.update(executable={'path':sys.executable},readDirs=[],probeScript=d['bootstrap'],referenceProbe=d['freeze'],
                runtimeLibraryPath=[],runtimeCacheDirectory=str(root/'unused-cache'),runtimeEntropy={'modeled':True})
    tool['prebuiltExtension']['path']=d['diagnosticExtension']['path']
    image_paths={}
    for i,row in enumerate(images):
        p=root/('train-'+str(i)+'.png');p.write_bytes(('TRAIN'+str(i)).encode());image_paths[row['sha256']]=str(p)
    context=contract.assert_request(inventory,train(0,50),{}, {'modeled':'host'})
    for action,mode in (('gaussian-train',None),('spatial-render','held-out'),('spatial-render','validation')):
        req=train(0,50); paths={**image_paths,projection['sha256']:projection['path']}
        if mode:
            tensor=file('tensor-'+mode+'.npz',('modeled tensor '+mode).encode())
            state=file('state-'+mode+'.json',{'tensors':{'sha256':tensor['sha256']}})
            paths={state['sha256']:state['path'],tensor['sha256']:tensor['path']}
            req['inputs']=[{'sha256':r['sha256'],'byteLength':r['byteLength']} for r in (state,tensor)]
            req['analyzer']['id']=action;req['resources']=resources(action)
            req['parameters']={'stateSha256':state['sha256'],'datasetSha256':camera['datasetSha256'],
                'policy':next(p for p in freeze['renderPolicies'] if p['mode']==mode),'views':views[mode],
                'topology':{**req['parameters']['topology'],'stage':'render','checkpoint':1000}}
        runner=runtime.Runner(inventory,req,root/'runs'/(mode or 'train')/'outputs',threading.Event(),lambda _:None)
        runner.topology_context={**context,'topologyBinding':req['parameters']['topology']}
        request_path=runner.directory/'spatial-request.json'
        request_path.write_text(canonical({'action':action,'parameters':req['parameters'],'gpuBudgetBytes':req['resources']['gpuProfile']['deviceMemoryBudgetBytes']}))
        argv=[str(request_path),str(runner.directory),*(piece for sha in sorted(paths) for piece in (sha,paths[sha]))]
        def capture(self,spec,tool,argv,input_path,additional,out,err,write,cap,name):
            return spec,argv,write,cap
        with patch.dict(os.environ,{'FORENSICS_SPATIAL_CAPSULE':d['freeze']['path']}), \
             patch('spatial_gpu_runtime.proc_cgroup',return_value='/modeled/zb-forensics.service'), \
             patch('spatial_gpu_runtime.device_records',return_value=[]),patch.object(runtime.Runner,'run_gpu_command',capture):
            spec,full_argv,write,cap=runner.run('spatial_gpu',argv,str(request_path),spatial_candidate_scene.scientific_outputs(action,req['parameters']),32*1024**2,list(paths.values()))
        expected=spatial_candidate_scene.scientific_outputs(action,req['parameters'])+list(contract.TRAIN_OUTPUTS if not mode else contract.RENDER_OUTPUTS)
        assert [p.name for p in write]==expected and all(p.stat().st_size==0 and p.stat().st_mode&0o777==0o600 for p in write)
        assert cap==min(32*1024**2,runner.remaining()//(2+len(write)))
        telemetry=runner.allocate('spatial-observations.jsonl')
        workload=spatial_topology_scene.build_workload(runner,spec,tool,full_argv,request_path,list(paths.values()),write,telemetry)
        assert len(workload['outputs'])==(46 if not mode else 10 if mode=='held-out' else 4)
        assert len(workload['inputs'])==(8 if not mode else 2)
        spatial_candidate_scene.generated_grants(workload,spec)
        assert str(telemetry) not in spec['readFiles']
        if not mode:
            # Exercise the real candidate retention methods and allocator all
            # the way to the original64-artifact boundary, with modeled logs.
            import spatial_candidate_driver as driver
            import numpy as np
            import io
            rng=np.random.default_rng(7)
            probe=io.BytesIO();np.savez_compressed(probe,before=rng.random((384,512,3),dtype=np.float32),after=rng.random((384,512,3),dtype=np.float32))
            probe_bytes=probe.getvalue()
            assert len(probe_bytes)<=5*1024**2<=cap
            for i in range(7):(runner.directory/('topology-probe-%d.npz'%i)).write_bytes(probe_bytes)
            session=driver.CandidateSession.__new__(driver.CandidateSession)
            session.runner=runner;session.root=root/'candidate-model';session.root.mkdir();session.label='attempt'
            work=session.root/session.label;work.mkdir()
            session.report={};session.workload=workload;session.resource_journal=None;session.resource_records=0
            session.observe_resources({'lastObservedAt':1})
            names=('bootstrap.stdout','bootstrap.stderr','helper.stdout','helper.stderr','connect-syscalls.strace','trace.stdout','trace.stderr','stdio-origin.json','analyzer-config.json')
            for name in names:(work/name).write_bytes(b'modeled governance evidence')
            retained=session._retain_outputs();assert len(retained)==9
            for name in ('candidate-terminal-status.json','spatial-workload-binding.json','spatial-workload-proof.json','candidate-runtime.json'):
                session._save_evidence(name,{'modeled':True})
            assert len(list(runner.directory.iterdir()))==64
            assert len(runner.outputs())==64
            refuse(lambda:runner.allocate('sixty-fifth-refused.json'))
            assert len(list(runner.directory.iterdir()))==64
            package_proof={'scientificOutputs':len(write),'governanceOutputs':18,'retainedOutputs':64,
                'allocationDivisor':2+len(write),'perFileLimitBytes':cap,'probeObservedBytes':len(probe_bytes),
                'probeMaximumBytes':5*1024**2,'scratchLimitBytes':req['resources']['scratchBytes'],
                'sixtyFifthOutputRefused':True,'realRunnerAndRetentionMethods':True}
            # The resource guard is exercised with the actual allocator and a
            # valid but too-full scratch area. Removing it reaches the modeled
            # final launch with an insufficient file cap.
            runtime_source=(tree/'runtime.py').read_text()
            cap_guard="if len(write)!=46 or cap<5*1024**2:raise Refusal('topology-output-bound','Frozen topology package does not fit the original per-file allocator')"
            assert runtime_source.count(cap_guard)==1
            mutated=dict(vars(runtime));exec(compile(runtime_source.replace(cap_guard,'pass'),str(tree/'mutated-file-cap.py'),'exec'),mutated)
            for klass,label,allowed in ((runtime.Runner,'tight-guard',False),(mutated['Runner'],'tight-mutant',True)):
                tight=klass(inventory,req,root/label/'outputs',threading.Event(),lambda _:None)
                with tight.allocate('prior-staging.bin').open('wb') as stream:stream.truncate(16*1024**2)
                with patch.dict(os.environ,{'FORENSICS_SPATIAL_CAPSULE':d['freeze']['path']}), \
                     patch('spatial_gpu_runtime.proc_cgroup',return_value='/modeled/zb-forensics.service'), \
                     patch('spatial_gpu_runtime.device_records',return_value=[]),patch.object(klass,'run_gpu_command',capture):
                    try:result=tight.run('spatial_gpu',argv,str(request_path),spatial_candidate_scene.scientific_outputs(action,req['parameters']),32*1024**2,list(paths.values()))
                    except Refusal as error:
                        assert not allowed and error.code=='topology-output-bound'
                    else:assert allowed and result[3]<5*1024**2
            package_proof['perFileGuardMutationReached']=True
    # Assembly verifies every original file; a numerical-source mutation cannot
    # become the baseline by being present in the source directory alone.
    baseline=root/'assembly/baseline'; manifest=root/'assembly/baseline-files.json'
    source=baseline/'forensics-server/spatial_gpu_child.py'; source.write_bytes(source.read_bytes()+b'\n')
    try: assembler.builder.prepare(baseline,manifest,root/'bad-tree')
    except ValueError as error: assert 'bytes differ' in str(error)
    else: raise AssertionError('Changed frozen numerical source accepted')
    print(json.dumps({'passed':True,'realDispatch':True,'restartPreserved':True,'failedAttemptGuardMutationReached':True,
        'controlPrefixSpoofGuardMutationReached':True,'withheldPixelGrantMutationReached':True,
        'historicalSourceDriftRefused':True,'package':package_proof}))


class Tests(unittest.TestCase):
    def test_real_service_dispatch_storage_stop_and_source_closure(self):
        with tempfile.TemporaryDirectory(prefix='topology-service-test-') as directory:
            result=subprocess.run([sys.executable,'-B',str(__file__),'--exercise',directory],text=True,capture_output=True,timeout=45)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertTrue(json.loads(result.stdout)['passed'])


if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise':exercise(sys.argv[2])
    else:unittest.main()
