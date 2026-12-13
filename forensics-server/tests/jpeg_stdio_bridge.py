"""Native CPU test transport for the real Service/Runner; never a live service.

The existing native isolation wrapper denies AF_UNIX and production endpoints.
This bridge replaces only transport with bounded stdio. It does not replace
Inventory, protocol validation, analyzer execution, result writing or sandboxing.
"""
import argparse
import json
import os
from pathlib import Path
import stat
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from protocol import MAX_REQUEST, MAX_RESPONSE, Refusal, canonical
from server import Service


def private_directory(path):
    path = Path(path)
    if not path.is_absolute() or path.resolve(strict=True) != path:
        raise RuntimeError('A real absolute private test directory is required')
    observed = path.stat()
    if not stat.S_ISDIR(observed.st_mode) or observed.st_uid != os.getuid() or observed.st_mode & 0o077:
        raise RuntimeError('The native test directory must be owner-only')
    return path


def emit(value):
    encoded = canonical(value).encode() + b'\n'
    if len(encoded) > MAX_RESPONSE:
        raise RuntimeError('Native test response exceeds the service protocol bound')
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--task-root', required=True)
    parser.add_argument('--root', required=True)
    parser.add_argument('--capsule', required=True)
    args = parser.parse_args()
    if os.environ.get('ZB_CPU_DEVICE_FENCE') != 'landlock-device-tools/v2' or os.environ.get('ZB_CPU_TEST_MODE') != '1':
        raise RuntimeError('The inherited native CPU device/tool fence is required')
    if os.environ.get('FORENSICS_SPATIAL_CAPSULE') or os.environ.get('FORENSICS_RESEARCH_SCENES') or os.environ.get('CUDA_VISIBLE_DEVICES'):
        raise RuntimeError('Native JPEG tests have no GPU capsule or research admission')
    task = private_directory(args.task_root)
    root = private_directory(args.root)
    capsule = Path(args.capsule)
    if not root.is_relative_to(task) or not capsule.resolve(strict=True).is_relative_to(task):
        raise RuntimeError('Native test state and capsule must stay within the isolated task')
    os.umask(0o077)
    service = Service(str(root), str(capsule))
    if service.inventory.reason is not None:
        raise RuntimeError('Actual native Inventory refused: ' + service.inventory.reason)
    registry = service.dispatch({'version': 1, 'action': 'registry'})
    jpeg = next(row for row in registry['analyzers'] if row['id'] == 'jpeg-structure')
    if jpeg['available'] is not True:
        raise RuntimeError('The source-bound native JPEG analyzer is unavailable')
    emit({'kind': 'ready', 'testTransport': 'bounded-stdio/v1', 'registry': registry,
          'implementationSha256': service.inventory.implementation,
          'environmentSha256': service.inventory.environment,
          'isolationProof': service.inventory.isolation_proof,
          'applicationDatabaseOpened': False, 'GPUJobs': 0, 'productionConnections': 0})
    count = 0
    while True:
        raw = sys.stdin.buffer.readline(MAX_REQUEST + 1)
        if not raw:
            break
        count += 1
        if count > 512 or len(raw) > MAX_REQUEST or not raw.endswith(b'\n'):
            raise RuntimeError('Native test request count or framing bound exceeded')
        value = json.loads(raw)
        if not isinstance(value, dict) or set(value) != {'id', 'request'} or type(value['id']) is not int or not 1 <= value['id'] <= 512:
            raise RuntimeError('Native transport envelope differs')
        request = value['request']
        if not isinstance(request, dict) or request.get('action') not in ('registry', 'execute', 'status', 'cancel'):
            raise RuntimeError('Native JPEG test transport cannot admit research or qualification')
        if request.get('action') == 'execute' and (request.get('analyzer', {}).get('id') != 'jpeg-structure' or request.get('resources', {}).get('gpu') is not False):
            raise RuntimeError('Native test transport permits only the JPEG CPU instrument')
        try:
            result = service.dispatch(request)
            emit({'id': value['id'], 'version': 1, 'ok': True, 'result': result})
        except Refusal as error:
            emit({'id': value['id'], 'version': 1, 'ok': False,
                  'error': {'code': error.code, 'message': str(error)[:2000]}})
    if service.active is not None or any(not service.execution_settled(row) for row in service.records.values()):
        raise RuntimeError('The native test bridge cannot close over an unresolved parser')
    service.inventory.unchanged()
    emit({'kind': 'closed', 'requests': count, 'terminalRecords': len(service.records),
          'allExecutionsSettled': True, 'GPUJobs': 0, 'productionConnections': 0})


if __name__ == '__main__':
    main()
