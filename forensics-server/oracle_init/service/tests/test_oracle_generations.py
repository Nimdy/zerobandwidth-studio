"""Real Service lifecycle and immutable sibling generations; child work is modeled."""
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
OLD = 'bb27e33b-b727-4397-8bc6-a09b068bf8f9'
NEW = '2ce86922-8fbf-431d-83ef-14138d9b08da'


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
                assert name == 'oracle_init' and tuple(outputs) == world.c.PREFLIGHT_OUTPUTS
                world.child_calls.append(self.request['attemptId'])
                if world.child_failure: raise Refusal('modeled-child-failed', 'Modeled CPU child failed')
                witness = self.json_report('oracle-init-witness.json', {'modeledOnly': True})
                arrays = self.allocate('oracle-init-arrays.npz')
                arrays.write_bytes(b'MODELED INITIAL ARRAYS; NO NUMERICAL EXECUTION')
                def blob(p):
                    raw = p.read_bytes()
                    return {'basename': p.name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}
                a, w = blob(arrays), blob(witness)
                self.json_report('oracle-init-preflight.json', {
                    'schema': 'forensic-spatial-oracle-init-preflight/v1', 'success': True,
                    'trainingPerformed': False, 'oracleAuthority': world.c.AUTHORITY,
                    'request': {'action': 'oracle-init-validate', 'parameters': self.request['parameters']},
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
        implementation = 'f'*64 if generation == OLD else '9'*64
        f['buildManifest']['executionBinding'].update(executionGenerationId=generation,
                scientificExperimentId=f['experimentId'], implementationSha256=implementation)
        f['buildManifest']['executionBinding'].update(binding_changes)
        self.install(f)
        self.x.inventory.implementation = implementation

    def install(self, f):
        self.serial += 1
        d = copy.deepcopy(self.x.d)
        d['freeze'] = self.x.file('freeze-%d.json'%self.serial, f)
        stage = {'schema':'forensic-spatial-oracle-init-stage-projection/v1', 'freezeSha256':d['freeze']['sha256'],
                 **{k:f[k] for k in self.c.PROJECTION_KEYS if k not in ('schema','freezeSha256')}}
        d['stageProjection'] = self.x.file('stage-%d.json'%self.serial, stage)
        self.x.freeze.clear(); self.x.freeze.update(f)
        self.x.d.clear(); self.x.d.update(d)
        self.x.tool['oracleInit'] = self.x.d
        self.x.tool['readFiles'] = [self.x.d[k] for k in ('oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension')]

    def restart(self): self.service = self.x.service(self.service.root)

    def request(self, stage, n): return self.x.request(stage, n)

    def execute_preflight(self, repeat, n, failed=False):
        req = self.request(('preflight','oracle',repeat), n)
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
        p = self.service.root/'oracle-init-execution-admissions'/row['oracleInitAuthorityFile']['basename']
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

    def context(self, stage=('preflight','oracle',0)):
        return {'oracleInitDescriptor':copy.deepcopy(self.x.d),'oracleInitFreeze':copy.deepcopy(self.x.freeze),
                'oracleInitAdmission':self.c.authority(self.x.inventory,{'modeled':'host'}),
                'oracleInitBinding':self.request(stage,999)['parameters']['oracleInit']}


def exercise(root, scenario):
    w = World(root)
    try:
        if scenario == 'failed_sibling':
            old = w.execute_preflight(0, 101, failed=True); old_facts = w.facts(old)
            w.select(NEW); w.restart()
            assert w.status(old)['status'] == 'failed'
            assert len(w.service.records) == 1
            # Fresh generation begins at zero: old P0 neither blocks nor advances it.
            w.refused(w.request(('preflight','oracle',1),102), 'order')
            fresh = w.execute_preflight(0,103)
            assert fresh['oracleInitContext']['oracleInitAdmission']['executionGenerationId'] == NEW
            w.restart(); assert w.status(old)['status'] == 'failed'
            assert w.status(fresh)['status'] == 'succeeded'
            assert w.facts(old) == old_facts
            assert len(list((w.service.root/'oracle-init-execution-admissions').glob('*.json'))) == 2
            # Reading a historical failure never grants a retry in that scope.
            w.select(OLD)
            w.refused(w.request(('preflight','oracle',0),104),'stopped')
            assert w.facts(old) == old_facts
        elif scenario == 'closed_generation_identity':
            from fixture_support import ident
            w.select(ident(999)); w.refused(w.request(('preflight','oracle',0),101), 'generation')
            for changes in ({'executionGenerationId':OLD}, {'scientificExperimentId':ident(999)},
                            {'implementationSha256':'8'*64}, {'schema':'unknown/v1'}):
                w.select(NEW, **changes)
                w.refused(w.request(('preflight','oracle',0),102), 'generation')
            w.select(NEW)
            f = copy.deepcopy(w.x.freeze); del f['buildManifest']['executionBinding']['executionGenerationId']
            w.install(f); w.refused(w.request(('preflight','oracle',0),103), 'generation')
            w.select(NEW)
            f = copy.deepcopy(w.x.freeze); del f['executionGenerationId']
            # A closed-schema missing field is refused before dispatch creates a row.
            rec = w.x.file('missing-generation.json', f); w.x.d['freeze'] = rec
            w.refused(w.request(('preflight','oracle',0),104))
            w.select(NEW)
            f = copy.deepcopy(w.x.freeze); f['executionGenerationId'] = [OLD,NEW]
            rec = w.x.file('ambiguous-generation.json',f); w.x.d['freeze'] = rec
            w.refused(w.request(('preflight','oracle',0),105))
            assert not w.starts and not w.child_calls
        elif scenario == 'mixed_retained_authority':
            row = w.execute_preflight(0,101)
            mixed = copy.deepcopy(row['oracleInitContext'])
            mixed['oracleInitAdmission']['executionGenerationId'] = NEW
            # An internally persisted modeled authority exercises the missing join,
            # rather than merely failing its file hash/lifetime checks first.
            row['oracleInitContext'] = mixed
            row['oracleInitAuthorityFile'] = w.c.persist_authority(w.service.root,mixed,{})
            row['manifest']['execution'].update(copy.deepcopy(mixed)); w.service.save(row)
            from protocol import Refusal
            try: w.restart()
            except Refusal as exc: assert 'generation' in str(exc)
            else: raise AssertionError('Actual startup accepted mixed retained generation authority')
        elif scenario == 'progress_and_foreign_prerequisites':
            old0 = w.execute_preflight(0,101); old1 = w.execute_preflight(1,102)
            old_facts = [w.facts(r) for r in (old0,old1)]
            stale = w.request(('train','baseline',0),103)
            w.select(NEW); w.restart()
            w.refused(stale,'frozen experiment')
            # Even with the current implementation/environment revision, the old
            # freeze cannot be submitted as the selected current generation.
            stale_scope = w.request(('preflight','oracle',0),110)
            stale_scope['parameters']['oracleInit']['freezeSha256'] = stale['parameters']['oracleInit']['freezeSha256']
            w.refused(stale_scope,'execution changed its frozen experiment')
            w.refused(w.request(('train','baseline',0),104),'order')
            from protocol import Refusal
            ctx = w.context(('train','oracle',0))
            try: w.c.preflight_evidence(w.service.root,ctx)
            except Refusal as exc: assert 'exactly two' in str(exc)
            else: raise AssertionError('Foreign generation preflights satisfied current prerequisite')
            fresh0 = w.execute_preflight(0,105)
            w.refused(w.request(('train','baseline',0),106),'order')
            w.refused(w.request(('preflight','oracle',0),107),'order')
            fresh1 = w.execute_preflight(1,108)
            dependency = w.c.preflight_evidence(w.service.root,w.context(('train','oracle',0)))
            assert {r['attemptId'] for r in dependency['reports']} == {fresh0['attemptId'],fresh1['attemptId']}
            # Current P0+P1 advance exactly to current B0 via actual dispatch.
            req = w.request(('train','baseline',0),109); w.service.dispatch(req)
            assert w.service.records[req['attemptId']]['oracleInitContext']['oracleInitAdmission']['executionGenerationId'] == NEW
            for old,facts in zip((old0,old1),old_facts):
                assert w.status(old)['status'] == 'succeeded' and w.facts(old) == facts
        elif scenario == 'current_stop_and_replay':
            w.select(NEW)
            row = w.execute_preflight(0,101,failed=True); before = w.facts(row)
            # Exact request replay only reads its immutable failed result.
            assert w.service.dispatch(row['request'])['status'] == 'failed'
            w.refused(w.request(('preflight','oracle',0),102),'stopped')
            w.refused(w.request(('preflight','oracle',1),103),'stopped')
            assert w.facts(row) == before
        elif scenario == 'same_generation_changed_admission':
            w.select(NEW); row = w.execute_preflight(0,101); before = w.facts(row)
            w.x.inventory.environment = '8'*64
            w.refused(w.request(('preflight','oracle',1),102),'another execution generation')
            assert w.facts(row) == before
            w.x.inventory.environment = '1'*64
            f = copy.deepcopy(w.x.freeze);f['buildManifest']['modeledExtraExecutionMetadata'] = True
            w.install(f)
            w.refused(w.request(('preflight','oracle',1),103),'another execution generation')
        elif scenario == 'two_active_and_unknown_history':
            first = w.request(('preflight','oracle',0),101); w.service.dispatch(first)
            w.select(NEW)
            w.refused(w.request(('preflight','oracle',0),102),'Another attempt owns')
        elif scenario == 'mixed_stage_result':
            from protocol import Refusal
            old = w.execute_preflight(0,101); before = w.facts(old)
            w.select(NEW); current = w.execute_preflight(0,102)
            original = copy.deepcopy(current['manifest'])
            current['manifest'] = copy.deepcopy(original)
            current['manifest']['execution']['oracleInitAdmission']['executionGenerationId'] = OLD
            try: w.status(current)
            except Refusal as exc: assert 'result changed' in str(exc)
            else: raise AssertionError('Foreign generation result was returned to caller')
            current['manifest'] = original
            assert w.status(old)['status'] == 'succeeded' and w.facts(old) == before
        elif scenario == 'historical_lifetime_is_still_verified':
            old = w.execute_preflight(0,101,failed=True)
            w.select(NEW); w.execute_preflight(0,102)
            p = w.service.root/'oracle-init-execution-admissions'/old['oracleInitAuthorityFile']['basename']
            p.unlink()  # Isolated negative fixture only; no real historical data.
            before = (len(w.starts),len(w.child_calls),set(w.service.records))
            try: w.service.dispatch(w.request(('preflight','oracle',1),103))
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


if __name__ == '__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise': print(json.dumps(exercise(pathlib.Path(sys.argv[2]),sys.argv[3])))
    else: unittest.main()
