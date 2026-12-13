"""Guard behavior without ML dependencies; vendor compatibility has separate CPU proofs.
Imports the actual repository bootstrap, uses two distinct same-shaped parameters,
and observes load calls, delegation and the first update. Never loads a model.
"""
import builtins
import contextlib
import copy
import struct
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import types
import unittest

os.environ["CUDA_VISIBLE_DEVICES"] = ""
sys.dont_write_bytecode = True
original_import = builtins.__import__


def bounded_import(name, *args, **kwargs):
    if name.split(".")[0] in {"torch", "numpy", "transformers", "diffusers"}:
        raise AssertionError("The stdlib guard test cannot import an ML runtime")
    return original_import(name, *args, **kwargs)


builtins.__import__ = bounded_import
socket.socket.connect = lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("Network forbidden"))
script = Path(sys.argv[1]).resolve()
spec = importlib.util.spec_from_file_location("actual_continuation_guard", script)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class Tensor:
    dtype = "torch.float32"

    def __init__(self, values, shape):
        self.values = list(values)
        self.shape = shape

    def item(self): return self.values[0]
    def numel(self): return len(self.values)
    def element_size(self): return 4
    def is_contiguous(self): return getattr(self, "layout_contiguous", True)
    def detach(self): return self
    def reshape(self, *shape): return Tensor(self.values, (len(self.values),))
    def __getitem__(self, item):
        values = self.values[item]
        return Tensor(values, (len(values),))
    def to(self, device):
        assert device == "cpu"
        return self
    def contiguous(self): return self
    def view(self, dtype):
        assert dtype == "uint8"
        return self
    def numpy(self): return self
    def tobytes(self): return struct.pack("<" + "f" * len(self.values), *self.values)


class Scalar(Tensor):
    def __init__(self, value): super().__init__([value], ())


class Parameter:
    shape = (1, 2)
    requires_grad = True

    def __init__(self):
        self.value = -1


class GuardTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="continuation-guard-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        checkpoint, optimizer = self.root / "lora.safetensors", self.root / "optimizer.pt"
        checkpoint.write_bytes(b"frozen weights")
        optimizer.write_bytes(b"frozen moments" * 64)
        self.calls = {"weight": 0, "load": 0, "restore": 0, "hook": 0, "update": 0}
        self.optimizer_error = None
        self.hook_error = None
        self.hook_action = None
        self.output = io.StringIO()
        self.weight_state = {"a": types.SimpleNamespace(shape=(1, 2), value=3), "b": types.SimpleNamespace(shape=(1, 2), value=7)}
        self.saved = {"state": {i: {"step": Scalar(1000), "exp_avg": Tensor([1 + i, 2 + i], (1, 2)), "exp_avg_sq": Tensor([3 + i, 4 + i], (1, 2))} for i in range(2)}, "param_groups": [{"params": [0, 1], "lr": 0.0001, "weight_decay": 0.0001}]}
        owner = self

        class Network:
            did_change_weights = False

            def __init__(self):
                self.values = {"a": Parameter(), "b": Parameter()}

            def named_parameters(self):
                return self.values.items()

            def parameters(self):
                return iter(self.values.values())

            def load_state_dict(self, state, strict=False):
                owner.calls["weight"] += 1
                for name in self.values.keys() & state.keys():
                    self.values[name].value = state[name].value
                return types.SimpleNamespace(missing_keys=list(self.values.keys() - state.keys()), unexpected_keys=list(state.keys() - self.values.keys()))

        class AdamW:
            def __init__(self, params):
                self.param_groups = [{"params": list(params), "lr": 0.0001, "weight_decay": 0.0001}]
                self.current = {"state": {}}

            def load_state_dict(self, value):
                owner.calls["restore"] += 1
                if owner.optimizer_error:
                    raise owner.optimizer_error
                self.current = value

            def state_dict(self):
                return self.current

            def step(self):
                owner.calls["update"] += 1

        class Base:
            def get_latest_save_path(self, *args, **kwargs):
                return str(checkpoint)

            def load_weights(self, path):
                self.network.load_state_dict(owner.weight_state, False)
                self.step_num = 1000
                return None

            def hook_before_train_loop(self):
                owner.calls["hook"] += 1
                if owner.hook_error:
                    raise owner.hook_error
                if owner.hook_action:
                    owner.hook_action(self)
                return "delegated"

        def load(path, *args, **kwargs):
            owner.calls["load"] += 1
            return owner.saved

        self.base = Base
        self.torch = types.SimpleNamespace(load=load, optim=types.SimpleNamespace(AdamW=AdamW), is_tensor=lambda v: isinstance(v, Tensor), uint8="uint8")
        self.trainer = Base()
        self.trainer.network = Network()
        self.trainer.optimizer = AdamW(self.trainer.network.parameters())
        self.trainer.network_config = types.SimpleNamespace(pretrained_lora_path=None)
        self.trainer.train_config = types.SimpleNamespace(steps=1005, start_step=None, lr_scheduler="constant")
        self.trainer.step_num = self.trainer.start_step = 0
        pair = {"checkpoint": guard.identity(checkpoint) | {"step": 1000, "parameterCount": 2}, "optimizer": guard.identity(optimizer) | {"parameterCount": 2}, "nextStep": 1000}
        self.expected = {"checkpointPath": str(checkpoint), "optimizerPath": str(optimizer), "pair": pair, "targetSteps": 1005, "learningRate": 0.0001, "weightDecay": 0.0001}
        self.original = (Base.load_weights, Base.hook_before_train_loop, self.torch.load, AdamW.load_state_dict)
        self.cleanup, self.loaded = guard.install_guards(Base, self.torch, self.expected)
        self.addCleanup(self.cleanup)

    def restore(self, weights=True, optimizer=True):
        if weights:
            self.trainer.load_weights(self.trainer.get_latest_save_path("lora"))
        if optimizer:
            value = self.torch.load(self.expected["optimizerPath"], weights_only=True)
            self.trainer.optimizer.load_state_dict(value)

    def update(self):
        with contextlib.redirect_stdout(self.output):
            result = self.trainer.hook_before_train_loop()
        self.trainer.optimizer.step()
        return result

    def refuses_before_update(self, action):
        with self.assertRaises(guard.ContinuationRefusal):
            action()
        self.assertEqual(self.calls["update"], 0)
        self.assertEqual(self.calls["hook"], 0)

    def test_valid_restore_loads_exact_values_and_delegates_once(self):
        self.restore()
        self.assertEqual([p.value for p in self.trainer.network.parameters()], [3, 7])
        self.assertEqual(self.update(), "delegated")
        self.assertEqual(self.calls, {"weight": 1, "load": 1, "restore": 1, "hook": 1, "update": 1})
        self.assertTrue(self.loaded["checked"])
        self.assertEqual(self.trainer.start_step, 1000)
        self.cleanup()
        self.assertEqual((self.base.load_weights, self.base.hook_before_train_loop, self.torch.load, self.torch.optim.AdamW.load_state_dict), self.original)

    def test_missing_weights_cannot_update(self):
        self.restore(weights=False)
        self.refuses_before_update(self.update)

    def test_missing_optimizer_cannot_update(self):
        self.restore(optimizer=False)
        self.refuses_before_update(self.update)

    def test_target_mismatch_cannot_update(self):
        self.restore()
        self.trainer.train_config.steps = 1006
        self.refuses_before_update(self.update)

    def test_same_shape_reversed_parameter_order_cannot_update(self):
        self.trainer.optimizer.param_groups[0]["params"].reverse()
        self.restore()
        self.refuses_before_update(self.update)

    def test_remapped_weight_key_cannot_update(self):
        self.weight_state["foreign"] = self.weight_state.pop("b")
        self.refuses_before_update(lambda: (self.restore(), self.update()))

    def test_wrong_weight_shape_cannot_update(self):
        self.weight_state["b"].shape = (2, 1)
        self.refuses_before_update(lambda: (self.restore(), self.update()))

    def test_foreign_optimizer_object_cannot_update(self):
        self.trainer.load_weights(self.expected["checkpointPath"])
        self.torch.load(self.expected["optimizerPath"], weights_only=True)
        self.refuses_before_update(lambda: (self.trainer.optimizer.load_state_dict(dict(self.saved)), self.update()))

    def test_optimizer_restore_failure_escapes_vendor_exception_fallback(self):
        self.optimizer_error = RuntimeError("fixture failed restore")
        caught_by_vendor = []

        def vendor_block():
            try:
                self.restore()
            except Exception:
                caught_by_vendor.append(True)
            self.update()

        self.refuses_before_update(vendor_block)
        self.assertEqual(caught_by_vendor, [])

    def test_original_hook_exception_is_preserved_without_update(self):
        self.restore()
        error = RuntimeError("original hook failed")
        self.hook_error = error
        with self.assertRaises(RuntimeError) as raised:
            self.update()
        self.assertIs(raised.exception, error)
        self.assertEqual(self.calls["hook"], 1)
        self.assertEqual(self.calls["update"], 0)
        self.assertNotIn("COCKPIT_CONTINUATION_RESTORED ", self.output.getvalue())

    def setup_roundtrip(self, change=None, foreign=False, repeat=False, after=None):
        def prepare(trainer):
            optimizer = trainer.optimizer
            value = copy.deepcopy(optimizer.state_dict())
            if change:
                change(value)
            target = self.torch.optim.AdamW(trainer.network.parameters()) if foreign else optimizer
            target.load_state_dict(value)
            if repeat:
                target.load_state_dict(copy.deepcopy(value))
            if after:
                after(optimizer)
        self.hook_action = prepare

    def setup_refuses(self):
        self.restore()
        with self.assertRaises(guard.ContinuationRefusal): self.update()
        self.assertEqual(self.calls["update"], 0)
        self.assertNotIn("COCKPIT_CONTINUATION_RESTORED ", self.output.getvalue())

    def test_setup_exact_roundtrip_preserves_values_and_proof_follows_hook(self):
        self.setup_roundtrip()
        self.restore()
        self.assertEqual(self.update(), "delegated")
        self.assertEqual(self.calls["restore"], 2)
        self.assertEqual(self.calls["update"], 1)
        self.assertEqual(self.output.getvalue().count("COCKPIT_CONTINUATION_RESTORED "), 1)
        self.assertTrue(self.loaded["checked"])

    def test_setup_changed_moment_cannot_update(self):
        self.setup_roundtrip(lambda s: s["state"][0]["exp_avg"].values.__setitem__(0, 99))
        self.setup_refuses()

    def test_setup_changed_counter_cannot_update(self):
        self.setup_roundtrip(lambda s: s["state"][0]["step"].values.__setitem__(0, 999))
        self.setup_refuses()

    def test_setup_changed_order_cannot_update(self):
        self.setup_roundtrip(lambda s: s["param_groups"][0]["params"].reverse())
        self.setup_refuses()

    def test_setup_changed_scalar_cannot_update(self):
        self.setup_roundtrip(lambda s: s["param_groups"][0].update(lr=0.1))
        self.setup_refuses()

    def test_setup_foreign_optimizer_cannot_update(self):
        self.setup_roundtrip(foreign=True)
        self.setup_refuses()

    def test_setup_repeat_cannot_update(self):
        self.setup_roundtrip(repeat=True)
        self.setup_refuses()

    def test_setup_postmutation_cannot_update(self):
        self.setup_roundtrip(after=lambda o: o.current["state"][0]["exp_avg"].values.__setitem__(0, 99))
        self.setup_refuses()

    def test_setup_noncontiguous_tensor_cannot_update(self):
        self.setup_roundtrip(lambda s: setattr(s["state"][0]["exp_avg"], "layout_contiguous", False))
        self.setup_refuses()

    def test_setup_scheduler_config_mutation_cannot_update(self):
        self.setup_roundtrip(after=lambda o: setattr(self.trainer.train_config, "lr_scheduler", "cosine"))
        self.setup_refuses()

    def test_setup_window_closes_before_repeat(self):
        self.setup_roundtrip()
        self.restore()
        with contextlib.redirect_stdout(self.output): self.trainer.hook_before_train_loop()
        with self.assertRaises(guard.ContinuationRefusal):
            self.trainer.optimizer.load_state_dict(copy.deepcopy(self.trainer.optimizer.state_dict()))
            self.trainer.optimizer.step()
        self.assertEqual(self.calls["update"], 0)


result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(GuardTests))
print(json.dumps({"cases": result.testsRun, "failures": len(result.failures), "errors": len(result.errors), "skipped": len(result.skipped), "scriptSha256": hashlib.sha256(script.read_bytes()).hexdigest(), "mlRuntimeImported": any(name in sys.modules for name in ("torch", "numpy", "transformers", "diffusers"))}))
raise SystemExit(not result.wasSuccessful())
