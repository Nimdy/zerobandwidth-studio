"""Modeled numeric bytes; actual descriptor, authority and Service exercised."""
import copy,hashlib,importlib.util,json,pathlib,sys,types
from unittest.mock import patch
HERE=pathlib.Path(__file__).resolve().parent

def ident(n):return '00000000-0000-4000-8000-%012d'%n

def setup(root):
    spec=importlib.util.spec_from_file_location('oracle_test_assembler',HERE/'assemble_fixture.py');builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)
    assembled=builder.assemble(root/'assembly');tree=pathlib.Path(assembled['output']);sys.path.insert(0,str(tree))
    import server
    import spatial_oracle_orient_contract as c
    from protocol import canonical,digest,resources
    def file(name,value):
        raw=value if isinstance(value,bytes) else canonical(value).encode();p=root/name;p.write_bytes(raw)
        return {'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    images=[{'evidenceId':ident(10+i),'artifactId':ident(20+i),'storage':'derived','role':'spatial-train-image','ordinal':i,'sha256':hashlib.sha256(('TRAIN'+str(i)).encode()).hexdigest(),'byteLength':6} for i in range(7)]
    camera={'authorityType':'GENERATOR_GROUND_TRUTH','admissionId':ident(30),'admissionSha256':'a'*64,'datasetId':ident(31),'datasetSha256':'b'*64}
    projection=file('training.json',{'datasetSha256':'b'*64,'scope':'generator-ground-truth-camera-conditional-appearance-holdout','frames':[{'displaySha256':r['sha256']} for r in images]})
    geometry=file('geometry.json',{'modeledGeometry':True})
    geo={'authorityType':c.AUTHORITY,'qualificationId':'controlled-arc-d2/20261002','fixtureId':'7e3f93e3-c0e2-4dae-8f8f-c4ce6379a118','sceneSha256':'6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5','projectionSha256':geometry['sha256'],'projectionByteLength':geometry['byteLength']}
    views={m:[{'frameId':ident(60 if m=='held-out' else 61)+':'+str(i),'split':m,'width':512,'height':384,'camera':{'model':'PINHOLE','params':[400,400,256,192],'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[0,0,0],'center':[0,0,0]}} for i in range(n)] for m,n in (('held-out',4),('validation',1))}
    freeze={'schema':'forensic-spatial-oracle-orient-freeze/v1','experimentId':'a4108f97-8309-459f-8d55-7940306f9b68','executionGenerationId':'2975fe0d-80c5-4bee-bce4-b6d7162edd0f','caseId':ident(41),'cameraAuthority':camera,'geometryAuthority':geo,
       'training':{'inputs':images,'parameters':{'policy':c.POLICY,'trainingSha256':projection['sha256'],'datasetSha256':'b'*64}},
       'renderPolicies':[{'version':'spatial-render-policy/v1','mode':m,'frameIds':[v['frameId'] for v in rows],'camera':None,'background':[0,0,0]} for m,rows in views.items()],
       'renderViews':views,'evaluationTargets':{m:[{'frameId':v['frameId'],'targetSha256':hashlib.sha256(v['frameId'].encode()).hexdigest(),'masks':[]} for v in rows] for m,rows in views.items()},
       'evaluationPolicy':{'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4},'consistencyPolicy':{'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'},
       'criteria':{'modeled':True},'design':{'designId':'f5-oracle-orient-surface-normal-20261004','designSha256':'6bd4cbe93f23f811604083970fdba6ba86df0dcc93af0c6a3ac8fec3b7eb64cc','reportSha256':'34dae6077a243b2babeb25654c86f27da6cf76898df7b36097e320c9bb033c1c'},
       'trainingAttempts':c.TRAINING_ATTEMPTS,'preflightAttempts':c.PREFLIGHT_ATTEMPTS,'sourcePins':{'model':'c'*64},
       'science':{'schema':'forensic-spatial-oracle-orient-science/v1','experimentId':'a4108f97-8309-459f-8d55-7940306f9b68','policy':c.POLICY,'cameraAuthority':camera,'oracleOrientDiagnosticSha256':hashlib.sha256(b'modeled diagnostic').hexdigest()},
       'buildManifest':{'executionBinding':{'schema':'forensic-spatial-oracle-orient-execution-binding/v1','scientificExperimentId':'a4108f97-8309-459f-8d55-7940306f9b68','executionGenerationId':'2975fe0d-80c5-4bee-bce4-b6d7162edd0f','implementationSha256':'f'*64},'diagnosticExtension':{'sha256':hashlib.sha256(b'modeled diagnostic').hexdigest()},'productionExtensionSha256':'d'*64}}
    freeze_rec=file('freeze.json',freeze)
    stage={'schema':'forensic-spatial-oracle-orient-stage-projection/v1','freezeSha256':freeze_rec['sha256'],**{k:freeze[k] for k in c.PROJECTION_KEYS if k not in ('schema','freezeSha256')}}
    d={'schema':'forensic-spatial-oracle-orient-capsule/v1','oracle':file('oracle.py',b'modeled oracle'),'bootstrap':file('child.py',b'modeled child'),'freeze':freeze_rec,'trainingProjection':projection,'stageProjection':file('stage.json',stage),'geometryProjection':geometry,'diagnosticExtension':file('diagnostic.so',b'modeled diagnostic'),'inputs':[]}
    tool={'probePurpose':c.PURPOSE,'oracleOrient':d,'script':d['bootstrap'],'prebuiltExtension':{'sha256':'d'*64},'readFiles':[d[k] for k in ('oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension')],'readDirs':[]}
    inventory=types.SimpleNamespace(gpu=types.SimpleNamespace(tool=tool,environment='e'*64,scene_admission=None),implementation='f'*64,environment='1'*64,unchanged=lambda:None)
    inventory.registry=lambda:{'analyzers':[{'id':n,'version':'1','implementationSha256':inventory.implementation,'environmentSha256':inventory.gpu.environment if resources(n)['gpu'] else inventory.environment,'available':True} for n in c.STAGES]}
    def service(path):
        with patch.object(server,'Inventory',return_value=inventory):return server.Service(path,'modeled capsule')
    def request(key,attempt,params=None,inputs=None):
        stage_name,arm,repeat=key[:3];action=next(k for k,v in c.STAGES.items() if v==stage_name)
        b={'experimentId':freeze['experimentId'],'freezeSha256':d['freeze']['sha256'],'stage':stage_name,'arm':arm,'repeatIndex':repeat}
        if stage_name not in ('preflight','train'):b['checkpoint']=1000
        return {'version':1,'action':'execute','attemptId':ident(attempt),'leaseToken':ident(attempt+10000),'specSha256':'2'*64,'analyzer':{'id':action,'version':'1','implementationSha256':inventory.implementation,'environmentSha256':inventory.gpu.environment if resources(action)['gpu'] else inventory.environment},'inputs':copy.deepcopy(images if inputs is None else inputs),'parameters':{**copy.deepcopy(freeze['training']['parameters'] if params is None else params),'oracleOrient':b},'resources':resources(action)}
    def output(name,token):return {'basename':name,'sha256':hashlib.sha256(token.encode()).hexdigest(),'byteLength':len(token)}
    def wire(outputs,roles):return [{'evidenceId':ident(5000+i),'artifactId':ident(6000+i),'storage':'derived','ordinal':i,'role':roles[i],'sha256':o['sha256'],'byteLength':o['byteLength']} for i,o in enumerate(outputs)]
    return types.SimpleNamespace(**locals())
