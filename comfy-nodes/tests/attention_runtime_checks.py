"""cockpit-attention v1-v4 against the ComfyUI under test, in their own process.

Not named test_*.py on purpose: it loads the packs into ComfyUI's global node registry
through ComfyUI's own loader, which the taps suite's discovery must not share.
tests/cockpit-attention-runtime.test.mjs runs it with the checkout's own venv:

  COMFY_DIR=<ComfyUI> $COMFY_DIR/venv/bin/python comfy-nodes/tests/attention_runtime_checks.py -v

CPU only, CUDA hidden, no model weights. Everything exercised is real code: ComfyUI's node
registry and loader, the packs' own source/identity guards, and LTX's CrossAttention with
ComfyUI's attention dispatch on a tiny LTXAV model. Nothing here is a measurement claim.
"""
from __future__ import annotations

import asyncio
import hashlib
import importlib
import os
import sys
import unittest
from unittest.mock import patch

COMFY_DIR = os.environ.get("COMFY_DIR") or os.path.join(os.path.expanduser("~"), "ComfyUI")
if not os.path.isfile(os.path.join(COMFY_DIR, "comfy", "samplers.py")):
    raise SystemExit(f"attention runtime checks need a ComfyUI checkout at {COMFY_DIR} (set COMFY_DIR)")
sys.path.insert(0, COMFY_DIR)

import torch  # noqa: E402

torch.set_num_threads(2)
import comfy.cli_args  # noqa: E402

comfy.cli_args.args.cpu = True
# The Spark's ComfyUI logs "Using pytorch attention". On CPU ComfyUI would otherwise pick
# attention_sub_quad, which the observer rightly refuses as an unmeasured backend.
comfy.cli_args.args.use_pytorch_cross_attention = True
_cuda_availability = torch.cuda.is_available
with patch("torch.cuda.is_available", return_value=False):
    import comfy.model_management  # noqa: E402,F401
    import comfy.model_patcher  # noqa: E402,F401
    import comfy.supported_models  # noqa: E402
    import nodes  # noqa: E402
    from comfy_kitchen.registry import registry as kitchen_registry  # noqa: E402
    assert kitchen_registry._compute_capability is None
assert torch.cuda.is_available is _cuda_availability

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PACKS = os.path.join(REPO, "comfy-nodes")
VERSIONS = (1, 2, 3, 4)
UNET_CONFIG = {  # the taps suite's tiny LTXAV
    "image_model": "ltxav", "in_channels": 128, "audio_in_channels": 128,
    "cross_attention_dim": 16, "audio_cross_attention_dim": 16, "attention_head_dim": 8, "audio_attention_head_dim": 8,
    "num_attention_heads": 2, "audio_num_attention_heads": 2, "caption_channels": 16, "num_layers": 3,
    "connector_attention_head_dim": 8, "connector_num_attention_heads": 2, "connector_num_layers": 1,
}


def _load():
    asyncio.run(nodes.init_extra_nodes(init_custom_nodes=False, init_api_nodes=False))
    for name in ["cockpit-taps", *(f"cockpit-attention-v{v}" for v in VERSIONS)]:
        assert asyncio.run(nodes.load_custom_node(os.path.join(PACKS, name))), f"{name} failed to load"
    return {v: _module(v, "bootstrap") for v in VERSIONS}


def _module(v, name):
    """ComfyUI v0.45.0 names a directory pack by its path (dots as _x_); find the pack's own submodule."""
    found = [m for k, m in sys.modules.items() if k.endswith(f"cockpit-attention-v{v}.{name}")]
    assert len(found) == 1, (v, name, len(found))
    return found[0]


BOOTSTRAPS = _load()


def _sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


class Sidecars(unittest.TestCase):
    def test_every_sidecar_binds_the_loaded_parent_and_this_comfyui(self):
        for v, b in BOOTSTRAPS.items():
            with self.subTest(version=v):
                parent = b.resolve_parent()
                self.assertEqual(os.path.realpath(parent.__file__), os.path.join(PACKS, "cockpit-taps", "taps.py"))
                self.assertEqual(parent.PACK_SHA256, b.PARENT_SHA)
                self.assertTrue(parent.hooked_sources_report()["match"], parent.hooked_sources_report()["mismatched"])
                rt = b.runtime(parent)  # every pinned witness source, nodes.py and the loaded CLIPTextEncode
                self.assertIs(rt.attention, sys.modules["comfy.ldm.lightricks.model"].CrossAttention)
                conditioning = _module(v, "conditioning")
                sources = conditioning.verify_runtime(parent, b.registry()["LTXVConditioning"])
                self.assertEqual(sources, conditioning.PINS)
                provenance = b.provenance(parent)
                self.assertEqual((provenance["name"], provenance["sha256"], provenance["parentPackSha256"]),
                                 (f"cockpit-attention-v{v}", b.PACK_SHA256, parent.PACK_SHA256))

    def test_the_observer_source_pins_are_this_comfyui(self):
        for v in VERSIONS:
            observer = _module(v, "observer")
            bridge = _module(v, "bridge")
            with self.subTest(version=v):
                self.assertEqual({rel: _sha(os.path.join(COMFY_DIR, rel)) for rel in observer.PINNED_SOURCES}, observer.PINNED_SOURCES)
                self.assertEqual({rel: _sha(os.path.join(COMFY_DIR, rel)) for rel in bridge.BRIDGE_PINNED_SOURCES}, bridge.BRIDGE_PINNED_SOURCES)
                self.assertEqual(bridge.PARENT_PRISM_PACK_SHA256, BOOTSTRAPS[v].PARENT_SHA)


def _tiny_model():
    config = comfy.supported_models.LTXAV(UNET_CONFIG)
    config.set_inference_dtype(torch.float32, None)
    model = config.get_model({}, device=torch.device("cpu"))
    generator = torch.Generator().manual_seed(0)
    with torch.no_grad():
        for _name, parameter in model.diffusion_model.named_parameters():
            parameter.copy_(torch.randn(parameter.shape, generator=generator) * 0.2)
    return model.diffusion_model


def _observer(v, model, rt):
    observer = _module(v, "observer")
    return observer.PictureTextObserver(
        model, rt.attention, block_index=0,
        selection={"evaluationIndex": 0, "callbackIndex": 0, "gridWitness": "cpu-fixture", "gridOrder": "t-y-x",
                   "queryGrid": [1, 2, 3], "queryRows": [0, 4]},
        identity={"promptId": "attention-runtime", "stage": "stage1"},
        mapping={"status": "resolved", "keyRows": 4, "groups": [{"columns": [0, 1]}], "bosColumns": [2], "registerColumns": [3]},
        source_hashes={rel: _sha(os.path.join(COMFY_DIR, rel)) for rel in observer.PINNED_SOURCES},
        pack={"name": f"cockpit-attention-v{v}"}, observer_sha256="0" * 64)


class ObserverOnTheRealAttention(unittest.TestCase):
    """LTX's own CrossAttention and ComfyUI's attention dispatch (AttentionTensorContainer,
    wrap_attn, preferred_attention, since v0.45.0) with the observer installed."""

    @classmethod
    def setUpClass(cls):
        cls.model = _tiny_model()
        cls.attn2 = cls.model.get_submodule("transformer_blocks.0.attn2")
        generator = torch.Generator().manual_seed(11)
        cls.x = torch.randn(1, 6, cls.attn2.to_q.in_features, generator=generator)
        cls.context = torch.randn(1, 4, cls.attn2.to_k.in_features, generator=generator)

    def _forward(self):
        with torch.no_grad():
            return self.attn2(self.x, self.context, transformer_options={})

    def test_an_observed_call_returns_the_production_bytes_and_records_attention_pytorch(self):
        reference = self._forward()
        for v in VERSIONS:
            with self.subTest(version=v):
                rt = BOOTSTRAPS[v].runtime(BOOTSTRAPS[v].resolve_parent())
                obs = _observer(v, self.model, rt)
                with obs.real_evaluation(0, pass_kind="real"):
                    observed = self._forward()
                self.assertTrue(torch.equal(observed, reference), "the observer changed the attention output")
                self.assertEqual((obs.calls, obs.backend_calls, obs.status), (1, 1, "pending"), obs.reason)
                actual = obs.pending["actual"]
                self.assertEqual((actual["backend"], actual["heads"], actual["queryRowsTotal"], actual["keyRows"]),
                                 ("attention_pytorch", self.attn2.heads, 6, 4))
                self.assertEqual(list(obs.pending["tensors"]["selected_queries"].shape), [1, 2, self.attn2.to_q.out_features])

    def test_a_block_with_a_configured_attention_backend_is_refused_and_still_runs_its_kernel(self):
        preferred = self.attn2.comfy_attention
        calls = []

        def configured(q, k, v, heads, **kwargs):
            calls.append(heads)
            return sys.modules["comfy.ldm.modules.attention"].attention_pytorch(q, k, v, heads, **kwargs)

        self.assertIsNone(preferred.function, "the tiny model must start on the default dispatch")
        preferred.function = configured
        try:
            for v in VERSIONS:
                with self.subTest(version=v):
                    calls.clear()
                    rt = BOOTSTRAPS[v].runtime(BOOTSTRAPS[v].resolve_parent())
                    obs = _observer(v, self.model, rt)
                    with obs.real_evaluation(0, pass_kind="real"):
                        self._forward()
                    self.assertEqual((obs.status, obs.reason, obs.backend_calls), ("unresolved", "target block prefers a configured attention backend", 0))
                    self.assertEqual(calls, [self.attn2.heads], "the production path must still run the configured kernel")
        finally:
            preferred.function = None


if __name__ == "__main__":
    unittest.main()
