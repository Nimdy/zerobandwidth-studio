"""Actual Topology Service.execute writer with modeled computation; no GPU or HTTP."""
import base64
import copy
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



def produce(value):
    calls=[]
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
        root=pathlib.Path(directory);context=copy.deepcopy(value.get('context'));request=value['request']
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
            if 'topologyAdmission' in context:
                from spatial_topology_contract import persist_authority
                row['topologyContext']=context;authority_key='topologyAuthorityFile'
            elif 'capacityAdmission' in context:
                from spatial_capacity_contract import persist_authority
                row['capacityContext']=context;authority_key='capacityAuthorityFile'
            else:
                from spatial_d3_contract import persist_authority
                row['d3Context']=context;authority_key='d3AuthorityFile'
            row[authority_key]=persist_authority(root,context,{})
        service.active=row['attemptId']
        with patch.object(server,'Runner',Runner),patch.object(server,'analyze',analyze),patch('spatial_gpu_runtime.host_fingerprint',return_value=value.get('host')),patch('spatial_gpu_runtime.scope_settled',return_value=True):
            service.execute(row,threading.Event())
        retained=json.loads((service.state/(row['attemptId']+'.json')).read_bytes())
        assert retained==row and row['status']==('failed' if value.get('analyzerFailure') else 'succeeded'),row
        assert service.public(retained)['manifest']==retained['manifest'] and service.active is None
        assert historical is None or (root/'scene-execution-admission.json').read_bytes()==historical
        return {'manifest':retained['manifest'],'context':context,'spec':value['spec'],'calls':calls,
                'durablyRetained':True,'authorityFile':row.get(authority_key),'historicalAuthorityUnchanged':True}


if __name__=='__main__':print(json.dumps(produce(json.load(sys.stdin))))
