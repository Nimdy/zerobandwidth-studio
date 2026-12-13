"""Source-bound D1c admission, separate from every historical qualification."""
import copy
import json

from protocol import Refusal, digest
from spatial_d1c_probe import (PURPOSE, SCENE_PURPOSE, descriptor, read_scope, read_catalog,
                              read_record, validate, require, canonical_sha)

SCHEMA = 'forensic-spatial-d1c-admission/v1'


def public_status(gpu):
    d = descriptor(gpu.tool)
    return {'descriptor':copy.deepcopy(d),'scope':read_scope(d),'catalog':read_catalog(d),
            'admission':copy.deepcopy(getattr(gpu,'d1c_admission',None))}


def admit(gpu, implementation, records, old, request, settled, host):
    d = descriptor(gpu.tool, verify=True)
    require(d['phase'] == 'gate' and old.get('status') == 'succeeded', 'D1c requires a completed gate')
    require(request['resultManifestSha256'] == digest(old.get('manifest')) and settled(old), 'D1c terminal gate is unsettled or changed')
    scope = read_scope(d); catalog = read_catalog(d); gates = []
    for entry in catalog['cases']:
        matches = [r for r in records.values() if r.get('request',{}).get('analyzer',{}).get('environmentSha256') == gpu.environment
                   and r.get('request',{}).get('analyzer',{}).get('id') == 'spatial-runtime-probe'
                   and r.get('request',{}).get('inputs',[{}])[0].get('sha256') == entry['sourceSha256']]
        require(len(matches) == 1, 'Each D1c case must have exactly one attempt')
        row = matches[0]; proof = row.get('gpuProbe',{})
        require(row['status'] == 'succeeded' and row.get('manifest',{}).get('completion') == 'complete'
                and settled(row) and row.get('gpuHost') == host, 'D1c gate execution is incomplete or host changed')
        validate(proof, gpu.tool)
        require(proof['d1c']['gatePassed'] is True and proof['d1c']['selection'] == entry,
                'A D1c generalization case failed its prospective gate')
        require(row['manifest']['analyzer']['implementationSha256'] == implementation,
                'D1c gate source implementation changed')
        outputs = row['manifest']['outputs']
        scientific = proof['d1c']['outputs'][0]
        require(any(all(o[k] == scientific[k] for k in ('basename','sha256','byteLength')) for o in outputs),
                'D1c gate report was not retained in its manifest')
        gates.append({'sourceSha256':entry['sourceSha256'],'attemptId':row['attemptId'],
                      'resultManifestSha256':digest(row['manifest']),'gateReportSha256':scientific['sha256'],
                      'requestCanonicalSha256':canonical_sha(entry['request'])})
    require(old['attemptId'] in {r['attemptId'] for r in gates}, 'Acknowledged attempt is not in the D1c gate')
    environments = {}
    omitted = {r['path'] for r in d['inputs'] if r['sha256'] != scope['initialSha256']} | {r['path'] for r in d['trainingCapsules']}
    expected_reads = sorted((r for r in gpu.tool['readFiles'] if r['path'] not in omitted), key=lambda r:r['path'])
    common = {k:v for k,v in gpu.tool.items() if k not in ('probePurpose','d1c','readFiles')}
    for rec in d['trainingCapsules']:
        capsule = json.loads(read_record(rec,16*1024**2)); child = descriptor(capsule,verify=True)
        mode = child['phase']
        require(mode in ('atomic','deterministic') and mode not in environments, 'D1c prospective mode duplicated')
        for key in ('oracle','bootstrap','criteria','buildManifest','diagnosticExtension','catalog','scope'):
            require(child[key] == d[key], 'D1c training changed a prospective scientific or scope source')
        require(capsule['prebuiltExtension'] == gpu.tool['prebuiltExtension']
                and capsule['candidateRuntime'] == gpu.tool['candidateRuntime'], 'D1c training changed production native or runtime source')
        require({k:v for k,v in capsule.items() if k not in ('probePurpose','d1c','readFiles')} == common,
                'D1c training changed existing runtime or directory grants')
        require(sorted(capsule['readFiles'],key=lambda r:r['path']) == expected_reads,
                'D1c training retained a gate-only fixture or changed its closed source grants')
        environments[mode] = {'environmentSha256':digest(capsule),'descriptor':child}
    require(set(environments) == {'atomic','deterministic'}, 'D1c requires both prospectively bound training modes')
    return {'schema':SCHEMA,'gateAttemptId':old['attemptId'],'receiptSha256':request['receiptSha256'],
            'resultManifestSha256':request['resultManifestSha256'],'scope':scope,'scopeSha256':d['scope']['sha256'],
            'catalogSha256':d['catalog']['sha256'],'criteriaSha256':d['criteria']['sha256'],
            'buildManifestSha256':d['buildManifest']['sha256'],'implementationSha256':implementation,
            'host':copy.deepcopy(host),'trainingEnvironments':environments,'gates':gates}


def admitted(gpu, implementation, action, host):
    if action not in ('gaussian-train','spatial-render') or (gpu.tool or {}).get('probePurpose') != SCENE_PURPOSE:
        return False
    try:
        d = descriptor(gpu.tool); a = gpu.d1c_admission; mode = d['phase']
        require(a['schema'] == SCHEMA and a['implementationSha256'] == implementation and a['host'] == host,
                'D1c admission runtime changed')
        require(a['scope'] == read_scope(d) and a['scopeSha256'] == d['scope']['sha256']
                and a['catalogSha256'] == d['catalog']['sha256'] and a['criteriaSha256'] == d['criteria']['sha256']
                and a['buildManifestSha256'] == d['buildManifest']['sha256'], 'D1c admission scientific scope changed')
        require(a['trainingEnvironments'][mode] == {'environmentSha256':gpu.environment,'descriptor':d},
                'D1c mode is not the prospectively frozen environment')
        require(len(a['gates']) == 23 and {r['sourceSha256'] for r in a['gates']} == {r['sourceSha256'] for r in read_catalog(d)['cases']},
                'D1c gate closure changed')
        return True
    except (ValueError,KeyError,TypeError,AttributeError,OSError): return False


def assert_request(gpu, implementation, request, records, host):
    """Runs inside the existing service dispatch lock before recording a launch."""
    action = request['analyzer']['id']; d = descriptor(gpu.tool); scope = read_scope(d)
    if action == 'spatial-runtime-probe':
        from spatial_d1c_probe import selection
        require(d['phase'] == 'gate' and len(request['inputs']) == 1, 'D1c probe scope differs')
        selection(gpu.tool, request['inputs'][0]['sha256'])
        previous = [r for r in records.values() if r.get('request',{}).get('analyzer',{}).get('environmentSha256') == gpu.environment]
        require(all(r.get('status') == 'succeeded' and r.get('gpuProbe',{}).get('d1c',{}).get('gatePassed') is True for r in previous),
                'D1c gate has an incomplete or stopped attempt')
        require(not any(r['request']['inputs'][0]['sha256'] == request['inputs'][0]['sha256'] for r in previous),
                'D1c gate case has already been attempted')
        return
    require(admitted(gpu,implementation,action,host), 'D1c scene lacks its exact gate admission')
    environments = {v['environmentSha256'] for v in gpu.d1c_admission['trainingEnvironments'].values()}
    previous = [r for r in records.values() if r.get('request',{}).get('analyzer',{}).get('environmentSha256') in environments
                and r.get('request',{}).get('analyzer',{}).get('id') in ('gaussian-train','spatial-render')]
    require(all(r['status'] == 'succeeded' for r in previous), 'A D1c scene attempt is incomplete or stopped')
    same = [r for r in previous if r['request']['analyzer']['environmentSha256'] == gpu.environment
            and r['request']['analyzer']['id'] == action]
    require(len(same) < 3, 'D1c mode exceeds its three-attempt boundary')
    trains = sorted((r for r in previous if r['request']['analyzer']['environmentSha256'] == gpu.environment
                     and r['request']['analyzer']['id'] == 'gaussian-train'),
                    key=lambda r:(r.get('launchedAt',0),r.get('attemptId','')))
    renders = [r for r in previous if r['request']['analyzer']['environmentSha256'] == gpu.environment
               and r['request']['analyzer']['id'] == 'spatial-render']
    if action == 'gaussian-train':
        require(len(trains) == len(renders), 'Previous D1c training awaits its single render')
        require(request['inputs'] == scope['training']['inputs'] and request['parameters'] == scope['training']['parameters'],
                'D1c training changed original inputs or policy')
    else:
        p = request['parameters']
        require(p['policy'] in scope['renderPolicies'] and p['datasetSha256'] == scope['training']['parameters']['datasetSha256'],
                'D1c render changed frozen policy or dataset')
        # Equal final bytes are the expected deterministic result. The service
        # binds the next train/render ordinal; Cockpit additionally validates
        # the exact source receipt and adopted artifact IDs before this request.
        require(len(trains) == len(renders)+1, 'D1c render requires exactly one pending successful training')
        parent = trains[-1]
        require(any(o['basename'] == 'state.json' and o['sha256'] == p['stateSha256'] for o in parent['manifest']['outputs']),
                'D1c render differs from the pending successful training')
        require(all(any(o['sha256'] == i['sha256'] and o['byteLength'] == i['byteLength'] for o in parent['manifest']['outputs'])
                    for i in request['inputs']), 'D1c renderer received bytes outside its training receipt')
        ids = {i.get('artifactId') for i in request['inputs']}
        require(None not in ids and len(ids) == len(request['inputs']), 'D1c renderer requires distinct adopted artifact identities')
        require(not any(ids & {i.get('artifactId') for i in r['request']['inputs']} for r in renders),
                'D1c source artifact was already rendered')
