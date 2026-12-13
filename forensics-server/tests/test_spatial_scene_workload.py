"""Real scene wrapper, with only boundary and frozen-science bodies substituted.

No Torch, GPU, namespace, Landlock, or seccomp operation is executed here.
"""
import contextlib
import ast
import copy
import hashlib
import importlib.util
import json
import os
import pathlib
import resource
import sys
import tempfile
import types
import unittest
from unittest.mock import patch


ROOT = pathlib.Path(__file__).resolve().parents[1] / 'candidate'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


BASE = load('_scene_base', ROOT / 'analyzer_cpu.py')
with patch.dict(sys.modules, {'analyzer_cpu': BASE}):
    saved_path = sys.path[:]
    try:
        BODY = load('_scene_body', ROOT / 'cuda_workload.py')
    finally:
        sys.path[:] = saved_path


def record(path):
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


class Tests(unittest.TestCase):
    def execute(self,directory,*,failure=None,mutate=None,action='gaussian-train'):
        config_path,runtime,config,output,telemetry=self.fixture(directory,action)
        calls=[];emitted=[];old_argv=sys.argv;old_trace=sys.gettrace()
        if mutate:mutate(runtime,config,output,telemetry)
        descriptor=pathlib.Path(config['gpuBootstrap']['runtime']['path'])
        descriptor.write_text(json.dumps(runtime));config['gpuBootstrap']['runtime']=record(descriptor)
        config_path.write_text(json.dumps(config))
        def step(name):
            calls.append(name)
            if failure==name:raise ValueError('planned '+name)
        cuda=types.SimpleNamespace(synchronize=lambda:step('synchronize'),memory_allocated=lambda:11,
            memory_reserved=lambda:22,max_memory_allocated=lambda:33,max_memory_reserved=lambda:44)
        torch=types.SimpleNamespace(cuda=cuda)
        def setup():step('setup');return torch,None,{'name':'gsplat','sourceCommit':'frozen'}
        def snapshot():step('snapshot');return {},{'basename':'checkpoint.json','sha256':'c'*64,'byteLength':23}
        def train(torch):
            history=[]
            for i in (1,2):
                history.append({'iteration':i,'frameId':'train','loss':float('nan') if failure=='nonfinite-loss' else .25,'gaussianCount':16,'elapsedSeconds':i*.01})
                step('iteration-'+str(i))
            snapshot()
        def main():
            step('science');self.assertEqual(sys.argv,runtime['spec']['argv'][3:]);setup()
            if action=='gaussian-train':train(torch)
            if failure=='empty-output':return
            output.write_text('{"value":NaN}' if failure=='nonfinite-output' else '{"finite":1}')
        child=types.SimpleNamespace(main=main,setup=setup,train=train,snapshot=snapshot)
        def prepare(value,fd):step('prepare');return {'transport':types.SimpleNamespace(close=lambda:step('close'))}
        def verified(name,value):step('load-science');self.assertEqual(name,'spatial_gpu_child');return child
        def barrier(context):step('barrier-'+str(1+sum(x.startswith('barrier-') for x in calls)))
        with contextlib.ExitStack() as stack:
            for obj,name,value in ((BODY,'HERE',pathlib.Path(directory)),(BASE,'prepare',prepare),
                (BASE,'enforce',lambda c:step('enforce')),(BASE,'emit',emitted.append),
                (BODY,'barrier',barrier),(BODY,'load_verified',verified)):
                stack.enter_context(patch.object(obj,name,value))
            code=BODY.main(['9',str(config_path)])
        self.assertIs(sys.argv,old_argv);self.assertIs(sys.gettrace(),old_trace)
        rows=[json.loads(r) for r in telemetry.read_text().splitlines()] if telemetry.exists() and not telemetry.is_symlink() else []
        return code,calls,emitted[-1],rows,runtime

    def test_entry_delivers_closed_original_limits_without_a_second_launcher(self):
        calls=[]
        proc=types.SimpleNamespace(bootstrap=lambda *a,**kw:calls.append((a,kw)) or 0)
        saved_path=sys.path[:]
        try:
            with patch.dict(sys.modules,{'proc_cpu':proc}):
                entry=load('_scene_entry',ROOT/'candidate_entry.py')
            self.assertEqual(entry.main(['--bootstrap','5','100','7','--scene-limits','gaussian-train','1700','8388608']),0)
        finally:sys.path[:]=saved_path
        self.assertEqual(calls,[((5,100,7),{'probe_affinity':True,'execution_limits':{'action':'gaussian-train','cpuSeconds':1700,'fileBytes':8388608}})])

    def fixture(self, directory, action='gaussian-train'):
        directory = pathlib.Path(directory)
        work = directory / 'attempt'; work.mkdir()
        source = directory / 'spatial_gpu_child.py'
        source.write_text('def main():\n    pass\n')
        image = work / 'image.png'; image.write_bytes(b'train-image')
        training = work / 'training.json'
        training.write_text(json.dumps({'frames': [{'displaySha256': record(image)['sha256']}]}))
        inputs = [record(training), record(image)]
        request = work / 'request.json'
        request.write_text(json.dumps({'action': action, 'gpuBudgetBytes': 8589934592,
            'parameters': {'trainingSha256': record(training)['sha256'], 'datasetSha256': 'd'*64,
                           'policy': {'iterations': 2, 'checkpointEvery':2}}}))
        if action=='spatial-render':
            training.write_text(json.dumps({'tensors':{'sha256':record(image)['sha256']}}))
            inputs=[record(training),record(image)]
            request.write_text(json.dumps({'action':action,'gpuBudgetBytes':8589934592,
                'parameters':{'stateSha256':record(training)['sha256'],'datasetSha256':'d'*64,'policy':{}}}))
        output = work / 'training-history.json'; output.write_bytes(b'')
        telemetry = work / 'observation.jsonl'; telemetry.write_bytes(b'')
        output.chmod(0o600);telemetry.chmod(0o600)
        argv = ['/pinned/python', '-I', '-B', str(source), str(request), str(work)]
        for r in sorted(inputs, key=lambda r: r['sha256']): argv.extend([r['sha256'], r['path']])
        workload = {'schema': 'forensic-spatial-workload/v1', 'action': action,
            'script': record(source), 'request': record(request), 'inputs': inputs,
            'outputs': [{'path': str(output), 'basename': output.name}],
            'telemetry': {'path': str(telemetry), 'basename': telemetry.name}}
        runtime = {'purpose': 'spatial-workload/v1', 'capsule': {}, 'workload': workload,
            'spec': {'threads': 2, 'gpuProfile': {'addressSpaceBytes': 1099511627776,
                'maxTasks': 64, 'deviceMemoryBudgetBytes': 8589934592},
                'executable': '/pinned/python', 'gpuScope': {'controlGroup': '/exact/scope'},
                'cpuSeconds': 1700 if action=='gaussian-train' else 290, 'fileBytes': 8*1024*1024, 'argv': argv,
                'readFiles': [str(source), str(request), *(r['path'] for r in inputs), str(output)],
                'writeFiles': [str(output), str(telemetry)], 'readDirs': [],
                'runtimeCacheDirectory': {'path': '/disabled-cache'}, 'runtimeLibraryPath': ['/pinned/lib']}}
        descriptor = work / 'gpu-runtime.json'
        descriptor.write_text(json.dumps(runtime))
        config = {'cpuDiagnosticMode': 'cuda-bootstrap', 'executable': {'path': '/pinned/python'},
            'scopePath': '/exact/scope', 'gpuBootstrap': {'schema': 'forensic-candidate-spatial/v1',
                'purpose': 'spatial-workload/v1', 'affinity': [2, 3], 'runtime': record(descriptor)}}
        config_path = work / 'config.json'; config_path.write_text(json.dumps(config))
        return config_path, runtime, config, output, telemetry

    def test_actual_scene_main_runs_after_policy_and_restores_original_argv(self):
        with tempfile.TemporaryDirectory() as directory:
            config_path, runtime, config, output, telemetry = self.fixture(directory)
            calls = []; emitted = []; original_argv = sys.argv
            def prepare(value, fd):
                self.assertEqual(value, config); self.assertEqual(fd, 9); calls.append('prepare')
                return {'transport': types.SimpleNamespace(close=lambda: calls.append('close'))}
            def enforce(context): calls.append('enforce')
            def barrier(context): calls.append('barrier')
            torch = types.SimpleNamespace(cuda=types.SimpleNamespace(synchronize=lambda: calls.append('synchronize'),
                memory_allocated=lambda:11,memory_reserved=lambda:22,max_memory_allocated=lambda:33,max_memory_reserved=lambda:44))
            def setup(): return torch,object(),{'name':'gsplat','sourceCommit':'pinned'}
            def snapshot():return {},{'basename':'checkpoint-000002.json','sha256':'c'*64,'byteLength':23}
            def train(torch):
                history=[]
                for i in (1,2):history.append({'iteration':i,'frameId':'train','loss':.25,'gaussianCount':16,'elapsedSeconds':i*.01})
                snapshot()
            def main():
                calls.append('science')
                self.assertEqual(sys.argv, runtime['spec']['argv'][3:])
                setup();train(torch)
                output.write_text('{"finite":1}')
            def verified(name, value):
                calls.append('load-science'); self.assertEqual(name, 'spatial_gpu_child')
                return types.SimpleNamespace(main=main,setup=setup,train=train,snapshot=snapshot)
            with contextlib.ExitStack() as stack:
                for obj, name, value in ((BODY,'HERE',pathlib.Path(directory)),(BASE,'prepare',prepare),
                    (BASE,'enforce',enforce),(BASE,'emit',emitted.append),(BODY,'barrier',barrier),
                    (BODY,'load_verified',verified)):
                    stack.enter_context(patch.object(obj,name,value))
                code = BODY.main(['9',str(config_path)])
            self.assertEqual(code,0,emitted)
            self.assertEqual(calls,['prepare','enforce','barrier','load-science','science','synchronize','barrier','close'])
            self.assertIs(sys.argv,original_argv)
            self.assertEqual(emitted[-1]['stage'],'analyzer-spatial-result')
            self.assertFalse(emitted[-1]['broaderQualification'])
            self.assertEqual(emitted[-1]['outputs'][0]['sha256'],record(output)['sha256'])
            rows=[json.loads(x) for x in telemetry.read_text().splitlines()]
            self.assertEqual([r['kind'] for r in rows],['started','iteration','iteration','checkpoint','completed'])
            self.assertEqual(rows[1]['torchAllocatedBytes'],11)

    def test_render_uses_same_policy_and_state_only_body_without_training(self):
        with tempfile.TemporaryDirectory() as d:code,calls,result,rows,_=self.execute(d,action='spatial-render')
        self.assertEqual(code,0,result);self.assertNotIn('iteration-1',calls)
        self.assertEqual(result['action'],'spatial-render');self.assertEqual(result['runtime']['name'],'gsplat')
        self.assertEqual(result['cuda'],{'synchronized':True})
        self.assertEqual([r['kind'] for r in rows],['started','completed'])

    def test_real_entrypoint_retains_partial_history_and_original_failure(self):
        for failure in ('prepare','enforce','barrier-1','load-science','science','setup','iteration-2','snapshot','synchronize','barrier-2'):
            with self.subTest(failure=failure),tempfile.TemporaryDirectory() as d:
                code,calls,result,rows,_=self.execute(d,failure=failure)
            self.assertEqual(code,1);self.assertFalse(result['pass'])
            self.assertEqual(result['failure']['message'],'planned '+failure)
            self.assertLessEqual(calls.count('science'),1)
            if failure=='iteration-2':
                self.assertEqual([r['iteration']['iteration'] for r in rows if r['kind']=='iteration'],[1,2])
                self.assertEqual(rows[-1]['kind'],'failed')
            if failure in ('prepare','enforce','barrier-1'):self.assertNotIn('load-science',calls)

    def test_nonfinite_or_empty_scientific_evidence_cannot_pass(self):
        for failure in ('nonfinite-loss','nonfinite-output','empty-output'):
            with self.subTest(failure=failure),tempfile.TemporaryDirectory() as d:
                code,calls,result,rows,_=self.execute(d,failure=failure)
            self.assertEqual(code,1);self.assertFalse(result['pass']);self.assertEqual(rows[-1]['kind'],'failed')
            self.assertNotIn('barrier-2',calls)

    def test_closed_descriptor_rejects_wrong_argv_outputs_selfread_and_limits(self):
        mutations=[lambda r,c,o,t:r['spec']['argv'].append('/heldout'),
            lambda r,c,o,t:r['spec']['writeFiles'].append('/extra'),
            lambda r,c,o,t:r['spec']['readFiles'].remove(str(o)),
            lambda r,c,o,t:r['spec']['readFiles'].append(str(t)),
            lambda r,c,o,t:r['spec'].__setitem__('cpuSeconds',1801),
            lambda r,c,o,t:r['spec'].__setitem__('fileBytes',32*1024*1024+1),
            lambda r,c,o,t:r['workload'].__setitem__('action','arbitrary-executable')]
        for mutate in mutations:
            with self.subTest(mutate=mutate),tempfile.TemporaryDirectory() as d:
                code,calls,result,rows,_=self.execute(d,mutate=mutate)
            self.assertEqual(code,1);self.assertNotIn('prepare',calls);self.assertEqual(rows,[])

    def test_extra_authenticated_heldout_path_is_refused_before_science_import(self):
        def add(r,c,o,t):
            extra=o.parent/'heldout.png';extra.write_bytes(b'heldout-pixels')
            r['workload']['inputs'].append(record(extra));r['spec']['readFiles'].append(str(extra))
            r['spec']['argv']=r['spec']['argv'][:6]
            for rec in sorted(r['workload']['inputs'],key=lambda v:v['sha256']):r['spec']['argv'].extend([rec['sha256'],rec['path']])
        with tempfile.TemporaryDirectory() as d:code,calls,result,rows,_=self.execute(d,mutate=add)
        self.assertEqual(code,1);self.assertIn('input grants differ',result['failure']['message'])
        self.assertNotIn('load-science',calls)

    def test_source_drift_and_output_symlink_or_nonempty_refuse_before_body(self):
        def drift(r,c,o,t):pathlib.Path(r['workload']['inputs'][0]['path']).write_bytes(b'drift')
        def link(r,c,o,t):o.unlink();o.symlink_to(t)
        def nonempty(r,c,o,t):o.write_bytes(b'prior')
        for mutate in (drift,link,nonempty):
            with self.subTest(mutate=mutate),tempfile.TemporaryDirectory() as d:
                code,calls,result,rows,_=self.execute(d,mutate=mutate)
            self.assertEqual(code,1);self.assertNotIn('load-science',calls)

    def test_failed_telemetry_close_does_not_replace_scientific_failure_or_close_twice(self):
        original=BODY.os.close;closed=[];descriptor=None
        def close(fd):
            nonlocal descriptor
            try:target=os.readlink('/proc/self/fd/'+str(fd))
            except OSError:target=''
            if target.endswith('/observation.jsonl'):
                descriptor=fd;closed.append(fd);original(fd);raise OSError(5,'planned telemetry close')
            original(fd)
        with tempfile.TemporaryDirectory() as d,patch.object(BODY.os,'close',close):
            code,calls,result,rows,_=self.execute(d,failure='iteration-2')
        self.assertEqual(code,1);self.assertEqual(result['failure']['message'],'planned iteration-2')
        self.assertEqual(result['failure']['observationCloseError']['type'],'OSError')
        self.assertEqual(closed,[descriptor]);self.assertEqual(rows[-1]['kind'],'failed')

    def test_causal_scene_input_guard_mutant_reaches_the_body(self):
        source=(ROOT/'cuda_workload.py').read_text()
        old="base.require(set(by_sha)==expected,'scene input grants differ from train-only manifest or state-only renderer')"
        self.assertEqual(source.count(old),1)
        ns=dict(BODY.__dict__)
        exec(compile(source.replace(old,"base.require(True,'scene input grants differ from train-only manifest or state-only renderer')"),str(ROOT/'cuda_workload.py'),'exec'),ns)
        mutant=types.FunctionType(ns['scene_body'].__code__,BODY.__dict__)
        def mutate(r,c,o,t):
            extra=o.parent/'heldout.png';extra.write_bytes(b'heldout')
            r['workload']['inputs'].append(record(extra));r['spec']['readFiles'].append(str(extra))
            r['spec']['argv']=r['spec']['argv'][:6]
            for rec in sorted(r['workload']['inputs'],key=lambda x:x['sha256']):r['spec']['argv'].extend([rec['sha256'],rec['path']])
        with tempfile.TemporaryDirectory() as d:code,calls,_,_,_=self.execute(d,mutate=mutate)
        self.assertEqual(code,1);self.assertNotIn('science',calls)
        with tempfile.TemporaryDirectory() as d,patch.object(BODY,'scene_body',mutant):
            code,calls,_,_,_=self.execute(d,mutate=mutate)
        self.assertEqual(code,0);self.assertIn('science',calls)

    def test_causal_self_read_guard_mutant_reaches_boundary_with_incomplete_grant(self):
        source=(ROOT/'cuda_workload.py').read_text()
        old="base.require(type(s['readFiles'])is list and all(p in s['readFiles'] for p in [*source_paths,w['script']['path'],w['request']['path'],*outputs]),'scene exact read or self-hash grants missing')"
        self.assertEqual(source.count(old),1);ns=dict(BODY.__dict__)
        exec(compile(source.replace(old,"base.require(True,'scene exact read or self-hash grants missing')"),str(ROOT/'cuda_workload.py'),'exec'),ns)
        mutant=types.FunctionType(ns['validate_scene'].__code__,BODY.__dict__)
        mutate=lambda r,c,o,t:r['spec']['readFiles'].remove(str(o))
        with tempfile.TemporaryDirectory() as d:code,calls,_,_,_=self.execute(d,mutate=mutate)
        self.assertEqual(code,1);self.assertNotIn('prepare',calls)
        with tempfile.TemporaryDirectory() as d,patch.object(BODY,'validate_scene',mutant):
            code,calls,_,_,_=self.execute(d,mutate=mutate)
        self.assertEqual(code,0);self.assertIn('prepare',calls)

    def test_scene_limit_mapping_keeps_every_other_rlimit_exact(self):
        with tempfile.TemporaryDirectory() as d:
            _,runtime,config,_,_=self.fixture(d)
            with patch.object(BODY,'HERE',pathlib.Path(d)):
                actual=dict(BODY.inherited_rlimits(config))
        expected=dict(BASE.RLIMITS);expected[resource.RLIMIT_CPU]=1700;expected[resource.RLIMIT_FSIZE]=8*1024*1024
        self.assertEqual(actual,expected)

    def test_actual_bootstrap_sets_limits_before_any_namespace_operation(self):
        source=(ROOT/'proc_cpu.py').read_text();tree=ast.parse(source)
        selected=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in ('command_rlimits','bootstrap')]
        calls=[];limits={};sent=[]
        class StopBeforeUnshare(Exception):pass
        sock=types.SimpleNamespace(settimeout=lambda v:None,close=lambda:None)
        fake_resource=types.SimpleNamespace(**{k:getattr(resource,k) for k in ('RLIMIT_CORE','RLIMIT_AS','RLIMIT_CPU','RLIMIT_FSIZE','RLIMIT_NOFILE')},
            setrlimit=lambda k,v:(calls.append(('set',k,v)),limits.__setitem__(k,v)),getrlimit=lambda k:limits[k])
        ns={'resource':fake_resource,'socket':types.SimpleNamespace(socket=lambda **kw:sock),
            'LIBC':types.SimpleNamespace(prctl=lambda *a:0,unshare=lambda *a:(_ for _ in ()).throw(AssertionError('native boundary reached'))),
            'signal':types.SimpleNamespace(SIGKILL=9),'os':types.SimpleNamespace(getppid=lambda:100),
            'checked':lambda v,label:None,'own_proof':lambda:{},'send':lambda s,stage,**kw:sent.append((stage,kw)),
            'recv_gate':lambda *a:(_ for _ in ()).throw(StopBeforeUnshare()),'error_record':lambda e:{'errorType':type(e).__name__}}
        exec(compile(ast.Module(body=selected,type_ignores=[]),str(ROOT/'proc_cpu.py'),'exec'),ns)
        for action,seconds in (('gaussian-train',1700),('spatial-render',290)):
            calls.clear();sent.clear();limits.clear()
            self.assertEqual(ns['bootstrap'](5,100,7,probe_affinity=True,execution_limits={'action':action,'cpuSeconds':seconds,'fileBytes':8388608}),72)
            self.assertEqual(limits[resource.RLIMIT_CPU],(seconds,seconds));self.assertEqual(limits[resource.RLIMIT_FSIZE],(8388608,8388608))
            self.assertEqual(sent[0][0],'bootstrap-before-unshare');self.assertEqual(sent[0][1]['executionLimits']['action'],action)
        for bad in ({'action':'spatial-render','cpuSeconds':301,'fileBytes':1},{'action':'gaussian-train','cpuSeconds':1,'fileBytes':33554433},{'action':'bad','cpuSeconds':1,'fileBytes':1}):
            calls.clear();sent.clear()
            self.assertEqual(ns['bootstrap'](5,100,7,probe_affinity=True,execution_limits=bad),72)
            self.assertEqual(calls,[]);self.assertEqual(sent[0][0],'setup-failed')


if __name__ == '__main__': unittest.main()
