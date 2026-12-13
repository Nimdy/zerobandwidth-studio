"""Bounded test transport for the actual source-bound CPU Service and Runner.

Only private UDS transport is replaced by stdio. Protocol validation, Inventory,
decoder, measurement child, sandboxing and result writing execute unchanged.
"""
import argparse
import json
import os
from pathlib import Path
import stat
import sys


def private_directory(raw):
    path = Path(raw)
    if not path.is_absolute() or path.resolve(strict=True) != path:
        raise RuntimeError('An absolute real private directory is required')
    observed = path.stat()
    if not stat.S_ISDIR(observed.st_mode) or observed.st_uid != os.getuid() or observed.st_mode & 0o077:
        raise RuntimeError('Native test state must be owner-only')
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--task-root', required=True)
    parser.add_argument('--root', required=True)
    parser.add_argument('--capsule', required=True)
    parser.add_argument('--server-source', required=True)
    args = parser.parse_args()
    if os.environ.get('ZB_CPU_DEVICE_FENCE') != 'landlock-device-tools/v2' or os.environ.get('ZB_CPU_TEST_MODE') != '1':
        raise RuntimeError('Inherited native CPU device/tool isolation is required')
    if os.environ.get('FORENSICS_SPATIAL_CAPSULE') or os.environ.get('FORENSICS_RESEARCH_SCENES') or os.environ.get('CUDA_VISIBLE_DEVICES'):
        raise RuntimeError('Video inspection tests have no GPU capsule or research admission')
    task, root = private_directory(args.task_root), private_directory(args.root)
    capsule = Path(args.capsule).resolve(strict=True)
    source = Path(args.server_source)
    if source.resolve(strict=True) != source or not source.is_relative_to(task) or source.name != 'forensics-server':
        raise RuntimeError('Reviewed native source must remain inside the private task')
    if source.stat().st_uid != os.getuid() or source.stat().st_mode & 0o022:
        raise RuntimeError('Native source ownership or permissions differ')
    if not root.is_relative_to(task) or not capsule.is_relative_to(task):
        raise RuntimeError('Test data and capsule must remain inside the private task')
    sys.path.insert(0, str(source))
    from protocol import MAX_REQUEST, MAX_RESPONSE, Refusal, canonical
    from server import Service

    def emit(value):
        encoded = canonical(value).encode() + b'\n'
        if len(encoded) > MAX_RESPONSE:
            raise RuntimeError('Response exceeds the existing protocol bound')
        sys.stdout.buffer.write(encoded)
        sys.stdout.buffer.flush()

    os.umask(0o077)
    service = Service(str(root), str(capsule))
    if service.inventory.reason is not None:
        raise RuntimeError('Actual Inventory refused: ' + service.inventory.reason)
    registry = service.dispatch({'version': 1, 'action': 'registry'})
    offered = next(row for row in registry['analyzers'] if row['id'] == 'video-inspection')
    if offered['available'] is not True:
        raise RuntimeError('The source-bound video inspection instrument is unavailable')
    emit({'kind': 'ready', 'testTransport': 'bounded-stdio/v1', 'registry': registry,
          'implementationSha256': service.inventory.implementation,
          'environmentSha256': service.inventory.environment,
          'methodSourceSha256': service.inventory.tools['video_inspection']['script']['sha256'],
          'decoderBuildSha256': service.inventory.tools['ffmpeg']['executable']['sha256'],
          'probeBuildSha256': service.inventory.tools['ffprobe']['executable']['sha256'],
          'serverSourceRoot': str(source), 'isolationProof': service.inventory.isolation_proof,
          'GPUCapsuleEnabled': False, 'applicationDatabaseOpened': False,
          'GPUJobs': 0, 'productionConnections': 0})
    count = 0
    while True:
        raw = sys.stdin.buffer.readline(MAX_REQUEST + 1)
        if not raw:
            break
        count += 1
        if count > 512 or len(raw) > MAX_REQUEST or not raw.endswith(b'\n'):
            raise RuntimeError('Request count or framing bound exceeded')
        value = json.loads(raw)
        if not isinstance(value, dict) or set(value) != {'id', 'request'} or type(value['id']) is not int or not 1 <= value['id'] <= 512:
            raise RuntimeError('Native transport envelope differs')
        request = value['request']
        if not isinstance(request, dict) or request.get('action') not in ('registry', 'execute', 'status', 'cancel'):
            raise RuntimeError('This transport cannot admit research or qualification')
        if request.get('action') == 'execute' and (request.get('analyzer', {}).get('id') != 'video-inspection' or request.get('resources', {}).get('gpu') is not False):
            raise RuntimeError('Only the video inspection CPU instrument may execute')
        try:
            emit({'id': value['id'], 'version': 1, 'ok': True, 'result': service.dispatch(request)})
        except Refusal as error:
            emit({'id': value['id'], 'version': 1, 'ok': False,
                  'error': {'code': error.code, 'message': str(error)[:2000]}})
    if service.active is not None or any(not service.execution_settled(row) for row in service.records.values()):
        raise RuntimeError('The bridge cannot close over unresolved CPU execution')
    service.inventory.unchanged()
    emit({'kind': 'closed', 'requests': count, 'terminalRecords': len(service.records),
          'allExecutionsSettled': True, 'GPUJobs': 0, 'productionConnections': 0})


if __name__ == '__main__':
    main()
