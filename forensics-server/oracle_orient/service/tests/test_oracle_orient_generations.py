"""Real Service lifecycle for the single approved orientation generation; child work is modeled."""
import copy
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent
APPROVED = '2975fe0d-80c5-4bee-bce4-b6d7162edd0f'
SIBLING = 'dd78049e-9100-452b-b3c6-dbebffd7e95d'
THIRD = '0b9c1631-4614-4be9-b272-12a77332eca8'


class World:
    def __init__(self, root):
        from fixture_support import setup
        self.root = root
        self.x = setup(root)
        self.c, self.server = self.x.c, self.x.server
        self.base_freeze = copy.deepcopy(self.x.freeze)
        self.serial = 0
        self.starts = []
        self.child_calls = []
        self.child_failure = False
        world = self
        class Thread:
            def __init__(self, **kwargs): self.kwargs = kwargs
            def start(self): world.starts.append(self.kwargs)
        import runtime
        class ChildRunner(runtime.Runner):
            def run(self, name, args, input_path, outputs=(), **kwargs):
                from protocol import Refusal
                assert name == 'oracle_orient' and tuple(outputs) == world.c.PREFLIGHT_OUTPUTS
                world.child_calls.append(self.request['attemptId'])
                if world.child_failure: raise Refusal('modeled-child-failed', 'Modeled CPU child failed')
                witness = self.json_report('oracle-orient-witness.json', {'modeledOnly': True})
                arrays = self.allocate('oracle-orient-arrays.npz')
                arrays.write_bytes(b'MODELED INITIAL ARRAYS; NO NUMERICAL EXECUTION')
                def blob(p):
                    raw = p.read_bytes()
                    return {'basename': p.name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}
                a, w = blob(arrays), blob(witness)
                self.json_report('oracle-orient-preflight.json', {
                    'schema': 'forensic-spatial-oracle-orient-preflight/v1', 'success': True,
                    'trainingPerformed': False, 'oracleAuthority': world.c.AUTHORITY,
                    'request': {'action': 'oracle-orient-validate', 'parameters': self.request['parameters']},
                    'initializationScientificSha256': w['sha256'],
                    'initialization': {'scientificSha256': w['sha256'], 'witness': w, 'arrays': a},
                    'limitations': ['Modeled child only; actual adapter and Service finding/manifest writer.']})
        self.patches = [patch.object(self.server.threading, 'Thread', Thread),
                        patch.object(self.server, 'Runner', ChildRunner),
                        patch('spatial_gpu_runtime.host_fingerprint', return_value={'modeled': 'host'})]
        for p in self.patches: p.start()
        self.service = self.x.service(root/'state')
        for i, item in enumerate(self.x.images):
            p = self.service.root/'derived'/item['sha256'][:2]/item['sha256']
            p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(('TRAIN'+str(i)).encode())

    def close(self):
        for p in reversed(self.patches): p.stop()

    def select(self, generation, **binding_changes):
        self.serial += 1
        f = copy.deepcopy(self.base_freeze)
        f['executionGenerationId'] = generation
        implementation = 'f'*64 if generation == APPROVED else '9'*64
        f['buildManifest']['executionBinding'].update(executionGenerationId=generation,
                scientificExperimentId=f['experimentId'], implementationSha256=implementation)
        f['buildManifest']['executionBinding'].update(binding_changes)
        self.install(f)
        self.x.inventory.implementation = implementation

    def install(self, f):
        self.serial += 1
        d = copy.deepcopy(self.x.d)
        d['freeze'] = self.x.file('freeze-%d.json'%self.serial, f)
        stage = {'schema':'forensic-spatial-oracle-orient-stage-projection/v1', 'freezeSha256':d['freeze']['sha256'],
                 **{k:f[k] for k in self.c.PROJECTION_KEYS if k not in ('schema','freezeSha256')}}
        d['stageProjection'] = self.x.file('stage-%d.json'%self.serial, stage)
        self.x.freeze.clear(); self.x.freeze.update(f)
        self.x.d.clear(); self.x.d.update(d)
        self.x.tool['oracleOrient'] = self.x.d
        self.x.tool['readFiles'] = [self.x.d[k] for k in ('oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension')]

    def restart(self): self.service = self.x.service(self.service.root)

    def request(self, stage, n): return self.x.request(stage, n)

    def execute_preflight(self, repeat, n, failed=False):
        req = self.request(('preflight','orient',repeat), n)
        reply = self.service.dispatch(req)
        assert reply['status'] == 'launching'
        row = self.service.records[req['attemptId']]
        self.child_failure = failed
        self.service.execute(row, threading.Event())
        self.child_failure = False
        assert row['status'] == ('failed' if failed else 'succeeded'), row
        if not failed:
            assert row['manifest']['findings'][0]['kind'] == 'observation'
            assert row['manifest']['findings'][0]['value'] == 'complete'
        return row

    def status(self, row):
        return self.service.dispatch({'version':1,'action':'status','attemptId':row['attemptId'],'leaseToken':row['leaseToken']})

    def facts(self, row):
        p = self.service.root/'oracle-orient-execution-admissions'/row['oracleOrientAuthorityFile']['basename']
        s = p.stat()
        return (self.service.state.joinpath(row['attemptId']+'.json').read_bytes(), p.read_bytes(), s.st_dev, s.st_ino, s.st_ctime_ns)

    def refused(self, req, text=None):
        from protocol import Refusal
        before = (len(self.starts),len(self.child_calls),set(self.service.records),set(self.service.state.glob('*.json')))
        try: self.service.dispatch(req)
        except Refusal as exc:
            if text: assert text in str(exc), (text,str(exc))
        else: raise AssertionError('Actual Service admitted a forbidden request')
        assert before == (len(self.starts),len(self.child_calls),set(self.service.records),set(self.service.state.glob('*.json')))

    def context(self, stage=('preflight','orient',0)):
        return {'oracleOrientDescriptor':copy.deepcopy(self.x.d),'oracleOrientFreeze':copy.deepcopy(self.x.freeze),
                'oracleOrientAdmission':self.c.authority(self.x.inventory,{'modeled':'host'}),
                'oracleOrientBinding':self.request(stage,999)['parameters']['oracleOrient']}


def exercise(root, scenario):
    w = World(root)
    try:
        from fixture_support import ident
        if scenario == 'failed_sibling':
            w.select(ident(999)); w.refused(w.request(('preflight','orient',0),101), 'generation')
            w.select(APPROVED)
            row = w.execute_preflight(0, 102, failed=True); facts = w.facts(row)
            w.refused(w.request(('preflight','orient',1),103),'stopped')
            w.refused(w.request(('train','control',0),104),'stopped')
            assert w.service.dispatch(row['request'])['status'] == 'failed'
            assert w.facts(row) == facts
        elif scenario == 'closed_generation_identity':
            w.select(ident(999)); w.refused(w.request(('preflight','orient',0),101), 'generation')
            for changes in ({'executionGenerationId':ident(999)}, {'scientificExperimentId':ident(999)},
                            {'implementationSha256':'8'*64}, {'schema':'unknown/v1'}):
                w.select(APPROVED, **changes)
                w.refused(w.request(('preflight','orient',0),102), 'generation')
            w.select(APPROVED)
            f = copy.deepcopy(w.x.freeze); del f['buildManifest']['executionBinding']['executionGenerationId']
            w.install(f); w.refused(w.request(('preflight','orient',0),103), 'generation')
            w.select(APPROVED)
            f = copy.deepcopy(w.x.freeze); del f['executionGenerationId']
            rec = w.x.file('missing-generation.json', f); w.x.d['freeze'] = rec
            w.refused(w.request(('preflight','orient',0),104))
            w.select(APPROVED)
            f = copy.deepcopy(w.x.freeze); f['executionGenerationId'] = [APPROVED, ident(999)]
            rec = w.x.file('ambiguous-generation.json',f); w.x.d['freeze'] = rec
            w.refused(w.request(('preflight','orient',0),105))
            assert not w.starts and not w.child_calls
        elif scenario == 'mixed_retained_authority':
            row = w.execute_preflight(0,101)
            mixed = copy.deepcopy(row['oracleOrientContext'])
            mixed['oracleOrientAdmission']['executionGenerationId'] = ident(999)
            row['oracleOrientContext'] = mixed
            row['oracleOrientAuthorityFile'] = w.c.persist_authority(w.service.root,mixed,{})
            row['manifest']['execution'].update(copy.deepcopy(mixed)); w.service.save(row)
            from protocol import Refusal
            try: w.restart()
            except Refusal as exc: assert 'generation' in str(exc)
            else: raise AssertionError('Actual startup accepted mixed retained generation authority')
        elif scenario == 'progress_and_foreign_prerequisites':
            w.refused(w.request(('train','control',0),101),'order')
            w.refused(w.request(('preflight','orient',1),102),'order')
            from protocol import Refusal
            ctx = w.context(('train','control',0))
            try: w.c.preflight_evidence(w.service.root,ctx)
            except Refusal as exc: assert 'exactly two' in str(exc)
            else: raise AssertionError('Zero preflights satisfied the two-report prerequisite')
            p0 = w.execute_preflight(0,103)
            w.refused(w.request(('train','control',0),104),'order')
            w.refused(w.request(('preflight','orient',0),105),'order')
            try: w.c.preflight_evidence(w.service.root,w.context(('train','control',0)))
            except Refusal as exc: assert 'exactly two' in str(exc)
            else: raise AssertionError('One preflight satisfied the two-report prerequisite')
            p1 = w.execute_preflight(1,106)
            dependency = w.c.preflight_evidence(w.service.root,w.context(('train','control',0)))
            assert {r['attemptId'] for r in dependency['reports']} == {p0['attemptId'],p1['attemptId']}
            req = w.request(('train','control',0),107); w.service.dispatch(req)
            assert w.service.records[req['attemptId']]['oracleOrientContext']['oracleOrientAdmission']['executionGenerationId'] == APPROVED
            assert w.status(p0)['status'] == 'succeeded' and w.status(p1)['status'] == 'succeeded'
        elif scenario == 'current_stop_and_replay':
            w.select(APPROVED)
            row = w.execute_preflight(0,101,failed=True); before = w.facts(row)
            assert w.service.dispatch(row['request'])['status'] == 'failed'
            w.refused(w.request(('preflight','orient',0),102),'stopped')
            w.refused(w.request(('preflight','orient',1),103),'stopped')
            assert w.facts(row) == before
        elif scenario == 'same_generation_changed_admission':
            w.select(APPROVED); row = w.execute_preflight(0,101); before = w.facts(row)
            w.x.inventory.environment = '8'*64
            w.refused(w.request(('preflight','orient',1),102),'another execution generation')
            assert w.facts(row) == before
            w.x.inventory.environment = '1'*64
            f = copy.deepcopy(w.x.freeze);f['buildManifest']['modeledExtraExecutionMetadata'] = True
            w.install(f)
            w.refused(w.request(('preflight','orient',1),103),'another execution generation')
        elif scenario == 'two_active_and_unknown_history':
            first = w.request(('preflight','orient',0),101); w.service.dispatch(first)
            w.refused(w.request(('preflight','orient',1),102),'Another attempt owns')
        elif scenario == 'mixed_stage_result':
            from protocol import Refusal
            row = w.execute_preflight(0,101); before = w.facts(row)
            original = copy.deepcopy(row['manifest'])
            row['manifest'] = copy.deepcopy(original)
            row['manifest']['execution']['oracleOrientAdmission']['executionGenerationId'] = ident(999)
            try: w.status(row)
            except Refusal as exc: assert 'result changed' in str(exc)
            else: raise AssertionError('Foreign generation result was returned to caller')
            row['manifest'] = original
            assert w.status(row)['status'] == 'succeeded' and w.facts(row) == before
        elif scenario == 'fresh_sibling_starts_after_failed_history':
            w.select(APPROVED)
            row = w.execute_preflight(0, 101, failed=True); facts = w.facts(row)
            w.refused(w.request(('preflight','orient',1),102),'stopped')
            w.select(SIBLING)
            nxt = w.execute_preflight(0, 103)
            assert nxt['status'] == 'succeeded'
            assert nxt['oracleOrientContext']['oracleOrientAdmission']['executionGenerationId'] == SIBLING
            assert w.facts(row) == facts
            assert w.status(row)['status'] == 'failed'
        elif scenario == 'fresh_third_starts_after_sibling_history':
            w.select(SIBLING)
            row = w.execute_preflight(0, 101, failed=True); facts = w.facts(row)
            w.refused(w.request(('preflight','orient',1),102),'stopped')
            w.select(THIRD)
            nxt = w.execute_preflight(0, 103)
            assert nxt['status'] == 'succeeded'
            assert nxt['oracleOrientContext']['oracleOrientAdmission']['executionGenerationId'] == THIRD
            assert w.facts(row) == facts
            assert w.status(row)['status'] == 'failed'
        elif scenario == 'historical_lifetime_is_still_verified':
            row = w.execute_preflight(0,101,failed=True)
            p = w.service.root/'oracle-orient-execution-admissions'/row['oracleOrientAuthorityFile']['basename']
            p.unlink()
            before = (len(w.starts),len(w.child_calls),set(w.service.records))
            try: w.service.dispatch(w.request(('preflight','orient',1),103))
            except FileNotFoundError: pass
            else: raise AssertionError('Current launch ignored a missing historical authority')
            assert before == (len(w.starts),len(w.child_calls),set(w.service.records))
            try: w.restart()
            except FileNotFoundError: pass
            else: raise AssertionError('Restart ignored a missing historical authority')
        else: raise AssertionError(scenario)
        return {'scenario':scenario,'passed':True,'actualService':True,'modeledChildOnly':True,'gpuExecutions':0,
                'childCalls':len(w.child_calls),'rows':len(w.service.records)}
    finally: w.close()


class GenerationTests(unittest.TestCase):
    def run_scenario(self, name):
        with tempfile.TemporaryDirectory(prefix='oracle-generation-') as d:
            p = subprocess.run([sys.executable,'-B',str(__file__),'--exercise',d,name], capture_output=True,text=True)
            self.assertEqual(p.returncode,0,p.stdout+p.stderr)

    def test_failed_sibling_preserved_and_fresh_generation_starts_at_zero(self):
        self.run_scenario('failed_sibling')

    def test_current_generation_identity_is_required_closed_and_joined(self):
        self.run_scenario('closed_generation_identity')

    def test_restart_rejects_mixed_retained_generation_authority(self):
        self.run_scenario('mixed_retained_authority')

    def test_current_progress_and_preflights_never_inherit_from_history(self):
        self.run_scenario('progress_and_foreign_prerequisites')

    def test_failed_current_generation_stops_and_exact_replay_is_read_only(self):
        self.run_scenario('current_stop_and_replay')

    def test_same_generation_cannot_change_whole_admission(self):
        self.run_scenario('same_generation_changed_admission')

    def test_two_active_generations_refused_by_existing_service_owner(self):
        self.run_scenario('two_active_and_unknown_history')

    def test_mixed_stage_result_is_not_returned_as_current_authority(self):
        self.run_scenario('mixed_stage_result')

    def test_current_progress_does_not_bypass_historical_authority_lifetime(self):
        self.run_scenario('historical_lifetime_is_still_verified')

    def test_failed_generation_is_preserved_and_fresh_sibling_starts_at_zero(self):
        self.run_scenario('fresh_sibling_starts_after_failed_history')

    def test_failed_sibling_is_preserved_and_fresh_third_starts_at_zero(self):
        self.run_scenario('fresh_third_starts_after_sibling_history')


if __name__ == '__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise': print(json.dumps(exercise(pathlib.Path(sys.argv[2]),sys.argv[3])))
    else: unittest.main()
