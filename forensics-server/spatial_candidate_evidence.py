"""Pure qualification index. Runtime proofs, owner facts and syscalls stay distinct.

No process, filesystem, GPU or policy operations. The caller supplies hash-bound
source records. An index is a compact interpretation, never a replacement for
its raw trace or permission to rewrite an earlier receipt.
"""
import copy
import json
from index_canonical import INDEX_CANONICAL_VERSION

SCHEMA = 'forensic-cuda-qualification-index/v2'
VERSION = 'cuda-qualification-index/v2'
REQUIRED_EVENTS = ('torch-import', 'cuda-device-count', 'gpu-identity',
    'cuda-context', 'cuda-kernel-result', 'uvm-socket-create', 'uvm-bind',
    'uvm-listen', 'analyzer-exit', 'tracer-exit', 'scope-settlement',
    'guardian-final-classification')
GSPLAT_SCHEMA = 'forensic-gsplat-qualification-index/v2'
GSPLAT_VERSION = 'gsplat-qualification-index/v2'
GSPLAT_EVENTS = ('gsplat-import', 'gsplat-extension-load', 'gsplat-oracle', 'gsplat-repeatability')
MAX_INDEX_BYTES = 256 * 1024
SPATIAL_SCHEMA = 'forensic-spatial-workload-index/v1'
SPATIAL_VERSION = 'spatial-workload-index/v1'
SPATIAL_EVENTS = ('torch-import','gpu-identity','gsplat-import','gsplat-extension-load',
    'workload-request','workload-inputs','cuda-context','workload-completion','workload-outputs','workload-observations',
    'uvm-socket-create','uvm-bind','uvm-listen','analyzer-exit','tracer-exit','scope-settlement','guardian-final-classification')
# The DA3-BASE learned-geometry lane loads no gsplat; its two runtime facts replace the gsplat pair, everything else is the same.
LEARNED_EVENTS = tuple({'gsplat-import': 'da3-import', 'gsplat-extension-load': 'da3-weights-load'}.get(e, e) for e in SPATIAL_EVENTS)


def runtime_classification(error):
    """Same runtime law as before; evidence failures are deliberately not input."""
    code = error.get('code') if error else None
    classes = {'gpu-memory-refused': 'resource-refused',
        'gpu-accounting-unavailable': 'monitoring-failed',
        'gpu-settlement-unresolved': 'settlement-unresolved',
        'cancelled': 'cancelled', 'timeout': 'timeout', 'parser-failed': 'process-failed'}
    return classes.get(code, 'unknown-execution-failure' if error else 'process-succeeded')


def evidence_classification(runtime_succeeded, trace=None, *, parser_error=None,
                            archive_error=None, index=None):
    trace = trace or {}
    scanned = trace.get('completeScan') is True
    complete = trace.get('complete') is True and index is not None and index.get('complete') is True
    if not runtime_succeeded:
        category, status, code = 'A', 'runtime-failed', 'RUNTIME_FAILED'
    elif archive_error is not None:
        category, status, code = 'E', 'evidence-archive-failed', 'EVIDENCE_ARCHIVE_FAILED'
    elif parser_error is not None or trace.get('status') == 'TRACE_PARSER_FAILED':
        category, status, code = 'D', 'parser-failed', 'TRACE_PARSER_FAILED'
    elif not scanned:
        category, status, code = 'B', 'runtime-succeeded-trace-incomplete', 'TRACE_SCAN_INCOMPLETE'
    elif not complete:
        category, status, code = 'B', 'runtime-succeeded-trace-incomplete', 'TRACE_REQUIRED_EVENT_MISSING'
    else:
        category, status, code = 'C', 'runtime-and-evidence-succeeded', None
    return {'schema': 'forensic-cuda-evidence-classification/v1', 'category': category,
        'status': status, 'code': code, 'runtimeSucceeded': runtime_succeeded is True,
        'traceScannedCompletely': scanned, 'evidenceComplete': complete,
        'parserError': copy.deepcopy(parser_error), 'archiveError': copy.deepcopy(archive_error)}


def build_qualification_index(probe, probe_source, owner_status, owner_source, trace, *, purpose='cuda-bootstrap/v1', workload=None, workload_source=None):
    """Build a deterministic, bounded event index from independently bound facts.

    Source records are {basename,sha256,byteLength}. Probe/owner events point to
    JSON values; only trace events have trace line/offset/syscall provenance.
    CUDA-context is an explicit inference from a synchronized CUDA tensor result,
    not a claim that a separate context checkpoint or syscall was observed.
    """
    if purpose == 'spatial-d1c-gate/v1':
        return build_d1c_index(probe,probe_source,owner_status,owner_source,trace)
    if purpose == 'spatial-d1b-oracle/v1':
        return build_d1b_index(probe,probe_source,owner_status,owner_source,trace)
    if purpose == 'spatial-d1-oracle/v1':
        return build_d1_index(probe,probe_source,owner_status,owner_source,trace)
    if purpose == 'spatial-workload/v1':
        return build_spatial_index(probe,probe_source,owner_status,owner_source,trace,workload,workload_source)
    if purpose not in ('cuda-bootstrap/v1', 'gsplat-bootstrap/v1'):
        raise ValueError('Unknown qualification index purpose')
    gsplat = purpose == 'gsplat-bootstrap/v1'
    required = REQUIRED_EVENTS + GSPLAT_EVENTS if gsplat else REQUIRED_EVENTS
    probe = probe if isinstance(probe, dict) else {}
    owner_status = owner_status if isinstance(owner_status, dict) else {}
    trace = trace if isinstance(trace, dict) else {}
    runtime = probe.get('runtime') if isinstance(probe.get('runtime'), dict) else {}
    cuda = probe.get('cuda') if isinstance(probe.get('cuda'), dict) else {}
    host_pid = owner_status.get('analyzerHostPid')
    rows = []
    parser_version = trace.get('parserVersion')
    raw = trace.get('raw', {})

    def reference(kind, source, pointers):
        return {'kind': kind, 'artifact': copy.deepcopy(source), 'jsonPointers': pointers,
                'trace': None}

    def emit(name, observed, observation, provenance, *, timestamp=None, host_tid=None, subject='analyzer'):
        rows.append({'event': name, 'status': 'observed' if observed else 'missing',
            'provenance': provenance, 'timestamp': timestamp,
            'process': {'hostPid': host_pid if subject=='analyzer' else subject, 'hostTid': host_tid},
            'observation': copy.deepcopy(observation)})

    emit('torch-import', bool(probe_source) and isinstance(runtime.get('torch'), str),
         {'torch': runtime.get('torch'), 'basis': 'recorded runtime version after import'},
         reference('probe-proof', probe_source, ['/runtime/torch']))
    emit('cuda-device-count', bool(probe_source) and type(cuda.get('deviceCount')) is int,
         {'deviceCount': cuda.get('deviceCount')}, reference('probe-proof', probe_source, ['/cuda/deviceCount']))
    emit('gpu-identity', bool(probe_source) and isinstance(runtime.get('deviceName'), str)
         and isinstance(runtime.get('computeCapability'), list),
         {'deviceName': runtime.get('deviceName'), 'computeCapability': runtime.get('computeCapability')},
         reference('probe-proof', probe_source, ['/runtime/deviceName', '/runtime/computeCapability']))
    if gsplat:
        reference_result = probe.get('reference') if isinstance(probe.get('reference'), dict) else {}
        oracle = probe.get('oracle') if isinstance(probe.get('oracle'), dict) else {}
        kernel = (probe.get('purpose') == purpose and probe.get('success') is True
                  and probe.get('stage') == 'gsplat-reference-complete'
                  and reference_result.get('success') is True and cuda.get('synchronized') is True)
        emit('cuda-context', bool(probe_source) and kernel,
             {'establishedBy': 'successful synchronized gsplat reference computation', 'separateContextCheckpoint': False},
             reference('probe-proof-inference', probe_source, ['/success', '/stage', '/reference/success', '/cuda/synchronized']))
        emit('cuda-kernel-result', bool(probe_source) and kernel,
             {'reference': reference_result, 'renderObservations': oracle.get('renderObservations'),
              'basis': 'successful synchronized gsplat projection and rasterization'},
             reference('probe-proof', probe_source, ['/reference', '/oracle/renderObservations']))
    else:
        kernel = probe.get('success') is True and probe.get('stage') == 'synchronized-kernel-complete' and cuda.get('synchronized') is True
        emit('cuda-context', bool(probe_source) and kernel,
             {'establishedBy': 'successful synchronized CUDA tensor computation', 'separateContextCheckpoint': False},
             reference('probe-proof-inference', probe_source, ['/success', '/stage', '/cuda/synchronized']))
        emit('cuda-kernel-result', bool(probe_source) and kernel,
             {'input': cuda.get('input'), 'output': cuda.get('output'), 'synchronized': cuda.get('synchronized')},
             reference('probe-proof', probe_source, ['/cuda/input', '/cuda/output', '/cuda/synchronized']))

    chains = trace.get('uvmChains') if isinstance(trace.get('uvmChains'), list) else []
    chain = chains[0] if chains else {}
    for name, key in (('uvm-socket-create', 'socket'), ('uvm-bind', 'bind'), ('uvm-listen', 'listen')):
        row = chain.get(key) if isinstance(chain.get(key), dict) else None
        provenance = {'kind': 'raw-trace', 'artifact': None, 'jsonPointers': [],
            'trace': {'sha256': raw.get('sha256'), 'byteLength': raw.get('byteLength'),
                      'lineCount': raw.get('lineCount'), 'parserVersion': parser_version,
                      'record': copy.deepcopy(row)}}
        emit(name, row is not None and trace.get('completeScan') is True and raw.get('sha256') is not None,
             {'fd': chain.get('fd'), 'syscall': key, 'address': chain.get('address') if key == 'bind' else None},
             provenance, timestamp=row.get('startedAt') if row else None,
             host_tid=chain.get('hostTid'))

    wait = owner_status.get('analyzerWait')
    emit('analyzer-exit', bool(owner_source) and isinstance(wait, dict) and type(wait.get('rawWaitStatus')) is int,
         wait, reference('authenticated-owner-status', owner_source, ['/analyzerWait']),
         timestamp=wait.get('at') if isinstance(wait, dict) else None)
    tracer = owner_status.get('tracer')
    emit('tracer-exit', bool(owner_source) and isinstance(tracer, dict) and tracer.get('tracerReaped') is True,
         tracer, reference('authenticated-owner-status', owner_source, ['/tracer']),
         subject=tracer.get('tracerPid') if isinstance(tracer,dict) else None)
    settled = owner_status.get('scopeSettlement')
    emit('scope-settlement', bool(owner_source) and isinstance(settled, dict)
         and all(settled.get(key) is True for key in ('processAbsent', 'cgroupEmpty', 'deviceContextAbsent')),
         settled, reference('authenticated-owner-status', owner_source, ['/scopeSettlement']),
         timestamp=settled.get('checkedAt') if isinstance(settled, dict) else None, subject=None)
    guardian = owner_status.get('guardianFinalClassification')
    emit('guardian-final-classification', bool(owner_source) and isinstance(guardian, dict)
         and isinstance(guardian.get('classification'), str), guardian,
         reference('authenticated-owner-status', owner_source, ['/guardianFinalClassification']), subject=None)
    if gsplat:
        emit('gsplat-import', bool(probe_source) and isinstance(runtime.get('gsplat'), str),
             {'gsplat': runtime.get('gsplat')}, reference('probe-proof', probe_source, ['/runtime/gsplat']))
        emit('gsplat-extension-load', bool(probe_source) and isinstance(runtime.get('prebuiltExtensionSha256'), str),
             {'prebuiltExtensionSha256': runtime.get('prebuiltExtensionSha256')},
             reference('probe-proof', probe_source, ['/runtime/prebuiltExtensionSha256']))
        emit('gsplat-oracle', bool(probe_source) and kernel and isinstance(oracle.get('renderObservations'), list),
             {'reference': reference_result, 'renderObservations': oracle.get('renderObservations')},
             reference('probe-proof', probe_source, ['/reference', '/oracle/renderObservations']))
        repeat = oracle.get('repeatability') if isinstance(oracle.get('repeatability'), dict) else {}
        emit('gsplat-repeatability', bool(probe_source) and kernel and repeat.get('pass') is True,
             repeat, reference('probe-proof', probe_source, ['/oracle/repeatability']))
    namespaces = owner_status.get('namespaces')
    emit('namespace-setup', bool(owner_source) and isinstance(namespaces, dict) and all(k in namespaces for k in ('user', 'mnt', 'net', 'ipc', 'pid')),
         namespaces, reference('authenticated-owner-status', owner_source, ['/namespaces']))
    filters = owner_status.get('finalFilterWitnesses')
    emit('seccomp-witness', bool(owner_source) and isinstance(filters, dict) and filters.get('complete') is True,
         filters, reference('authenticated-owner-status', owner_source, ['/finalFilterWitnesses']))
    result = {'schema': GSPLAT_SCHEMA if gsplat else SCHEMA, 'indexVersion': GSPLAT_VERSION if gsplat else VERSION,
        'canonicalizationVersion': INDEX_CANONICAL_VERSION, 'parserVersion': parser_version,
        'complete': all(next(r for r in rows if r['event'] == name)['status'] == 'observed' for name in required),
        'requiredEvents': list(required), 'events': rows,
        'rawTrace': copy.deepcopy(raw), 'fullTraceScanned': trace.get('completeScan') is True,
        'limitations': ['Compact index is not the raw trace.',
            'Probe milestones and owner lifecycle facts are JSON observations, not inferred syscall records.',
            'CUDA context is established by the successful synchronized device computation; no separate context checkpoint is claimed.',
            ('This index attests only the tiny gsplat execution oracle; it does not authorize training or changing historical receipts.' if gsplat else 'This index does not authorize changing historical receipts or qualifying gsplat or training.')]}
    if len(json.dumps(result, separators=(',', ':'), allow_nan=False).encode()) > MAX_INDEX_BYTES:
        raise ValueError('Qualification event index exceeds its fixed compact bound')
    return result


def build_d1_index(probe, probe_source, owner, owner_source, trace):
    """The unchanged tiny bootstrap and D1 observations have separate joins."""
    probe=probe or {}
    result=build_qualification_index(probe.get('bootstrap'),probe_source,owner,owner_source,trace,
                                     purpose='gsplat-bootstrap/v1')
    for row in result['events']:
        provenance=row['provenance']
        if provenance['kind'] in ('probe-proof','probe-proof-inference'):
            provenance['jsonPointers']=['/bootstrap'+p for p in provenance['jsonPointers']]
    d1=probe.get('d1') or {};host=(owner or {}).get('analyzerHostPid')
    completed=bool(probe_source) and probe.get('success') is True and probe.get('stage')=='d1-observation-complete'
    additions=[('d1-fixture',bool(probe_source) and isinstance(d1.get('descriptor'),dict),d1.get('descriptor'),['/d1/descriptor']),
               ('d1-completion',completed,{'success':probe.get('success'),'qualification':probe.get('qualification')},['/success','/qualification']),
               ('d1-outputs',completed and d1.get('finiteOutputs') is True and len(d1.get('outputs',[]))==2,
                {'outputs':d1.get('outputs'),'finiteOutputs':d1.get('finiteOutputs')},['/d1/outputs','/d1/finiteOutputs'])]
    for name,present,observation,pointers in additions:
        result['events'].append({'event':name,'status':'observed' if present else 'missing',
            'provenance':{'kind':'probe-proof','artifact':copy.deepcopy(probe_source),'jsonPointers':pointers,'trace':None},
            'timestamp':None,'process':{'hostPid':host,'hostTid':None},'observation':copy.deepcopy(observation)})
    result['schema']='forensic-spatial-d1-index/v1';result['indexVersion']='spatial-d1-index/v1'
    result['requiredEvents'] += [row[0] for row in additions]
    result['complete']=result['complete'] and all(row[1] for row in additions)
    result['limitations'][-1]='D1 records numerical observations only; no deterministic result, training admission or scientific qualification is asserted.'
    if len(json.dumps(result,separators=(',',':'),allow_nan=False).encode())>MAX_INDEX_BYTES:
        raise ValueError('D1 event index exceeds fixed compact bound')
    return result

def build_d1b_index(probe, probe_source, owner, owner_source, trace):
    """The unchanged tiny bootstrap and D1b observations have separate joins."""
    probe=probe or {}
    result=build_qualification_index(probe.get('bootstrap'),probe_source,owner,owner_source,trace,
                                     purpose='gsplat-bootstrap/v1')
    for row in result['events']:
        provenance=row['provenance']
        if provenance['kind'] in ('probe-proof','probe-proof-inference'):
            provenance['jsonPointers']=['/bootstrap'+p for p in provenance['jsonPointers']]
    d1b=probe.get('d1b') or {};host=(owner or {}).get('analyzerHostPid')
    completed=bool(probe_source) and probe.get('success') is True and probe.get('stage')=='d1b-observation-complete'
    additions=[('d1b-fixture',bool(probe_source) and isinstance(d1b.get('descriptor'),dict),d1b.get('descriptor'),['/d1b/descriptor']),
               ('d1b-native-extension',bool(probe_source) and isinstance(d1b.get('nativeDiagnostic'),dict),d1b.get('nativeDiagnostic'),['/d1b/nativeDiagnostic']),
               ('d1b-criteria',bool(probe_source) and isinstance(d1b.get('criteriaCanonicalSha256'),str) and isinstance(d1b.get('buildManifestCanonicalSha256'),str),
                {key:d1b.get(key) for key in ('criteriaCanonicalSha256','buildManifestCanonicalSha256')},['/d1b/criteriaCanonicalSha256','/d1b/buildManifestCanonicalSha256']),
               ('d1b-completion',completed,{'success':probe.get('success'),'qualification':probe.get('qualification')},['/success','/qualification']),
               ('d1b-outputs',completed and d1b.get('finiteOutputs') is True and len(d1b.get('outputs',[]))==2,
                {'outputs':d1b.get('outputs'),'finiteOutputs':d1b.get('finiteOutputs')},['/d1b/outputs','/d1b/finiteOutputs'])]
    for name,present,observation,pointers in additions:
        result['events'].append({'event':name,'status':'observed' if present else 'missing',
            'provenance':{'kind':'probe-proof','artifact':copy.deepcopy(probe_source),'jsonPointers':pointers,'trace':None},
            'timestamp':None,'process':{'hostPid':host,'hostTid':None},'observation':copy.deepcopy(observation)})
    result['schema']='forensic-spatial-d1b-index/v1';result['indexVersion']='spatial-d1b-index/v1'
    result['requiredEvents'] += [row[0] for row in additions]
    result['complete']=result['complete'] and all(row[1] for row in additions)
    result['limitations'][-1]='D1b records numerical observations only; no deterministic result, training admission or scientific qualification is asserted.'
    if len(json.dumps(result,separators=(',',':'),allow_nan=False).encode())>MAX_INDEX_BYTES:
        raise ValueError('D1b event index exceeds fixed compact bound')
    return result



def build_spatial_index(proof, proof_source, owner, owner_source, trace, binding, binding_source):
    """Scene operation facts replace the tiny bootstrap oracle, never mimic it."""
    proof=proof or {};owner=owner or {};trace=trace or {};binding=binding or {}
    workload=binding.get('workload') or {};runtime=proof.get('runtime') or {}
    host=owner.get('analyzerHostPid');rows=[];raw=trace.get('raw',{});parser=trace.get('parserVersion')
    def ref(kind,artifact,pointers):
        return {'kind':kind,'artifact':copy.deepcopy(artifact),'jsonPointers':pointers,'trace':None}
    def emit(name,present,observation,provenance,*,timestamp=None,tid=None,subject='analyzer'):
        rows.append({'event':name,'status':'observed' if present else 'missing','provenance':provenance,
                     'timestamp':timestamp,'process':{'hostPid':host if subject=='analyzer' else subject,'hostTid':tid},
                     'observation':copy.deepcopy(observation)})
    emit('torch-import',bool(proof_source) and isinstance(runtime.get('torchVersion'),str),
         {'torch':runtime.get('torchVersion')},ref('workload-proof',proof_source,['/runtime/torchVersion']))
    emit('gpu-identity',bool(proof_source) and isinstance(runtime.get('gpuName'),str) and isinstance(runtime.get('gpuCapability'),list),
         {'deviceName':runtime.get('gpuName'),'computeCapability':runtime.get('gpuCapability')},ref('workload-proof',proof_source,['/runtime/gpuName','/runtime/gpuCapability']))
    learned=workload.get('action')=='learned-geometry'
    if learned:
        # The DA3-BASE lane loads no gsplat: its runtime facts are the pinned provider source and the weights it hashed.
        emit('da3-import',bool(proof_source) and runtime.get('name')=='da3-base' and isinstance(runtime.get('version'),str) and isinstance(runtime.get('sourceCommit'),str),
             {'da3':runtime.get('version'),'sourceCommit':runtime.get('sourceCommit')},ref('workload-proof',proof_source,['/runtime/name','/runtime/version','/runtime/sourceCommit']))
        emit('da3-weights-load',bool(proof_source) and isinstance(runtime.get('weightsSha256'),str),
             {'weightsSha256':runtime.get('weightsSha256')},ref('workload-proof',proof_source,['/runtime/weightsSha256']))
    else:
        emit('gsplat-import',bool(proof_source) and runtime.get('name')=='gsplat' and isinstance(runtime.get('version'),str),
             {'gsplat':runtime.get('version'),'sourceCommit':runtime.get('sourceCommit')},ref('workload-proof',proof_source,['/runtime/name','/runtime/version','/runtime/sourceCommit']))
        emit('gsplat-extension-load',bool(proof_source) and isinstance(runtime.get('implementationSha256'),str),
             {'prebuiltExtensionSha256':runtime.get('implementationSha256')},ref('workload-proof',proof_source,['/runtime/implementationSha256']))
    required=LEARNED_EVENTS if learned else SPATIAL_EVENTS
    emit('workload-request',bool(binding_source) and bool(workload.get('request')),
         {'action':workload.get('action'),'request':workload.get('request'),'specSha256':binding.get('specSha256')},
         ref('workload-binding',binding_source,['/workload/action','/workload/request','/specSha256']))
    emit('workload-inputs',bool(binding_source) and bool(workload.get('inputs')),
         workload.get('inputs'),ref('workload-binding',binding_source,['/workload/inputs']))
    completed=bool(proof_source) and proof.get('pass') is True and proof.get('cuda',{}).get('synchronized') is True
    emit('cuda-context',completed,{'establishedBy':'successful synchronized frozen spatial workload','separateContextCheckpoint':False},
         ref('workload-proof',proof_source,['/pass','/cuda/synchronized']))
    emit('workload-completion',completed,{'action':proof.get('action'),'pass':proof.get('pass'),'scientificQualification':False},
         ref('workload-proof',proof_source,['/action','/pass']))
    emit('workload-outputs',completed and bool(proof.get('outputs')),proof.get('outputs'),ref('workload-proof',proof_source,['/outputs']))
    emit('workload-observations',completed and proof.get('telemetry',{}).get('complete') is True,
         proof.get('telemetry'),ref('workload-proof',proof_source,['/telemetry']))
    chain=next(iter(trace.get('uvmChains',[])),{})
    for name,key in (('uvm-socket-create','socket'),('uvm-bind','bind'),('uvm-listen','listen')):
        row=chain.get(key)
        provenance={'kind':'raw-trace','artifact':None,'jsonPointers':[],
                    'trace':{'sha256':raw.get('sha256'),'byteLength':raw.get('byteLength'),'lineCount':raw.get('lineCount'),
                             'parserVersion':parser,'record':copy.deepcopy(row)}}
        emit(name,row is not None and trace.get('completeScan') is True and raw.get('sha256') is not None,
             {'fd':chain.get('fd'),'syscall':key,'address':chain.get('address') if key=='bind' else None},provenance,
             timestamp=row.get('startedAt') if row else None,tid=chain.get('hostTid'))
    wait=owner.get('analyzerWait');tracer=owner.get('tracer');settled=owner.get('scopeSettlement');guardian=owner.get('guardianFinalClassification')
    emit('analyzer-exit',bool(owner_source) and isinstance(wait,dict) and type(wait.get('rawWaitStatus')) is int,
         wait,ref('authenticated-owner-status',owner_source,['/analyzerWait']),timestamp=wait.get('at') if isinstance(wait,dict) else None)
    emit('tracer-exit',bool(owner_source) and isinstance(tracer,dict) and tracer.get('tracerReaped') is True,
         tracer,ref('authenticated-owner-status',owner_source,['/tracer']),subject=tracer.get('tracerPid') if isinstance(tracer,dict) else None)
    emit('scope-settlement',bool(owner_source) and isinstance(settled,dict) and all(settled.get(k) is True for k in ('processAbsent','cgroupEmpty','deviceContextAbsent')),
         settled,ref('authenticated-owner-status',owner_source,['/scopeSettlement']),timestamp=settled.get('checkedAt') if isinstance(settled,dict) else None,subject=None)
    emit('guardian-final-classification',bool(owner_source) and isinstance(guardian,dict) and isinstance(guardian.get('classification'),str),
         guardian,ref('authenticated-owner-status',owner_source,['/guardianFinalClassification']),subject=None)
    ns=owner.get('namespaces');filters=owner.get('finalFilterWitnesses')
    emit('namespace-setup',bool(owner_source) and isinstance(ns,dict) and all(k in ns for k in ('user','mnt','net','ipc','pid')),
         ns,ref('authenticated-owner-status',owner_source,['/namespaces']))
    emit('seccomp-witness',bool(owner_source) and isinstance(filters,dict) and filters.get('complete') is True,
         filters,ref('authenticated-owner-status',owner_source,['/finalFilterWitnesses']))
    result={'schema':SPATIAL_SCHEMA,'indexVersion':SPATIAL_VERSION,'canonicalizationVersion':INDEX_CANONICAL_VERSION,
            'parserVersion':parser,'complete':all(next(r for r in rows if r['event']==name)['status']=='observed' for name in required),
            'requiredEvents':list(required),'events':rows,'rawTrace':copy.deepcopy(raw),'fullTraceScanned':trace.get('completeScan') is True,
            'limitations':['Compact index is not the raw trace.','Workload and owner facts are hash-bound JSON observations, not inferred syscalls.',
                          'CUDA context is inferred from successful synchronized frozen spatial computation.',
                          'Operation completion does not establish reconstruction quality, repeatability or full F5 scientific qualification.']}
    if len(json.dumps(result,separators=(',',':'),allow_nan=False).encode())>MAX_INDEX_BYTES:raise ValueError('Spatial index exceeds compact bound')
    return result


def build_d1c_index(probe, probe_source, owner, owner_source, trace):
    """The unchanged tiny bootstrap and D1c observations have separate joins."""
    probe=probe or {}
    result=build_qualification_index(probe.get('bootstrap'),probe_source,owner,owner_source,trace,
                                     purpose='gsplat-bootstrap/v1')
    for row in result['events']:
        provenance=row['provenance']
        if provenance['kind'] in ('probe-proof','probe-proof-inference'):
            provenance['jsonPointers']=['/bootstrap'+p for p in provenance['jsonPointers']]
    d1c=probe.get('d1c') or {};host=(owner or {}).get('analyzerHostPid')
    completed=bool(probe_source) and probe.get('success') is True and probe.get('stage')=='d1c-observation-complete'
    additions=[('d1c-fixture',bool(probe_source) and isinstance(d1c.get('descriptor'),dict),d1c.get('descriptor'),['/d1c/descriptor']),
               ('d1c-native-extension',bool(probe_source) and isinstance(d1c.get('nativeDiagnostic'),dict),d1c.get('nativeDiagnostic'),['/d1c/nativeDiagnostic']),
               ('d1c-criteria',bool(probe_source) and isinstance(d1c.get('criteriaCanonicalSha256'),str) and isinstance(d1c.get('buildManifestCanonicalSha256'),str),
                {key:d1c.get(key) for key in ('criteriaCanonicalSha256','buildManifestCanonicalSha256')},['/d1c/criteriaCanonicalSha256','/d1c/buildManifestCanonicalSha256']),
               ('d1c-completion',completed,{'success':probe.get('success'),'qualification':probe.get('qualification')},['/success','/qualification']),
               ('d1c-outputs',completed and d1c.get('finiteOutputs') is True and len(d1c.get('outputs',[]))==3,
                {'outputs':d1c.get('outputs'),'finiteOutputs':d1c.get('finiteOutputs')},['/d1c/outputs','/d1c/finiteOutputs']),
               ('d1c-selection',completed,{'scope':d1c.get('scope'),'selection':d1c.get('selection')},['/d1c/scope','/d1c/selection']),
               ('d1c-gate-outcome',completed and type(d1c.get('gatePassed')) is bool,{'gatePassed':d1c.get('gatePassed')},['/d1c/gatePassed'])]
    for name,present,observation,pointers in additions:
        result['events'].append({'event':name,'status':'observed' if present else 'missing',
            'provenance':{'kind':'probe-proof','artifact':copy.deepcopy(probe_source),'jsonPointers':pointers,'trace':None},
            'timestamp':None,'process':{'hostPid':host,'hostTid':None},'observation':copy.deepcopy(observation)})
    result['schema']='forensic-spatial-d1c-index/v1';result['indexVersion']='spatial-d1c-index/v1'
    result['requiredEvents'] += [row[0] for row in additions]
    result['complete']=result['complete'] and all(row[1] for row in additions)
    result['limitations'][-1]='D1c gate observations do not authorize training until every prospectively frozen case passes; no scientific qualification is asserted.'
    if len(json.dumps(result,separators=(',',':'),allow_nan=False).encode())>MAX_INDEX_BYTES:
        raise ValueError('D1c event index exceeds fixed compact bound')
    return result
