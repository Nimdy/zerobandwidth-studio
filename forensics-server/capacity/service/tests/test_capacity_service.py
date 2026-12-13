"""Real Capacity dispatch, retained authority and source assembly; computation is modeled."""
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
    assembler = load('capacity_test_assembler',HERE/'assemble_fixture.py')
    assembled = assembler.assemble(root/'assembly'); tree = pathlib.Path(assembled['output'])
    sys.path.insert(0,str(tree))
    import server
    import spatial_capacity_contract as contract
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
    freeze = {'schema':'forensic-spatial-capacity-freeze/v1','experimentId':ident(40),'caseId':ident(41),'cameraAuthority':camera,
        'training':{'inputs':images,'parameters':{'policy':contract.POLICY,'trainingSha256':projection['sha256'],'datasetSha256':camera['datasetSha256']}},
        'renderPolicies':[{'version':'spatial-render-policy/v1','mode':m,'frameIds':[v['frameId'] for v in rows],'camera':None,'background':[0,0,0]} for m,rows in views.items()],
        'renderViews':views,'evaluationTargets':{m:[{'frameId':v['frameId'],'targetSha256':hashlib.sha256(v['frameId'].encode()).hexdigest(),'masks':[]} for v in rows] for m,rows in views.items()},
        'evaluationPolicy':{'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4},
        'consistencyPolicy':{'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'},'criteria':{'modeled':True},
        'capacityLevels':contract.CAPACITY_LEVELS,'trainingAttempts':contract.TRAINING_ATTEMPTS,
        'science':{'experimentId':ident(40),'policy':contract.POLICY,'cameraAuthority':camera,'capacityLevels':contract.CAPACITY_LEVELS,'capacityDiagnosticSha256':hashlib.sha256(b'modeled diagnostic').hexdigest()},'buildManifest':{'diagnosticExtension':{'sha256':hashlib.sha256(b'modeled diagnostic').hexdigest()},'productionExtensionSha256':'d'*64},'sourcePins':{'model':'c'*64}}
    d = {'schema':'forensic-spatial-capacity-capsule/v1','oracle':file('oracle.py',b'modeled source'),
         'bootstrap':file('child.py',b'other modeled source'),'freeze':file('freeze.json',freeze),
         'trainingProjection':projection,'diagnosticExtension':file('diagnostic.so',b'modeled diagnostic'),'inputs':[]}
    tool = {'probePurpose':contract.PURPOSE,'capacity':d,'script':d['bootstrap'],'prebuiltExtension':{'sha256':'d'*64},
            'readFiles':[d[k] for k in ('oracle','bootstrap','freeze','trainingProjection','diagnosticExtension')]}
    inventory = types.SimpleNamespace(gpu=types.SimpleNamespace(tool=tool,environment='e'*64,scene_admission=None),implementation='f'*64,environment='1'*64,unchanged=lambda:None)
    inventory.registry = lambda: {'analyzers':[{'id':name,'version':'1','implementationSha256':inventory.implementation,
        'environmentSha256':inventory.gpu.environment if resources(name)['gpu'] else inventory.environment,'available':True} for name in contract.STAGES]}
    launched=[]
    class Thread:
        def __init__(self,**kwargs): self.kwargs=kwargs
        def start(self): launched.append(self.kwargs)
    def service(path):
        with patch.object(server,'Inventory',return_value=inventory): return server.Service(path,'modeled capsule')
    def train(index, attempt):
        chosen=contract.TRAINING_ATTEMPTS[index]
        params=copy.deepcopy(freeze['training']['parameters']);params['policy'].update(initialGaussians=chosen['gaussianCount'],maxGaussians=chosen['gaussianCount'])
        return {'version':1,'action':'execute','attemptId':ident(attempt),'leaseToken':ident(attempt+100),'specSha256':'2'*64,
            'analyzer':{'id':'gaussian-train','version':'1','implementationSha256':inventory.implementation,'environmentSha256':inventory.gpu.environment},
            'inputs':copy.deepcopy(images),'parameters':{**params,'capacity':{
                'experimentId':freeze['experimentId'],'freezeSha256':d['freeze']['sha256'],'stage':'train',**chosen}},'resources':resources('gaussian-train')}
    def complete(s, attempt, failed=False):
        row=s.records[ident(attempt)]; row['status']='failed' if failed else 'succeeded'
        row['manifest']={'completion':'failed' if failed else 'complete','outputs':[], 'execution':copy.deepcopy(row['capacityContext'])}
        s.active=None; s.save(row)
        return row
    def refuse(fn):
        try: fn()
        except (Refusal,FileNotFoundError): return
        raise AssertionError('Expected authority refusal was not reached')
    with patch('spatial_gpu_runtime.host_fingerprint',return_value={'modeled':'host'}),patch.object(server.threading,'Thread',Thread):
        s=service(root/'state'); assert not (s.root/'capacity-execution-admissions').exists()
        s.dispatch(train(0,1)); assert len(launched)==1
        row=complete(s,1); authority_path=s.root/'capacity-execution-admissions'/row['capacityAuthorityFile']['basename']
        before=authority_path.read_bytes(),authority_path.stat().st_ino,authority_path.stat().st_ctime_ns
        assert json.loads(before[0])['capacityFreeze']==freeze
        restarted=service(s.root); restarted.public(restarted.records[ident(1)])
        assert before==(authority_path.read_bytes(),authority_path.stat().st_ino,authority_path.stat().st_ctime_ns)
        # Fresh attempt IDs cannot repeat a completed stage or exceed the two bound repetitions.
        refuse(lambda:restarted.dispatch(train(0,2)))
        restarted.dispatch(train(1,3)); complete(restarted,3)
        assert len(launched)==2
        refuse(lambda:restarted.dispatch(train(1,4)))
        refuse(lambda:restarted.dispatch(train(4,5)))
        for i in (2,3,4):
            restarted.dispatch(train(i,10+i));complete(restarted,10+i)
        assert len(launched)==5
        refuse(lambda:restarted.dispatch(train(4,20)))
        assert before==(authority_path.read_bytes(),authority_path.stat().st_ino,authority_path.stat().st_ctime_ns)
        # All twenty prospective stage identities traverse the real dispatcher.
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
            req['parameters']={**params,'datasetSha256':camera['datasetSha256'],'capacity':{**req['parameters']['capacity'],'stage':contract.STAGES[action],'checkpoint':1000}}
            return req
        for index,chosen in enumerate(contract.TRAINING_ATTEMPTS):
            full.dispatch(train(index,sequence));row_full=complete(full,sequence);sequence+=1
            n=chosen['gaussianCount']
            states=[output('state-001000.json','state'+str(n)),output('gaussians-001000.npz','tensors'+str(n))]
            row_full['manifest']['outputs']=states;full.save(row_full)
            if chosen['repeatIndex']:continue
            for mode in ('held-out','validation'):
                params={'stateSha256':states[0]['sha256'],'views':views[mode],
                        'policy':next(v for v in freeze['renderPolicies'] if v['mode']==mode)}
                req=descendant(index,'spatial-render',params,states,['spatial-gaussian-state','spatial-gaussian-tensors'])
                if n!=4096:
                    foreign=copy.deepcopy(req);foreign['parameters']['stateSha256']=parents[4096][0]['sha256'];foreign['inputs']=wire(parents[4096],['spatial-gaussian-state','spatial-gaussian-tensors'])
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
        assert len(full.records)==20 and sequence==220
        service(full.root)  # Revalidate all retained launches and their one authority.
        # Retained context cannot be rewritten while claiming the same public admission.
        bad=copy.deepcopy(row); bad['capacityContext']['capacityFreeze']['criteria']={'changed':True}
        refuse(lambda:contract.verify_row(s.root,bad))
        bad=copy.deepcopy(row); bad['manifest']['execution']['sceneExecutionAdmission']={'old':True}
        refuse(lambda:contract.verify_row(s.root,bad))
        for field in ('capacityContext','capacityAuthorityFile'):
            bad=copy.deepcopy(row); del bad[field]; refuse(lambda:contract.verify_row(s.root,bad))
        saved=authority_path.read_bytes(); authority_path.unlink()
        refuse(lambda:service(s.root))
        refuse(lambda:contract.persist_authority(s.root,row['capacityContext'],s.records))
        authority_path.write_bytes(saved); authority_path.chmod(0o600)
        refuse(lambda:service(s.root))
        # Real dispatch rejects changed recipes/grants before any launch/publication.
        for label,mutate in (
            ('recipe',lambda r:r['parameters']['policy'].update(iterations=2000)),
            ('extra-input',lambda r:r['inputs'].append({**r['inputs'][0],'ordinal':7})),
            ('freeze',lambda r:r['parameters']['capacity'].update(freezeSha256='9'*64)),
            ('resource',lambda r:r['resources'].update(timeoutSeconds=1799))):
            fresh=service(root/label); req=train(0,10); mutate(req)
            refuse(lambda:fresh.dispatch(req)); assert not fresh.records and not (fresh.root/'capacity-execution-admissions').exists()
        # A failed previous attempt stops the next stage. Removing precisely that
        # guard makes the real dispatcher launch it, proving guard reachability.
        stopped=service(root/'stop'); stopped.dispatch(train(0,30)); complete(stopped,30,failed=True)
        refuse(lambda:stopped.dispatch(train(1,31)))
        source=(tree/'spatial_capacity_contract.py').read_text()
        guard="require(all(r.get('status') == 'succeeded' and r.get('manifest',{}).get('completion') == 'complete' for r in previous), 'A Capacity attempt is incomplete or stopped')"
        assert source.count(guard)==1
        namespace=dict(vars(contract)); exec(compile(source.replace(guard,'pass'),str(tree/'mutated-contract.py'),'exec'),namespace)
        with patch.object(contract,'assert_request',namespace['assert_request']): stopped.dispatch(train(1,31))
        assert stopped.records[ident(31)]['status']=='launching'
    # Actual Runner allocates every extra before calculating its unchanged file
    # cap. Only the final GPU process call is modeled; exact workload/grants are real.
    import runtime
    import spatial_capacity_scene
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
                'capacity':{**req['parameters']['capacity'],'stage':'render','checkpoint':1000}}
        runner=runtime.Runner(inventory,req,root/'runs'/(mode or 'train')/'outputs',threading.Event(),lambda _:None)
        runner.capacity_context={**context,'capacityBinding':req['parameters']['capacity']}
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
        workload=spatial_capacity_scene.build_workload(runner,spec,tool,full_argv,request_path,list(paths.values()),write,telemetry)
        assert len(workload['outputs'])==(17 if not mode else 10 if mode=='held-out' else 4)
        assert len(workload['inputs'])==(8 if not mode else 2)
        spatial_candidate_scene.generated_grants(workload,spec)
        assert str(telemetry) not in spec['readFiles']
    # Assembly verifies every original file; a numerical-source mutation cannot
    # become the baseline by being present in the source directory alone.
    baseline=root/'assembly/baseline'; manifest=root/'assembly/baseline-files.json'
    source=baseline/'forensics-server/spatial_gpu_child.py'; source.write_bytes(source.read_bytes()+b'\n')
    try: assembler.builder.prepare(baseline,manifest,root/'bad-tree')
    except ValueError as error: assert 'bytes differ' in str(error)
    else: raise AssertionError('Changed frozen numerical source accepted')
    print(json.dumps({'passed':True,'realDispatch':True,'restartPreserved':True,'failedAttemptGuardMutationReached':True,'historicalSourceDriftRefused':True}))


class Tests(unittest.TestCase):
    def test_real_service_dispatch_storage_stop_and_source_closure(self):
        with tempfile.TemporaryDirectory(prefix='capacity-service-test-') as directory:
            result=subprocess.run([sys.executable,'-B',str(__file__),'--exercise',directory],text=True,capture_output=True,timeout=45)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertTrue(json.loads(result.stdout)['passed'])


if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise':exercise(sys.argv[2])
    else:unittest.main()
