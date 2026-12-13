"""CPU regressions through real Service, scoped source readers and admit()."""
import copy
import hashlib
import inspect
import json
import multiprocessing
import os
import pathlib
import sys
import tempfile
import threading
import textwrap
import types
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import server
import authority_store as storage
import spatial_d1c_admission as admission
import spatial_d1c_probe as probe
import test_spatial_d1c_integration as fixtures
from protocol import canonical, digest, request as parse_request, resources, Refusal


def uid(n): return '00000000-0000-4000-8000-' + str(n).zfill(12)


def concurrent_append(root, value, barrier, queue):
    try:
        store = storage.AdmissionStore(root); barrier.wait()
        queue.put(('ok', store.append(value)))
    except Exception as exc:
        queue.put(('refused', str(exc)))


class Tests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.Tests(); original = self.fixture.source
        def source(name, raw):
            if name == 'scope.json':
                raw['training']['parameters']['policy'] = {'version': 'gaussian-train-policy/v1', 'seed': 7,
                    'iterations': 1000, 'initialGaussians': 4096, 'maxGaussians': 4096, 'checkpointEvery': 500,
                    'learningRate': 0.005, 'shDegree': 0, 'densification': 'disabled-v1'}
                for i, row in enumerate(raw['training']['inputs']):
                    row.update(evidenceId=uid(100+i), artifactId=uid(200+i), storage='derived', ordinal=i,
                               role='spatial-train-image' if i else 'spatial-training')
            return original(name, raw)
        self.fixture.source = source; self.fixture.setUp(); self.addCleanup(self.fixture.doCleanups)
        self.tmp = tempfile.TemporaryDirectory(prefix='authority-service-cpu-'); self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name); self.implementation = 'a'*64
        self.gpu = self.fixture.gpu
        self.gpu.scene_admission = None
        self.inventory = types.SimpleNamespace(gpu=self.gpu, implementation=self.implementation,
            unchanged=lambda: probe.descriptor(self.gpu.tool, verify=True), registry=self.registry)
        # Only the prior CUDA bootstrap measurement and hardware observation are
        # modeled. Source readers, D1c proof validation, admit and Service are real.
        self.bootstrap = patch('spatial_gsplat_probe.validate', return_value=None); self.bootstrap.start(); self.addCleanup(self.bootstrap.stop)
        self.host = patch('spatial_gpu_runtime.host_fingerprint', return_value={}); self.host.start(); self.addCleanup(self.host.stop)
        self.service = self.start()

    def start(self):
        with patch.object(server, 'Inventory', return_value=self.inventory):
            return server.Service(self.root, 'cpu-modeled-tool-inventory')

    def registry(self):
        return {'analyzers': [{'id': name, 'version': '1', 'implementationSha256': self.inventory.implementation,
                 'environmentSha256': self.gpu.environment, 'available': True, 'reason': None}
                for name in ('spatial-runtime-probe', 'gaussian-train', 'spatial-render')],
                'd1c': admission.public_status(self.gpu)}

    def gate_rows(self):
        rows = {}
        for index, entry in enumerate(self.fixture.catalog['cases']):
            attempt = uid(1000+index); proof = self.fixture.proof(entry)
            req = {'version': 1, 'action': 'execute', 'attemptId': attempt, 'leaseToken': 'cpu-fixture-lease-token',
                   'specSha256': digest({'index': index}), 'analyzer': {'id': 'spatial-runtime-probe', 'version': '1',
                    'implementationSha256': self.inventory.implementation, 'environmentSha256': self.gpu.environment},
                   'inputs': [{'evidenceId': uid(2000+index), 'sha256': entry['sourceSha256'], 'byteLength': 100,
                               'role': 'source', 'ordinal': 0}], 'parameters': {'version': 'spatial-runtime-probe/v1'},
                   'resources': resources('spatial-runtime-probe')}
            parse_request(req)
            manifest = {'completion': 'complete', 'analyzer': copy.deepcopy(req['analyzer']), 'outputs': copy.deepcopy(proof['d1c']['outputs'])}
            row = {'attemptId': attempt, 'leaseToken': req['leaseToken'], 'specSha256': req['specSha256'],
                   'executeSha256': digest(req), 'request': req, 'status': 'succeeded', 'process': None,
                   'gpuHost': {}, 'gpuProbe': proof, 'manifest': manifest}
            rows[attempt] = row
        return rows

    def qualify(self, rows=None):
        rows = self.gate_rows() if rows is None else rows
        for row in rows.values(): self.service.save(row)
        self.service.records.update(rows); last = rows[uid(1022)]
        req = {'version': 1, 'action': 'qualify', 'attemptId': last['attemptId'], 'leaseToken': last['leaseToken'],
               'receiptSha256': 'b'*64, 'resultManifestSha256': digest(last['manifest'])}
        return self.service.dispatch(req)['admission']

    def select_mode(self, mode):
        self.gpu.tool = self.fixture.trains[mode]; self.gpu.environment = digest(self.gpu.tool)
        self.service = self.start()

    def train(self, attempt=3000):
        req = {'version': 1, 'action': 'execute', 'attemptId': uid(attempt), 'leaseToken': 'cpu-fixture-train-lease',
               'specSha256': digest({'train': attempt}), 'analyzer': {'id': 'gaussian-train', 'version': '1',
                'implementationSha256': self.inventory.implementation, 'environmentSha256': self.gpu.environment},
               **copy.deepcopy(self.fixture.scope['training']), 'resources': resources('gaussian-train')}
        parse_request(req)
        with patch.object(threading.Thread, 'start', return_value=None):
            result = self.service.dispatch(req)
        self.assertEqual(result['status'], 'launching')
        row = self.service.records[req['attemptId']]
        row['status'] = 'cancelled'; self.service.save(row); self.service.active = None
        return row

    def assert_refused(self, fn):
        with self.assertRaises((Refusal, ValueError, OSError, RuntimeError)): fn()

    def test_startup_registry_and_status_do_not_create_authority_storage(self):
        self.service.dispatch({'version': 1, 'action': 'registry'})
        self.service.dispatch({'version': 1, 'action': 'status', 'attemptId': uid(90), 'leaseToken': 'cpu-fixture-lease-token'})
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ['service-state'])

    def test_real_qualify_twenty_three_bound_gates_restart_and_mode_resolution(self):
        value = self.qualify(); self.assertEqual(len(value['gates']), 23)
        self.assertFalse((self.root/'d1c-execution-admission.json').exists())
        self.service = self.start(); self.assertEqual(self.gpu.d1c_admission, value)
        bindings = []
        for mode in ('atomic', 'deterministic'):
            self.select_mode(mode); row = self.train(3000+len(bindings)); bindings.append(row['authorityGeneration'])
            self.service = self.start()
            returned = self.service.dispatch({'version': 1, 'action': 'status', 'attemptId': row['attemptId'], 'leaseToken': row['leaseToken']})
            self.assertEqual(returned['status'], 'cancelled')
            # A cancelled trial is not allowed to license the other mode; the
            # modeled fixture clears only its own temporary launch rows here.
            (self.service.state/(row['attemptId']+'.json')).unlink(); self.service.records.pop(row['attemptId'])
        self.assertEqual(bindings[0]['generationId'], bindings[1]['generationId'])
        self.assertNotEqual(bindings[0]['resolutionSha256'], bindings[1]['resolutionSha256'])

    def test_real_admit_rejects_missing_failed_duplicate_and_wrong_implementation_gates(self):
        for mutation in ('missing', 'failed', 'duplicate', 'implementation'):
            with self.subTest(mutation=mutation):
                rows = self.gate_rows()
                if mutation == 'missing': rows.pop(uid(1003))
                elif mutation == 'failed': rows[uid(1003)]['gpuProbe']['d1c']['gatePassed'] = False
                elif mutation == 'duplicate': rows['duplicate'] = copy.deepcopy(rows[uid(1003)])
                else: rows[uid(1003)]['manifest']['analyzer']['implementationSha256'] = 'c'*64
                self.service.records = {}
                self.assert_refused(lambda: self.qualify(rows))
        self.assertFalse((self.root/'authority-generations.anchor.json').exists())

    def test_real_hash_bound_scope_mutation_refuses_before_storage(self):
        path = pathlib.Path(self.fixture.capsule['d1c']['scope']['path']); path.write_bytes(path.read_bytes()+b' ')
        self.assert_refused(lambda: self.qualify())
        self.assertFalse((self.root/'authority-generations.anchor.json').exists())

    def test_same_scope_new_implementation_gets_distinct_generation_and_never_stale_authority(self):
        first = self.qualify(); old = {p.name:p.read_bytes() for p in (self.root/'authority-generations').glob('*.json')}
        self.inventory.implementation = 'c'*64; self.service = self.start(); self.assertIsNone(self.gpu.d1c_admission)
        second = self.qualify(); self.assertNotEqual(digest(storage.key_for(first)), digest(storage.key_for(second)))
        for name, raw in old.items(): self.assertEqual((self.root/'authority-generations'/name).read_bytes(), raw)
        self.assertEqual(self.start().inventory.gpu.d1c_admission, second)

    def test_unequal_authority_cannot_reuse_same_scope_and_implementation(self):
        value = self.qualify(); changed = copy.deepcopy(value); changed['receiptSha256'] = 'e'*64
        before = (self.root/'authority-generations/witness.jsonl').read_bytes()
        self.assert_refused(lambda: self.service.admission_store.append(changed))
        self.assertEqual((self.root/'authority-generations/witness.jsonl').read_bytes(), before)

    def test_legacy_compatibility_preserves_original_bytes_rows_and_mixed_manifest(self):
        rows = self.gate_rows(); last = rows[uid(1022)]
        value = admission.admit(self.gpu, self.implementation, rows, last,
            {'receiptSha256':'b'*64, 'resultManifestSha256':digest(last['manifest'])}, lambda _: True, {})
        legacy = self.root/'d1c-execution-admission.json'; server.atomic(legacy, value)
        legacy_before = (legacy.read_bytes(), legacy.stat().st_ino, legacy.stat().st_mtime_ns)
        self.select_mode('atomic')
        req = {'version':1,'action':'execute','attemptId':uid(4000),'leaseToken':'legacy-fixture-lease',
            'specSha256':'f'*64,'analyzer':{'id':'gaussian-train','version':'1','implementationSha256':self.implementation,
            'environmentSha256':self.gpu.environment},**copy.deepcopy(self.fixture.scope['training']),'resources':resources('gaussian-train')}
        context = {'d1cDescriptor':self.gpu.tool['d1c'],'d1cScope':self.fixture.scope,'d1cAdmission':value}
        row = {'attemptId':req['attemptId'],'leaseToken':req['leaseToken'],'specSha256':req['specSha256'],
            'request':req,'executeSha256':digest(req),'status':'succeeded','process':None,'d1cContext':context,
            'manifest':{'execution':{**copy.deepcopy(context),'sceneExecutionAdmission':{'historicalMixedEnvelope':True}}}}
        self.service.save(row); state = self.service.state/(row['attemptId']+'.json'); before = state.read_bytes()
        self.gpu.tool=self.fixture.capsule; self.gpu.environment=digest(self.gpu.tool); self.inventory.implementation='c'*64
        self.service=self.start(); self.assertIsNone(self.gpu.d1c_admission); self.qualify()
        replay=self.service.dispatch({'version':1,'action':'status','attemptId':row['attemptId'],'leaseToken':row['leaseToken']})
        self.assertEqual(replay['manifest'],row['manifest']); self.assertEqual(state.read_bytes(),before)
        self.assertEqual((legacy.read_bytes(),legacy.stat().st_ino,legacy.stat().st_mtime_ns),legacy_before)

    def test_deleted_or_recreated_generation_refuses_restart_status_and_qualification(self):
        value=self.qualify(); self.select_mode('atomic'); row=self.train(); store=self.service.admission_store
        path=store.directory/(digest(storage.key_for(value))+'.json'); raw=path.read_bytes(); held=os.open(path,os.O_RDONLY)
        try:
            path.unlink()
            self.assert_refused(self.start)
            self.assert_refused(lambda:self.service.public(row))
            self.assert_refused(lambda:store.append(value))
            path.write_bytes(raw); path.chmod(0o600)
            self.assert_refused(self.start)
        finally:os.close(held)

    def test_unknown_stale_crossmode_missing_binding_and_context_fail_real_restart(self):
        self.qualify();self.select_mode('atomic');row=self.train();path=self.service.state/(row['attemptId']+'.json')
        original=copy.deepcopy(row)
        for mutation in ('unknown','mode','implementation','missing-binding','missing-context','missing-both'):
            with self.subTest(mutation=mutation):
                changed=copy.deepcopy(original)
                if mutation=='unknown':changed['authorityGeneration']['generationId']='0'*64
                elif mutation=='mode':changed['authorityGeneration']['mode']='deterministic'
                elif mutation=='implementation':changed['d1cContext']['d1cAdmission']['implementationSha256']='0'*64
                elif mutation=='missing-binding':changed.pop('authorityGeneration')
                elif mutation=='missing-context':changed.pop('d1cContext')
                else:changed.pop('authorityGeneration');changed.pop('d1cContext')
                server.atomic(path,changed);self.assert_refused(self.start)
        server.atomic(path,original);self.start()

    def test_generation_directory_or_log_replacement_fails_closed(self):
        self.qualify();directory=self.root/'authority-generations';moved=self.root/'preserved-store'
        directory.rename(moved);directory.mkdir(mode=0o700)
        self.assert_refused(self.start)
        directory.rmdir();moved.rename(directory)
        log=directory/'witness.jsonl';held=os.open(log,os.O_RDONLY);raw=log.read_bytes()
        try:log.unlink();log.write_bytes(raw);log.chmod(0o600);self.assert_refused(self.start)
        finally:os.close(held)

    def test_concurrent_identical_publish_is_one_generation_and_idempotent(self):
        value=self.qualify();new=copy.deepcopy(value);new['implementationSha256']='c'*64
        ctx=multiprocessing.get_context('fork');barrier=ctx.Barrier(2);queue=ctx.Queue()
        processes=[ctx.Process(target=concurrent_append,args=(str(self.root),new,barrier,queue)) for _ in range(2)]
        for p in processes:p.start()
        results=[queue.get(timeout=10) for _ in processes]
        for p in processes:p.join(10);self.assertEqual(p.exitcode,0)
        self.assertEqual(results,[('ok',digest(storage.key_for(new)))]*2)
        self.assertEqual(len(list((self.root/'authority-generations').glob('*.json'))),2)

    def test_concurrent_conflicting_publish_refuses_one_without_overwrite(self):
        value=self.qualify();first=copy.deepcopy(value);first['implementationSha256']='c'*64
        second=copy.deepcopy(first);second['receiptSha256']='d'*64
        ctx=multiprocessing.get_context('fork');barrier=ctx.Barrier(2);queue=ctx.Queue()
        processes=[ctx.Process(target=concurrent_append,args=(str(self.root),v,barrier,queue)) for v in (first,second)]
        for p in processes:p.start()
        results=[queue.get(timeout=10) for _ in processes]
        for p in processes:p.join(10);self.assertEqual(p.exitcode,0)
        self.assertEqual(sorted(r[0] for r in results),['ok','refused'])

    def test_fsync_failure_prevents_ack_and_idempotent_retry_completes_barriers(self):
        value=self.qualify();store=self.service.admission_store;new=copy.deepcopy(value);new['implementationSha256']='c'*64
        original=os.fsync;count=0
        def fail_final_root(fd):
            nonlocal count
            if os.readlink('/proc/self/fd/'+str(fd))==str(self.root):
                count+=1
                if count==2:raise OSError('Injected final parent fsync failure')
            return original(fd)
        with patch.object(os,'fsync',side_effect=fail_final_root):self.assert_refused(lambda:store.append(new))
        path=store.directory/(digest(storage.key_for(new))+'.json');before=(path.read_bytes(),path.stat().st_ino,path.stat().st_mtime_ns)
        seen=[]
        def observe(fd):seen.append(os.readlink('/proc/self/fd/'+str(fd)));return original(fd)
        with patch.object(os,'fsync',side_effect=observe):store.append(new)
        self.assertEqual(seen,[str(store.directory),str(self.root)])
        self.assertEqual((path.read_bytes(),path.stat().st_ino,path.stat().st_mtime_ns),before)

    def test_unknown_temporary_is_retained_but_unwitnessed_final_is_refused(self):
        value=self.qualify();store=self.service.admission_store;remnant=store.directory/'.prior.receiving';remnant.write_bytes(b'unknown');remnant.chmod(0o600)
        new=copy.deepcopy(value);new['implementationSha256']='c'*64;store.append(new);self.assertEqual(remnant.read_bytes(),b'unknown')
        stranger=store.directory/('0'*64+'.json');server.atomic(stranger,{})
        self.assert_refused(self.start)

    def test_ambiguous_valid_records_never_choose_latest(self):
        value=self.qualify();store=self.service.admission_store;other=copy.deepcopy(value);other['receiptSha256']='e'*64
        key=storage.key_for(other);generation=digest(key)
        # Deliberately construct the invalid two-authority state to reach lookup,
        # independent of append()'s earlier collision refusal.
        with store.locked() as lock:
            rows=store.load(lock);path=store.directory/(generation+'.json')
            store.publish(path,canonical({'schema':'forensic-authority-generation/v1','generationId':generation,'key':key,'admission':other}).encode())
            _,facts=storage.read_file(path)
            store.append_witness(rows,{'kind':'generation','generationId':generation,'key':key,'file':{k:v for k,v in facts.items() if k!='ctimeNs'}})
            store.append_witness(rows,{'kind':'seal','generationId':generation,'key':key,'file':facts})
        with self.assertRaisesRegex(Refusal,'ambiguous'):self.start()

    def test_same_inode_recreation_is_caught_by_final_lifetime_seal_and_guard_mutation(self):
        value=self.qualify();store=self.service.admission_store;path=store.directory/(digest(storage.key_for(value))+'.json')
        raw,facts=storage.read_file(path);held=os.open(path,os.O_RDONLY)
        try:
            path.unlink();path.write_bytes(raw);path.chmod(0o600)
            original=storage.read_file
            def reused_inode(p,*args,**kwargs):
                payload,observed=original(p,*args,**kwargs)
                if pathlib.Path(p)==path:
                    # Explicit inode-reuse simulation keeps real recreated bytes,
                    # mode and ctime, while forcing the former device/inode pair.
                    observed['device']=facts['device'];observed['inode']=facts['inode']
                    self.assertNotEqual(observed['ctimeNs'],facts['ctimeNs'])
                return payload,observed
            with patch.object(storage,'read_file',side_effect=reused_inode):
                with self.assertRaisesRegex(Refusal,'lifetime seal'):self.start()
                source=textwrap.dedent(inspect.getsource(storage.AdmissionStore.load))
                guard=" and seals[generation].get('file') == row['facts']"
                self.assertEqual(source.count(guard),1);namespace=dict(storage.__dict__)
                exec(compile(source.replace(guard,''),'<removed-final-lifetime-guard>','exec'),namespace)
                with patch.object(storage.AdmissionStore,'load',namespace['load']):self.start()
        finally:os.close(held)

    def test_missing_final_seal_or_interrupted_reservation_is_not_recreated(self):
        value=self.qualify();store=self.service.admission_store;log=store.log
        lines=log.read_bytes().splitlines(keepends=True);self.assertEqual(json.loads(lines[-1])['kind'],'seal')
        # Deliberate in-place test corruption preserves witness inode so the
        # reservation guard, rather than the anchor check, must reject it.
        with log.open('r+b') as handle:handle.truncate(sum(map(len,lines[:-1])))
        with self.assertRaisesRegex(Refusal,'lifetime seal'):self.start()
        self.assert_refused(lambda:store.append(value))

    def test_equal_legacy_scene_qualify_preserves_witnessed_file_and_restart(self):
        legacy={'schema':'forensic-scene-execution-admission/v1','implementationSha256':'c'*64,
                'environmentSha256':'d'*64,'purpose':'spatial-workload/v1','actions':['gaussian-train','spatial-render'],
                'compatibilitySha256':'e'*64,'profile':resources('gaussian-train')['gpuProfile']}
        path=self.root/'scene-execution-admission.json';server.atomic(path,legacy)
        self.service=self.start();self.qualify()  # Explicit qualification witnesses the legacy file.
        before=(path.read_bytes(),path.stat().st_ino,path.stat().st_ctime_ns)
        self.gpu.tool={'probePurpose':'gsplat-bootstrap/v1','sceneCompatibility':{'modeled':True}}
        self.gpu.scene_admission=copy.deepcopy(legacy);self.inventory.unchanged=lambda:None
        row=next(iter(self.service.records.values()));row['gpuProbe']['purpose']='gsplat-bootstrap/v1'
        req={'version':1,'action':'qualify','attemptId':row['attemptId'],'leaseToken':row['leaseToken'],
             'receiptSha256':'b'*64,'resultManifestSha256':digest(row['manifest'])}
        with patch('spatial_scene_admission.admit',return_value=legacy):
            result=self.service.dispatch(req)
        self.assertTrue(result['sceneExecutionAdmitted'])
        self.assertEqual((path.read_bytes(),path.stat().st_ino,path.stat().st_ctime_ns),before)
        self.start()

    def test_terminal_manifest_cannot_drop_or_change_retained_generation_context(self):
        self.qualify();self.select_mode('atomic');row=self.train()
        row['manifest']={'execution':copy.deepcopy(row['d1cContext'])}
        self.service.admission_store.verify_row(row)
        changed=copy.deepcopy(row);changed['manifest']['execution'].pop('d1cAdmission')
        self.assert_refused(lambda:self.service.public(changed))
        changed=copy.deepcopy(row);changed.pop('d1cContext');changed.pop('authorityGeneration')
        self.assert_refused(lambda:self.service.public(changed))

    def test_legacy_scene_null_manifest_startup_and_read_only_compatibility(self):
        req={'version':1,'action':'execute','attemptId':uid(6000),'leaseToken':'legacy-fixture-lease',
            'specSha256':'f'*64,'analyzer':{'id':'gaussian-train','version':'1','implementationSha256':'f'*64,'environmentSha256':'e'*64},
            **copy.deepcopy(self.fixture.scope['training']),'resources':resources('gaussian-train')}
        row={'attemptId':req['attemptId'],'leaseToken':req['leaseToken'],'specSha256':req['specSha256'],'request':req,
             'executeSha256':digest(req),'status':'cancelled','manifest':None,'process':None}
        self.service.save(row);self.service=self.start();self.assertEqual(self.service.public(row)['manifest'],None)
        self.assertFalse((self.root/'authority-generations.anchor.json').exists())


if __name__ == '__main__': unittest.main()
