"""CUDA bootstrap evidence only; never a spatial/gsplat qualification.

Called in the candidate's final Python image after its namespace, descriptor,
Landlock and seccomp gates. This module does not create an execution owner.
"""
import os

PURPOSE = 'cuda-bootstrap/v1'
SCHEMA = 'forensic-cuda-bootstrap-probe/v1'
EXPECTED_INPUT = [0, 1, 2, 3]
EXPECTED_OUTPUT = [1, 2, 5, 10]
DEVICE_BUDGET = 8589934592


def run(capsule, controls, checkpoint=None):
    # The old denial/entropy checks are still useful. Its run() function, which
    # imports gsplat, is deliberately never called by this limited workload.
    import pathlib
    import socket
    import subprocess
    from spatial_gpu_probe import blocked, entropy_proof, open_and_close
    if capsule.get('probePurpose') != PURPOSE:
        raise ValueError('The capsule does not authorize the CUDA-only probe')
    def socket_control(family):
        with socket.socket(family, socket.SOCK_STREAM):
            pass
    checks = {
        'networkDenied': blocked(lambda: socket_control(socket.AF_INET)),
        'unixNetworkDenied': blocked(lambda: socket_control(socket.AF_UNIX)),
        'foreignReadDenied': blocked(lambda: pathlib.Path(controls['publicReadable']['path']).read_bytes()),
        'ungrantedInputDenied': blocked(lambda: pathlib.Path(controls['input']['path']).read_bytes()),
        'compilerExecDenied': blocked(lambda: subprocess.run(['/usr/bin/true'], check=True)),
        'cacheWriteDenied': blocked(lambda: (pathlib.Path(capsule['runtimeCacheDirectory']['path']) / 'unapproved-cache').write_bytes(b'forbidden')),
        'foreignDeviceDenied': blocked(lambda: open_and_close(controls['device']['path'], os.O_RDWR)),
    }
    if not all(checks.values()):
        raise RuntimeError('CUDA bootstrap denial controls failed')
    entropy = entropy_proof(capsule)
    progress = {'schema': SCHEMA, 'purpose': PURPOSE, 'success': False,
                'stage': 'entropy-checked', 'checks': checks, 'entropy': entropy}
    if checkpoint:
        checkpoint(progress)
    if entropy['observed'] != {'getrandomBytes': 16, 'urandomBytes': 8} or not all(entropy['checks'].values()):
        raise RuntimeError('Exact read-only entropy qualification failed')
    import torch
    if checkpoint:
        checkpoint({**progress, 'stage': 'torch-imported', 'runtime': {'torch': torch.__version__}})
    if not torch.cuda.is_available() or torch.cuda.device_count() != 1:
        raise RuntimeError('Exactly one CUDA device is required')
    properties = torch.cuda.get_device_properties(0)
    if (properties.major, properties.minor) != (12, 1) or properties.name != 'NVIDIA GB10':
        raise RuntimeError('CUDA bootstrap requires the pinned GB10 capability')
    torch.cuda.set_per_process_memory_fraction(min(1.0, DEVICE_BUDGET / properties.total_memory), 0)
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    value = torch.tensor(EXPECTED_INPUT, device='cuda', dtype=torch.int64)
    result = value.square() + 1
    torch.cuda.synchronize()
    output = result.cpu().tolist()
    if output != EXPECTED_OUTPUT:
        raise RuntimeError('The synchronized CUDA kernel returned different values')
    allocated = torch.cuda.max_memory_allocated(0)
    reserved = torch.cuda.max_memory_reserved(0)
    if any(type(v) is not int or not 0 < v <= DEVICE_BUDGET for v in (allocated, reserved)):
        raise RuntimeError('CUDA allocator evidence is missing or outside its recorded budget')
    return {
        'schema': SCHEMA, 'purpose': PURPOSE, 'success': True,
        'stage': 'synchronized-kernel-complete', 'checks': checks, 'entropy': entropy,
        'cuda': {'deviceCount': 1, 'synchronized': True, 'input': EXPECTED_INPUT, 'output': output},
        'runtime': {'torch': torch.__version__, 'cuda': torch.version.cuda,
                    'deviceName': properties.name, 'computeCapability': [12, 1],
                    'cpuAffinity': sorted(os.sched_getaffinity(0)),
                    'deviceMemoryBudgetBytes': DEVICE_BUDGET,
                    'maxMemoryAllocatedBytes': allocated, 'maxMemoryReservedBytes': reserved},
        'qualification': {'spatialTraining': False, 'gsplat': False, 'heldOutEvaluation': False},
        'limitations': ['CUDA bootstrap and one synchronized trivial kernel only.',
                        'No gsplat code, spatial training, reconstruction or held-out evaluation ran.',
                        'Allocator telemetry is not a kernel device-memory quota.',
                        'Namespace, final-filter and UVM socket evidence are observed separately by the trusted owner.'],
    }


def validate(proof, tool, entropy_validator):
    """Closed limited proof. The full spatial qualification reader stays separate."""
    from protocol import Refusal
    def require(value, message):
        if not value:
            raise Refusal('cuda-probe-refused', message)
    require(tool.get('probePurpose') == PURPOSE, 'CUDA proof purpose differs from its capsule')
    keys = {'schema', 'purpose', 'success', 'stage', 'checks', 'entropy', 'cuda', 'runtime', 'qualification', 'limitations'}
    require(isinstance(proof, dict) and set(proof) == keys, 'CUDA bootstrap proof has an unknown shape')
    require(proof['schema'] == SCHEMA and proof['purpose'] == PURPOSE and proof['success'] is True
            and proof['stage'] == 'synchronized-kernel-complete', 'CUDA bootstrap did not complete')
    checks = {'networkDenied', 'unixNetworkDenied', 'foreignReadDenied', 'ungrantedInputDenied',
              'compilerExecDenied', 'cacheWriteDenied', 'foreignDeviceDenied'}
    require(isinstance(proof['checks'], dict) and set(proof['checks']) == checks
            and all(v is True for v in proof['checks'].values()), 'CUDA denial controls are incomplete')
    entropy_validator(proof['entropy'], tool)
    cuda = proof['cuda']
    require(isinstance(cuda, dict) and set(cuda) == {'deviceCount', 'synchronized', 'input', 'output'}
            and type(cuda['deviceCount']) is int and cuda['deviceCount'] == 1 and cuda['synchronized'] is True
            and all(isinstance(cuda[k], list) and all(type(v) is int for v in cuda[k]) for k in ('input', 'output'))
            and cuda['input'] == EXPECTED_INPUT and cuda['output'] == EXPECTED_OUTPUT,
            'CUDA kernel evidence differs')
    r = proof['runtime']
    require(isinstance(r, dict) and set(r) == {'torch', 'cuda', 'deviceName', 'computeCapability', 'cpuAffinity',
            'deviceMemoryBudgetBytes', 'maxMemoryAllocatedBytes', 'maxMemoryReservedBytes'}, 'CUDA runtime shape differs')
    require(all(isinstance(r[k], str) and 0 < len(r[k]) <= 256 for k in ('torch', 'cuda', 'deviceName')),
            'CUDA runtime identity is missing')
    require(r['torch'] == tool.get('torchVersion') and r['cuda'] == tool.get('cudaVersion') and r['deviceName'] == 'NVIDIA GB10'
            and isinstance(r['computeCapability'], list) and all(type(v) is int for v in r['computeCapability'])
            and r['computeCapability'] == [12, 1] and type(r['deviceMemoryBudgetBytes']) is int
            and r['deviceMemoryBudgetBytes'] == DEVICE_BUDGET,
            'CUDA runtime differs from the frozen capsule')
    cpus = r['cpuAffinity']
    require(isinstance(cpus, list) and len(cpus) == 2 and all(type(c) is int and 0 <= c <= 1048575 for c in cpus)
            and cpus == sorted(set(cpus)), 'CUDA CPU affinity is unavailable')
    require(all(type(r[k]) is int and 0 < r[k] <= DEVICE_BUDGET for k in ('maxMemoryAllocatedBytes', 'maxMemoryReservedBytes')),
            'CUDA allocator measurement is outside its budget')
    require(isinstance(proof['qualification'], dict)
            and set(proof['qualification']) == {'spatialTraining', 'gsplat', 'heldOutEvaluation'}
            and all(v is False for v in proof['qualification'].values()),
            'Limited CUDA evidence cannot qualify spatial execution')
    require(isinstance(proof['limitations'], list) and 1 <= len(proof['limitations']) <= 16
            and all(isinstance(v, str) and 0 < len(v) <= 1024 for v in proof['limitations']), 'CUDA proof scope is missing')
