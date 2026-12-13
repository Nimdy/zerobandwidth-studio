"""Exact scene grants and retained workload evidence; no execution authority."""
import hashlib
import json
import math
import os
import pathlib
import re
import stat

from protocol import Refusal, canonical

PURPOSE = 'spatial-workload/v1'
SCHEMA = 'forensic-spatial-workload/v1'
ACTIONS = ('gaussian-train', 'spatial-render')
PROOF_SCHEMA = 'forensic-spatial-workload-proof/v1'


def expected_limits(spec):
    return {'0':[spec['cpuSeconds']]*2,'1':[spec['fileBytes']]*2,'4':[0,0],
            '7':[128,128],'9':[spec['gpuProfile']['addressSpaceBytes']]*2}


def verify_limits(spec, pid, reported, *, read_text=None):
    expected = expected_limits(spec)
    require(reported == expected, 'Participant inherited limits differ from original Runner spec')
    path = '/proc/'+str(pid)+'/limits'
    raw = pathlib.Path(path).read_text() if read_text is None else read_text(path)
    names = {'0':'Max cpu time','1':'Max file size','4':'Max core file size','7':'Max open files','9':'Max address space'}
    values = {}
    for key, name in names.items():
        matches = re.findall(r'^'+re.escape(name)+r'\s+(\d+)\s+(\d+)\s+\S+\s*$', raw, re.M)
        require(len(matches)==1, 'Kernel process limits unavailable or ambiguous')
        values[key]=list(map(int,matches[0]))
    require(values==expected, 'External kernel process limits differ from admitted values')
    return {'hostPid':pid,'source':path,'sha256':hashlib.sha256(raw.encode()).hexdigest(),'values':values}


def require(value, message):
    if not value:
        raise Refusal('spatial-workload-refused', message)


def file_record(path, maximum, *, empty=False):
    path = pathlib.Path(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= maximum,
                'Workload file is not a bounded single-link regular leaf')
        require(not empty or before.st_size == 0, 'Scientific output was not precreated empty')
        sha = hashlib.sha256(); size = 0
        while True:
            raw = os.read(fd, 65536)
            if not raw:
                break
            size += len(raw)
            require(size <= before.st_size, 'Workload file grew while hashing')
            sha.update(raw)
        stable = lambda s: tuple(getattr(s, k) for k in ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns'))
        require(size == before.st_size and stable(before) == stable(os.fstat(fd))
                and stable(before) == stable(os.stat(path, follow_symlinks=False)), 'Workload file changed during hashing')
        return {'path': str(path), 'sha256': sha.hexdigest(), 'byteLength': size}
    finally:
        os.close(fd)


def read_bound_json(record, maximum=4*1024*1024):
    fd=os.open(record['path'],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        st=os.fstat(fd)
        require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_size==record['byteLength']<=maximum,'Bound JSON identity changed')
        chunks=[];size=0
        while True:
            raw=os.read(fd,65536)
            if not raw:break
            chunks.append(raw);size+=len(raw);require(size<=maximum,'Bound JSON grew')
        raw=b''.join(chunks)
        require(size==st.st_size and hashlib.sha256(raw).hexdigest()==record['sha256'],'Bound JSON bytes changed')
        return json.loads(raw,parse_constant=lambda _:require(False,'Non-finite bound JSON'))
    finally:os.close(fd)


def scientific_outputs(action, parameters):
    if action == 'gaussian-train':
        from spatial_adapter import checkpoints
        names = ['initial.npz', 'training-history.json', 'state.json']
        for step in checkpoints(parameters['policy']):
            names.extend([f'state-{step:06d}.json', f'gaussians-{step:06d}.npz', f'preview-{step:06d}.json',
                          f'optimizer-{step:06d}.npz', f'rng-{step:06d}.npz', f'checkpoint-{step:06d}.json'])
        return names
    names = ['render.json']
    for i in range(len(parameters['views'])):
        names.extend([f'view-{i:03d}.png', f'view-{i:03d}-layers.npz'])
    return names


def build_workload(runner, spec, tool, argv, input_path, additional_inputs, write, telemetry):
    action = runner.request['analyzer']['id']
    require(action in ACTIONS, 'Only registered train/render operations select the scene body')
    require(argv[:4] == [tool['executable']['path'], '-I', '-B', tool['script']['path']]
            and argv[4:6] == [str(input_path), str(runner.directory)] and len(argv[6:]) % 2 == 0,
            'Scene argv differs from the frozen adapter invocation')
    script = file_record(tool['script']['path'], 1024 * 1024)
    require(script == tool['script'], 'Frozen scientific child source changed')
    request = file_record(input_path, 4 * 1024 * 1024)
    child_request = read_bound_json(request)
    require(set(child_request) == {'action', 'parameters', 'gpuBudgetBytes'}
            and child_request['action'] == action and canonical(child_request['parameters']) == canonical(runner.request['parameters'])
            and child_request['gpuBudgetBytes'] == runner.request['resources']['gpuProfile']['deviceMemoryBudgetBytes'],
            'Scientific request changed the admitted parameters or resource budget')
    pairs = list(zip(argv[6::2], argv[7::2]))
    expected = {row['sha256']: row['byteLength'] for row in runner.request['inputs']}
    require(len(pairs) == len(expected) and [sha for sha, _ in pairs] == sorted(expected)
            and set(map(str, additional_inputs)) == {path for _, path in pairs}, 'Computational input closure differs')
    inputs = []
    for sha, path in pairs:
        row = file_record(path, 1024 * 1024 * 1024)
        require(row['sha256'] == sha and row['byteLength'] == expected[sha], 'Scientific input identity changed')
        inputs.append(row)
    by_sha={row['sha256']:row for row in inputs};parameters=child_request['parameters']
    anchor=parameters['trainingSha256'] if action=='gaussian-train' else parameters['stateSha256']
    require(anchor in by_sha,'Primary scientific input is missing')
    manifest=read_bound_json(by_sha[anchor])
    required={anchor,*(f['displaySha256'] for f in manifest['frames'])} if action=='gaussian-train' else {anchor,manifest['tensors']['sha256']}
    require(set(by_sha)==required,'Train-only or state-only computational input boundary changed')
    outputs = [{'path': str(p), 'basename': pathlib.Path(p).name} for p in write]
    require([r['basename'] for r in outputs] == scientific_outputs(action, child_request['parameters'])
            and spec['writeFiles'] == [r['path'] for r in outputs], 'Scientific output closure changed')
    for row in outputs:
        require(pathlib.Path(row['path']).parent == runner.directory, 'Scientific output escaped attempt directory')
        file_record(row['path'], 0, empty=True)
    require(str(telemetry) not in spec['writeFiles'] and pathlib.Path(telemetry).parent == runner.directory,
            'Telemetry overlaps scientific output or another directory')
    file_record(telemetry, 0, empty=True)
    require(str(telemetry) not in spec['readFiles'], 'Telemetry must remain write-only in the child')
    require(not ({row['path'] for row in outputs} & set(spec['readFiles'])), 'Generated output already appeared in source read grants')
    # Existing scientific I/O self-hashes its own files. Only these same exact
    # precreated leaves gain READ_FILE; no parent or additional input is granted.
    spec['readFiles'] = sorted(set(spec['readFiles']) | {row['path'] for row in outputs})
    spec['writeFiles'] = [*spec['writeFiles'], str(telemetry)]
    return {'schema': SCHEMA, 'action': action, 'script': script, 'request': request,
            'inputs': inputs, 'outputs': outputs,
            'telemetry': {'path': str(telemetry), 'basename': pathlib.Path(telemetry).name}}


def generated_grants(workload, spec):
    outputs = [row['path'] for row in workload['outputs']]
    telemetry = workload['telemetry']['path']
    require(spec['writeFiles'] == [*outputs, telemetry] and set(outputs) <= set(spec['readFiles'])
            and telemetry not in spec['readFiles'], 'Generated file grants differ from exact workload leaves')
    return {'schema': 'forensic-spatial-generated-grants/v1', 'readFileAdditions': sorted(outputs),
            'writeFiles': [*outputs, telemetry], 'telemetryReadGranted': False}


def validate_result(proof, workload, directory, cap):
    require(isinstance(proof, dict) and proof.get('schema') == PROOF_SCHEMA
            and proof.get('stage') == 'analyzer-spatial-result' and proof.get('purpose') == PURPOSE
            and proof.get('actualPurpose') == PURPOSE
            and proof.get('action') == workload['action'] and proof.get('requestSha256') == workload['request']['sha256']
            and proof.get('broaderQualification') is False, 'Scene result is not bound to this workload')
    # Failed attempts preserve partial evidence. Successful adoption requires
    # every declared scientific output, independently hashed by the controller.
    if proof.get('pass') is not True:
        return None
    expected = []
    for row in workload['outputs']:
        actual = file_record(row['path'], cap)
        require(actual['byteLength'] > 0, 'Successful scene omitted a scientific artifact')
        expected.append({'basename': row['basename'], 'sha256': actual['sha256'], 'byteLength': actual['byteLength']})
    require(proof.get('outputs') == expected, 'Child scientific output identities differ from retained bytes')
    telemetry = file_record(workload['telemetry']['path'], cap)
    require(telemetry['byteLength'] > 0 and proof.get('telemetry', {}).get('complete') is True
            and proof['telemetry'].get('basename') == workload['telemetry']['basename'], 'Successful scene telemetry is incomplete')
    validate_observations(proof,workload,telemetry,cap)
    return {'basename': workload['telemetry']['basename'], 'sha256': telemetry['sha256'], 'byteLength': telemetry['byteLength']}


def validate_observations(proof, workload, telemetry, cap):
    rows=[];fd=os.open(telemetry['path'],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        with os.fdopen(fd,'rb') as source:
            fd=None
            for raw in source:
                require(len(raw)<=16384 and len(rows)<5010 and raw.endswith(b'\n'),'Observation record bound or framing changed')
                row=json.loads(raw,parse_constant=lambda _:require(False,'Non-finite observation'))
                require(row.get('schema')=='forensic-spatial-observation/v1' and row.get('action')==workload['action']
                        and row.get('requestSha256')==workload['request']['sha256'] and type(row.get('elapsedSeconds')) in (int,float)
                        and math.isfinite(row['elapsedSeconds']) and row['elapsedSeconds']>=0,'Observation authority changed')
                require(not rows or row['elapsedSeconds']>=rows[-1]['elapsedSeconds'],'Observation time moved backward')
                rows.append(row)
    finally:
        if fd is not None:os.close(fd)
    require(file_record(telemetry['path'],cap)==telemetry,'Observation bytes changed during validation')
    require(rows and rows[0]['kind']=='started' and rows[-1]['kind']=='completed'
            and rows[-1].get('finiteOutputs') is True and rows[-1].get('outputs')==proof['outputs']
            and all(r.get('kind') in (('progress',) if workload['action'] in ('gaussian-reconstruction','learned-geometry') else ('iteration','checkpoint')) for r in rows[1:-1]),'Successful observation terminal or sequence differs')
    iterations=[r for r in rows if r['kind']=='iteration'];checkpoints=[r for r in rows if r['kind']=='checkpoint']
    require(proof['telemetry']=={'basename':workload['telemetry']['basename'],'records':len(rows),'iterations':len(iterations),'checkpoints':len(checkpoints),'complete':True},'Observation counters differ from retained records')
    if workload['action']=='gaussian-train':
        output=next(r for r in workload['outputs'] if r['basename']=='training-history.json')
        history=read_bound_json(file_record(output['path'],cap),cap)
        require([r.get('iteration') for r in iterations]==history['iterations'] and [r.get('checkpoint') for r in checkpoints]==history['checkpoints'],
                'Durable observations differ from scientific history')
        for row in iterations:
            require(all(type(row.get(k)) is int and row[k]>=0 for k in ('torchAllocatedBytes','torchReservedBytes','torchPeakAllocatedBytes','torchPeakReservedBytes')),
                    'Torch allocator observation missing or malformed')
    else:require(not iterations and not checkpoints,'Render invented optimization history')
