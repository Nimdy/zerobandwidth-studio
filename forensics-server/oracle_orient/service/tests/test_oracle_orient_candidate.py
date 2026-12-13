"""Execute both real candidate invocation branches with synthetic computation."""
import hashlib,importlib.util,json,pathlib,subprocess,sys,tempfile,types,unittest
from unittest.mock import patch
HERE=pathlib.Path(__file__).resolve().parent
CONTROL_BRIDGE='f1f370bbb96aa13bf4db2b3a3bc08b375ac42aacb360a4c91abbcc8e2bc843ca'

def exercise(directory):
    spec=importlib.util.spec_from_file_location('oracle_assembler',HERE/'assemble_fixture.py');a=importlib.util.module_from_spec(spec);spec.loader.exec_module(a)
    tree=pathlib.Path(a.assemble(directory)['output']);sys.path.insert(0,str(tree/'candidate'));sys.path.insert(0,str(tree))
    spec=importlib.util.spec_from_file_location('candidate_under_test',tree/'candidate/cuda_workload.py');candidate=importlib.util.module_from_spec(spec);spec.loader.exec_module(candidate)
    root=pathlib.Path(directory)
    def record(name,value):
        raw=value if isinstance(value,bytes) else json.dumps(value).encode();p=root/name;p.write_bytes(raw)
        return {'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    native=record('spatial_capacity_native.so',b'modeled extension');calls=[];module=types.SimpleNamespace(__file__=native['path'])
    loader=types.SimpleNamespace(exec_module=lambda v:calls.append('loaded'))
    with patch.object(importlib.util,'spec_from_file_location',return_value=types.SimpleNamespace(loader=loader)),patch.object(importlib.util,'module_from_spec',return_value=module):
        assert candidate.load_capacity_diagnostic(native) is module
        try:candidate.load_capacity_diagnostic({**native,'sha256':'0'*64})
        except Exception:pass
        else:raise AssertionError('Unpinned native loaded')
        assert calls==['loaded']
    projection={'freezeSha256':'f'*64,'experimentId':'example','science':{'contract':'TRAIN-only'},'buildManifest':{'sameOldNative':True}}
    stage=record('stage.json',projection);geometry=record('geometry.json',{'modeled':True})
    for action,arm in (('gaussian-train','control'),('gaussian-train','orient'),('spatial-render','orient')):
        b={'experimentId':'example','freezeSha256':'f'*64,'arm':arm,'stage':'train' if action=='gaussian-train' else 'render'}
        request={'action':action,'parameters':{'oracleOrient':b,'views':[{'modeled':'requested camera only'}]}}
        use_geometry=action=='gaussian-train';use_preflight=action=='gaussian-train' and arm=='orient'
        pref={'scientificSha256':'a'*64,'reports':[{},{}]} if use_preflight else None
        d={'schema':'forensic-spatial-oracle-orient-candidate/v1','freezeSha256':'f'*64,'oracle':{},'bootstrap':{},'trainingProjection':{},'stageProjection':stage,'diagnosticExtension':native,'inputs':[],'geometryProjection':geometry if use_geometry else None}
        w={'action':action,'oracleOrient':{'binding':b,'preflight':pref},'outputs':[{'path':str(root/'declared.json')}]};runtime={'workload':w,'capsule':{'oracleOrient':d}}
        child=types.SimpleNamespace(setup=lambda req:('torch','gsplat','reference'));observation=types.SimpleNamespace(run=lambda fn:fn());got=[]
        def run(req,paths,destination,**kw):
            assert req is request and destination==root and paths=={'b'*64:'/input',**({geometry['sha256']:geometry['path']} if use_geometry else {})}
            assert kw['criteria']=={**projection['science'],**({'allowedViews':request['parameters']['views']} if action=='spatial-render' else {})}
            if action=='gaussian-train':assert kw['preflight_scientific_sha256']==('a'*64 if use_preflight else CONTROL_BRIDGE)
            else:assert 'preflight_scientific_sha256' not in kw
            got.append('ran')
            if action=='gaussian-train':
                import numpy as np
                for name in ('oracle-orient-training.json','oracle-orient-witness.json'):(root/name).write_text('{}')
                for i in range(10):(root/('oracle-orient-observations-%02d.json'%i)).write_text('[]')
                np.savez(root/'oracle-orient-arrays.npz',a=np.zeros(1))
            else:
                for name in ('oracle-orient-render.json','render.json'):(root/name).write_text('{}')
        oracle=types.SimpleNamespace(run_training=run,run_render=run,validate_training_outputs=lambda *args:got.append('validated'),validate_render_outputs=lambda *args:got.append('validated'))
        with patch.object(candidate,'load_verified',return_value=oracle),patch.object(candidate,'load_capacity_diagnostic',return_value=module):
            candidate.oracle_orient_scene_body(runtime,child,request,observation,{'b'*64:{'path':'/input'}})
            assert got==['ran','validated'];got.clear()
            w['oracleOrient']['preflight']=None if use_preflight else {'scientificSha256':'a'*64,'reports':[{},{}]}
            try:candidate.oracle_orient_scene_body(runtime,child,request,observation,{'b'*64:{'path':'/input'}})
            except Exception:pass
            else:raise AssertionError('Incorrect preflight dependency passed candidate')
            assert not got
    # CPU adapter executes source-bound initializer facade without setup/Torch.
    spec=importlib.util.spec_from_file_location('cpu_under_test',tree/'spatial_oracle_orient_cpu.py');cpu=importlib.util.module_from_spec(spec);spec.loader.exec_module(cpu)
    source=record('oracle_stub.py',b"def run_preflight(request,paths,destination,*,criteria,child):\n assert request['action']=='oracle-orient-validate' and set(request)=={'action','parameters'}\n assert child.marker=='unchanged child facade'\n assert criteria=={'contract':'TRAIN-only'}\n return {'modeledExecution':True}\n")
    bootstrap=record('child_stub.py',b"marker='unchanged child facade'\ndef setup(*args): raise AssertionError('No GPU setup in preflight')\n")
    request={'action':'oracle-orient-validate','parameters':{'oracleOrient':{'experimentId':'example','freezeSha256':'f'*64,'stage':'preflight','arm': 'orient'}},'stageProjection':stage,'oracle':source,'bootstrap':bootstrap}
    assert cpu.preflight(request,{},root)=={'modeledExecution':True}
    request['stageProjection']={**stage,'sha256':'0'*64}
    try:cpu.preflight(request,{},root)
    except ValueError:pass
    else:raise AssertionError('Changed CPU projection accepted')
    print(json.dumps({'passed':True,'modeledOnly':True,'gpuExecuted':False,'candidateBranches':3,'cpuBoundEntryExecuted':True}))

class Tests(unittest.TestCase):
    def test_real_candidate_and_cpu_bound_invocation(self):
        with tempfile.TemporaryDirectory(prefix='oracle-candidate-') as d:
            r=subprocess.run([sys.executable,'-B',str(__file__),'--exercise',d],capture_output=True,text=True,timeout=60)
            self.assertEqual(r.returncode,0,r.stdout+r.stderr)

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise':exercise(sys.argv[2])
    else:unittest.main()
