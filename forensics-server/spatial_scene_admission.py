"""Source-bound admission of scene adapters; never a scientific qualification.

The historical bootstrap receipt remains unchanged. A private deployment record
names its retained CPU reconciliation and both implementation closures. Only the
closed adapter changes below may differ; native dependencies, isolation modules,
scientific code and resource policy must retain their qualified identities.
"""
import copy
import hashlib
import json
import os
import pathlib
import re
import stat

from protocol import Refusal, digest, GPU_PROFILE

SCHEMA = 'forensic-scene-execution-admission/v1'
COMPAT_SCHEMA = 'forensic-scene-adapter-compatibility/v1'
PURPOSE = 'spatial-workload/v1'
ACTIONS = ('gaussian-train', 'spatial-render')
ADAPTER_CHANGES = frozenset((
    'server.py', 'runtime.py', 'spatial_gpu_runtime.py', 'spatial_scene_admission.py',
    'spatial_candidate_driver.py', 'spatial_candidate_events.py',
    'spatial_candidate_evidence.py', 'spatial_candidate_scene.py', 'index_canonical.py',
    'candidate/analyzer_cpu.py', 'candidate/candidate_entry.py',
    'candidate/cuda_workload.py', 'candidate/proc_cpu.py',
))
FROZEN_PATHS = (
    'forensics-server/protocol.py', 'forensics-server/spatial-tool-lock.json',
    'forensics-server/spatial_adapter.py', 'forensics-server/spatial_child.py',
    'forensics-server/spatial_dataset.py', 'forensics-server/spatial_gpu_child.py',
    'forensics-server/spatial_gpu_reference_probe.py', 'forensics-server/spatial_io.py',
    'forensics-server/spatial_math.py', 'forensics-server/spatial_policy.py',
    'lib/forensics/gpu-profile.ts', 'lib/forensics/spatial-inputs.ts',
    'lib/forensics/spatial-parameters.ts', 'lib/forensics/spatial-types.ts',
    'lib/projects/model-residency.ts', 'scripts/forensics-qualify-spatial-sources.py',
    'scripts/forensics-qualify-spatial.py',
)

def require(condition, message):
    if not condition: raise Refusal('scene-admission-refused', message)

def closed(value, keys, label):
    require(isinstance(value, dict) and set(value) == set(keys), label+' shape differs')
    return value

def source_map(value):
    require(isinstance(value, dict) and 1 <= len(value) <= 100, 'Implementation closure is unbounded')
    for name, sha in value.items():
        require(re.fullmatch(r'(candidate/)?[a-z][a-z0-9_-]*\.py', name) and isinstance(sha,str) and re.fullmatch('[0-9a-f]{64}',sha), 'Invalid implementation source identity')
    return value

def private_json(record):
    closed(record, ('path','sha256','byteLength'), 'Private evidence reference')
    require(isinstance(record['path'],str) and pathlib.Path(record['path']).is_absolute(), 'Private evidence path differs')
    fd=os.open(record['path'],os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
    try:
        before=os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid==os.getuid() and before.st_nlink==1 and not before.st_mode&0o077 and before.st_size==record['byteLength'] and 0<before.st_size<=8*1024**2, 'Private deployment evidence must be bounded and owner-only')
        chunks=[]; size=0
        while True:
            part=os.read(fd,min(65536,8*1024**2+1-size))
            if not part:break
            chunks.append(part);size+=len(part)
            require(size<=8*1024**2,'Private deployment evidence grew')
        raw=b''.join(chunks);after=os.fstat(fd)
        require((before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns) and len(raw)==record['byteLength'] and hashlib.sha256(raw).hexdigest()==record['sha256'], 'Private deployment evidence changed')
        return json.loads(raw)
    finally:os.close(fd)

def validate_closures(tool, implementation, actual_sources, frozen_sources, read=private_json):
    c=closed(tool.get('sceneCompatibility'), ('schema','baseline','target','frozenScientificSources'), 'Scene compatibility')
    require(c['schema']==COMPAT_SCHEMA,'Unknown scene compatibility version')
    base=closed(c['baseline'],('attemptId','receiptSha256','resultManifestSha256','implementationSha256','environmentSha256','capsule','sourceHashes','reconciliation','reconciliationEventId'),'Baseline')
    target=closed(c['target'],('implementationSha256','environmentBodySha256','sourceHashes'),'Target')
    before=source_map(base['sourceHashes']);after=source_map(target['sourceHashes'])
    require(digest(before)==base['implementationSha256'] and digest(after)==implementation==target['implementationSha256'] and after==actual_sources,'Implementation closure differs')
    require(set(before)<=set(after), 'A qualified implementation member was removed')
    changes={name for name in after if before.get(name)!=after[name]}
    require(changes<=ADAPTER_CHANGES and 'spatial_scene_admission.py' in changes, 'Change lies outside the closed scene adapter integration')
    require(set(c['frozenScientificSources'])==set(FROZEN_PATHS) and c['frozenScientificSources']==frozen_sources,'Frozen scientific/resource identities differ')
    prior=read(base['capsule'])
    require(digest(prior)==base['environmentSha256'] and prior.get('probePurpose')=='gsplat-bootstrap/v1' and 'sceneCompatibility' not in prior,'Baseline capsule differs')
    body={k:v for k,v in tool.items() if k!='sceneCompatibility'}
    require(digest(body)==target['environmentBodySha256'],'Target environment identity differs')
    require({k:v for k,v in body.items() if k!='candidateRuntime'}=={k:v for k,v in prior.items() if k!='candidateRuntime'},'Native dependency, device or filesystem/network authority changed')
    for capsule,sources in ((prior,before),(body,after)):
        bundle=closed(capsule['candidateRuntime'],('schema','root','sources'),'Candidate bundle')
        require(bundle['schema']=='forensic-candidate-runtime/v1' and bundle['root']==prior['candidateRuntime']['root'],'Candidate root changed')
        pins={r['name']:r['sha256'] for r in bundle['sources']}
        require(len(pins)==len(bundle['sources']) and pins=={k.split('/',1)[1]:v for k,v in sources.items() if k.startswith('candidate/')},'Candidate source closure differs')
    replay=read(base['reconciliation'])
    checks=[{'name':name,'pass':True} for name in ('parseForensicResultManifest','validateGsplatBootstrapProof','validateGpuProbeAffinity-including-candidate-trace-and-index')]
    require(replay.get('schema')=='gsplat-canonical-strict-consumer-replay/v1' and replay.get('offlineDerivativeOnly') is True and replay.get('attemptId')==base['attemptId'] and replay.get('serviceStatus')=='succeeded' and replay.get('manifestCompletion')=='complete' and replay.get('checks')==checks and replay.get('proofSuccess') is True and replay.get('reportPass') is True,'Historical strict consumer replay is incomplete')
    parity=replay.get('canonicalParity',{}); hashes=replay.get('indexHashes',{})
    require(parity.get('version')=='forensic-index-canonical/v1' and parity.get('preserved',{}).get('equalBytes') is True and parity.get('reconciled',{}).get('equalBytes') is True and hashes.get('service')==hashes.get('typescript')==parity.get('reconciled',{}).get('sha256') and re.fullmatch('[0-9a-f]{64}',str(hashes.get('service'))),'Historical canonical replay does not reconcile the retained index')
    return c,prior,replay

def live_closures(root):
    from runtime import hash_file
    root=pathlib.Path(root)
    sources={p.name:hash_file(p)[0] for p in sorted((root/'forensics-server').glob('*.py'))}
    sources.update({'candidate/'+p.name:hash_file(p)[0] for p in sorted((root/'forensics-server/candidate').glob('*.py'))})
    return sources,{name:hash_file(root/name)[0] for name in FROZEN_PATHS}

def compatibility(gpu, implementation):
    root=pathlib.Path(__file__).absolute().parent.parent
    actual,frozen=live_closures(root)
    return validate_closures(gpu.tool,implementation,actual,frozen)

def admit(gpu, implementation, row, request, settled, host):
    c,prior,replay=compatibility(gpu,implementation);base=c['baseline']
    require(request['attemptId']==row.get('attemptId')==base['attemptId'] and request['receiptSha256']==base['receiptSha256'] and request['resultManifestSha256']==base['resultManifestSha256'],'Admission names another historical receipt')
    manifest=row.get('manifest')
    require(row.get('status')=='succeeded' and settled and manifest and digest(manifest)==base['resultManifestSha256'] and manifest.get('completion')=='complete' and manifest['analyzer']['id']=='spatial-runtime-probe' and manifest['analyzer']['implementationSha256']==base['implementationSha256'] and manifest['analyzer']['environmentSha256']==base['environmentSha256'] and row.get('gpuHost')==host, 'Historical runtime or settlement identity differs')
    from spatial_gsplat_probe import validate
    validate(row.get('gpuProbe'),prior)
    candidate=manifest['execution'].get('candidateRuntime',{})
    require(candidate.get('pass') is True and candidate.get('broaderQualification') is False and candidate.get('purpose')=='gsplat-bootstrap/v1' and candidate.get('evidenceClassification',{}).get('category')=='C', 'Historical governed evidence is incomplete')
    raw={o['basename']:(o['sha256'],o['byteLength']) for o in manifest['outputs']}
    replayed={o['basename']:(o['sha256'],o['byteLength']) for o in replay['artifacts']}
    require(set(raw)==set(replayed) and all(raw[n]==replayed[n] for n in raw if n!='candidate-runtime.json'), 'Reconciliation changed raw runtime evidence')
    gpu.unchanged()
    return {'schema':SCHEMA,'purpose':PURPOSE,'actions':list(ACTIONS),'scientificQualification':False,'compatibilitySha256':digest(c),'implementationSha256':implementation,'environmentSha256':gpu.environment,'profile':copy.deepcopy(GPU_PROFILE),'host':copy.deepcopy(host),'basis':{k:base[k] for k in ('attemptId','receiptSha256','resultManifestSha256','reconciliationEventId')},'reconciliationSha256':base['reconciliation']['sha256']}

def admitted(gpu, implementation, action, host):
    q=getattr(gpu,'scene_admission',None)
    if action not in ACTIONS or not isinstance(q,dict):return False
    c,_,_=compatibility(gpu,implementation);base=c['baseline']
    expected={'schema':SCHEMA,'purpose':PURPOSE,'actions':list(ACTIONS),'scientificQualification':False,'compatibilitySha256':digest(c),'implementationSha256':implementation,'environmentSha256':gpu.environment,'profile':GPU_PROFILE,'host':host,'basis':{k:base[k] for k in ('attemptId','receiptSha256','resultManifestSha256','reconciliationEventId')},'reconciliationSha256':base['reconciliation']['sha256']}
    gpu.unchanged()
    return q==expected
