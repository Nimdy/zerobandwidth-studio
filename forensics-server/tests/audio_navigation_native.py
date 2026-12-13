#!/usr/bin/env python3
"""Explicit isolated Service/Runner/CPU-sandbox controls; never production.

Root stages independently declared controls and a verified private capsule and
runs this under the existing device/filesystem fence in a real2GiB/32-task
scope. Direct Service dispatch is the established test transport seam; no UDS,
service-main cgroup identity exception, application DB or environment repair.
Each frozen control executes once. Failure evidence is retained without retry.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import time
import uuid


def private(raw):
    path = Path(raw)
    assert path.is_absolute() and path.resolve(strict=True) == path and path.is_dir()
    assert path.stat().st_uid == os.getuid() and path.stat().st_mode & 0o077 == 0
    return path


def file_hash(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1048576), b''):
            digest.update(chunk)
    return digest.hexdigest()


def save(path, value):
    with path.open('x') as stream:
        json.dump(value, stream, indent=2, sort_keys=True)
        stream.write('\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('task-root', 'root', 'capsule', 'controls', 'output'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--expected-capsule-sha256', required=True)
    parser.add_argument('--expected-controls-sha256', required=True)
    args = parser.parse_args()
    q, root = private(args.task_root), private(args.root)
    assert root.is_relative_to(q) and not (root / 'service-state').exists()
    assert os.environ.get('ZB_CPU_DEVICE_FENCE') == 'landlock-device-tools/v2' and os.environ.get('ZB_CPU_TEST_MODE') == '1'
    assert not os.environ.get('FORENSICS_SPATIAL_CAPSULE') and not os.environ.get('FORENSICS_RESEARCH_SCENES') and not os.environ.get('CUDA_VISIBLE_DEVICES')
    for path, expected in ((args.capsule, args.expected_capsule_sha256), (args.controls, args.expected_controls_sha256)):
        assert path.resolve(strict=True) == path and path.is_relative_to(q) and file_hash(path) == expected
    inputs = json.loads(args.controls.read_text())
    assert inputs['schema'] == 'forensics-audio-navigation-native-controls/v1' and 1 <= len(inputs['controls']) <= 8
    out = args.output.absolute()
    assert out.is_relative_to(q) and not out.exists() and out.parent.resolve(strict=True) == out.parent
    out.mkdir(mode=0o700)
    source_root = Path(__file__).resolve().parents[1]
    assert source_root.is_relative_to(q)
    sys.path.insert(0, str(source_root))
    from protocol import canonical, digest, resources
    from server import Service
    import audio_navigation as v
    service = Service(str(root), str(args.capsule))
    assert service.inventory.reason is None, service.inventory.reason
    registry = service.dispatch({'version': 1, 'action': 'registry'})
    offered = next(a for a in registry['analyzers'] if a['id'] == 'audio-navigation')
    assert offered['available'] and offered['resources'] == resources('audio-navigation') and not offered['resources']['gpu']
    result = {'schema': 'forensics-audio-navigation-native-execution/v1', 'status': 'FAILED',
        'controlsSha256': args.expected_controls_sha256, 'capsuleSha256': args.expected_capsule_sha256,
        'implementationSha256': service.inventory.implementation, 'environmentSha256': service.inventory.environment,
        'methodSourceSha256': service.inventory.tools['audio_navigation']['script']['sha256'],
        'isolationProof': service.inventory.isolation_proof, 'controls': [],
        'nativeTransport': 'direct-private-Service.dispatch;actual-Runner-and-sandbox',
        'productionConnections': 0, 'GPUJobs': 0, 'productionServiceOperations': 0, 'applicationDatabaseOpened': False}
    started = time.monotonic()
    try:
        for ordinal, control in enumerate(inputs['controls']):
            source = Path(control['path'])
            assert source.resolve(strict=True) == source and source.is_relative_to(q) and source.is_file()
            assert 0 < source.stat().st_size == control['byteLength'] <= v.LIMITS['maxInputBytes'] and file_hash(source) == control['sha256']
            assert control['expectedStatus'] in ('succeeded', 'failed', 'cancelled')
            target = root / 'originals' / control['sha256'][:2] / control['sha256']
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            if target.exists():
                assert file_hash(target) == control['sha256']
            else:
                with source.open('rb') as original, target.open('xb') as copied:
                    shutil.copyfileobj(original, copied, 1048576)
                target.chmod(0o400)
            attempt, token = str(uuid.uuid4()), uuid.uuid4().hex
            revision = {k: offered[k] for k in ('id', 'version', 'implementationSha256', 'environmentSha256')}
            request = {'version': 1, 'action': 'execute', 'attemptId': attempt, 'leaseToken': token,
                'specSha256': digest({'scope': 'isolated-navigation-native-control/v1', 'control': control, 'attemptId': attempt}),
                'analyzer': revision, 'parameters': {'version': v.METHOD, 'streamIndex': control.get('streamIndex', 0), 'startSample': control.get('startSample', 0), 'sampleCount': control.get('sampleCount', 262144)},
                'resources': resources('audio-navigation'), 'inputs': [{'evidenceId': str(uuid.uuid4()), 'sha256': control['sha256'],
                    'byteLength': control['byteLength'], 'role': 'source', 'ordinal': 0}]}
            initial = service.dispatch(request)
            cancellation = None
            deadline = time.monotonic() + 130
            while True:
                state = service.dispatch({'version': 1, 'action': 'status', 'attemptId': attempt, 'leaseToken': token})
                if control['expectedStatus'] == 'cancelled' and cancellation is None:
                    launched = service.records[attempt].get('process')
                    if launched is not None:
                        cancellation = {'requestedAfterActualNativeLaunch': True, 'process': launched}
                        service.dispatch({'version': 1, 'action': 'cancel', 'attemptId': attempt, 'leaseToken': token})
                if state['status'] in ('succeeded', 'failed', 'cancelled'):
                    break
                assert time.monotonic() < deadline, 'Unsettled actual native execution; no retry'
                time.sleep(.01)
            assert service.execution_settled(service.records[attempt]), 'Actual parser process did not settle'
            actual = {'controlId': control['id'], 'attemptId': attempt, 'expectedStatus': control['expectedStatus'],
                'status': state['status'], 'cancellation': cancellation, 'manifest': state.get('manifest')}
            result['controls'].append(actual)
            save(out / (str(ordinal + 1).zfill(2) + '-terminal.json'), actual)
            assert state['status'] == control['expectedStatus'], actual
            manifest = state.get('manifest')
            assert manifest and manifest['execution']['resources'] == resources('audio-navigation')
            assert manifest['execution']['isolation'] == 'landlock-seccomp-cgroup/v1' and manifest['execution']['network'] == 'denied'
            if 'expectedErrorCode' in control:
                assert manifest['execution']['error'] and manifest['execution']['error']['code'] == control['expectedErrorCode'], manifest['execution']['error']
            if state['status'] == 'cancelled':
                assert cancellation is not None
            if state['status'] == 'succeeded':
                directory = root / 'scratch' / attempt / 'outputs'
                report = json.loads((directory / v.NAMES['report']).read_text())
                index = json.loads((directory / v.NAMES['frameIndex']).read_text())
                envelope = json.loads((directory / v.NAMES['envelope']).read_text())
                assert report['input']['sha256'] == control['sha256'] and report['inferences'] == v.INFERENCES
                assert report['coverage']['sourceEndOfStream'] == 'OBSERVED_TOOL_COMPLETION'
                assert report['coverage']['selectionComplete'] is True
                for key, actual in (('expectedSampleFrames', index['sampleFrames']), ('expectedChannels', report['native']['channelCount']),
                        ('expectedInputBits', report['native']['sourceBitsPerSample'])):
                    if key in control:
                        assert actual == control[key], (key, actual, control[key])
                assert report['coverage']['actualStartSample'] == control.get('startSample', 0)
                assert report['coverage']['actualSampleCount'] == control.get('sampleCount', 262144)
                for key, actual in (('expectedNativePayloadSha256', report['artifacts']['wave']['dataSha256']),
                        ('expectedSelectedPayloadSha256', report['artifacts']['selectedWave']['dataSha256'])):
                    if key in control:
                        assert actual == control[key], (key, actual, control[key])
                assert envelope['sampleFrames'] == index['sampleFrames'] and envelope['binCount'] == min(2048, index['sampleFrames'])
                assert [c['tool'] for c in manifest['execution']['commands']] == ['ffprobe', 'ffmpeg', 'ffmpeg', 'audio_navigation']
                assert (directory / 'command-01.stderr').read_bytes() == (directory / 'command-02.stdout').read_bytes() == (directory / 'command-03.stdout').read_bytes() == (directory / 'command-03.stderr').read_bytes() == (directory / 'command-04.stderr').read_bytes() == b''
                roles = {v.NAMES['wave']: 'native-decoded', v.NAMES['selectedWave']: 'display-proxy', v.NAMES['spectrogram']: 'display-proxy',
                    v.NAMES['report']: 'analysis-report', v.NAMES['frameIndex']: 'analysis-report', v.NAMES['envelope']: 'analysis-report'}
                assert all(row['role'] == roles.get(row['basename'], 'other') for row in manifest['outputs'])
                for output in manifest['outputs']:
                    file = directory / output['basename']
                    assert file_hash(file) == output['sha256'] and file.stat().st_size == output['byteLength']
        assert service.active is None and all(service.execution_settled(s) for s in service.records.values())
        service.inventory.unchanged()
        result.update(status='PASSED', allExecutionsSettled=True)
    except BaseException as error:
        result['error'] = repr(error)
        raise
    finally:
        result['seconds'] = time.monotonic() - started
        save(out / 'RESULT.json', result)
        print(json.dumps({'status': result['status'], 'proof': str(out / 'RESULT.json'), 'sha256': file_hash(out / 'RESULT.json')}), flush=True)


if __name__ == '__main__':
    main()
