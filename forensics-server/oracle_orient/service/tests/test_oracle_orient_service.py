"""Actual Service dispatch/storage and pure grant boundaries, no numerical jobs."""
import pathlib,subprocess,sys,tempfile,unittest
HERE=pathlib.Path(__file__).resolve().parent

def exercise(root):
    import copy,hashlib,json
    from unittest.mock import patch
    from fixture_support import setup,ident
    x=setup(root);c=x.c;server=x.server
    from protocol import Refusal,digest,canonical
    launched=[]
    class Thread:
        def __init__(self,**kwargs):self.kwargs=kwargs
        def start(self):launched.append(self.kwargs)
    def refuse(fn,contains=None):
        try:fn()
        except (Refusal,FileNotFoundError) as exc:
            if contains is not None:assert contains in str(exc),(contains,str(exc))
            return
        raise AssertionError('Expected refusal not reached')
    def complete(s,req,outs=(),failed=False):
        row=s.records[req['attemptId']];row['status']='failed' if failed else 'succeeded'
        if req['analyzer']['id']=='oracle-orient-validate':
            directory=s.root/'scratch'/row['attemptId']/'outputs';directory.mkdir(parents=True,exist_ok=True)
            def artifact(name,value):
                raw=value if isinstance(value,bytes) else canonical(value).encode();(directory/name).write_bytes(raw)
                return {'basename':name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
            witness=artifact('oracle-orient-witness.json',{'modeledScientificWitness':True});arrays=artifact('oracle-orient-arrays.npz',b'modeled-numeric-archive')
            report={'schema':'forensic-spatial-oracle-orient-preflight/v1','success':True,'trainingPerformed':False,'oracleAuthority':c.AUTHORITY,'request':{'action':'oracle-orient-validate','parameters':req['parameters']},'initializationScientificSha256':witness['sha256'],'initialization':{'scientificSha256':witness['sha256'],'witness':witness,'arrays':arrays}}
            outs=[witness,arrays,artifact('oracle-orient-preflight.json',report)]
        row['manifest']={'completion':'failed' if failed else 'complete','outputs':list(outs),'execution':copy.deepcopy(row['oracleOrientContext'])};s.save(row);s.active=None;return row
    c.descriptor(x.tool,verify=True)
    # Full freeze and geometry are controller-only; exact branch mutation proves
    # the grant regression reaches the boundary being claimed.
    for key in ('freeze','geometryProjection'):
        bad=copy.deepcopy(x.tool);bad['readFiles'].append(x.d[key]);refuse(lambda:c.descriptor(bad,verify=True),'Controller-only')
    bad=copy.deepcopy(x.tool);bad['readDirs']=[str(root)];refuse(lambda:c.descriptor(bad,verify=True),'directory grant')
    source=(x.tree/'spatial_oracle_orient_contract.py').read_text();guard="require(d[key]['path'] not in available,'Controller-only record entered base read grant')"
    assert source.count(guard)==1
    namespace=dict(vars(c));exec(compile(source.replace(guard,'pass'),'<mutated oracle grant>','exec'),namespace)
    leaked=copy.deepcopy(x.tool);leaked['readFiles'].append(x.d['freeze']);namespace['descriptor'](leaked,verify=False)
    old=x.file('historical-study.json',{'renderViews':{'held-out':[{'secret':'camera'}]}});bad=copy.deepcopy(x.tool);bad['readFiles'].append(old);refuse(lambda:c.descriptor(bad,verify=True),'Inherited JSON')
    for key in c.sequence():
        b=x.request(key,1)['parameters']['oracleOrient'];d=c.candidate_descriptor(x.d,b)
        assert 'freeze' not in d and d['freezeSha256']==x.d['freeze']['sha256']
        assert (d['geometryProjection'] is not None)==(key[0] in ('preflight','train'))
    with patch('spatial_gpu_runtime.host_fingerprint',return_value={'modeled':'host'}),patch.object(server.threading,'Thread',Thread):
        s=x.service(root/'state');assert not (s.root/'oracle-orient-execution-admissions').exists()
        refuse(lambda:s.dispatch(x.request(('train','control',0),1)),'order')
        req=x.request(c.sequence()[0],1);s.dispatch(req);row=complete(s,req)
        authority=s.root/'oracle-orient-execution-admissions'/row['oracleOrientAuthorityFile']['basename'];facts=(authority.read_bytes(),authority.stat().st_ino,authority.stat().st_ctime_ns)
        restarted=x.service(s.root);restarted.public(restarted.records[req['attemptId']]);assert facts==(authority.read_bytes(),authority.stat().st_ino,authority.stat().st_ctime_ns)
        refuse(lambda:restarted.dispatch(x.request(c.sequence()[0],2)),'order')
        # A stopped preflight consumes the stage and refuses every successor.
        req=x.request(c.sequence()[1],3);restarted.dispatch(req);complete(restarted,req,failed=True)
        refuse(lambda:restarted.dispatch(x.request(c.sequence()[2],4)),'stopped')
        # Real dispatcher, complete parent ancestry and all20 allowed tuples.
        full=x.service(root/'full');parents={};last_eval=None
        for i,key in enumerate(c.sequence()):
            stage,arm,rep=key[:3];token=arm+str(rep);params=None;inputs=None;outs=[]
            if stage=='render':
                mode=key[4];states=parents[token];params={'policy':next(p for p in x.freeze['renderPolicies'] if p['mode']==mode),'datasetSha256':'b'*64,'stateSha256':states[0]['sha256'],'views':x.views[mode]};inputs=x.wire(states,['spatial-gaussian-state','spatial-gaussian-tensors'])
                outs=[x.output('render.json',token+mode)]
            elif stage=='evaluate':
                mode=key[4];params={'policy':x.freeze['evaluationPolicy'],'datasetSha256':'b'*64,'renderSha256':rendered[0]['sha256'],'targets':x.freeze['evaluationTargets'][mode],'datasetCounts':{'registered':12,'train':7,'validation':1,'heldOut':4,'rejected':0}};inputs=x.wire(rendered,['spatial-render']);outs=[x.output('evaluation.json',token+mode+'eval')]
            elif stage=='consistency':params={'policy':x.freeze['consistencyPolicy'],'datasetSha256':'b'*64,'evaluationSha256s':[last_eval[0]['sha256']]};inputs=x.wire(last_eval,['spatial-evaluation']);outs=[x.output('consistency.json',token)]
            elif stage=='train':outs=[x.output('state-001000.json',token+'state'),x.output('gaussians-001000.npz',token+'tensors')]
            req=x.request(key,100+i,params,inputs)
            if stage=='render' and arm=='orient':
                foreign=copy.deepcopy(req);foreign['parameters']['stateSha256']=parents['control0'][0]['sha256'];foreign['inputs']=x.wire(parents['control0'],['spatial-gaussian-state','spatial-gaussian-tensors']);refuse(lambda:full.dispatch(foreign),'checkpoint')
            if stage=='train' and arm=='orient' and rep==0:
                # All joins and file hashes are made self-consistent; only the
                # independent preflight witness equality distinguishes the fault.
                prior=next(r for r in full.records.values() if r['request']['analyzer']['id']=='oracle-orient-validate' and r['request']['parameters']['oracleOrient']['repeatIndex']==1)
                saved_row=copy.deepcopy(prior);directory=full.root/'scratch'/prior['attemptId']/'outputs'
                saved_files={n:(directory/n).read_bytes() for n in ('oracle-orient-witness.json','oracle-orient-preflight.json')}
                changed=canonical({'modeledScientificWitness':'changed'}).encode();(directory/'oracle-orient-witness.json').write_bytes(changed)
                witness=next(o for o in prior['manifest']['outputs'] if o['basename']=='oracle-orient-witness.json');witness.update(sha256=hashlib.sha256(changed).hexdigest(),byteLength=len(changed))
                report=json.loads(saved_files['oracle-orient-preflight.json']);report['initializationScientificSha256']=witness['sha256'];report['initialization']['scientificSha256']=witness['sha256'];report['initialization']['witness']=dict(witness)
                changed=canonical(report).encode();(directory/'oracle-orient-preflight.json').write_bytes(changed);next(o for o in prior['manifest']['outputs'] if o['basename']=='oracle-orient-preflight.json').update(sha256=hashlib.sha256(changed).hexdigest(),byteLength=len(changed));full.save(prior)
                before=len(launched);refuse(lambda:full.dispatch(req),'Independent CPU');assert len(launched)==before
                # A deliberate equality mutant admits this exact bad scientific
                # dependency through the helper used by real dispatch.
                guard="require(fingerprints[0]==fingerprints[1],'Independent CPU oracle initializers differ')";assert source.count(guard)==1
                ns=dict(vars(c));exec(compile(source.replace(guard,'pass'),'<mutated preflight equality>','exec'),ns)
                ctx={'oracleOrientDescriptor':x.d,'oracleOrientFreeze':x.freeze,'oracleOrientAdmission':c.authority(x.inventory,{'modeled':'host'}),'oracleOrientBinding':req['parameters']['oracleOrient']}
                assert ns['preflight_evidence'](full.root,ctx)['scientificSha256']
                for name,raw in saved_files.items():(directory/name).write_bytes(raw)
                prior.clear();prior.update(saved_row);full.save(prior)
            full.dispatch(req);complete(full,req,outs)
            if stage=='train':parents[token]=outs
            if stage=='render':rendered=outs
            if stage=='evaluate' and key[4]=='held-out':last_eval=outs
        assert len(full.records)==20
        refuse(lambda:full.dispatch(x.request(c.sequence()[-1],900,params,inputs)),'exhausted')
        for row in full.records.values():full.public(row)
        assert len(list((full.root/'oracle-orient-execution-admissions').iterdir()))==1
        # Shared Cockpit state still contains prior exclusive-service rows. Startup
        # must replay them without importing deleted scale/init contracts.
        from protocol import request as proto_request
        hist=x.service(root/'historical-replay')
        scale_req=copy.deepcopy(x.request(('train','control',0),800))
        scale_req['parameters']['oracleScale']=scale_req['parameters'].pop('oracleOrient')
        scale_req['parameters']['oracleScale']['arm']='scale'
        proto_request(scale_req)
        scale_row={'attemptId':scale_req['attemptId'],'leaseToken':scale_req['leaseToken'],'executeSha256':digest(scale_req),'request':scale_req,'status':'succeeded','manifest':{'completion':'complete','execution':{}}}
        (hist.root/'service-state'/(scale_req['attemptId']+'.json')).write_bytes(canonical(scale_row).encode())
        validate_req={'version':1,'action':'execute','attemptId':ident(801),'leaseToken':ident(10801),'specSha256':'2'*64,'analyzer':{'id':'oracle-scale-validate','version':'1','implementationSha256':x.inventory.implementation,'environmentSha256':x.inventory.environment},'inputs':copy.deepcopy(x.images),'parameters':{'oracleScale':{'experimentId':x.freeze['experimentId'],'freezeSha256':x.d['freeze']['sha256'],'stage':'preflight','arm':'scale','repeatIndex':0},**copy.deepcopy(x.freeze['training']['parameters'])},'resources':x.resources('oracle-orient-validate')}
        validate_row={'attemptId':validate_req['attemptId'],'leaseToken':validate_req['leaseToken'],'executeSha256':digest(validate_req),'request':validate_req,'status':'succeeded','manifest':{'completion':'complete','execution':{}}}
        (hist.root/'service-state'/(validate_req['attemptId']+'.json')).write_bytes(canonical(validate_row).encode())
        restarted=x.service(hist.root)
        assert scale_req['attemptId'] in restarted.records and validate_req['attemptId'] in restarted.records
        refuse(lambda:proto_request(validate_req),'Unregistered analyzer')
        # Missing lifetime file or authority context cannot be repaired on read.
        last=next(iter(full.records.values()));saved=copy.deepcopy(last);last.pop('oracleOrientContext');refuse(lambda:full.public(last),'lost');last.clear();last.update(saved)
        path=full.root/'oracle-orient-execution-admissions'/last['oracleOrientAuthorityFile']['basename'];raw=path.read_bytes();path.unlink();refuse(lambda:full.public(last));path.write_bytes(raw);path.chmod(0o600);refuse(lambda:full.public(last),'lifetime')
    # Assembler preserves all historical numerical child and native source bytes.
    server_root=HERE.parents[2]
    for name in ('spatial_gpu_child.py','spatial_math.py','spatial_d1c.py','spatial_capacity.py','spatial_topology.py'):
        source=server_root/({'spatial_capacity.py':'capacity/science/capacity.py','spatial_topology.py':'topology/science/topology.py'}.get(name,name))
        assert (x.tree/name).read_bytes()==source.read_bytes()
    return {'modeledComputation':True,'gpuExecuted':False,'actualDispatchStages':20,'checks':'PASS'}

class ServiceTests(unittest.TestCase):
    def test_actual_closed_dispatch_and_grants(self):
        with tempfile.TemporaryDirectory(prefix='oracle-service-') as directory:
            result=subprocess.run([sys.executable,'-B',str(__file__),'--exercise',directory],capture_output=True,text=True)
            self.assertEqual(result.returncode,0,result.stdout+result.stderr)

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--exercise':
        import json
        print(json.dumps(exercise(pathlib.Path(sys.argv[2]))))
    else:unittest.main()
