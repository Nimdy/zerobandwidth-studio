import importlib.util
import pathlib
import unittest
import io
import types

import numpy as np

SPEC = importlib.util.spec_from_file_location('test_d1c', pathlib.Path(__file__).resolve().parents[1]/'spatial_d1c.py')
d = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(d)


class D1cTests(unittest.TestCase):
    def test_zero_intersections(self):
        p = np.zeros((0,8,9), np.float32); writes = np.zeros((0,8), np.uint8)
        offsets, order = d.d1b.csr(np.array([], np.int32))
        value = d.cpu_reduce(p, writes, offsets, order)
        self.assertEqual(value.shape, (1,4096,9)); self.assertTrue(np.all(value.view(np.uint32) == 0))

    def test_inactive_padding_does_not_flip_native_negative_zero(self):
        p = np.zeros((1,8,9), np.float32); writes = np.zeros((1,8), np.uint8)
        p.view(np.uint32)[0,0,0] = 0x80800001
        p.view(np.uint32)[0,1,0] = 0x00800000
        writes[0,:2] = 1
        value = d.cpu_reduce(p,writes,np.array([0,1]),np.array([0]))
        self.assertEqual(int(value.view(np.uint32)[0,0,0]), 0x80000000)
        writes[0,2] = 1
        value = d.cpu_reduce(p,writes,np.array([0,1]),np.array([0]))
        self.assertEqual(int(value.view(np.uint32)[0,0,0]), 0)

    def test_native_batch_slot_mapping_is_bijective(self):
        for count in (0,1,255,256,257,511,512,513,4096):
            actual=[]
            for batch in range((count+255)//256):
                end = count-1-256*batch
                actual.extend(end-t for t in range(min(end+1,256)))
            self.assertEqual(sorted(actual),list(range(count)))

    def test_lossless_large_tensor_chunk_reconstruction(self):
        archive=d.Evidence(None);value=np.arange(4194305,dtype=np.float32)
        ref=archive.array(value)
        self.assertTrue(ref['chunkedTensor']);self.assertEqual(len(ref['chunks']),2)
        self.assertEqual(archive.resolve(ref).tobytes(),value.tobytes())
        d.inspect_evidence({'value':ref},archive.arrays)

    def test_gate_requires_actual_later_batch_writes(self):
        f={'value':1};t={'partials':{'sha256':'a'},'writes':{'sha256':'b'},'reduced':{'sha256':'c'}}
        parity={k:True for k in ('pairBoundPassed','nativeToExactSumPassed','deterministicToExactSumPassed')}
        measurements={'forwards':[f,f,f],'trials':[t,t,t],'cpuSerialExact':True,'fullParity':parity,
            'isolatedTileChecks':[{'exactFtzZeroNormalized':True}],
            'wholeImageWarpChecks':[{'parity':parity}]*8,
            'coverage':{'maxTilePopulation':4096,'activeWritesInLaterBatches':0,
                        'maxActiveIntersectionsPerTile':4096,'maxActiveBatchesPerTile':16}}
        self.assertFalse(d.gate_verdict({'state':'cluster'},measurements)['passed'])
        measurements['coverage']['activeWritesInLaterBatches']=1
        self.assertTrue(d.gate_verdict({'state':'cluster'},measurements)['passed'])

    def test_full_training_request_is_exact_original(self):
        original={'action':'gaussian-train','gpuBudgetBytes':8589934592,'parameters':{'policy':d.POLICY}}
        criteria={'originalTrainingRequest':original}
        d.validate_training_request(original,'atomic',criteria)
        with self.assertRaises(ValueError):d.validate_training_request(original,'tuned',criteria)
        altered={**original,'gpuBudgetBytes':1}
        with self.assertRaises(ValueError):d.validate_training_request(altered,'deterministic',criteria)

    def test_four_shards_bound_high_entropy_full_raw_budget_without_loss(self):
        archive=d.Evidence(None);rng=np.random.default_rng(11)
        for index in range(512):
            bits=rng.integers(0,2**32,size=(4096,4),dtype=np.uint32)&np.uint32(0xfeffffff)
            archive.array(bits.view(np.float32))
        self.assertEqual(archive.raw_bytes,32*1024**2)
        shards=archive.training_shards();self.assertEqual(len(shards),4)
        combined={}
        for raw in shards:
            self.assertLess(len(raw),10*1024**2)
            with np.load(io.BytesIO(raw),allow_pickle=False) as z:
                self.assertFalse(set(combined).intersection(z.files))
                combined.update({k:z[k] for k in z.files})
        self.assertEqual(set(combined),set(archive.arrays))
        self.assertTrue(all(combined[k].tobytes()==a.tobytes() for k,a in archive.arrays.items()))

    def test_initializer_drift_stops_before_any_training_step(self):
        initial={k:np.zeros((1,),np.float32) for k in d.GROUPS}
        regenerated={k:v.copy() for k,v in initial.items()};regenerated['positions'][0]=1
        rng=types.SimpleNamespace(bit_generator=types.SimpleNamespace(state={'frozen':True}))
        original=lambda *args:(regenerated,rng,{},1.)
        child=types.SimpleNamespace(initialization=original,raster=lambda *a:None,snapshot=lambda *a:None)
        native=lambda name:None;wrapper=types.SimpleNamespace(_make_lazy_cuda_func=native)
        observer=d.TrainingObserver(None,None,wrapper,child,initial,None,None,'atomic')
        with self.assertRaisesRegex(ValueError,'initializer no longer reproduces'):
            with observer:child.initialization(None,None,None)
        self.assertEqual(observer.step,0);self.assertIs(child.initialization,original)
        self.assertIs(wrapper._make_lazy_cuda_func,native)


if __name__=='__main__':unittest.main()
