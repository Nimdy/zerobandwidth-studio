"""Native loader and both candidate invocation branches, with no native execution."""
import hashlib
import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HERE=pathlib.Path(__file__).resolve().parent


def exercise(directory):
    spec=importlib.util.spec_from_file_location('topology_assembler',HERE/'assemble_fixture.py')
    assembler=importlib.util.module_from_spec(spec);spec.loader.exec_module(assembler)
    tree=pathlib.Path(assembler.assemble(directory)['output']);sys.path.insert(0,str(tree/'candidate'))
    spec=importlib.util.spec_from_file_location('candidate_under_test',tree/'candidate/cuda_workload.py')
    candidate=importlib.util.module_from_spec(spec);spec.loader.exec_module(candidate)
    root=pathlib.Path(directory)
    def record(name,raw):
        p=root/name;p.write_bytes(raw)
        return {'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    native=record('spatial_capacity_native.so',b'modeled native binary')
    calls=[];module=types.SimpleNamespace(__file__=native['path'])
    loader=types.SimpleNamespace(exec_module=lambda value:calls.append(('dlopen',value)))
    def native_spec(name,path):
        assert name=='spatial_capacity_native' and path==native['path']
        calls.append(('spec',name));return types.SimpleNamespace(loader=loader)
    with patch.object(importlib.util,'spec_from_file_location',native_spec),patch.object(importlib.util,'module_from_spec',return_value=module):
        assert candidate.load_capacity_diagnostic(native) is module
        assert [c[0] for c in calls]==['spec','dlopen']
        wrong={**native,'sha256':'0'*64}
        try:candidate.load_capacity_diagnostic(wrong)
        except Exception:pass
        else:raise AssertionError('Unpinned binary reached extension loader')
        assert len(calls)==2
        def mutate(value):pathlib.Path(native['path']).write_bytes(b'changed during import')
        with patch.object(loader,'exec_module',mutate):
            try:candidate.load_capacity_diagnostic(native)
            except Exception:pass
            else:raise AssertionError('Binary changed during extension loading')
    frozen={'science':{'contract':'frozen'},'buildManifest':{'diagnosticExtension':{'sha256':'a'*64}}}
    freeze=record('freeze.json',json.dumps(frozen).encode())
    descriptor={'freeze':freeze,'oracle':{'mock':True},'diagnosticExtension':native}
    observation=types.SimpleNamespace(run=lambda f:f());child=types.SimpleNamespace(setup=lambda request:('torch','gsplat','reference'))
    for action in ('gaussian-train','spatial-render'):
        binding={'freezeSha256':freeze['sha256']};request={'action':action,'parameters':{'topology':binding}}
        workload={'action':action,'topology':{'freeze':frozen,'binding':binding},'outputs':[{'path':str(root/'declared.json')}]}
        runtime={'workload':workload,'capsule':{'topology':descriptor}}
        got=[]
        def run(req,paths,destination,**kwargs):
            assert req is request and paths=={'b'*64:'/input'} and destination==root
            assert kwargs==dict(diagnostic=module,criteria=frozen['science'],build_manifest=frozen['buildManifest'],child=child,torch='torch',gsplat='gsplat',reference='reference')
            got.append('run')
            names=['topology-training.json','topology-event.json'] if action=='gaussian-train' else ['topology-render.json','render.json']
            for name in names:(root/name).write_text('{}')
            if action=='gaussian-train':
                import numpy as np
                for i in range(10):
                    (root/('topology-observations-%02d.json'%i)).write_text('[]')
                    np.savez(root/('topology-window-%02d.npz'%i),a=np.zeros(1))
                for name in ['topology-event-before.npz','topology-event-after.npz',*('topology-probe-%d.npz'%i for i in range(7))]:np.savez(root/name,a=np.zeros(1))
        oracle=types.SimpleNamespace(run_training=run,run_render=run,validate_training_outputs=lambda *args:got.append('validate'),validate_render_outputs=lambda *args:got.append('validate'))
        with patch.object(candidate,'load_verified',return_value=oracle),patch.object(candidate,'load_capacity_diagnostic',return_value=module):
            candidate.topology_scene_body(runtime,child,request,observation,{'b'*64:{'path':'/input'}})
        assert got==['run','validate']
    print(json.dumps({'passed':True,'nativeHashBeforeAfter':True,'bothCandidateBranches':True}))


class Tests(unittest.TestCase):
    def test_exact_extension_loader_and_real_candidate_call_paths(self):
        with tempfile.TemporaryDirectory(prefix='topology-loader-test-') as directory:
            result=subprocess.run([sys.executable,'-B',str(__file__),'--exercise',directory],text=True,capture_output=True,timeout=45)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertTrue(json.loads(result.stdout)['passed'])


if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise':exercise(sys.argv[2])
    else:unittest.main()
