"""One full-SH3 research view inside the existing candidate final image.

Never invoked directly. The canonical Runner supplies exact source/input grants,
and the existing sandbox is active before this module imports Torch or CUDA.
"""
import hashlib
import json
import os
import pathlib
import sys
import types


def load_verified(name, record):
    fd = os.open(record['path'], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        raw = b''
        while True:
            block = os.read(fd, 65536)
            if not block: break
            raw += block
            if len(raw) > 1024 * 1024: raise ValueError('Research source exceeds bound')
    finally:
        os.close(fd)
    if len(raw) != record['byteLength'] or hashlib.sha256(raw).hexdigest() != record['sha256']:
        raise ValueError('Research source identity differs')
    module = types.ModuleType(name); module.__file__ = record['path']; module.__package__ = name.rpartition('.')[0]
    sys.modules[name] = module
    exec(compile(raw, record['path'], 'exec'), module.__dict__)
    return module


def setup(runtime):
    import torch
    budget = runtime['spec']['gpuProfile']['deviceMemoryBudgetBytes']
    if budget != 8 * 1024 ** 3: raise ValueError('Unknown research GPU budget')
    if torch.__version__ != '2.11.0+cu130' or torch.version.cuda != '13.0':
        raise ValueError('Research renderer requires the pinned candidate5 runtime')
    if torch.cuda.get_device_name(0) != 'NVIDIA GB10' or list(torch.cuda.get_device_capability(0)) != [12, 1]:
        raise ValueError('Research renderer is admitted only on DGX GB10')
    total = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(1., budget / total), 0)
    import torch.utils.cpp_extension as cpp
    def no_jit(*args, **kwargs): raise RuntimeError('Runtime extension compilation is forbidden')
    cpp.load = no_jit; cpp.load_inline = no_jit
    import gsplat
    import gsplat.csrc as extension
    pinned = runtime['capsule']['prebuiltExtension']
    raw = pathlib.Path(extension.__file__).read_bytes()
    if gsplat.__version__ != '1.6.0' or len(raw) != pinned['byteLength'] or hashlib.sha256(raw).hexdigest() != pinned['sha256']:
        raise ValueError('Research GSplat prebuilt identity differs')
    torch.cuda.reset_peak_memory_stats()
    reference = {'name': 'gsplat', 'version': gsplat.__version__,
                 'sourceCommit': '512d366b67073d77ca099ede742683c165dfc23b',
                 'sourceArchiveSha256': 'fdb8a86753104479e41fbcc8eba8085fbf079eb8ba720a017fb0e16b5b987dea',
                 'implementationSha256': pinned['sha256'], 'torchVersion': torch.__version__,
                 'torchCudaVersion': torch.version.cuda, 'gpuName': torch.cuda.get_device_name(0),
                 'gpuCapability': list(torch.cuda.get_device_capability(0)), 'pythonVersion': sys.version.split()[0]}
    return torch, gsplat, reference


def write_json(path, value):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    if len(raw) > 1024 * 1024: raise ValueError('Research report exceeds bound')
    fd = os.open(path, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        offset = 0
        while offset < len(raw): offset += os.write(fd, raw[offset:])
        os.fsync(fd)
    finally:
        os.close(fd)


def main(runtime):
    global Image
    w = runtime['workload']; sources = w['research']['sources']; archive = w['research']['archive']
    load_verified('protocol', sources['protocol.py'])
    policy = load_verified('_forensic_research_scene', sources['research_scene.py'])
    request = policy.read_json_record(w['request'], 65536); params = policy.parameters(request['parameters'])
    policy.require(w['action'] == policy.ACTION and w['schema'] == policy.WORKLOAD_SCHEMA and
                   request['action'] == policy.ACTION and request['gpuBudgetBytes'] == 8 * 1024 ** 3,
                   'Research action or resource identity differs')
    policy.verify_source_camera(params, archive['cameras'])
    config = policy.archive_configuration(archive['configuration'])
    # The exact fixed digest and bounded tensor-only load are checked on CPU
    # before any tensors are transferred to the admitted device.
    import torch
    torch.set_num_threads(2); torch.set_num_interop_threads(1)
    splats = policy.load_checkpoint(archive['checkpoint'], config, torch)
    torch, gsplat, reference = setup(runtime)
    package = types.ModuleType('_forensic_research_reference'); package.__path__ = []
    sys.modules[package.__name__] = package
    modules = {}
    for name in ('cameras', 'config', 'datasets', 'gaussian_model'):
        modules[name] = load_verified(package.__name__ + '.' + name, sources['reference_reconstruction/' + name + '.py'])
    cfg = modules['config'].ReferenceConfig(**config)
    import numpy as np
    from PIL import Image
    c = params['camera']; M = np.asarray(c['w2c'], dtype=np.float64).reshape(4, 4)
    cam = modules['cameras'].Camera(name=params['sourceCameraId'], width=c['width'], height=c['height'],
            K=np.asarray(c['K'], dtype=np.float64).reshape(3, 3), w2c=M, c2w=np.linalg.inv(M),
            split=params['sourceCameraId'].split(':')[0], image_path='', background=cfg.background)
    modules['cameras'].assert_camera_consistent(cam)
    device = torch.device('cuda:0')
    # Preserve each family and coefficient; inference has no optimizer/gradients.
    splats = {key: tensor.to(device=device, dtype=torch.float32) for key, tensor in splats.items()}
    with torch.inference_mode():
        image, alpha, _ = modules['gaussian_model'].rasterize(gsplat, splats, cam, 3, cfg, device, render_mode='RGB')
        torch.cuda.synchronize()
        policy.require(tuple(image.shape) == (1, c['height'], c['width'], 3) and bool(torch.isfinite(image).all()) and
                       bool(torch.isfinite(alpha).all()), 'Research renderer returned invalid radiance')
        rgb = (image[0].clamp(0, 1).cpu().numpy() * 255).round().astype(np.uint8)
    allocated = torch.cuda.max_memory_allocated(); reserved = torch.cuda.max_memory_reserved()
    policy.require(0 < allocated <= 8 * 1024 ** 3 and 0 < reserved <= 8 * 1024 ** 3,
                   'Research allocator exceeded the existing device budget')
    destination = pathlib.Path(w['outputs'][0]['path']).parent
    image_path = destination / 'research-view.png'
    # Outputs were privately precreated by Runner; no historical archive write.
    fd = os.open(image_path, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, 'wb') as output:
        Image.fromarray(rgb).save(output, format='PNG'); output.flush(); os.fsync(output.fileno())
    image_record = policy.file_record(image_path, 32 * 1024 ** 2)
    report = {'schema': 'forensic-research-view/v1', 'sceneId': policy.SCENE_ID,
        'checkpoint': {'sha256': policy.CHECKPOINT_SHA, 'byteLength': policy.CHECKPOINT_BYTES,
                       'step': 30000, 'gaussians': policy.GAUSSIANS, 'shDegree': 3},
        'configSha256': policy.CONFIG_SHA, 'sourceCameraId': params['sourceCameraId'],
        'cameraMetadataSha256': params['cameraMetadataSha256'], 'camera': c,
        'role': 'SYNTHESIZED_VIEW', 'sourceRole': 'SYNTHETIC_SOURCE', 'modelRole': 'RESEARCH_RECONSTRUCTION',
        'qualification': 'UNQUALIFIED', 'uncertainty': 'UNKNOWN',
        'renderer': {'id': 'reference_reconstruction.gaussian_model.rasterize',
                     'sourceSha256': sources['reference_reconstruction/gaussian_model.py']['sha256'],
                     'gsplatVersion': '1.6.0', 'shDegree': 3, 'prebuiltExtensionSha256': reference['implementationSha256'],
                     'sourceCommit': reference['sourceCommit'], 'torchVersion': reference['torchVersion'],
                     'torchCudaVersion': reference['torchCudaVersion']},
        'rgb': {**{k: v for k, v in image_record.items() if k != 'path'}, 'basename': 'research-view.png'},
        'runtime': {'maxMemoryAllocatedBytes': allocated, 'maxMemoryReservedBytes': reserved,
                    'deviceMemoryBudgetBytes': 8 * 1024 ** 3, 'budgetEnforcement': 'Torch allocator and existing guardian; no kernel VRAM cap claimed'},
        'limitations': list(policy.LIMITATIONS)}
    write_json(destination / 'research-view.json', report)
