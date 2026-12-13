"""No native execution: exercise actual scene-admission closure and authority."""
import copy
import hashlib
import inspect
import json
import os
import pathlib
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_scene_admission as admission
from protocol import digest, Refusal, GPU_PROFILE

class SceneAdmissionTests(unittest.TestCase):
    def setUp(self):
        self.before={'server.py':'a'*64,'protocol.py':'b'*64,'spatial_gpu_child.py':'c'*64,'candidate/cuda_workload.py':'d'*64,'candidate/sandbox.py':'e'*64,'c2pa_reader.py':'6'*64,'spatial-build-sandbox.py':'7'*64}
        self.after={**self.before,'server.py':'f'*64,'candidate/cuda_workload.py':'1'*64,'spatial_scene_admission.py':'2'*64}
        def bundle(s):return {'schema':'forensic-candidate-runtime/v1','root':'/fixed/candidate','sources':[{'name':k.split('/')[1],'sha256':v,'byteLength':1} for k,v in s.items() if k.startswith('candidate/')]}
        self.prior={'schema':'forensics-spatial-environment/v1','probePurpose':'gsplat-bootstrap/v1','candidateRuntime':bundle(self.before),'readDirs':['/readonly/dependencies'],'device':'frozen'}
        self.body={**self.prior,'candidateRuntime':bundle(self.after)}
        self.frozen={p:'a'*64 for p in admission.FROZEN_PATHS}
        self.replay={'schema':'gsplat-canonical-strict-consumer-replay/v1','offlineDerivativeOnly':True,'attemptId':'attempt','serviceStatus':'succeeded','manifestCompletion':'complete','checks':[{'name':n,'pass':True} for n in ('parseForensicResultManifest','validateGsplatBootstrapProof','validateGpuProbeAffinity-including-candidate-trace-and-index')],'proofSuccess':True,'reportPass':True,'canonicalParity':{'version':'forensic-index-canonical/v1','preserved':{'equalBytes':True},'reconciled':{'equalBytes':True,'sha256':'b'*64}},'indexHashes':{'service':'b'*64,'typescript':'b'*64},'artifacts':[{'basename':'raw.strace','sha256':'4'*64,'byteLength':12},{'basename':'candidate-runtime.json','sha256':'5'*64,'byteLength':14}]}
        self.base={'attemptId':'attempt','receiptSha256':'r'*64,'resultManifestSha256':'m'*64,'implementationSha256':digest(self.before),'environmentSha256':digest(self.prior),'capsule':{'path':'capsule'},'sourceHashes':self.before,'reconciliation':{'path':'replay','sha256':'9'*64},'reconciliationEventId':'event'}
        self.compat={'schema':admission.COMPAT_SCHEMA,'baseline':self.base,'target':{'implementationSha256':digest(self.after),'environmentBodySha256':digest(self.body),'sourceHashes':self.after},'frozenScientificSources':self.frozen}
        self.tool={**self.body,'sceneCompatibility':self.compat}
        self.read=lambda r: {'capsule':self.prior,'replay':self.replay}[r['path']]
    def validate(self):return admission.validate_closures(self.tool,digest(self.after),self.after,self.frozen,self.read)
    def test_closed_adapter_upgrade_is_accepted_without_science_qualification(self):
        c,p,r=self.validate();self.assertEqual(c,self.compat);self.assertEqual(p,self.prior);self.assertEqual(r,self.replay)
    def test_science_boundary_new_module_and_removed_source_are_refused(self):
        for name in ('spatial_gpu_child.py','protocol.py','candidate/sandbox.py','new_launcher.py'):
            with self.subTest(name=name):
                self.setUp();self.after[name]='7'*64;self.compat['target']['implementationSha256']=digest(self.after)
                with self.assertRaisesRegex(Refusal,'outside'):self.validate()
        self.setUp();del self.after['protocol.py'];self.compat['target']['implementationSha256']=digest(self.after)
        with self.assertRaisesRegex(Refusal,'removed'):self.validate()
    def test_outside_adapter_allowlist_guard_is_causal_at_actual_closure_validator(self):
        self.after['new_launcher.py']='7'*64
        self.compat['target']['implementationSha256']=digest(self.after)
        with self.assertRaisesRegex(Refusal,'outside the closed scene adapter'):self.validate()
        source=inspect.getsource(admission.validate_closures)
        guard='changes<=ADAPTER_CHANGES and '
        self.assertEqual(source.count(guard),1)
        namespace=dict(admission.__dict__)
        exec(compile(source.replace(guard,''),'<removed-adapter-allowlist>','exec'),namespace)
        with patch.object(admission,'validate_closures',namespace['validate_closures']):
            accepted,_,_=self.validate()
        self.assertIn('new_launcher.py',accepted['target']['sourceHashes'])
    def test_environment_grant_change_is_rejected_even_with_updated_hash(self):
        self.tool['readDirs']=['/'];self.compat['target']['environmentBodySha256']=digest({k:v for k,v in self.tool.items() if k!='sceneCompatibility'})
        with self.assertRaisesRegex(Refusal,'authority changed'):self.validate()
    def test_scientific_identity_mismatch_is_rejected(self):
        self.compat['frozenScientificSources']=dict(self.frozen);self.compat['frozenScientificSources'][admission.FROZEN_PATHS[-1]]='3'*64
        with self.assertRaisesRegex(Refusal,'scientific'):self.validate()
    def test_mutated_reconciliation_checks_or_hashes_are_refused(self):
        for mutate in (lambda:self.replay['checks'].pop(),lambda:self.replay.update(offlineDerivativeOnly=False),lambda:self.replay['indexHashes'].update(typescript='a'*64),lambda:self.replay['canonicalParity']['preserved'].update(equalBytes=False)):
            self.setUp();mutate()
            with self.assertRaises(Refusal):self.validate()
    def test_candidate_closure_cannot_hide_addition_or_hash_change(self):
        self.body['candidateRuntime']['sources'][0]['sha256']='9'*64;self.compat['target']['environmentBodySha256']=digest(self.body)
        with self.assertRaisesRegex(Refusal,'Candidate source closure'):self.validate()
    def test_private_record_reads_exact_bytes_and_refuses_permissive_alias_or_mutation(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=pathlib.Path(tmp)/'record.json';raw=b'{"verified":true}';p.write_bytes(raw);p.chmod(0o600)
            record={'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
            self.assertEqual(admission.private_json(record),{'verified':True})
            p.chmod(0o644)
            with self.assertRaises(Refusal):admission.private_json(record)
            p.chmod(0o600);p.write_bytes(b'{"verified":null}')
            with self.assertRaises(Refusal):admission.private_json(record)
            link=pathlib.Path(tmp)/'alias.json';link.symlink_to(p)
            with self.assertRaises(OSError):admission.private_json({**record,'path':str(link)})
    def test_runtime_admission_requires_settlement_and_keeps_historical_record_unchanged(self):
        manifest={'completion':'complete','analyzer':{'id':'spatial-runtime-probe','implementationSha256':self.base['implementationSha256'],'environmentSha256':self.base['environmentSha256']},'execution':{'candidateRuntime':{'pass':True,'broaderQualification':False,'purpose':'gsplat-bootstrap/v1','evidenceClassification':{'category':'C'}}},'outputs':[{'basename':'raw.strace','sha256':'4'*64,'byteLength':12},{'basename':'candidate-runtime.json','sha256':'6'*64,'byteLength':15}]}
        self.base['resultManifestSha256']=digest(manifest)
        row={'status':'succeeded','attemptId':'attempt','manifest':manifest,'gpuHost':{'host':'fixed'},'gpuProbe':{'limited':True}}
        request={'attemptId':'attempt','receiptSha256':self.base['receiptSha256'],'resultManifestSha256':digest(manifest)}
        gpu=types.SimpleNamespace(environment='8'*64,unchanged=lambda:None)
        original=copy.deepcopy(row)
        with patch.object(admission,'compatibility',return_value=(self.compat,self.prior,self.replay)),patch('spatial_gsplat_probe.validate') as validator:
            with self.assertRaises(Refusal):admission.admit(gpu,'1'*64,row,request,False,{'host':'fixed'})
            value=admission.admit(gpu,'1'*64,row,request,True,{'host':'fixed'})
            self.assertIs(value['scientificQualification'],False);self.assertEqual(value['actions'],['gaussian-train','spatial-render']);self.assertEqual(row,original)
            validator.assert_called_once_with(row['gpuProbe'],self.prior)
            gpu.scene_admission=value
            self.assertTrue(admission.admitted(gpu,'1'*64,'gaussian-train',{'host':'fixed'}))
            self.assertFalse(admission.admitted(gpu,'1'*64,'spatial-runtime-probe',{'host':'fixed'}))
            self.assertFalse(admission.admitted(gpu,'2'*64,'gaussian-train',{'host':'fixed'}))
            self.assertFalse(admission.admitted(gpu,'1'*64,'spatial-render',{'host':'changed'}))
            self.replay['artifacts'][0]['sha256']='9'*64
            with self.assertRaisesRegex(Refusal,'raw runtime evidence'):admission.admit(gpu,'1'*64,row,request,True,{'host':'fixed'})

if __name__=='__main__':unittest.main()
