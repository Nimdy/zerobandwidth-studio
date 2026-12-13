"""Actual Oracle and historical Service.execute writer with modeled computation; no GPU or HTTP."""
import base64
import copy
from contextlib import nullcontext
import json
import pathlib
import sys
import tempfile
import threading
import types
from unittest.mock import patch

# Caller points at the assembled, hash-bound test service tree.
sys.path.insert(0,sys.argv[1])
import server



def normalize_oracle(value,root):
    """Real JSON/source records, explicitly modeled unavailable native/geometry bytes."""
    import hashlib
    from protocol import canonical,digest
    value=copy.deepcopy(value);context=value['context'];d=context['oracleOrientDescriptor'];f=context['oracleOrientFreeze'];modeled={}
    def file(name,raw):
        p=root/name;p.write_bytes(raw)
        return {'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    for key,name in (('oracle','spatial_oracle_orient.py'),('bootstrap','spatial_gpu_child.py')):
        d[key]=file(name,(pathlib.Path(sys.argv[1])/name).read_bytes())
    for key in ('geometryProjection','diagnosticExtension'):
        original=copy.deepcopy(d[key]);r=file(key+'.modeled',b'Explicitly modeled identity; no numerical execution.');r['sha256']=original['sha256'];r['byteLength']=original['byteLength'];d[key]=r;modeled[r['path']]=(r['sha256'],r['byteLength'])
    d['inputs']=[]
    training={'datasetSha256':f['cameraAuthority']['datasetSha256'],'scope':'generator-ground-truth-camera-conditional-appearance-holdout','frames':[{'displaySha256':r['sha256']} for r in f['training']['inputs']]}
    d['trainingProjection']=file('training.json',canonical(training).encode());f['training']['parameters']['trainingSha256']=d['trainingProjection']['sha256']
    f['science'].update(schema='forensic-spatial-oracle-orient-science/v1',experimentId=f['experimentId'],policy=copy.deepcopy(f['training']['parameters']['policy']),cameraAuthority=f['cameraAuthority'],oracleOrientDiagnosticSha256=d['diagnosticExtension']['sha256'])
    f['buildManifest']['productionExtensionSha256']='ef2be3ff02d827cf0b8e36393b360487d028f8245a162e62d2ecb384ac30c1a3'
    f['buildManifest']['diagnosticExtension']=copy.deepcopy(d['diagnosticExtension'])
    d['freeze']=file('freeze.json',canonical(f).encode())
    from spatial_oracle_orient_contract import PROJECTION_KEYS
    projection={'schema':'forensic-spatial-oracle-orient-stage-projection/v1','freezeSha256':d['freeze']['sha256'],**{k:f[k] for k in PROJECTION_KEYS if k not in ('schema','freezeSha256')}}
    d['stageProjection']=file('stage-projection.json',canonical(projection).encode())
    context['oracleOrientAdmission']['freezeSha256']=d['freeze']['sha256'];context['oracleOrientBinding']['freezeSha256']=d['freeze']['sha256']
    request=value['request'];request['parameters']['oracleOrient']=copy.deepcopy(context['oracleOrientBinding'])
    if request['parameters']['oracleOrient']['stage'] in ('train','preflight'):request['parameters']['trainingSha256']=d['trainingProjection']['sha256']
    value['spec']['parameters']=copy.deepcopy(request['parameters']);value['spec']['parametersSha256']=digest(request['parameters'])
    value['tool']={'probePurpose':'spatial-oracle-orient-scene/v1','oracleOrient':d,'script':d['bootstrap'],'prebuiltExtension':{'sha256':f['buildManifest']['productionExtensionSha256']},'readFiles':[d[k] for k in ('oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension')],'readDirs':[]}
    value['modeledBinaryIdentities']=list(modeled);return value,modeled


def seed_modeled_preflights(service,context,request):
    from protocol import canonical,digest,resources
    from spatial_oracle_orient_contract import persist_authority,preflight_evidence
    import hashlib
    for i in range(2):
        req=copy.deepcopy(request);req.update(attemptId='00000000-0000-4000-8000-00000000800'+str(i),leaseToken='modeled-preflight-lease-'+str(i))
        req['analyzer'].update(id='oracle-orient-validate',environmentSha256=context['oracleOrientAdmission']['cpuEnvironmentSha256']);req['resources']=resources('oracle-orient-validate')
        req['parameters']=copy.deepcopy(context['oracleOrientFreeze']['training']['parameters']);req['parameters']['oracleOrient']={**context['oracleOrientBinding'],'stage':'preflight','arm': 'orient','repeatIndex':i}
        ctx=copy.deepcopy(context);ctx['oracleOrientBinding']=copy.deepcopy(req['parameters']['oracleOrient'])
        directory=service.root/'scratch'/req['attemptId']/'outputs';directory.mkdir(parents=True)
        def artifact(name,value):
            raw=value if isinstance(value,bytes) else canonical(value).encode();(directory/name).write_bytes(raw)
            return {'basename':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
        witness=artifact('oracle-orient-witness.json',{'explicitlyModeledScientificWitness':True});arrays=artifact('oracle-orient-arrays.npz',b'explicitly modeled arrays')
        report={'schema':'forensic-spatial-oracle-orient-preflight/v1','success':True,'trainingPerformed':False,'oracleAuthority':'ORACLE_SYNTHETIC_DIAGNOSTIC','request':{'action':'oracle-orient-validate','parameters':req['parameters']},'initializationScientificSha256':witness['sha256'],'initialization':{'scientificSha256':witness['sha256'],'witness':witness,'arrays':arrays}}
        row={'attemptId':req['attemptId'],'leaseToken':req['leaseToken'],'specSha256':req['specSha256'],'executeSha256':digest(req),'request':req,'status':'succeeded','process':None,'launchedAt':1,'oracleOrientContext':ctx,'oracleOrientAuthorityFile':persist_authority(service.root,ctx,service.records),'oracleOrientPreflight':None,'manifest':{'completion':'complete','execution':ctx,'outputs':[witness,arrays,artifact('oracle-orient-preflight.json',report)]}}
        service.save(row);service.records[row['attemptId']]=row
    return preflight_evidence(service.root,context)


def produce(value):
    calls=[]
    import runtime
    class PreflightRunner(runtime.Runner):
        """Keep adapter and output serialization real; replace only child work."""
        def run(self,name,args,input_path,outputs=(),max_file_bytes=4*1024**2,additional_inputs=()):
            from spatial_oracle_orient_contract import PREFLIGHT_OUTPUTS,AUTHORITY
            assert name=='oracle_orient' and tuple(outputs)==PREFLIGHT_OUTPUTS
            assert self.request['analyzer']['id']=='oracle-orient-validate'
            calls.append('preflight-child-modeled')
            if value.get('analyzerFailure'):raise server.Refusal('modeled-analysis-failed','Modeled computation failed')
            self.json_report('oracle-orient-witness.json',{'explicitlyModeledScientificWitness':True})
            self.allocate('oracle-orient-arrays.npz').write_bytes(b'explicitly modeled arrays; no science executed')
            self.json_report('oracle-orient-preflight.json',{
                'schema':'forensic-spatial-oracle-orient-preflight/v1','success':True,
                'trainingPerformed':False,'oracleAuthority':AUTHORITY,
                'limitations':['CPU computation modeled; actual preflight finding writer and Service serialization.']})
    class Runner:
        def __init__(self,inventory,request,output,cancel,checkpoint):
            calls.append('runner-created');self.commands=value.get('commands',[])
            if value.get('candidateRuntime') is not None:self.candidate_runtime=value['candidateRuntime']
        def outputs(self):calls.append('outputs-read');return value.get('outputs',[])
    def analyze(runner,source):
        calls.append('analyzer-modeled')
        if value.get('gpuScope') is not None:runner.scope_checkpoint(copy.deepcopy(value['gpuScope']))
        if value.get('analyzerFailure'):raise server.Refusal('modeled-analysis-failed','Modeled computation failed')
        return [],['Computation modeled; actual service authority persistence and manifest writer.']
    with tempfile.TemporaryDirectory(prefix='topology-service-writer-') as directory:
        root=pathlib.Path(directory);modeled={}
        if value.get('context',{}).get('oracleOrientAdmission') is not None:value,modeled=normalize_oracle(value,root)
        context=copy.deepcopy(value.get('context'));request=value['request']
        if value.get('historicalAdmission') is not None:server.atomic(root/'scene-execution-admission.json',value['historicalAdmission'])
        historical=(root/'scene-execution-admission.json').read_bytes() if (root/'scene-execution-admission.json').exists() else None
        gpu=types.SimpleNamespace(tool=value.get('tool',{}),scene_admission=None,environment=request['analyzer']['environmentSha256'])
        inventory=types.SimpleNamespace(gpu=gpu,implementation=request['analyzer']['implementationSha256'],
                 environment=request['analyzer']['environmentSha256'],isolation_proof=value.get('isolationProof'),unchanged=lambda:calls.append('inventory-checked'))
        with patch.object(server,'Inventory',return_value=inventory):service=server.Service(root,'modeled-capsule')
        for item,payload in zip(request['inputs'],value['inputBytes'],strict=True):
            p=root/item.get('storage','originals')/item['sha256'][:2]/item['sha256'];p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(base64.b64decode(payload,validate=True))
        row={'attemptId':request['attemptId'],'leaseToken':request['leaseToken'],'specSha256':request['specSha256'],
             'request':request,'launchedAt':1,'status':'launching','process':None,'manifest':None}
        authority_key = None
        if context is not None:
            if 'oracleOrientAdmission' in context:
                from spatial_oracle_orient_contract import persist_authority
                row['oracleOrientContext']=context;authority_key='oracleOrientAuthorityFile'
            elif 'topologyAdmission' in context:
                from spatial_topology_contract import persist_authority
                row['topologyContext']=context;authority_key='topologyAuthorityFile'
            elif 'capacityAdmission' in context:
                from spatial_capacity_contract import persist_authority
                row['capacityContext']=context;authority_key='capacityAuthorityFile'
            else:
                from spatial_d3_contract import persist_authority
                row['d3Context']=context;authority_key='d3AuthorityFile'
            row[authority_key]=persist_authority(root,context,{})
            if 'oracleOrientAdmission' in context and context['oracleOrientBinding']['stage']=='train' and context['oracleOrientBinding']['arm']=='orient':row['oracleOrientPreflight']=seed_modeled_preflights(service,context,request)
        service.active=row['attemptId']
        original_hash=runtime.hash_file
        def source_hash(path,*args,**kwargs):return modeled.get(str(path)) or original_hash(path,*args,**kwargs)
        real_preflight=value.get('realPreflight',False)
        if real_preflight:assert request['analyzer']['id']=='oracle-orient-validate'
        preflight_patch=nullcontext() if real_preflight else patch('spatial_oracle_orient_scene.analyze_preflight',analyze)
        with patch.object(runtime,'hash_file',source_hash),preflight_patch,patch.object(server,'Runner',PreflightRunner if real_preflight else Runner),patch.object(server,'analyze',analyze),patch('spatial_gpu_runtime.host_fingerprint',return_value=value.get('host')),patch('spatial_gpu_runtime.scope_settled',return_value=True):
            service.execute(row,threading.Event())
        retained=json.loads((service.state/(row['attemptId']+'.json')).read_bytes())
        assert retained==row and row['status']==('failed' if value.get('analyzerFailure') else 'succeeded'),row
        assert service.public(retained)['manifest']==retained['manifest'] and service.active is None
        assert historical is None or (root/'scene-execution-admission.json').read_bytes()==historical
        return {'manifest':retained['manifest'],'context':context,'spec':value['spec'],'calls':calls,
                'durablyRetained':True,'authorityFile':row.get(authority_key),'historicalAuthorityUnchanged':True,'request':request,'modeledBinaryIdentities':value.get('modeledBinaryIdentities',[])}


if __name__=='__main__':print(json.dumps(produce(json.load(sys.stdin))))
