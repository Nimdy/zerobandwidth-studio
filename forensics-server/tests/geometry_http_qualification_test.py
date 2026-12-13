"""Whole-main HTTP rehearsal. All requests are intercepted; no live addresses.

Preparation subprocesses are stubbed into a disposable root. Sealed response
numbers deliberately use actual JSON-compatible shapes; the driver's canonical
checks still execute the real Node/TypeScript canonical owner.
"""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import pathlib
import subprocess
import tempfile
import unittest
import urllib.error
import urllib.parse
from unittest.mock import patch

REPO = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("geometry_http_qualifier", REPO/"scripts/forensics-qualify-geometry.py")
driver = importlib.util.module_from_spec(spec); spec.loader.exec_module(driver)


def uid(n): return f"00000000-0000-4000-8000-{n:012d}"
def sha(data): return hashlib.sha256(data).hexdigest()
def canonical(value): return sha(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode())


class Response(io.BytesIO):
    status=200
    def __enter__(self): return self
    def __exit__(self, *_args): self.close()


class HTTP:
    def __init__(self, failure=None):
        self.failure=failure; self.calls=[]; self.cases={}; self.bytes={}; self.counter=0; self.stage_count=0
        self.revisions={name:{"id":name,"version":"1","implementationSha256":"a"*64,"environmentSha256":"b"*64} for name in driver.STAGES}
        self.last_failed=False

    def new_id(self): self.counter+=1; return uid(self.counter)

    def artifact(self, case, name, value, attempt_id, experiment):
        data=json.dumps(value, separators=(",", ":"), sort_keys=True).encode()
        artifact={"id":self.new_id(),"sha256":sha(data),"byteLength":len(data),"role":"analysis-report","storage":"derived","objectKey":sha(data)}
        self.bytes[artifact['id']]=data
        case['derivations'].append({'attemptId':attempt_id,'output':artifact,'outputName':name})
        return artifact

    def __call__(self, request, timeout=None):
        route=urllib.parse.urlsplit(request.full_url).path; method=request.get_method()
        body=json.loads(request.data) if request.data and request.get_header('Content-type')=='application/json' else None
        self.calls.append((method,route,body))
        if route=='/api/queue':
            value={'items':[{'kind':'planning-pass','jobClass':'cpu','status':'running'}] if self.failure=='busy' else []}
        elif route=='/api/system': value={'busy':None}
        elif route=='/api/forensics/analyzers':
            value={'service':{'available':self.failure!='unavailable'},'analyzers':[{'id':k,'available':True,'revision':v} for k,v in self.revisions.items()]}
        elif route=='/api/forensics/cases' and method=='POST':
            case_id=self.new_id(); value={'case':{'id':case_id,**body}}
            self.cases[case_id]={'case':value['case'],'evidence':[],'experiments':[],'attempts':[],'receipts':[],'derivations':[]}
        elif route.endswith('/evidence') and method=='POST':
            case_id=route.split('/')[-2]; data=request.data
            artifact={'id':self.new_id(),'sha256':sha(data),'byteLength':len(data),'role':'encoded-original','storage':'originals','objectKey':sha(data)}
            evidence={'id':self.new_id(),'caseId':case_id,'original':artifact}
            self.cases[case_id]['evidence'].append(evidence); value={'evidence':evidence}
        elif route=='/api/forensics/experiments' and method=='POST':
            self.stage_count+=1
            if self.failure=='ambiguous' and self.stage_count==1: raise urllib.error.URLError('POST connection lost')
            case=self.cases[body['caseId']]; analyzer=body['analyzerId']; attempt_id=body['idempotencyKey']; experiment_id=self.new_id()
            if analyzer=='image-measurements':
                evidence=next(e for e in case['evidence'] if e['id']==body['evidenceId']); parents=[evidence['original']]; params=body['parameters']
            else:
                receipt=next(r for r in case['receipts'] if r['id']==body['sourceReceiptIds'][0]); parents=receipt['outputs']; evidence=case['evidence'][0]
                params={'policy':body['parameters']}
            experiment={'schema':'forensic-experiment/v1','id':experiment_id,'caseId':body['caseId'],
                        'inputs':[{'evidenceId':evidence['id'],'artifact':a,'role':'source','ordinal':i} for i,a in enumerate(parents)],
                        'analyzer':self.revisions[analyzer],'parameters':params,'parametersSha256':canonical(params),
                        'resources':{'ramBytes':2147483648,'scratchBytes':268435456,'threads':1,'timeoutSeconds':300,'gpu':False},'createdAt':'2026-09-30T00:00:00.000Z'}
            experiment['specSha256']=canonical(experiment)
            attempt={'id':attempt_id,'experimentId':experiment_id,'caseId':body['caseId'],'status':'queued','details':{}}
            case['experiments'].append(experiment); case['attempts'].append(attempt)
            failure=self.failure in ('refused','failed','cancelled','unsealable') and self.stage_count==1
            status='refused' if self.failure=='refused' else 'cancelled' if self.failure=='cancelled' else 'failed' if failure else 'succeeded'
            attempt['_terminal']=status; attempt['_reads']=0
            if failure:
                outputs=[]
            elif analyzer=='image-measurements':
                outputs=[self.artifact(case,'report.json',{'frames':[{'decodedOrdinal':i,'pts':str(i*83),'timeBaseNumerator':'1','timeBaseDenominator':'1000'} for i in body['parameters']['frameOrdinals']]},attempt_id,experiment)]
                case['_nativeReceipt']=attempt_id
            elif analyzer=='frame-selection':
                outputs=[self.artifact(case,'selection.json',{'schema':'forensic-frame-selection/v1','selectedCount':2},attempt_id,experiment)]
            elif analyzer=='scene-geometry':
                frames=[{'id':case['_nativeReceipt']+':'+str(i),'sourceEvidenceId':evidence['id'],'decodedOrdinal':i,'ordering':i,'state':'registered',
                         'camera':{'center':[i,0,0],'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[-i,0,0]}} for i in range(2)]
                geometry={'schema':'forensic-geometry/v1','frames':frames,'support':{'connectedComponents':1}}
                artifact=self.artifact(case,'geometry.json',geometry,attempt_id,experiment); case['_geometrySha']=artifact['sha256']
                outputs=[artifact,self.artifact(case,'sensitivity.json',{'schema':'forensic-geometry-sensitivity/v1','runs':[]},attempt_id,experiment)]
            else:
                outputs=[self.artifact(case,'path-analysis.json',{'schema':'forensic-path-analysis/v1','sourceGeometrySha256':case['_geometrySha'],
                           'classification':{'label':'insufficient-evidence','status':'insufficient','candidate':'linear','reasons':['Faithful two-frame test fixture is insufficient; no solver qualification claimed.']}},attempt_id,experiment),
                         self.artifact(case,'trajectory.json',{'schema':'camera-trajectory/v1','sourceGeometrySha256':case['_geometrySha']},attempt_id,experiment)]
            receipt={'schema':'forensic-receipt/v1','id':attempt_id,'caseId':body['caseId'],'experimentId':experiment_id,'attemptId':attempt_id,
                     'specSha256':experiment['specSha256'],'inputs':parents,'analyzer':self.revisions[analyzer],'environmentSha256':'b'*64,'execution':{'fixture':True},
                     'outputs':outputs,'findings':[],'limitations':['HTTP rehearsal only'],'completion':'failed' if failure else 'complete','sealedAt':'2026-09-30T00:00:01.000Z'}
            receipt['receiptSha256']=canonical(receipt)
            if self.failure!='unsealable' or self.stage_count!=1: case['receipts'].append(receipt)
            value={'experiment':experiment,'attempt':{k:v for k,v in attempt.items() if not k.startswith('_')},'replayed':False}
        elif route.startswith('/api/forensics/cases/') and method=='GET':
            case=self.cases[route.split('/')[-1]]
            if self.failure=='get-lost' and not self.last_failed:
                self.last_failed=True; raise urllib.error.URLError('GET temporarily lost')
            for attempt in case['attempts']:
                attempt['_reads']+=1; attempt['status']='running' if attempt['_reads']==1 else attempt['_terminal']
            value=copy.deepcopy(case)
            value['attempts']=[{k:v for k,v in a.items() if not k.startswith('_')} for a in value['attempts']]
        elif route.startswith('/api/forensics/artifacts/') and method=='GET':
            data=self.bytes[route.split('/')[-1]]
            if self.failure=='artifact-corrupt': data+=b'!'
            return Response(data)
        else: raise AssertionError('Unexpected route '+method+' '+route)
        return Response(json.dumps(value,separators=(',',':')).encode())


class QualificationMain(unittest.TestCase):
    def preparation(self, root):
        corpus=root/'corpus';corpus.mkdir();cases=[]
        for index in range(20):
            name=f'fixture-{index}';folder=corpus/name;folder.mkdir();frames=[]
            for ordinal in range(2):
                data=b'fixture-image-not-a-real-decoder-input'*4+bytes([index,ordinal]);file=folder/f'{ordinal}.png';file.write_bytes(data)
                frames.append({'ordinal':ordinal,'file':f'{name}/{ordinal}.png','sha256':sha(data),'byteLength':len(data),
                               'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[-ordinal,0,0]})
            cases.append({'id':name,'frames':frames})
        (corpus/'ground-truth-qualification-only.json').write_text(json.dumps({'schema':'forensic-camera-corpus/v1','qualificationOnly':True,'cases':cases}))
        binary=root/'ffmpeg';binary.write_bytes(b'qualified-test-binary')
        real_run=subprocess.run
        def run(args,**kwargs):
            if args[0]==str(binary):
                if args[-1]=='-version': return subprocess.CompletedProcess(args,0,b'fixture ffmpeg version',b'')
                pathlib.Path(args[-1]).write_bytes(b'prepared-fixture-video'*20)
                return subprocess.CompletedProcess(args,0,b'',b'')
            return real_run(args,**kwargs)
        out=root/'prepared'
        with patch.object(driver.shutil,'which',return_value=str(binary)),patch.object(driver.subprocess,'run',side_effect=run):
            self.assertEqual(driver.main(['prepare','--corpus',str(corpus),'--out',str(out)]),0)
        return out

    def invoke(self, root, prepared, api):
        out,err=io.StringIO(),io.StringIO()
        with patch('urllib.request.OpenerDirector.open',side_effect=api),patch.object(driver.time,'sleep',return_value=None),contextlib.redirect_stdout(out),contextlib.redirect_stderr(err):
            code=driver.main(['run','--prepared',str(prepared),'--out',str(root/'run'),'--base','http://127.0.0.1:3001'])
        self.invoked=f'driver stdout:\n{out.getvalue()[-4000:]}\ndriver stderr:\n{err.getvalue()[-4000:]}'
        return code

    def assertInvoke(self, expected, root, prepared, api):
        self.assertEqual(self.invoke(root,prepared,api),expected,self.invoked)

    def test_whole_twenty_case_main_retains_unknowns_and_replay_has_no_post(self):
        with tempfile.TemporaryDirectory() as temporary,contextlib.redirect_stdout(io.StringIO()):
            root=pathlib.Path(temporary);prepared=self.preparation(root);api=HTTP()
            self.assertInvoke(0,root,prepared,api)
            state=driver.json_read(root/'run/run.json')
            self.assertEqual(len(state['cases']),20);self.assertEqual(api.stage_count,80)
            self.assertTrue(all(c['qualification']['pathClassification']['label']=='insufficient-evidence' for c in state['cases']))
            before=sum(m=='POST' for m,_,_ in api.calls)
            self.assertInvoke(0,root,prepared,api)
            self.assertEqual(sum(m=='POST' for m,_,_ in api.calls),before)

    def test_failure_receipt_continues_next_fixture_without_hiding_failure(self):
        with tempfile.TemporaryDirectory() as temporary,contextlib.redirect_stdout(io.StringIO()):
            root=pathlib.Path(temporary);prepared=self.preparation(root);api=HTTP('failed')
            self.assertInvoke(0,root,prepared,api)
            state=driver.json_read(root/'run/run.json')
            self.assertEqual(state['cases'][0]['status'],'analytical-failure')
            self.assertEqual(len(state['cases']),20)
            self.assertEqual(api.stage_count,77)

    def test_guardian_refusal_manual_cancel_and_unsealable_failure_stop_all_successors(self):
        for failure in ('refused','cancelled','unsealable'):
            with self.subTest(failure=failure),tempfile.TemporaryDirectory() as temporary,contextlib.redirect_stdout(io.StringIO()):
                root=pathlib.Path(temporary);prepared=self.preparation(root);api=HTTP(failure)
                self.assertInvoke(1,root,prepared,api)
                self.assertEqual(api.stage_count,1)
                count=len(api.calls);self.assertInvoke(1,root,prepared,api);self.assertEqual(len(api.calls),count)

    def test_uncertain_post_never_reposts_and_busy_cpu_planning_prevents_any_admission(self):
        for failure in ('ambiguous','busy','unavailable','artifact-corrupt'):
            with self.subTest(failure=failure),tempfile.TemporaryDirectory() as temporary,contextlib.redirect_stdout(io.StringIO()):
                root=pathlib.Path(temporary);prepared=self.preparation(root);api=HTTP(failure)
                self.assertInvoke(1,root,prepared,api)
                self.assertLessEqual(api.stage_count,1)
                count=len(api.calls);self.assertInvoke(1,root,prepared,api);self.assertEqual(len(api.calls),count)

    def test_accepted_read_failure_resumes_get_only_for_same_attempt(self):
        with tempfile.TemporaryDirectory() as temporary,contextlib.redirect_stdout(io.StringIO()):
            root=pathlib.Path(temporary);prepared=self.preparation(root);api=HTTP('get-lost')
            self.assertInvoke(1,root,prepared,api)
            state=driver.json_read(root/'run/run.json');self.assertEqual(state['status'],'awaiting')
            first=state['cases'][0]['stages']['image-measurements']['admit']['response']['attempt']['id']
            api.failure='refused'  # Make the next NEW job refuse; old accepted one settles.
            self.assertInvoke(1,root,prepared,api)
            self.assertEqual(api.stage_count,2)
            posts=[b for m,p,b in api.calls if m=='POST' and p=='/api/forensics/experiments' and b['idempotencyKey']==first]
            self.assertEqual(len(posts),1)
            state=driver.json_read(root/'run/run.json')
            self.assertEqual(state['cases'][0]['stages']['image-measurements']['receipt']['completion'],'complete')

    def test_origin_redirect_and_evidence_bound_guards(self):
        for base in ('https://example.com','http://user:pass@localhost','http://127.0.0.1/path'):
            with self.assertRaises(driver.Halt):driver.Client(base)
        with self.assertRaises(driver.Halt):driver.NoRedirect().redirect_request(None,None,None,None,None,None)
        client=driver.Client('http://127.0.0.1:3001')
        with patch('urllib.request.OpenerDirector.open',return_value=Response(b'12345')):
            with self.assertRaisesRegex(driver.Halt,'exceeds'):client.request('/api/queue',maximum=4)


if __name__=='__main__':unittest.main()
