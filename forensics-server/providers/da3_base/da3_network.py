"""The DA3-BASE network, built directly from the pinned source's model classes, never through `depth_anything_3.api`.

Import this module only after `import_guard.install()`: it imports torch, safetensors and the DA3 model chain.

- `build(config)` constructs the five classes `config.json` names (and only those, with `args: as_params`) by direct
  import; it never calls DA3's `cfg.create_object` (string imports) and never touches the Hugging Face hub.
- `load_weights(model, path)` loads the local safetensors file: every checkpoint tensor must land, none may be
  unexpected, and the only names the checkpoint may lack are the six in KNOWN_ABSENT, each of which must be the same
  tensor as its loaded level-0 twin (one shared LayerNorm), so no parameter is left unloaded.
- `forbid_forward(model)` arms a trip wire: any forward call raises. `construct()` (the dynamic trace) uses it, so
  building and loading the network demonstrably runs no forward pass.
- `infer(...)` is the single forward pass of a run (`da3_provider.run_network`: images only, FORWARD_OPTIONS, the
  retained outputs only). It runs from `da3_cli.py run` after the owner's approval record has been checked, and from
  `absent_weights_check.py`, which is CPU-only and uses a synthetic 2-view input.
"""
from __future__ import annotations

import importlib

import torch
from safetensors.torch import load_file

from da3_provider import ABSENT_ALIAS_OF, KNOWN_ABSENT, KNOWN_ABSENT_NOTE, run_network

ALLOWED_CLASSES = {
    'depth_anything_3.model.da3': 'DepthAnything3Net',
    'depth_anything_3.model.dinov2.dinov2': 'DinoV2',
    'depth_anything_3.model.dualdpt': 'DualDPT',
    'depth_anything_3.model.cam_enc': 'CameraEnc',
    'depth_anything_3.model.cam_dec': 'CameraDec',
}
PARTS = ('net', 'head', 'cam_enc', 'cam_dec')
WEIGHT_PREFIX = 'model.'
# KNOWN_ABSENT (da3_provider.py): six names the checkpoint does not carry, aliases of one shared, loaded LayerNorm.


class NetworkRefusal(Exception):
    pass


class ForwardForbidden(RuntimeError):
    pass


def _class(obj: dict):
    path, name = obj.get('path'), obj.get('name')
    if ALLOWED_CLASSES.get(path) != name or obj.get('args') != 'as_params':
        raise NetworkRefusal('config names %s.%s (%s); only the reviewed DA3-BASE classes are built' % (path, name, obj.get('args')))
    return getattr(importlib.import_module(path), name)


def _params(section: dict) -> dict:
    return {k: v for k, v in section.items() if k != '__object__'}


def build(config: dict):
    if config.get('model_name') != 'da3-base':
        raise NetworkRefusal('config.json is for %r, not da3-base' % config.get('model_name'))
    top = config.get('config') or {}
    extra = sorted(set(top) - {'__object__', *PARTS})
    if extra:
        raise NetworkRefusal('config.json has parts outside DA3-BASE: %s' % extra)
    parts = {k: _class(top[k]['__object__'])(**_params(top[k])) for k in PARTS}
    net_class = _class(top['__object__'])
    return net_class(net=parts['net'], head=parts['head'], cam_dec=parts['cam_dec'], cam_enc=parts['cam_enc'])


def load_weights(model, path) -> dict:
    """Load every checkpoint tensor; nothing unexpected; missing only the known, recorded set (else refuse)."""
    state = load_file(str(path), device='cpu')
    if not state or not all(k.startswith(WEIGHT_PREFIX) for k in state):
        raise NetworkRefusal('weights are not the DA3 wrapper layout (every key under "model.")')
    state = {k[len(WEIGHT_PREFIX):]: v for k, v in state.items()}
    result = model.load_state_dict(state, strict=False)
    missing, unexpected = sorted(result.missing_keys), sorted(result.unexpected_keys)
    if unexpected or missing != sorted(KNOWN_ABSENT):
        raise NetworkRefusal('weights do not fit the network: missing %s, unexpected %s' % (missing[:8], unexpected[:8]))
    params = dict(model.named_parameters(remove_duplicate=False))
    for name in KNOWN_ABSENT:  # each absent name must be the very tensor of its loaded level-0 twin
        twin = ABSENT_ALIAS_OF[name]
        if twin not in state or params[name] is not params[twin] or not torch.equal(params[twin].detach(), state[twin]):
            raise NetworkRefusal('%s is not the loaded shared tensor %s' % (name, twin))
    groups = sorted({'.'.join(k.split('.')[:1]) for k in state})
    return {'tensors': len(state), 'parameters': int(sum(v.numel() for v in state.values())),
            'dtypes': sorted({str(v.dtype) for v in state.values()}), 'topLevelGroups': groups,
            'absentFromCheckpoint': missing, 'absentAliasOf': {n: ABSENT_ALIAS_OF[n] for n in missing}, 'absentNote': KNOWN_ABSENT_NOTE}


def forbid_forward(model):
    def trip(module, args):
        raise ForwardForbidden('a forward pass was attempted where none is allowed')
    return model.register_forward_pre_hook(trip)


def construct(config: dict, weights_path) -> tuple:
    """CPU construction and strict weight load with the forward trip wire armed. Not inference."""
    model = build(config)
    model.eval()
    stats = load_weights(model, weights_path)
    forbid_forward(model)
    stats['device'] = str(next(model.parameters()).device)
    return model, stats


def infer(model, batch, device: str) -> dict:
    """One forward pass over all views jointly: (N,3,H,W) float32 -> processed-size outputs, batch dim removed."""
    x = torch.from_numpy(batch)[None].to(device)
    dtype = torch.bfloat16 if device.startswith('cuda') and torch.cuda.is_bf16_supported() else torch.float16
    with torch.inference_mode(), torch.autocast(device_type=x.device.type, dtype=dtype, enabled=x.device.type == 'cuda'):
        return run_network(model, x, lambda t: t[0].float().cpu().numpy())
