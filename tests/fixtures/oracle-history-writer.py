"""Actual Observer -> original train/history writer -> Metadata -> JSON boundary.

All inputs are generated 4x4 toy TRAIN views. GPU tensors, optimization, raster,
checkpoints and the geometric calculation are modeled; no Torch/CUDA is loaded.
Initializer metadata is produced by the original initializer and actual Observer,
never supplied by this fixture. The complete original train function constructs
the report, and the original spatial_io serializer writes the returned bytes.
"""
import contextlib
import copy
import hashlib
import importlib.util
import json
import pathlib
import sys
import tempfile
import types

import numpy as np
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Tensor:
    """Numerical child facade only; no real optimizer or device exists."""
    def __init__(self, value=0):
        self.value = value
        self.grad = self

    def __getitem__(self, _): return self
    def __sub__(self, _): return self
    def abs(self): return self
    def mean(self): return self
    def exp(self): return self
    def sigmoid(self): return self
    def detach(self): return self
    def backward(self): pass
    def clamp_(self, *_): return self
    def copy_(self, _): return self
    def __float__(self): return .25


class Finite:
    def __bool__(self): return True
    def all(self): return True


class Optimizer:
    def __init__(self, *_, **__): pass
    def zero_grad(self, **_): pass
    def step(self): pass


def torch_facade():
    noop = lambda *_: None
    return types.SimpleNamespace(
        manual_seed=noop, tensor=lambda v, **_: Tensor(v),
        is_tensor=lambda v: isinstance(v, Tensor), isfinite=lambda _: Finite(),
        no_grad=contextlib.nullcontext,
        nn=types.SimpleNamespace(Parameter=lambda v: v,
            functional=types.SimpleNamespace(normalize=lambda v, **_: v)),
        optim=types.SimpleNamespace(Adam=Optimizer),
        cuda=types.SimpleNamespace(manual_seed_all=noop, synchronize=noop,
            max_memory_reserved=lambda: 0, max_memory_allocated=lambda: 0))


def produce(kind, payload, root):
    child = load('modeled_history_child_' + kind, ROOT/'forensics-server/spatial_gpu_child.py')
    oracle = load('modeled_history_oracle_' + kind, ROOT/'forensics-server/oracle_init/science/oracle_init.py')
    destination = root/kind
    destination.mkdir()
    arm = 'oracle' if kind == 'oracle' else 'baseline'
    binding = {**payload['binding'], 'arm': arm}
    frames, images, paths = [], [], {}
    for i in range(7):
        pixels = np.full((4, 4, 3), 30+i*25, np.uint8)
        image = root/(kind+'-'+str(i)+'.png')
        Image.fromarray(pixels).save(image)
        sha = hashlib.sha256(image.read_bytes()).hexdigest()
        paths[sha] = image
        images.append(pixels)
        frames.append({'frameId': f'00000000-0000-4000-8000-{i+1:012d}:0',
            'displaySha256': sha, 'width': 4, 'height': 4, 'masks': [],
            'camera': {'model': 'PINHOLE', 'params': [4, 4, 2, 2],
                'worldToCameraR': np.eye(3).tolist(), 'worldToCameraT': [-i, 0, 0],
                'center': [i, 0, 0]}})
    training = {'schema': 'forensic-spatial-training/v1',
        'datasetSha256': 'a'*64, 'frames': frames,
        'scope': child.dataset_tools.SCOPE if kind == 'legacy' else oracle.SCOPE}
    training_path = root/(kind+'-training.json')
    child.io.write_json(training_path, training)
    training_sha = hashlib.sha256(training_path.read_bytes()).hexdigest()
    paths[training_sha] = training_path
    request = {'parameters': {'policy': copy.deepcopy(oracle.POLICY),
        'trainingSha256': training_sha, 'datasetSha256': training['datasetSha256'],
        'oracleInit': binding}, 'gpuBudgetBytes': 1024}
    original_initializer = child.initialization
    _, rng, _, _ = original_initializer(training, images, oracle.POLICY)
    state = copy.deepcopy(rng.bit_generator.state)
    views = [frames[int(rng.integers(0, 7))]['frameId'] for _ in range(1000)]
    criteria = {'cameraAuthority': payload['authority'], 'geometrySha256': 'b'*64,
        'pairedViewRngState': oracle.transported_rng(state), 'pairedViewSequence': views}
    witness = {'fixture': 'MODELED_CPU_HISTORY_BOUNDARY', 'arm': arm}

    def modeled_centers(c, t, im, policy, *, surfaces, original, geometry_sha256):
        arrays, r, record, cell = original(t, im, policy)
        if surfaces is not None:
            arrays['positions'] = arrays['positions'] + np.float32(.01)
        return arrays, r, record, cell, witness, {'positions': arrays['positions']}

    oracle.initialize_centers = modeled_centers
    calls = []
    def modeled_raster(*_, **__): return Tensor(), Tensor(), {}
    def modeled_snapshot(*args):
        step, dest = args[4], args[9]
        state_value = {'modeledCheckpoint': step}
        path = dest/f'checkpoint-{step:06d}.json'
        child.io.write_json(path, state_value)
        return state_value, child.io.blob(path, 'application/json')

    child.raster = modeled_raster
    child.snapshot = modeled_snapshot
    source_functions = {k: getattr(child, k) for k in oracle.FUNCTIONS}
    observer = oracle.Observer(child, torch_facade(), None,
        types.SimpleNamespace(_make_lazy_cuda_func=lambda _: None), None,
        types.SimpleNamespace(d1=types.SimpleNamespace(NATIVE=())),
        criteria, request, paths, destination)
    observer.surfaces = None if arm == 'baseline' else ['MODELED_GEOMETRIC_CALCULATION']
    observer.preflight_scientific_sha256 = oracle.digest(witness) if arm == 'oracle' else None
    def profile(frame, event, _):
        if event != 'call': return
        code = frame.f_code
        if code.co_filename in (child.__file__, oracle.__file__, child.io.__file__ if hasattr(child.io, '__file__') else ''):
            if code.co_name in ('train', 'initialize', 'write', 'write_json', 'initialization'):
                calls.append({'function': code.co_qualname, 'source': pathlib.Path(code.co_filename).name})

    # The modeled raster/snapshot remain installed while the actual Observer's
    # initializer runs. No optimizer/native observer is used for fake arithmetic.
    metadata = oracle.Metadata(child, request, criteria) if kind != 'legacy' else contextlib.nullcontext()
    sys.setprofile(profile)
    try:
        with metadata:
            with observer:
                child.raster, child.snapshot = modeled_raster, modeled_snapshot
                child.train(request, paths, destination, torch_facade(), None,
                    {'name': 'MODELED_CPU_HISTORY_BOUNDARY', 'version': '1'})
    finally:
        sys.setprofile(None)
    assert all(getattr(child, k) is v for k, v in source_functions.items())
    raw = (destination/'training-history.json').read_bytes()
    # Trace requires the exact assignment and both production serialization layers.
    assert any(x['function'] == 'Observer.__enter__.<locals>.initialize' for x in calls)
    assert any(x['function'] == 'train' for x in calls)
    if kind != 'legacy':
        assert any(x['function'] == 'Metadata.__enter__.<locals>.write' for x in calls)
    assert any(x['source'] == 'spatial_io.py' and x['function'] == 'write_json' for x in calls)
    return {'raw': raw.decode(), 'sha256': hashlib.sha256(raw).hexdigest(),
        'byteLength': len(raw), 'calls': calls,
        'sourceFunctionsRestored': True}


def main():
    payload = json.load(sys.stdin)
    with tempfile.TemporaryDirectory(prefix='oracle-history-writer-') as directory:
        result = {kind: produce(kind, payload, pathlib.Path(directory))
                  for kind in ('legacy', 'baseline', 'oracle')}
    result['scope'] = 'MODELED_CPU_HISTORY_BOUNDARY_ONLY_NO_SCIENTIFIC_RESULT'
    result['sourcePins'] = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest()
        for name in ('forensics-server/spatial_gpu_child.py', 'forensics-server/spatial_io.py',
                     'forensics-server/oracle_init/science/oracle_init.py')}
    print(json.dumps(result, separators=(',', ':')))


if __name__ == '__main__': main()
