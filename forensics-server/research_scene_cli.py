#!/usr/bin/env python3
"""CPU inspection and explicit canonical admission request. Never renders/deploys.

Use --prepare-capsule to create an inactive source-bound descriptor without
changing native dependencies. After separately approved deployment and explicit
service/application opt-in, --admit asks the canonical service to verify and
persist its own declaration. No command here starts/restarts a service or GPU.
"""
import argparse
import copy
import json
import os
import pathlib
import socket
import stat

import research_scene as scene


# One owner-reviewed transition for the retained LEGO activation. These are
# byte identities, not filename exemptions or permission to refresh runtime
# dependencies. The analyzer change predates PR #12: old Git d3649009, imported
# 80b1b27d and PR #12 3f65d70f all carry the same 75686b04 target bytes.
REVIEWED_BASE_CAPSULE_SHA = 'ab736800f2cc7151648ac1d3a67a87c6dd1a644e88d4a2c32d16eea4df2d3f53'
REVIEWED_FEATURE_COMMIT = '3f65d70fc9c6279872d21280feda0497a0a298ff'
REVIEWED_CACHE_PAIR = (
    ('a3bfa5e5c654d446da4c0c24c665fd9d76c5cda6691eb4cc9e652d31d73cb5d4', 82219),
    ('6f295967effe97ce74543033fd63b52391b1fcbab4a6f3fb208a6019768ac1c1', 82347),
)
REVIEWED_CANDIDATE_PAIRS = {
    'analyzer_cpu.py': (
        ('b4708955b2c85f74defdf5b36a398b7f47fa80a8c54d22c75cfe715ceacad53c', 35737),
        ('75686b04cd9136c4e1e45b2d70f0c88a837d01065cb6861faddd45b1c97bfa0f', 35936)),
    'candidate_entry.py': (
        ('ba7dbfa809d4b4721c98a651507c171829b625c5dd13eb011daa34e9626f44ed', 879),
        ('6068723c260ec46478e002fa2643fa374830ba143ac8a7bca472e936d8af5729', 1390)),
    'cuda_workload.py': (
        ('01bde9d5c8945b8fb43e136b1bdb3e546d080dfe87ebddab9a7a43e8198fdab8', 9144),
        ('487c257a9ba382f3aa834eed6528b725f30101b3ace7ec34c1092537dc66c0c3', 29334)),
    'proc_cpu.py': (
        ('aeff157aeac4193f29260696094b00e7cb56eba05e649ac393758653952d636b', 121730),
        ('9cde42fac1441b05f007d143dee927fd17decdc107bfc56e323952d5d4d1438f', 122846)),
}
REVIEWED_GATE1_EVIDENCE = {
    'gate1-native-pin-closure.json': '833cd5d7c9d76e50d33de52aa0c6cb5f09dd1b440b3d65ef8a172b71375830f7',
    'gate1-loader-metadata.json': '76fa8b175bc2fb3d8a53263a7dcbc28a29d1cbe206d73dd12169944546af14c6',
    'gate1-conclusion.json': '51d8e934faa854f616ed9c96b338cf9c612bb678cd0ef63951c1a8bfa4f783ab',
    'gate1-source-provenance-review.json': 'c292fd2d8cd2e4e240b1b7158349422e90cecc0ae92581d2a75fa0e6d6807971',
}


def reviewed_cache_record(record, observed):
    scene.require(record['path'] == '/etc/ld.so.cache' and
                  (record['sha256'], record['byteLength']) == REVIEWED_CACHE_PAIR[0] and
                  observed == REVIEWED_CACHE_PAIR[1], 'Cache differs from the exact reviewed LEGO identity transition')
    return {'path': record['path'], 'sha256': observed[0], 'byteLength': observed[1]}


def verify_reviewed_candidate_transition(original, current):
    scene.require(set(original) == set(current) and set(REVIEWED_CANDIDATE_PAIRS) <= set(original),
                  'Reviewed candidate module closure differs')
    for name in original:
        before, after = original[name], current[name]
        if name in REVIEWED_CANDIDATE_PAIRS:
            pair = ((before['sha256'], before['byteLength']), (after['sha256'], after['byteLength']))
            scene.require(pair == REVIEWED_CANDIDATE_PAIRS[name],
                          'Candidate source differs from the exact reviewed OLD/TARGET pair: ' + name)
        else:
            scene.require(after == before, 'Unreviewed candidate security source differs: ' + name)


def prepare_capsule(existing_path, output_path, *, reviewed_lego_activation=False):
    """Freeze current code only; retain exact installed native/runtime grants.

    No resolver, install, build, driver call, probe or GPU operation. The output
    is a new inactive file; an original capsule is never overwritten.
    """
    from runtime import read_json, hash_file
    from spatial_candidate_bundle import PinnedBundle
    from spatial_gsplat_probe import identity
    from spatial_gpu_runtime import verify_disabled_cache, verify_runtime_entropy
    if reviewed_lego_activation:
        scene.require(hash_file(existing_path)[0] == REVIEWED_BASE_CAPSULE_SHA,
                      'Reviewed LEGO reconciliation requires the exact preserved bootstrap capsule')
    baseline = read_json(existing_path)
    scene.require(baseline.get('schema') == 'forensics-spatial-environment/v1' and
                  baseline.get('probePurpose') == 'gsplat-bootstrap/v1' and
                  baseline.get('qualifiedGpuAnalyzer') is False and 'sceneCompatibility' not in baseline,
                  'Use the existing unmodified candidate5 GSplat bootstrap capsule, not an old scene admission')
    identity(baseline); verify_disabled_cache(baseline); verify_runtime_entropy(baseline.get('runtimeEntropy'))
    current_root = pathlib.Path(__file__).absolute().parent
    original_root = pathlib.Path(baseline['script']['path']).parent
    result = copy.deepcopy(baseline)

    def source_record(record):
        path = pathlib.Path(record['path'])
        if path.parent == original_root and path.suffix == '.py':
            scene.require((current_root / path.name).is_file(), 'Existing capsule code has no current source counterpart')
            return scene.file_record(current_root / path.name, 1024 * 1024)
        observed = hash_file(record['path'])
        if reviewed_lego_activation and record['path'] == '/etc/ld.so.cache':
            return reviewed_cache_record(record, observed)
        scene.require(observed == (record['sha256'], record['byteLength']),
                      'Installed native/runtime dependency differs: ' + record['path'] +
                      '; expected ' + record['sha256'] + '/' + str(record['byteLength']) +
                      ' bytes; observed ' + observed[0] + '/' + str(observed[1]) + ' bytes')
        return copy.deepcopy(record)

    for key in ('executable', 'script', 'probeScript', 'referenceProbe', 'prebuiltExtension', 'denialProbeHelpers'):
        result[key] = source_record(baseline[key])
    for key in ('readFiles', 'directoryFiles'):
        result[key] = [source_record(row) for row in baseline.get(key, [])]
    original = {row['name']: row for row in baseline['candidateRuntime']['sources']}
    current = {path.name: {'name': path.name, **{k: v for k, v in scene.file_record(path, 1024 * 1024).items() if k != 'path'}}
               for path in sorted((current_root / 'candidate').glob('*.py'))}
    scene.require(set(original) == set(current), 'Candidate module closure changed beyond this bounded integration')
    if reviewed_lego_activation:
        verify_reviewed_candidate_transition(original, current)
    else:
        changed_actions = {'candidate_entry.py', 'cuda_workload.py', 'proc_cpu.py'}
        scene.require(all(current[name] == original[name] for name in original if name not in changed_actions),
                      'Unrelated candidate sandbox/broker/security source differs from the existing capsule')
    result['candidateRuntime'] = {'schema': 'forensic-candidate-runtime/v1', 'root': str(current_root / 'candidate'),
                                  'sources': [current[name] for name in sorted(current)]}
    with PinnedBundle(result['candidateRuntime']): pass
    # Every non-source field, dependency, device/runtime grant and profile stays
    # byte-for-byte equal to the selected baseline descriptor.
    untouched = set(baseline) - {'executable', 'script', 'probeScript', 'referenceProbe', 'prebuiltExtension',
                                 'denialProbeHelpers', 'readFiles', 'directoryFiles', 'candidateRuntime'}
    scene.require(all(result[key] == baseline[key] for key in untouched), 'Non-source capsule authority changed')
    if reviewed_lego_activation:
        result['researchRuntimeReconciliation'] = {
            'schema': 'forensic-research-runtime-reconciliation/v1', 'scope': 'lego-30k-activation-20261025',
            'baselineCapsuleSha256': REVIEWED_BASE_CAPSULE_SHA, 'featureSourceCommit': REVIEWED_FEATURE_COMMIT,
            'cacheIdentityPair': {'path': '/etc/ld.so.cache', 'before': list(REVIEWED_CACHE_PAIR[0]), 'after': list(REVIEWED_CACHE_PAIR[1])},
            'candidateIdentityPairs': {name: {'before': list(pair[0]), 'after': list(pair[1])}
                                       for name, pair in REVIEWED_CANDIDATE_PAIRS.items()},
            'basisEvidenceSha256': dict(REVIEWED_GATE1_EVIDENCE),
            'nativeLibraryChanges': False, 'deviceOrSandboxGrantChanges': False,
            'scientificQualification': False, 'historicalAdmissionTransferred': False,
        }
    target = pathlib.Path(output_path).absolute()
    for parent in (target.parent, *target.parent.parents):
        scene.require(not parent.is_symlink(), 'Capsule output ancestry contains a symlink')
    raw = (json.dumps(result, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n').encode()
    scene.require(len(raw) <= 8 * 1024 ** 2, 'Prepared capsule exceeds its existing descriptor bound')
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        offset = 0
        while offset < len(raw): offset += os.write(fd, raw[offset:])
        os.fsync(fd)
    finally:
        os.close(fd)
    return {'schema': 'forensic-research-capsule-prepared/v1', 'capsule': scene.file_record(target, 8 * 1024 ** 2),
            'activated': False, 'nativeDependencyChanges': False, 'gpuExecution': False,
            'reviewedLegoRuntimeReconciliation': reviewed_lego_activation}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--check-checkpoint', action='store_true')
    group.add_argument('--print-admission', action='store_true')
    group.add_argument('--admit', action='store_true', help='Explicitly request canonical service admission after separately approved deployment')
    group.add_argument('--prepare-capsule', action='store_true', help='Freeze current source over the existing GSplat capsule without changing dependencies or activating it')
    parser.add_argument('--capsule')
    parser.add_argument('--existing-capsule')
    parser.add_argument('--output')
    parser.add_argument('--reviewed-lego-activation-v1', action='store_true',
                        help='Only the owner-reviewed exact bootstrap/cache/four-source OLD-to-TARGET identities; no generic pin refresh')
    parser.add_argument('--socket', help='Owned canonical UDS; defaults to FORENSICS_SOCKET or the existing service socket')
    args = parser.parse_args()
    if args.reviewed_lego_activation_v1 and not args.prepare_capsule:
        parser.error('--reviewed-lego-activation-v1 applies only to --prepare-capsule')
    if args.prepare_capsule:
        if not args.existing_capsule or not args.output: parser.error('--prepare-capsule requires --existing-capsule and --output (new file)')
        print(json.dumps(prepare_capsule(args.existing_capsule, args.output,
                                        reviewed_lego_activation=args.reviewed_lego_activation_v1), sort_keys=True, indent=2))
    elif args.check_checkpoint:
        checkpoint = scene.file_record(scene.ARCHIVE / 'runs/lego-30k/ckpt-030000.pt', 80 * 1024 ** 2,
                                       scene.CHECKPOINT_SHA, scene.CHECKPOINT_BYTES)
        config = scene.archive_configuration(scene.file_record(scene.ARCHIVE / 'runs/lego-30k/config.json', 65536, scene.CONFIG_SHA))
        import torch
        splats = scene.load_checkpoint(checkpoint, config, torch)
        print(json.dumps({'schema': 'forensic-research-checkpoint-cpu/v1', 'checkpoint': checkpoint,
            'step': 30000, 'gaussians': scene.GAUSSIANS, 'shDegree': 3,
            'arrays': {k: {'shape': list(v.shape), 'dtype': str(v.dtype), 'device': str(v.device), 'elements': v.numel()}
                       for k, v in splats.items()}, 'cudaExecution': False, 'training': False}, sort_keys=True))
    elif args.print_admission:
        if not args.capsule: parser.error('--print-admission requires the canonical CPU capsule path')
        from runtime import Inventory
        from spatial_gpu_runtime import host_fingerprint
        inventory = Inventory(pathlib.Path(args.capsule))
        print(json.dumps(scene.admission_document(inventory.gpu, inventory.implementation, host_fingerprint()), sort_keys=True, indent=2))
    else:
        location = pathlib.Path(args.socket or os.environ.get('FORENSICS_SOCKET') or
                                pathlib.Path.home() / '.local/state/zerobandwidth/forensics/service.sock')
        metadata = location.lstat()
        scene.require(location.is_absolute() and len(os.fsencode(location)) <= 103 and
                      stat.S_ISSOCK(metadata.st_mode) and metadata.st_uid == os.getuid() and not metadata.st_mode & 0o077,
                      'Canonical service socket is not an owned private UDS')
        request = {'version': 1, 'action': 'admit-research-scene', 'sceneId': scene.SCENE_ID,
                   'checkpointSha256': scene.CHECKPOINT_SHA, 'configSha256': scene.CONFIG_SHA}
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(30); client.connect(str(location))
            client.sendall((json.dumps(request, separators=(',', ':')) + '\n').encode()); client.shutdown(socket.SHUT_WR)
            chunks = []; size = 0
            while True:
                block = client.recv(65536)
                if not block: break
                size += len(block); scene.require(size <= 8 * 1024 ** 2, 'Canonical admission response exceeds bound'); chunks.append(block)
        raw = b''.join(chunks)
        scene.require(raw.endswith(b'\n') and b'\n' not in raw[:-1], 'Canonical admission response framing differs')
        envelope = json.loads(raw)
        scene.require(envelope.get('version') == 1 and envelope.get('ok') is True,
                      'Canonical service refused research admission: ' + str(envelope.get('error', {}).get('code', 'invalid-response')))
        print(json.dumps(envelope['result'], sort_keys=True, indent=2))


if __name__ == '__main__': main()
