"""CPU-only full wrapper rehearsal; native raster/reduction are explicit facades.

Run with the existing CPU-capable Torch interpreter and CUDA_VISIBLE_DEVICES=''.
These tests make no GPU, network, service or repository-data call. All outputs
are temporary. A modeled native operation is not evidence of CUDA arithmetic.
"""
import copy
import hashlib
import importlib.util
import json
import pathlib
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import torch as real

ROOT = pathlib.Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location('d3_duration_tested', pathlib.Path(__file__).parents[1]/'duration.py')
d = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(d)
real.set_num_threads(2)
real.set_num_interop_threads(1)


def load_child():
    spec = importlib.util.spec_from_file_location('d3_cpu_rehearsal_child', ROOT/'spatial_gpu_child.py')
    child = importlib.util.module_from_spec(spec); spec.loader.exec_module(child)
    return child


class Torch:
    def __getattr__(self, key): return getattr(real, key)
    def tensor(self, *args, **kwargs):
        kwargs['device'] = 'cpu'
        return real.tensor(*args, **kwargs)
    def manual_seed(self, seed): real.default_generator.manual_seed(seed)


class Fixture:
    def __init__(self, directory):
        self.directory = pathlib.Path(directory); self.child = load_child()
        self.torch = Torch()
        self.torch.cuda = types.SimpleNamespace(synchronize=lambda:None, manual_seed_all=lambda _:None,
            get_rng_state=lambda:real.tensor([7]+[0]*15,dtype=real.uint8),
            max_memory_allocated=lambda:4096,max_memory_reserved=lambda:8192,
            get_device_name=lambda _: 'CPU FACADE ONLY',get_device_capability=lambda _: (0,0))
        self.native_file = self.directory/'modeled-native.txt'
        self.native_file.write_text('CPU fixture; this is not a CUDA extension')
        self.native_sha = d.file_sha(self.native_file)
        self.wrapper = types.ModuleType('gsplat.cuda._wrapper'); self.wrapper.__file__ = str(self.native_file)
        self.rendering = types.ModuleType('gsplat.rendering'); self.rendering.__file__ = str(self.native_file)
        self.gsplat = types.ModuleType('gsplat'); self.gsplat.__path__ = []; self.gsplat.__version__ = 'CPU FACADE ONLY'
        self.cuda_module = types.ModuleType('gsplat.cuda'); self.cuda_module.__path__ = []; self.cuda_module._wrapper = self.wrapper
        self.gsplat.cuda = self.cuda_module; self.gsplat.rendering = self.rendering
        self.csrc = types.ModuleType('gsplat.csrc'); self.csrc.__file__ = str(self.native_file); self.gsplat.csrc = self.csrc
        self.modules = {m.__name__:m for m in (self.gsplat,self.cuda_module,self.wrapper,self.rendering,self.csrc)}
        self.helper = d.helpers(self.child)
        # All modeled native calls have the same one-intersection topology. Run
        # the actual validator once, then reuse only that modeled structure.
        self.topology_original = self.helper.topology; self.topology_cached = None
        def topology(args):
            if self.topology_cached is None: self.topology_cached = self.topology_original(args)
            assert args[7].tolist() == [0]
            return self.topology_cached
        self.helper.topology = topology
        self.calls = {'raster':0,'projection':0,'collect':0,'reduce':0}; self.fail_nonfinite = False
        owner = self
        class Diagnostic:
            __file__ = str(owner.native_file)
            def build_info(self):
                return {'schema':'forensic-spatial-d1c-native/v1',
                    'componentOrder':'means2d:2,conics:3,colors:3,opacities:1',
                    'originalSourceSha256':'00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e',
                    'accumulation':'original active writes only; intersection ascending, then warp ascending; explicit binary32 RN and signed-zero FTZ'}
            def collect_partials(self,*args):
                owner.calls['collect'] += 1
                p = real.ones((1,8,9),dtype=real.float32)*args[14].sum()*2**-18
                if owner.fail_nonfinite: p.fill_(float('nan'))
                return p,real.ones((1,8),dtype=real.uint8)
            def deterministic_reduce(self,p,w,offsets,order):
                owner.calls['reduce'] += 1
                out = real.zeros((1,4096,9),dtype=real.float32); out[0,0] = p.sum(dim=1)[0]
                return out
        self.diagnostic = Diagnostic()
        def native(name):
            if name == self.helper.d1.NATIVE[0]:
                def forbidden(*args):
                    owner.calls['raster'] += 1
                    raise AssertionError('atomic raster backward must not execute')
                return forbidden
            if name == self.helper.d1.NATIVE[1]:
                def projection(*args):
                    owner.calls['projection'] += 1
                    means,_,q,s = args[:4]; value = args[13].sum()+args[15].sum()
                    return real.ones_like(means)*value,None,real.ones_like(q)*value,real.ones_like(s)*value,None
                return projection
            return lambda *args:None
        self.native_factory = native; self.wrapper._make_lazy_cuda_func = native
        class Raster(real.autograd.Function):
            @staticmethod
            def forward(ctx,means,q,s,opa,col,view,k,width,height):
                n = len(means); radii = real.ones((1,n,2),dtype=real.int32)
                conics = real.ones((1,n,3)); means2d = real.zeros((1,n,2))
                off = real.ones((768,),dtype=real.int64); off[0] = 0
                alpha = real.full((1,height,width,1),.8)
                ctx.raster = (means2d,conics,col[None].contiguous(),opa[None].contiguous(),real.zeros((1,3)),None,
                    off.reshape(1,24,32),real.tensor([0],dtype=real.int32),alpha,
                    real.zeros((1,height,width),dtype=real.int32),width,height,16,False)
                ctx.projection = (means,None,q,s,view,k,width,height,.3,1,radii,conics,None)
                return real.full((1,height,width,3),.3),alpha
            @staticmethod
            def backward(ctx,v_rgb,v_alpha):
                r = owner.wrapper._make_lazy_cuda_func(owner.helper.d1.NATIVE[0])(*ctx.raster,v_rgb,v_alpha,False)
                p = owner.wrapper._make_lazy_cuda_func(owner.helper.d1.NATIVE[1])(*ctx.projection,r[1],
                    real.zeros((1,4096)),r[2],None,False)
                return p[0],p[2],p[3],r[4][0],r[3][0],None,None,None,None
        def rasterization(means,q,s,opa,col,view,k,width,height,**kwargs):
            rgb,alpha = Raster.apply(means,q,s,opa,col,view,k,width,height)
            if kwargs['render_mode'] == 'RGB+ED': rgb = real.cat([rgb,real.ones_like(alpha)],dim=-1)
            return rgb,alpha,{}
        self.gsplat.rasterization = rasterization
        self.authority = {'authorityType':'GENERATOR_GROUND_TRUTH',
            'admissionId':'543f5fff-0f88-4cee-a19d-52333e1272b3',
            'admissionSha256':'88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde',
            'datasetId':'3f7e6c25-f007-4dec-a0b4-9f8e5139c32b',
            'datasetSha256':'cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d'}
        frames = []; self.paths = {}
        for i in range(7):
            image = self.directory/('train-'+str(i)+'.png')
            Image.fromarray(np.full((384,512,3),40+i*15,np.uint8)).save(image)
            identity = d.file_sha(image); self.paths[identity] = image
            camera = {'model':'PINHOLE','params':[430,430,256,192],
                'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[3-i,0,0],'center':[i-3,0,0]}
            frames.append({'frameId':f'cpu-facade-train-{i}','sourceEvidenceId':f'cpu-facade-evidence-{i}',
                'nativeSha256':str(i)*64,'displaySha256':identity,'width':512,'height':384,'pts':'0',
                'timeBaseNumerator':'1','timeBaseDenominator':'25','camera':camera,'masks':[]})
        self.training = {'schema':'forensic-spatial-training/v1','datasetSha256':self.authority['datasetSha256'],
            'cameraAuthority':self.authority,'scope':d.SCOPE,'coordinateSystem':self.child.dataset_tools.COORDINATES,
            'seed':7,'initialization':'train-camera-frustum-v1','frames':frames,'limitations':['CPU fixture only']}
        self.training_file = self.directory/'training.json'; self.training_file.write_bytes(d.encoded(self.training))
        training_sha = d.file_sha(self.training_file); self.paths[training_sha] = self.training_file
        views = {kind:[{'frameId':kind+str(i),'width':512,'height':384,'camera':frames[i]['camera'],'split':kind}
                      for i in range(n)] for kind,n in [('validation',1),('held-out',4)]}
        with patch.dict(sys.modules,self.modules): self.reference = self.child.reference(self.torch,self.gsplat)
        self.criteria = {'schema':'forensic-spatial-d3-science/v1','experimentId':d.EXPERIMENT_ID,
            'datasetSha256':self.authority['datasetSha256'],'trainingSha256':training_sha,
            'trainFrameIds':[f['frameId'] for f in frames],'cameraAuthority':self.authority,'reference':self.reference,
            'policy':d.POLICY,'observationSteps':list(d.OBSERVATION_STEPS),'sourcePins':d.SOURCE_PINS,'renderViews':views}
        self.build = {'productionExtensionSha256':self.native_sha,'diagnosticExtension':{'sha256':self.native_sha},
                      'cpuFacadeOnly':True}

    def request(self,index=0):
        return {'action':'gaussian-train','gpuBudgetBytes':8589934592,'parameters':{'policy':copy.deepcopy(d.POLICY),
            'trainingSha256':self.criteria['trainingSha256'],'datasetSha256':self.criteria['datasetSha256'],
            'd3':{'experimentId':d.EXPERIMENT_ID,'freezeSha256':'f'*64,'stage':'train','repeatIndex':index}}}

    def patches(self):
        import contextlib
        stack = contextlib.ExitStack()
        stack.enter_context(patch.dict(sys.modules,self.modules))
        stack.enter_context(patch.object(d,'DIAGNOSTIC_SHA',self.native_sha))
        stack.enter_context(patch.object(d,'PRODUCTION_SHA',self.native_sha))
        stack.enter_context(patch.object(d,'WRAPPER_PINS',{name:self.native_sha for name in d.WRAPPER_PINS}))
        stack.enter_context(patch.object(d,'helpers',return_value=self.helper))
        return stack

    def run(self, out, request=None):
        out.mkdir()
        return d.run_training(request or self.request(),self.paths,out,diagnostic=self.diagnostic,
            criteria=self.criteria,build_manifest=self.build,child=self.child,torch=self.torch,
            gsplat=self.gsplat,reference=self.reference)


class Tests(unittest.TestCase):
    def test_full_two_2000_step_trajectories_and_all_render_branches_cpu_only(self):
        with tempfile.TemporaryDirectory(prefix='d3-duration-cpu-') as directory:
            f = Fixture(directory); original = {name:getattr(f.child,name) for name in d.FUNCTIONS}
            metadata = f.child.dataset_tools,f.child.LIMITATIONS,f.child.io
            previous_trace = sys.gettrace()
            with f.patches():
                reports=[]; observations=[]
                for repeat in (0,1):
                    out = f.directory/('repeat'+str(repeat)); request=f.request(repeat)
                    result = f.run(out,request)
                    report=json.loads((out/'d3-training.json').read_bytes()); rows=json.loads((out/'d3-observations.json').read_bytes())
                    self.assertTrue(d.validate_training_outputs(request,report,rows)['complete'])
                    self.assertLess((out/'d3-training.json').stat().st_size,d.MAX_JSON)
                    self.assertLess((out/'d3-observations.json').stat().st_size,d.MAX_JSON)
                    history=json.loads((out/'training-history.json').read_bytes())
                    self.assertEqual(history['determinism']['gpuAtomics'],d.BACKWARD_DESCRIPTION)
                    self.assertEqual(len(history['iterations']),2000)
                    self.assertTrue(all('F4 cameras' not in line for line in history['limitations']))
                    self.assertEqual(len(result['outputs']),2)
                    reports.append(report); observations.append(rows)
                self.assertEqual(observations[0],observations[1])
                for name in ['initial.npz',*[f'{kind}-{step:06d}.npz' for step in d.CHECKPOINTS for kind in ['gaussians','optimizer','rng']]]:
                    self.assertEqual((f.directory/'repeat0'/name).read_bytes(),(f.directory/'repeat1'/name).read_bytes(),name)
                for step in (1000,2000):
                    state=f.directory/'repeat0'/f'state-{step:06d}.json'
                    value=json.loads(state.read_bytes()); tensors=f.directory/'repeat0'/value['tensors']['basename']
                    paths={d.file_sha(state):state,d.file_sha(tensors):tensors}
                    for mode in ('validation','held-out'):
                        views=f.criteria['renderViews'][mode]
                        request={'action':'spatial-render','gpuBudgetBytes':8589934592,'parameters':{
                            'stateSha256':d.file_sha(state),'datasetSha256':f.criteria['datasetSha256'],'views':views,
                            'policy':{'version':'spatial-render-policy/v1','mode':mode,'frameIds':[v['frameId'] for v in views],
                                      'camera':None,'background':[0,0,0]},
                            'd3':{'experimentId':d.EXPERIMENT_ID,'freezeSha256':'f'*64,'stage':'render','repeatIndex':0,'checkpoint':step}}}
                        out=f.directory/f'render-{step}-{mode}';out.mkdir()
                        d.run_render(request,paths,out,criteria=f.criteria,build_manifest=f.build,child=f.child,
                                     torch=f.torch,gsplat=f.gsplat,reference=f.reference,diagnostic=f.diagnostic)
                        result=json.loads((out/'render.json').read_bytes())
                        self.assertEqual(result['schema'],'forensic-spatial-d3-render/v1')
                        self.assertEqual(result['scope'],d.SCOPE);self.assertEqual(result['cameraAuthority'],f.authority)
                        self.assertEqual(result['d3'],request['parameters']['d3'])
                        mutant=copy.deepcopy(request);mutant['parameters']['views'][0]['camera']['params'][0]+=1
                        with self.assertRaisesRegex(ValueError,'render policy'):d.validate_request(mutant,f.criteria,'spatial-render')
                self.assertEqual(f.calls,{'raster':0,'projection':4000,'collect':4000,'reduce':4000})
                self.assertIs(f.wrapper._make_lazy_cuda_func,f.native_factory)
                self.assertEqual((f.child.dataset_tools,f.child.LIMITATIONS,f.child.io),metadata)
                self.assertTrue(all(getattr(f.child,n) is fn for n,fn in original.items()))
                self.assertIs(sys.gettrace(),previous_trace)
                self.assertFalse(real.cuda.is_initialized())

    def test_nonfinite_gradient_stops_and_restores_all_private_hooks(self):
        with tempfile.TemporaryDirectory(prefix='d3-duration-stop-') as directory:
            f=Fixture(directory);f.fail_nonfinite=True
            metadata=f.child.dataset_tools,f.child.LIMITATIONS,f.child.io
            originals={name:getattr(f.child,name) for name in d.FUNCTIONS}
            with f.patches(),self.assertRaisesRegex(ValueError,'nonfinite|Non-finite'):
                f.run(f.directory/'failed')
            self.assertEqual((f.child.dataset_tools,f.child.LIMITATIONS,f.child.io),metadata)
            self.assertTrue(all(getattr(f.child,n) is fn for n,fn in originals.items()))
            self.assertIs(f.wrapper._make_lazy_cuda_func,f.native_factory)
            self.assertFalse((f.directory/'failed'/'d3-training.json').exists())
            self.assertFalse(real.cuda.is_initialized())

    def test_policy_source_grant_and_authority_mutants_refuse_before_training(self):
        with tempfile.TemporaryDirectory(prefix='d3-duration-guards-') as directory:
            f=Fixture(directory)
            for field,value in [('iterations',1000),('initialGaussians',8192),('learningRate',.01),('seed',8)]:
                request=f.request();request['parameters']['policy'][field]=value
                with self.assertRaisesRegex(ValueError,'duration-only'):d.validate_request(request,f.criteria,'gaussian-train')
            criteria=copy.deepcopy(f.criteria);criteria['cameraAuthority']['authorityType']='F4_SOLVED'
            with self.assertRaisesRegex(ValueError,'camera authority'):d.validate_criteria(criteria)
            with self.assertRaisesRegex(ValueError,'read closure'):d.verify_paths(f.paths,set(f.paths)|{'a'*64})
            f.training_file.write_bytes(f.training_file.read_bytes()+b'\n')
            with self.assertRaisesRegex(ValueError,'read closure'):d.verify_paths(f.paths,set(f.paths))
            with patch.object(d,'SOURCE_PINS',{**d.SOURCE_PINS,'spatial_gpu_child.py':'a'*64}):
                with self.assertRaisesRegex(ValueError,'source drift'):d.verify_sources(f.child)
            self.assertEqual(f.calls,{'raster':0,'projection':0,'collect':0,'reduce':0})

    def test_scalar_hash_dimensions_and_measurement_validation(self):
        o=d.Observer(None,Torch(),None,None,None,types.SimpleNamespace(d1=types.SimpleNamespace(NATIVE=())))
        value=o.capture(np.asarray(7,dtype=np.int64));self.assertEqual(value['shape'],[])
        d.validate_measurements(value)
        for changes in ({'finite':False},{'l2':float('nan')},{'sha256':'bad'}):
            with self.assertRaisesRegex(ValueError,'measurement'):d.validate_measurements({**value,**changes})
        with self.assertRaisesRegex(ValueError,'nonfinite'):o.capture(np.asarray(float('nan'),np.float32))


if __name__ == '__main__': unittest.main()
