"""cockpit-taps against the REAL ComfyUI sampler, on CPU.

Nothing here is a mock of ComfyUI. A tiny LTXAV (three blocks, random weights,
the real comfy.ldm.lightricks.av_model code) is sampled through the real
SamplerCustomAdvanced node, CFGGuider, KSAMPLER euler_ancestral and nested
audio-video latent, exactly the path the house two-stage graph takes (nodes
1022/1023 and 1110/1111), with an i2v-style denoise mask. The ComfyUI under
test must be byte-identical to the Spark's for every source the pack hooks
(test_00). What this CANNOT show: that the 22B INT8 model on the GB10 decodes a
tapped take to the same pixels as its untapped twin. That is the parity gate's
job, on the GPU.

Run:  $COMFY_DIR/venv/bin/python -m unittest discover -s comfy-nodes/tests -v
(COMFY_DIR defaults to ~/ComfyUI). CUDA is hidden; nothing touches a GPU.

Break-tested 2026-09-27, each guard removed in turn (see the npm wrapper,
tests/cockpit-taps-node-pack.test.mjs, for the list and what failed).
"""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import hashlib  # noqa: E402
import importlib.util  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import random  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402
from unittest.mock import patch  # noqa: E402

os.environ["CUDA_VISIBLE_DEVICES"] = ""
COMFY_DIR = os.environ.get("COMFY_DIR") or os.path.join(os.path.expanduser("~"), "ComfyUI")
if not os.path.isfile(os.path.join(COMFY_DIR, "comfy", "samplers.py")):
    raise SystemExit(f"cockpit-taps tests need a ComfyUI checkout at {COMFY_DIR} (set COMFY_DIR)")
sys.path.insert(0, COMFY_DIR)

import torch  # noqa: E402

torch.set_num_threads(2)

import comfy.cli_args  # noqa: E402

comfy.cli_args.args.cpu = True

_cuda_availability = torch.cuda.is_available
# The CPU fixture declares unavailable capability without probing a real driver.
# Restore the ordinary suite's denial immediately after dependency imports.
with patch("torch.cuda.is_available", return_value=False):
    import comfy.model_management  # noqa: E402,F401
    import comfy.model_patcher  # noqa: E402
    import comfy.nested_tensor  # noqa: E402
    import comfy.samplers  # noqa: E402
    import comfy.supported_models  # noqa: E402
    import comfy_extras.nodes_custom_sampler as ncs  # noqa: E402
    import folder_paths  # noqa: E402
    # Eager CPU dispatch reads this cached metadata later while sampling.
    # Prime the CPU fixture's unavailable capability before restoring denial.
    from comfy_kitchen.registry import registry as kitchen_registry
    assert kitchen_registry._compute_capability is None
assert torch.cuda.is_available is _cuda_availability
import numpy as np  # noqa: E402
from comfy_execution.utils import CurrentNodeContext  # noqa: E402
from safetensors.torch import load_file  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PACK_DIR = os.path.join(REPO, "comfy-nodes", "cockpit-taps")

_spec = importlib.util.spec_from_file_location(
    "cockpit_taps_under_test", os.path.join(PACK_DIR, "__init__.py"), submodule_search_locations=[PACK_DIR]
)
pack = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = pack
_spec.loader.exec_module(pack)
taps = sys.modules["cockpit_taps_under_test.taps"]
pack_hash = sys.modules["cockpit_taps_under_test.pack_hash"]

# ---------------------------------------------------------------- the model

UNET_CONFIG = {
    "image_model": "ltxav",
    "in_channels": 128, "audio_in_channels": 128,
    "cross_attention_dim": 16, "audio_cross_attention_dim": 16,
    "attention_head_dim": 8, "audio_attention_head_dim": 8,
    "num_attention_heads": 2, "audio_num_attention_heads": 2,
    "caption_channels": 16, "num_layers": 3,
    "connector_attention_head_dim": 8, "connector_num_attention_heads": 2, "connector_num_layers": 1,
}


def _build_patcher():
    config = comfy.supported_models.LTXAV(UNET_CONFIG)
    config.set_inference_dtype(torch.float32, None)
    model = config.get_model({}, device=torch.device("cpu"))
    generator = torch.Generator().manual_seed(0)
    with torch.no_grad():
        for _name, parameter in model.diffusion_model.named_parameters():
            parameter.copy_(torch.randn(parameter.shape, generator=generator) * 0.2)
    return comfy.model_patcher.ModelPatcher(model, load_device=torch.device("cpu"), offload_device=torch.device("cpu"))


PATCHER = _build_patcher()
DIFFUSION_MODEL = PATCHER.model.diffusion_model


def _cond(seed):
    generator = torch.Generator().manual_seed(seed)
    return [[torch.randn(1, 6, 32, generator=generator), {"frame_rate": 24.0}]]


POSITIVE, NEGATIVE, UNPROMPTED = _cond(1), _cond(2), _cond(3)
SIGMAS = torch.tensor([1.0, 0.99375, 0.9875, 0.909375, 0.725, 0.421875, 0.0])  # the house stage-1 tail
STEPS = len(SIGMAS) - 1
SAMPLER = ncs.KSamplerSelect.execute("euler_ancestral").result[0]


def _latent(audio_pinned=False, av=True):
    """i2v: the start picture's latent written into frame 0 and that frame held
    at 0.3, which is what LTXVImgToVideoInplace leaves. So the latent of every
    real take is NON-ZERO, and ObservingGuider.inner_sample takes its
    process_latent_in branch for the UNPROMPTED arm's conds, as production's
    own process_conds call does (samplers.py:1223-1226). Audio free.
    a2v: the audio stream pinned as well (SetLatentNoiseMask 0)."""
    video = torch.zeros(1, 128, 3, 4, 6)
    video[:, :, 0] = torch.randn(1, 128, 4, 6, generator=torch.Generator().manual_seed(7))
    vmask = torch.ones(1, 1, 3, 4, 6)
    vmask[:, :, 0] = 0.3
    if not av:
        return {"samples": video, "noise_mask": vmask}
    audio = torch.zeros(1, 8, 5, 16)
    if audio_pinned:
        audio = torch.randn(1, 8, 5, 16, generator=torch.Generator().manual_seed(9))
    amask = torch.zeros(1, 1, 5, 16) if audio_pinned else torch.ones(1, 1, 5, 16)
    return {
        "samples": comfy.nested_tensor.NestedTensor([video, audio]),
        "noise_mask": comfy.nested_tensor.NestedTensor([vmask, amask]),
    }


def _run(guider, prompt="prompt-a", node="1023", seed=42, latent=None):
    with CurrentNodeContext(prompt, node):
        out = ncs.SamplerCustomAdvanced.execute(ncs.Noise_RandomNoise(seed), guider, SAMPLER, SIGMAS, latent or _latent())
    return out.result


def _plain_guider():
    return ncs.CFGGuider.execute(PATCHER, POSITIVE, NEGATIVE, 1.0).result[0]


def _observing(**kw):
    args = dict(
        cfg=1.0, label="stage1", arm_deaf=False, arm_mute=False, arm_unprompted=False, arm_negative=False,
        arm_probe=False, probe_blocks="1", record_real=True, real_pass=taps.REAL_PASS_ALONE, unprompted=UNPROMPTED,
    )
    args.update(kw)
    return taps.CockpitObservingGuider().get_guider(PATCHER, POSITIVE, NEGATIVE, **args)[0]


ALL_ARMS = dict(arm_deaf=True, arm_mute=True, arm_unprompted=True, arm_negative=True, arm_probe=True)


def _tensors(result):
    samples = result[0]["samples"]
    return [t.clone() for t in samples.unbind()] if getattr(samples, "is_nested", False) else [samples.clone()]


def _denoised(result):
    samples = result[1]["samples"]
    return [t.clone() for t in samples.unbind()] if getattr(samples, "is_nested", False) else [samples.clone()]


def _same(a, b):
    return len(a) == len(b) and all(taps.bytes_equal(x, y) for x, y in zip(a, b))


class _Forwards:
    """Every forward of the diffusion model: batch size, switches, context."""

    def __init__(self):
        self.calls = []

    def __enter__(self):
        def hook(_module, args, kwargs):
            options = kwargs.get("transformer_options", {}) or {}
            context = kwargs.get("context")
            digest = hashlib.sha1(context.detach().contiguous().numpy().tobytes()).hexdigest()[:12] if context is not None else None
            x = args[0][0] if isinstance(args[0], (list, tuple)) else args[0]  # LTXAV hands (video, audio)
            self.calls.append({
                "batch": int(x.shape[0]),
                "a2v": options.get("a2v_cross_attn", True),
                "v2a": options.get("v2a_cross_attn", True),
                "stg": tuple(sorted(options.get("stg_self_attn_blocks", ()))),
                "context": digest,
            })
        self.handle = DIFFUSION_MODEL.register_forward_pre_hook(hook, with_kwargs=True)
        return self

    def __exit__(self, *exc):
        self.handle.remove()


class _Baseline(comfy.samplers.CFGGuider):
    """Production's CFGGuider, keeping a copy of each prediction it returns."""

    def __init__(self, patcher):
        super().__init__(patcher)
        self.predictions = []

    def predict_noise(self, x, timestep, model_options={}, seed=None):
        out = super().predict_noise(x, timestep, model_options, seed)
        self.predictions.append(out.detach().to("cpu", copy=True))
        return out


def _baseline_predictions(latent=None):
    guider = _Baseline(PATCHER)
    guider.set_conds(POSITIVE, NEGATIVE)
    guider.set_cfg(1.0)
    result = _run(guider, prompt="baseline", latent=latent)
    return guider.predictions, result


def _stream_dir(prompt, label, stream):
    return os.path.join(taps.taps_root(), taps.session_name(prompt), label, stream)


def _load(prompt, label, stream, name):
    return load_file(os.path.join(_stream_dir(prompt, label, stream), name + ".safetensors"))


def _index(prompt, label, stream):
    with open(os.path.join(_stream_dir(prompt, label, stream), "index.json"), encoding="utf-8") as handle:
        return json.load(handle)


class TapTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="cockpit-taps-test-")
        self._previous_output = folder_paths.get_output_directory()
        folder_paths.set_output_directory(self.tmp)
        self._previous_budget = os.environ.pop("COCKPIT_TAPS_MAX_BYTES", None)

    def tearDown(self):
        folder_paths.set_output_directory(self._previous_output)
        if self._previous_budget is not None:
            os.environ["COCKPIT_TAPS_MAX_BYTES"] = self._previous_budget
        else:
            os.environ.pop("COCKPIT_TAPS_MAX_BYTES", None)
        shutil.rmtree(self.tmp, ignore_errors=True)


class HookedSources(unittest.TestCase):
    def test_00_the_comfyui_under_test_is_byte_identical_to_the_sparks_for_every_hooked_source(self):
        report = taps.hooked_sources_report()
        self.assertTrue(report["match"], report["mismatched"])
        self.assertEqual(report["checked"], 15)


class WritableModels(TapTestCase):
    """ComfyUI v0.45.0 runs the sampler inside model_patcher.writable_models(self.conds, ...)
    (samplers.py:1237). Two facts keep that out of an LTX take, and both are held here
    against the real classes, not a description of them."""

    def test_ltxav_keeps_the_base_writable_model_so_the_context_is_a_no_op(self):
        # Only a model that overrides get_writable_model (Qwen Image 2.1's prefix cache) is
        # handed a writable copy. If LTXAV ever gains one, the real pass would run on a model
        # sized from conds this pack must then review: this test fails first.
        self.assertIs(comfy.model_base.LTXAV.get_writable_model, comfy.model_base.BaseModel.get_writable_model)
        self.assertIsNone(PATCHER.model.get_writable_model({}, (1,), {}, torch.device("cpu")))

    def test_the_arms_conds_are_never_handed_to_writable_models(self):
        # The UNPROMPTED arm's cond is processed apart (ObservingGuider.inner_sample) for the
        # memory estimate; the same separation must hold for the conds writable_models sees.
        seen = []
        real = comfy.model_patcher.ModelPatcher.writable_models

        def spy(patcher, conds, noise_shape, model_options):
            seen.append(sorted(conds))
            return real(patcher, conds, noise_shape, model_options)

        with patch.object(comfy.model_patcher.ModelPatcher, "writable_models", spy):
            _run(_observing(**ALL_ARMS), prompt="writable-models")
        self.assertEqual(seen, [["negative", "positive"]])


class LatentTap(TapTestCase):
    def test_the_tap_changes_no_output_byte_and_records_every_step_video_and_audio(self):
        baseline = _run(_plain_guider(), prompt="baseline")

        # The same steps, recorded by a callback of our own, to compare the tap's copies against.
        seen = []
        guider = _plain_guider()
        noise = ncs.Noise_RandomNoise(42).generate_noise(_latent())
        latent = _latent()
        guider.sample(noise, latent["samples"], SAMPLER, SIGMAS, denoise_mask=latent["noise_mask"],
                      callback=lambda step, x0, x, total: seen.append((step, [t.clone() for t in x0.unbind()], [t.clone() for t in x.unbind()])),
                      disable_pbar=True, seed=42)

        tapped = taps.CockpitLatentTap().tap(_plain_guider(), "stage1")[0]
        result = _run(tapped, prompt="tapped")
        self.assertTrue(_same(_tensors(result), _tensors(baseline)), "the tap changed the sampler's output")
        self.assertTrue(_same(_denoised(result), _denoised(baseline)), "the tap changed denoised_output")

        index = _index("tapped", "stage1", "tap")
        self.assertTrue(index["complete"])
        self.assertEqual([f["name"] for f in index["files"]], [f"step-{i:03d}" for i in range(STEPS)] + ["final"])
        self.assertEqual(index["sigmas"], [float(s) for s in SIGMAS.tolist()])
        for step, x0_parts, x_parts in seen:
            saved = _load("tapped", "stage1", "tap", f"step-{step:03d}")
            self.assertEqual(sorted(saved), ["x/audio", "x/video", "x0/audio", "x0/video"])
            self.assertTrue(_same([saved["x0/video"], saved["x0/audio"]], x0_parts), f"x0 at step {step}")
            self.assertTrue(_same([saved["x/video"], saved["x/audio"]], x_parts), f"x at step {step}")
            self.assertEqual(tuple(saved["x0/video"].shape), (1, 128, 3, 4, 6), "every video frame")
            self.assertEqual(tuple(saved["x0/audio"].shape), (1, 8, 5, 16), "the whole audio stream")
        final = _load("tapped", "stage1", "tap", "final")
        self.assertTrue(_same([final["samples/video"], final["samples/audio"]], _tensors(baseline)))

    def test_the_tap_passes_the_original_callback_the_same_objects(self):
        handed = []
        tapped = taps.TappedGuider(_plain_guider(), "stage1")
        latent = _latent()
        noise = ncs.Noise_RandomNoise(42).generate_noise(latent)
        with CurrentNodeContext("callback", "1023"):
            tapped.sample(noise, latent["samples"], SAMPLER, SIGMAS, denoise_mask=latent["noise_mask"],
                          callback=lambda step, x0, x, total: handed.append((step, total)), disable_pbar=True, seed=42)
        self.assertEqual(handed, [(i, STEPS) for i in range(STEPS)])


class ObservingGuiderRealPass(TapTestCase):
    def test_a_pure_observer_is_production_forward_for_forward(self):
        predictions, baseline = _baseline_predictions()
        with _Forwards() as forwards:
            result = _run(taps.CockpitLatentTap().tap(_observing(), "stage1-tap")[0], prompt="observer")
        self.assertTrue(_same(_tensors(result), _tensors(baseline)))
        self.assertEqual(len(forwards.calls), STEPS, "one forward per step, as production")
        self.assertTrue(all(c["batch"] == 1 and c["a2v"] and c["v2a"] and c["stg"] == () for c in forwards.calls))
        for i, prediction in enumerate(predictions):
            saved = _load("observer", "stage1", "arm-real", f"eval-{i:03d}")
            video, audio = comfy.utils.unpack_latents(prediction, [(1, 128, 3, 4, 6), (1, 8, 5, 16)])
            self.assertTrue(_same([saved["pred/video"], saved["pred/audio"]], [video, audio]), f"real prediction {i}")

    def test_all_five_arms_leave_the_real_pass_and_the_output_alone_and_run_one_at_a_time(self):
        predictions, baseline = _baseline_predictions()
        with _Forwards() as forwards:
            result = _run(_observing(**ALL_ARMS), prompt="arms")
        self.assertTrue(_same(_tensors(result), _tensors(baseline)), "the arms changed the take")
        self.assertTrue(_same(_denoised(result), _denoised(baseline)))

        self.assertEqual(len(forwards.calls), STEPS * 6)
        self.assertTrue(all(c["batch"] == 1 for c in forwards.calls), "every pass alone: nothing batched with the real one")
        order = ["real", "deaf", "mute", "unprompted", "negative", "probe"]
        contexts = {name: set() for name in order}
        for step in range(STEPS):
            group = dict(zip(order, forwards.calls[step * 6:(step + 1) * 6]))
            self.assertEqual((group["real"]["a2v"], group["real"]["v2a"], group["real"]["stg"]), (True, True, ()), "the real pass carries no arm switch")
            self.assertEqual((group["deaf"]["a2v"], group["deaf"]["v2a"]), (False, True))
            self.assertEqual((group["mute"]["a2v"], group["mute"]["v2a"]), (True, False))
            self.assertEqual(group["probe"]["stg"], (1,))
            for name in ("unprompted", "negative"):
                self.assertEqual((group[name]["a2v"], group[name]["v2a"], group[name]["stg"]), (True, True, ()))
            for name in order:
                contexts[name].add(group[name]["context"])
        for name in order:
            self.assertEqual(len(contexts[name]), 1, f"{name} kept one conditioning")
        self.assertEqual(contexts["real"], contexts["deaf"])
        self.assertEqual(contexts["real"], contexts["probe"])
        self.assertEqual(len({*contexts["real"], *contexts["unprompted"], *contexts["negative"]}), 3, "three different texts")

        for i, prediction in enumerate(predictions):
            real = _load("arms", "stage1", "arm-real", f"eval-{i:03d}")
            video, audio = comfy.utils.unpack_latents(prediction, [(1, 128, 3, 4, 6), (1, 8, 5, 16)])
            self.assertTrue(_same([real["pred/video"], real["pred/audio"]], [video, audio]))

    def test_every_arm_actually_moves_the_prediction(self):
        _run(_observing(**ALL_ARMS), prompt="moves")
        for i in range(STEPS):
            real = _load("moves", "stage1", "arm-real", f"eval-{i:03d}")
            deaf = _load("moves", "stage1", "arm-deaf", f"eval-{i:03d}")
            mute = _load("moves", "stage1", "arm-mute", f"eval-{i:03d}")
            self.assertFalse(taps.bytes_equal(deaf["pred/video"], real["pred/video"]), "DEAF must change what the picture predicts")
            self.assertFalse(taps.bytes_equal(mute["pred/audio"], real["pred/audio"]), "MUTE must change what the sound predicts")
            for arm in ("unprompted", "negative", "probe"):
                other = _load("moves", "stage1", f"arm-{arm}", f"eval-{i:03d}")
                self.assertFalse(taps.bytes_equal(other["pred/video"], real["pred/video"]), f"{arm} at eval {i}")

    def test_an_a2v_take_with_the_audio_pinned_is_unchanged_too(self):
        _predictions, baseline = _baseline_predictions(latent=_latent(audio_pinned=True))
        result = _run(_observing(arm_deaf=True, arm_mute=True), prompt="a2v", latent=_latent(audio_pinned=True))
        self.assertTrue(_same(_tensors(result), _tensors(baseline)))

    def test_no_random_numbers_are_drawn_by_the_arms(self):
        # The node path seeds torch's GLOBAL generator itself (comfy/sample.py:27), so
        # compare the state a plain run leaves with the state an all-arms run leaves.
        random.seed(5)
        np.random.seed(5)
        _run(_plain_guider(), prompt="rng-plain")
        plain = (torch.get_rng_state(), random.getstate(), np.random.get_state()[1].copy())
        random.seed(5)
        np.random.seed(5)
        _run(_observing(**ALL_ARMS), prompt="rng-arms")
        arms = (torch.get_rng_state(), random.getstate(), np.random.get_state()[1].copy())
        self.assertTrue(torch.equal(plain[0], arms[0]), "torch's global RNG moved")
        self.assertEqual(plain[1], arms[1], "Python's RNG moved")
        self.assertTrue((plain[2] == arms[2]).all(), "NumPy's RNG moved")

    def test_arm_options_are_rebuilt_and_nothing_leaks_back(self):
        marker = torch.zeros(1)
        original = {"transformer_options": {"patches": {"a": [1, 2]}, "sample_sigmas": marker}, "list": [{"k": 1}], "tuple": ({"t": 1},)}
        clone = taps.clone_options(original)
        clone["transformer_options"]["a2v_cross_attn"] = False
        clone["transformer_options"]["patches"]["a"].append(3)
        clone["list"][0]["k"] = 2
        clone["tuple"][0]["t"] = 2
        self.assertEqual(original, {"transformer_options": {"patches": {"a": [1, 2]}, "sample_sigmas": marker}, "list": [{"k": 1}], "tuple": ({"t": 1},)})
        self.assertIs(clone["transformer_options"]["sample_sigmas"], marker, "leaves are shared, never copied")

        _run(_observing(**ALL_ARMS), prompt="leak")
        options = PATCHER.model_options.get("transformer_options", {})
        for key in ("a2v_cross_attn", "v2a_cross_attn", "stg_self_attn_blocks"):
            self.assertNotIn(key, options, f"{key} leaked into the model's own options")


class Guards(TapTestCase):
    """Each runtime guard, tripped on purpose. A guard that cannot fail is worse than none."""

    def _mischief(self, act):
        guider = _observing(arm_deaf=True)
        original = guider._observe

        def observe(eval_index, x, timestep, model_options, seed, real, real_host, batched):
            original(eval_index, x, timestep, model_options, seed, real, real_host, batched)
            act(x, real)

        guider._observe = observe
        return guider

    def test_an_arm_that_draws_a_torch_random_number_is_refused(self):
        with self.assertRaisesRegex(taps.TapGuardError, "torch_cpu"):
            _run(self._mischief(lambda x, real: torch.rand(1)), prompt="g1")

    def test_an_arm_that_draws_a_python_random_number_is_refused(self):
        with self.assertRaisesRegex(taps.TapGuardError, "python"):
            _run(self._mischief(lambda x, real: random.random()), prompt="g2")

    def test_an_arm_that_writes_into_the_sampler_state_is_refused(self):
        with self.assertRaisesRegex(taps.TapGuardError, "sampler state"):
            _run(self._mischief(lambda x, real: x.add_(1.0)), prompt="g3")

    def test_an_arm_that_writes_into_the_real_prediction_is_refused(self):
        with self.assertRaisesRegex(taps.TapGuardError, "real prediction"):
            _run(self._mischief(lambda x, real: real.mul_(2.0)), prompt="g4")

    def test_bytes_equal_is_bitwise(self):
        nan = torch.tensor([float("nan")])
        self.assertTrue(taps.bytes_equal(nan, nan.clone()), "a NaN is unchanged when its bits are")
        self.assertFalse(taps.bytes_equal(torch.tensor([0.0]), torch.tensor([-0.0])), "-0.0 is a change")


class BreakTest(TapTestCase):
    def test_the_break_test_really_batches_the_real_pass_with_a_text_arm_and_says_so(self):
        baseline = _run(_plain_guider(), prompt="baseline")
        with _Forwards() as forwards:
            broken = _run(_observing(arm_negative=True, arm_deaf=True, real_pass=taps.REAL_PASS_BREAK_TEST), prompt="break")
        index = _index("break", "stage1", "arm-real")
        self.assertEqual(index["realPass"], taps.REAL_PASS_BREAK_TEST)
        self.assertEqual(index["breakTestForwardBatchSizes"], [[2]] * STEPS, "a break-test that did not batch proves nothing")
        self.assertEqual(sorted(c["batch"] for c in forwards.calls), [1] * STEPS + [2] * STEPS, "real+negative batched, DEAF alone")
        # On this CPU the batch-of-two forward moves the take by ~1e-6: the
        # mistake is visible in bytes even here. The GPU gate must show its own.
        self.assertFalse(_same(_tensors(broken), _tensors(baseline)), "batching the real pass left every byte alone on this CPU")

    def test_the_same_arm_alone_leaves_the_take_alone(self):
        baseline = _run(_plain_guider(), prompt="baseline")
        alone = _run(_observing(arm_negative=True), prompt="alone")
        self.assertTrue(_same(_tensors(alone), _tensors(baseline)))

    def test_the_break_test_needs_a_text_arm(self):
        with self.assertRaisesRegex(ValueError, "TEXT arm"):
            _observing(arm_deaf=True, real_pass=taps.REAL_PASS_BREAK_TEST)


class Refusals(TapTestCase):
    def test_refusals_happen_before_any_forward(self):
        with _Forwards() as forwards:
            with self.assertRaisesRegex(ValueError, "unprompted"):
                _observing(arm_unprompted=True, unprompted=None)
            with self.assertRaisesRegex(ValueError, "label"):
                _observing(label="../escape")
            with self.assertRaisesRegex(ValueError, "label"):
                taps.CockpitLatentTap().tap(_plain_guider(), "a b")
            with self.assertRaisesRegex(ValueError, "audio-video latent"):
                _run(_observing(arm_deaf=True), prompt="r1", latent=_latent(av=False))
            with self.assertRaisesRegex(ValueError, "do not exist"):
                _run(_observing(arm_probe=True, probe_blocks="29"), prompt="r2")
        self.assertEqual(forwards.calls, [], "nothing ran on the model")

    def test_a_label_used_twice_in_one_prompt_is_refused(self):
        _run(_observing(label="twice"), prompt="dup")
        with self.assertRaisesRegex(RuntimeError, "already recorded"):
            _run(_observing(label="twice"), prompt="dup")

    def test_recording_needs_a_prompt(self):
        guider = taps.TappedGuider(_plain_guider(), "stage1")
        latent = _latent()
        with self.assertRaisesRegex(RuntimeError, "inside a ComfyUI prompt"):
            guider.sample(ncs.Noise_RandomNoise(42).generate_noise(latent), latent["samples"], SAMPLER, SIGMAS,
                          denoise_mask=latent["noise_mask"], disable_pbar=True, seed=42)


class Manifest(TapTestCase):
    def test_the_manifest_declares_every_file_of_both_stages_and_catches_a_changed_byte(self):
        _run(taps.CockpitLatentTap().tap(_observing(label="stage1", arm_deaf=True), "stage1-tap")[0], prompt="m", node="1023")
        _run(taps.CockpitLatentTap().tap(_observing(label="stage2", arm_deaf=True), "stage2-tap")[0], prompt="m", node="1111")
        with CurrentNodeContext("m", "9000"):
            ui = taps.CockpitTapManifest().declare(samples={})["ui"]["cockpit_taps"]
        manifest_entry, files = ui[0], ui[1:]
        self.assertEqual(manifest_entry["kind"], "manifest")
        self.assertTrue(manifest_entry["verified"])
        # (tap: STEPS + final) + (real + deaf: STEPS each), per stage
        self.assertEqual(len(files), 2 * ((STEPS + 1) + 2 * STEPS))
        self.assertEqual({f["label"] for f in files}, {"stage1", "stage1-tap", "stage2", "stage2-tap"})
        for entry in ui:
            path = os.path.join(self.tmp, entry["subfolder"], entry["filename"])
            self.assertEqual(pack_hash.file_sha256(path), entry["sha256"], path)
            self.assertEqual(os.path.getsize(path), entry["bytes"])
            self.assertEqual(entry["type"], "output")
        with open(os.path.join(self.tmp, manifest_entry["subfolder"], "manifest.json"), encoding="utf-8") as handle:
            manifest = json.load(handle)
        self.assertEqual(manifest["pack"]["sha256"], taps.PACK_SHA256)
        self.assertTrue(manifest["comfyuiSources"]["match"])

        victim = os.path.join(self.tmp, files[3]["subfolder"], files[3]["filename"])
        with open(victim, "r+b") as handle:
            handle.seek(-1, os.SEEK_END)
            last = handle.read(1)
            handle.seek(-1, os.SEEK_END)
            handle.write(bytes([last[0] ^ 0xFF]))
        with CurrentNodeContext("m", "9000"):
            again = taps.CockpitTapManifest().declare(samples={})["ui"]["cockpit_taps"]
        self.assertFalse(again[0]["verified"])
        self.assertEqual([e["filename"] for e in again[1:] if not e["verified"]], [files[3]["filename"]])

    def test_a_prompt_that_recorded_nothing_is_declared_unverified(self):
        with CurrentNodeContext("empty", "9000"):
            ui = taps.CockpitTapManifest().declare(samples={})["ui"]["cockpit_taps"]
        self.assertEqual(len(ui), 1)
        self.assertFalse(ui[0]["verified"])

    def test_the_manifest_node_always_runs(self):
        value = taps.CockpitTapManifest.IS_CHANGED(samples={})
        self.assertNotEqual(value, value, "NaN: ComfyUI never reuses a cached declaration for a new prompt")


class Retention(TapTestCase):
    def test_the_oldest_sessions_go_first_and_the_running_one_never(self):
        root = taps.taps_root()
        for age, name in enumerate(["old", "middle", "young"]):
            path = os.path.join(root, name)
            os.makedirs(path)
            with open(os.path.join(path, "blob"), "wb") as handle:
                handle.write(b"\0" * 1000)
            marker = os.path.join(path, taps.SESSION_MARKER)
            with open(marker, "w") as handle:
                handle.write("{}")
            os.utime(marker, (1_000_000 + age, 1_000_000 + age))
        os.makedirs(os.path.join(root, "a-person-put-this-here"))
        with open(os.path.join(root, "a-person-put-this-here", "blob"), "wb") as handle:
            handle.write(b"\0" * 1000)
        os.symlink(self.tmp, os.path.join(root, "a-link"))
        os.environ["COCKPIT_TAPS_MAX_BYTES"] = "2600"
        taps.open_session("now")
        left = sorted(os.listdir(root))
        self.assertEqual(left, ["a-link", "a-person-put-this-here", "now", "young"], "old and middle pruned, nothing unmarked touched")
        self.assertEqual(taps.prune_sessions(root, "young", 1), ["now"], "down to the running prompt, and no further")
        self.assertEqual(sorted(os.listdir(root)), ["a-link", "a-person-put-this-here", "young"], "unmarked folders and links never")


class PackHash(unittest.TestCase):
    def test_the_hash_is_one_currency_for_the_pack_and_the_installer(self):
        self.assertEqual(taps.PACK_SHA256, pack_hash.pack_sha256(PACK_DIR))
        for node in taps.NODE_CLASS_MAPPINGS.values():
            self.assertIn(f"sha256:{taps.PACK_SHA256}", node.DESCRIPTION)
        cli = subprocess.run(["python3", os.path.join(PACK_DIR, "pack_hash.py"), PACK_DIR], capture_output=True, text=True, check=True)
        self.assertEqual(cli.stdout.strip(), taps.PACK_SHA256, "the system python3 the installer uses agrees")
        with tempfile.TemporaryDirectory() as tmp:
            copy = os.path.join(tmp, "copy")
            self.assertEqual(pack_hash.copy_pack(PACK_DIR, copy), taps.PACK_SHA256)
            os.makedirs(os.path.join(copy, "__pycache__"))
            with open(os.path.join(copy, "__pycache__", "taps.cpython-312.pyc"), "wb") as handle:
                handle.write(b"bytecode")
            with open(os.path.join(copy, ".hidden"), "w") as handle:
                handle.write("x")
            self.assertEqual(pack_hash.pack_sha256(copy), taps.PACK_SHA256, "interpreter litter is not the pack")
            with open(os.path.join(copy, "taps.py"), "a") as handle:
                handle.write("\n# changed\n")
            self.assertNotEqual(pack_hash.pack_sha256(copy), taps.PACK_SHA256)

    def test_comfyuis_own_loader_loads_the_installed_layout(self):
        """custom_nodes/cockpit-taps is a symlink to a hashed copy on the Spark; load it the way ComfyUI does."""
        import asyncio

        import nodes

        with tempfile.TemporaryDirectory() as tmp:
            copy = os.path.join(tmp, "comfy-node-packs", "cockpit-taps", "0" * 64)
            installed_hash = pack_hash.copy_pack(PACK_DIR, copy)
            os.makedirs(os.path.join(tmp, "custom_nodes"))
            link = os.path.join(tmp, "custom_nodes", "cockpit-taps")
            os.symlink(copy, link)
            before = set(nodes.NODE_CLASS_MAPPINGS)
            loaded = asyncio.run(nodes.load_custom_node(link, ignore=before, module_parent="custom_nodes"))
            self.assertTrue(loaded)
            manifest_node = nodes.NODE_CLASS_MAPPINGS["CockpitTapManifest"]
            self.assertIn(f"sha256:{installed_hash}", manifest_node.DESCRIPTION, "the LOADED hash the installer reads back")
            self.assertEqual(manifest_node.RELATIVE_PYTHON_MODULE, "custom_nodes.cockpit-taps")
            self.assertTrue({"CockpitLatentTap", "CockpitObservingGuider", "CockpitTapManifest"} <= set(nodes.NODE_CLASS_MAPPINGS))

    def test_the_pack_registers_three_nodes_that_comfyui_can_load(self):
        self.assertEqual(sorted(pack.NODE_CLASS_MAPPINGS), ["CockpitLatentTap", "CockpitObservingGuider", "CockpitTapManifest"])
        self.assertTrue(pack.NODE_CLASS_MAPPINGS["CockpitTapManifest"].OUTPUT_NODE)
        guider_inputs = pack.NODE_CLASS_MAPPINGS["CockpitObservingGuider"].INPUT_TYPES()
        self.assertEqual(guider_inputs["optional"], {"unprompted": guider_inputs["optional"]["unprompted"]})
        self.assertEqual(guider_inputs["required"]["real_pass"][1]["default"], taps.REAL_PASS_ALONE)
        for arm in taps.ARMS:
            self.assertFalse(guider_inputs["required"][f"arm_{arm}"][1]["default"], "no arm runs unless asked")


if __name__ == "__main__":
    unittest.main(verbosity=2)
