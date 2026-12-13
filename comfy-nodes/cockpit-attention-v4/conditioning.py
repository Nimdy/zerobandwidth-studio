"""One observed LTXVConditioning transformation; transparent, bounded and prompt-local."""
from dataclasses import dataclass
import json
import math
from pathlib import Path
import sys
import torch
from comfy_api.latest import io

PINS = {
    'comfy_extras/nodes_lt.py': '09ddb30d42244d64ae72e9c64261d1a6b4c512afe0570372222c43dbebd64243',
    'node_helpers.py': '22317a033cce556331bfedc5f4ab6c2833184fd2bbdf9496c9182a4973a7098a',
    'comfy_api/latest/_io.py': 'c2a5aded4895a1adf1acb2df6c011fdfb74e15b0d4fd331ec00ea7562d91d91d',
    'comfy_api/internal/__init__.py': '50786f7e2ebc910ed9becddf066e92d7924b7f6080189651067bbcd839e8a410',
}
MAX_BYTES = 64 * 1024 * 1024


def owner():
    from . import bootstrap
    return bootstrap


def need(ok, reason):
    if not ok:
        raise ValueError(reason)


def scalar(value):
    need(type(value) in (int, float) and math.isfinite(value) and 0 <= value <= 1000, 'unsupported frame rate')
    return (type(value).__name__, value)


def tensor_stamp(value):
    need(type(value) is torch.Tensor and value.layout == torch.strided, 'unsupported tensor')
    need(value.numel() * value.element_size() <= MAX_BYTES, 'tensor exceeds witness byte bound')
    stamp = owner().bridge.stamp(value)
    return json.dumps({**stamp, 'device': str(value.device), 'stride': list(value.stride()), 'offset': value.storage_offset()}, sort_keys=True)


@dataclass(frozen=True, eq=False)
class Snapshot:
    container: object
    entry: object
    metadata: object
    tensor: object
    tensor_stamp: str
    # Sorted supported keys, original references and immutable bounded byte stamps.
    leaves: tuple

    def verify(self, value):
        need(value is self.container, 'conditioning container changed')
        now = snapshot(value)
        need(now.entry is self.entry and now.metadata is self.metadata and now.tensor is self.tensor, 'conditioning member identity changed')
        need(now.tensor_stamp == self.tensor_stamp and len(now.leaves) == len(self.leaves), 'conditioning bytes or keys changed')
        for old, new in zip(self.leaves, now.leaves):
            need(old[0] == new[0] and old[1] is new[1] and old[2] == new[2], 'conditioning metadata changed')

    def facts(self):
        return {'entries': 1, 'embedding': json.loads(self.tensor_stamp), 'metadata': {key: json.loads(stamp) for key, _value, stamp in self.leaves}}


def snapshot(value):
    need(type(value) is list and len(value) == 1, 'multiple or foreign conditioning containers unsupported')
    entry = value[0]
    need(type(entry) is list and len(entry) == 2 and type(entry[1]) is dict, 'conditioning entry or metadata unsupported')
    tensor, metadata = entry
    need(len(metadata) <= 3 and all(type(key) is str for key in metadata), 'metadata key count or types unsupported')
    need(metadata.get('unprocessed_ltxav_embeds') is True, 'unprocessed flag missing')
    need(set(metadata) <= {'unprocessed_ltxav_embeds', 'pooled_output', 'frame_rate'}, 'unknown conditioning metadata')
    leaves = []
    total = tensor.numel() * tensor.element_size() if type(tensor) is torch.Tensor else MAX_BYTES + 1
    for key in sorted(metadata):
        leaf = metadata[key]
        if key == 'unprocessed_ltxav_embeds':
            stamp = json.dumps({'bool': True})
        elif key == 'frame_rate':
            stamp = json.dumps({'number': scalar(leaf)})
        elif leaf is None:
            stamp = json.dumps({'null': True})
        else:
            stamp = tensor_stamp(leaf)
            total += leaf.numel() * leaf.element_size()
        leaves.append((key, leaf, stamp))
    need(total <= MAX_BYTES, 'combined conditioning exceeds witness byte bound')
    return Snapshot(value, entry, metadata, tensor, tensor_stamp(tensor), tuple(leaves))


def root_snapshot(ticket):
    """Called once immediately after the original encode; never replaces its origin."""
    try:
        ticket.conditioning_snapshot = snapshot(ticket.conditioning)
    except Exception:
        ticket.conditioning_snapshot = None


def verify_runtime(parent, cls):
    b = owner()
    root = Path(parent.comfyui_root())
    raw = {name: b.bounded(root / name) for name in PINS}
    need(all(b.sha(raw[name]) == value for name, value in PINS.items()), 'conditioning source/helper/API bytes differ')
    module = sys.modules.get(cls.__module__)
    need(module is not None and getattr(module, 'LTXVConditioning', None) is cls and Path(module.__file__).resolve() == (root / 'comfy_extras/nodes_lt.py').resolve(), 'mapped conditioning owner differs')
    need(issubclass(cls, io.ComfyNode), 'mapped conditioning is not V3')
    b.verify_class(cls, b.code_at(compile(raw['comfy_extras/nodes_lt.py'], module.__file__, 'exec', dont_inherit=True), 'LTXVConditioning'), module.__dict__)
    helper = module.node_helpers
    need(sys.modules.get('node_helpers') is helper and Path(helper.__file__).resolve() == (root / 'node_helpers.py').resolve(), 'conditioning helper owner differs')
    b.check_function(helper.conditioning_set_values, b.code_at(compile(raw['node_helpers.py'], helper.__file__, 'exec', dont_inherit=True), 'conditioning_set_values'), helper.__dict__)
    api = sys.modules.get(io.NodeOutput.__module__)
    need(api is not None and module.io.NodeOutput is io.NodeOutput and Path(api.__file__).resolve() == (root / 'comfy_api/latest/_io.py').resolve(), 'NodeOutput API owner differs')
    code = compile(raw['comfy_api/latest/_io.py'], api.__file__, 'exec', dont_inherit=True)
    for name in ('__init__', '__getitem__'):
        b.check_function(getattr(io.NodeOutput, name), b.code_at(code, 'NodeOutput', name), api.__dict__)
    b.check_function(io.NodeOutput.result.fget, b.code_at(code, 'NodeOutput', 'result'), api.__dict__)
    b.check_function(io.ComfyNode.EXECUTE_NORMALIZED.__func__, b.code_at(code, '_ComfyNodeBaseInternal', 'EXECUTE_NORMALIZED'), api.__dict__)
    return dict(PINS)


@dataclass(frozen=True, eq=False)
class Transformation:
    origin: tuple
    pack_json: str
    sources_json: str
    before: Snapshot
    after: Snapshot
    fps: object
    fps_stamp: tuple

    def verify(self, ticket, positive, parent):
        b = owner()
        need(parent.current_prompt()[0] == self.origin[0] == ticket.origin[0], 'conditioning transform prompt differs')
        need(json.dumps(b.provenance(parent), sort_keys=True) == self.pack_json, 'conditioning pack changed')
        need(verify_runtime(parent, b.registry()['LTXVConditioning']) == json.loads(self.sources_json), 'conditioning source witness changed')
        need(ticket.conditioning is self.before.container and ticket.conditioning_snapshot is not None, 'encoder origin replaced')
        ticket.conditioning_snapshot.verify(ticket.conditioning)
        self.before.verify(ticket.conditioning)
        self.after.verify(positive)
        need(self.after.metadata['frame_rate'] is self.fps and scalar(self.after.metadata['frame_rate']) == self.fps_stamp, 'frame rate changed')

    def facts(self):
        return {'schema': 'cockpit-ltxv-conditioning/v1', 'promptId': self.origin[0], 'nodeId': self.origin[1], 'sources': json.loads(self.sources_json), 'frameRate': {'type': self.fps_stamp[0], 'value': self.fps_stamp[1]}, 'input': self.before.facts(), 'positiveOutput': self.after.facts(), 'negative': 'nonmutation checked; no negative token provenance'}


def binding(ticket, positive, parent):
    """Only direct original or the exact positive output of this one observed call."""
    if positive is ticket.conditioning:
        need(ticket.conditioning_snapshot is not None, 'encoder metadata snapshot unavailable')
        ticket.conditioning_snapshot.verify(positive)
        return {'kind': 'direct-encoder'}
    need(ticket.conditioning_transform_attempts == 1 and isinstance(ticket.conditioning_transform, Transformation), ticket.conditioning_transform_reason or 'conditioning has no observed transformation')
    ticket.conditioning_transform.verify(ticket, positive, parent)
    return {'kind': 'observed-ltxv-conditioning', **ticket.conditioning_transform.facts()}


def observe_once(positive, negative, frame_rate, ticket):
    b = owner()
    # Missing original registration is an actual execution failure, not a substitute implementation.
    original = b.registry().get('LTXVConditioning')
    need(isinstance(original, type) and callable(getattr(original, 'execute', None)), 'mapped original LTXVConditioning unavailable')
    before = negative_before = provenance = sources = origin = None
    try:
        need(isinstance(ticket, b.Ticket), 'encoder ticket unavailable')
        ticket.conditioning_transform_attempts = min(ticket.conditioning_transform_attempts + 1, 2)
        need(ticket.conditioning_transform_attempts == 1, 'repeated conditioning transformation')
        parent = b.resolve_parent()
        sources = verify_runtime(parent, original)
        origin = parent.current_prompt()
        need(ticket.status() == 'witnessed', 'encoder witness unresolved: ' + b.encoder_reason(ticket))
        need(ticket.origin[0] == origin[0], 'conditioning ticket belongs to another prompt')
        provenance = b.provenance(parent)
        need(ticket.pack == provenance and positive is ticket.conditioning, 'conditioning input is not original encoder output')
        need(ticket.conditioning_snapshot is not None, 'encoder snapshot unavailable')
        ticket.conditioning_snapshot.verify(positive)
        scalar(frame_rate)
        before, negative_before = snapshot(positive), snapshot(negative)
    except Exception as error:
        if isinstance(ticket, b.Ticket):
            ticket.conditioning_transform = None
            ticket.conditioning_transform_reason = str(error)
        before = None
    # Deliberately outside the observation catch: exact original error, no retry.
    result = original.execute(positive, negative, frame_rate)
    if before is not None:
        try:
            need(type(result) is io.NodeOutput and len(result.args) == 2 and result.ui is None and result.expand is None and result.block_execution is None, 'original return shape differs')
            before.verify(positive)
            negative_before.verify(negative)
            output = snapshot(result[0])
            negative_output = snapshot(result[1])
            need(result[0] is not result[1], 'positive/negative containers coalesced')
            for source, changed in ((before, output), (negative_before, negative_output)):
                need(changed.container is not source.container and changed.entry is not source.entry and changed.metadata is not source.metadata and changed.tensor is source.tensor and changed.tensor_stamp == source.tensor_stamp, 'conditioning transform identity differs')
                need(set(changed.metadata) == set(source.metadata) | {'frame_rate'} and changed.metadata['frame_rate'] is frame_rate, 'conditioning transform assignment differs')
                for key, value, stamp in source.leaves:
                    if key != 'frame_rate':
                        actual = next(v for v in changed.leaves if v[0] == key)
                        need(actual[1] is value and actual[2] == stamp, 'conditioning transform changed other metadata')
            ticket.conditioning_transform = Transformation(tuple(origin), json.dumps(provenance, sort_keys=True), json.dumps(sources, sort_keys=True), before, output, frame_rate, scalar(frame_rate))
            ticket.conditioning_transform_reason = None
        except Exception as error:
            ticket.conditioning_transform = None
            ticket.conditioning_transform_reason = str(error)
    return result


class CockpitAttentionConditioningV4(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(node_id='CockpitAttentionConditioningV4', display_name='Cockpit Attention Conditioning v4 (research)', category='cockpit/attention-v4',
            inputs=[io.Conditioning.Input('positive'), io.Conditioning.Input('negative'), io.Float.Input('frame_rate', default=25.0, min=0.0, max=1000.0, step=0.01), io.Custom('COCKPIT_ATTENTION_TICKET_V4').Input('ticket')],
            outputs=[io.Conditioning.Output(display_name='positive'), io.Conditioning.Output(display_name='negative')])

    @classmethod
    def execute(cls, positive, negative, frame_rate, ticket) -> io.NodeOutput:
        return observe_once(positive, negative, frame_rate, ticket)
