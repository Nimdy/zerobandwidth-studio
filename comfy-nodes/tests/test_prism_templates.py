"""The Prism's templates validate in ComfyUI itself, with cockpit-taps loaded.

The cockpit's own tests compile the prism packages and diff them against
their parents (tests/lab-prism-graph-parity.test.mjs), but only ComfyUI can say
whether the graph it will be sent is a graph it accepts: that every link's
type matches its input (a GUIDER into a GUIDER, the math node's BOOL into a
BOOLEAN widget), every widget value is in range and every node class exists.
So each committed prism template, with the values a Lab Run binds, goes
through ComfyUI v0.34.0's own `execution.validate_prompt` here, with the core
nodes, the pinned ComfyUI-LTXVideo pack (LTXFloatToInt) and the pack under
test loaded. Model file lists are widened to the template's own file names,
because this checks wiring, not what this machine has installed.

A graph with a GUIDER input fed CONDITIONING must be refused, or this proves
nothing about the validator it runs; the last test holds that.

Break-tested 2026-09-27: linking 1022's arm_deaf to the math node's FLOAT
output (index 0) instead of its BOOL (index 2) in the committed i2v template
fails the first test with ComfyUI's own "received_type(FLOAT) mismatch
input_type(BOOLEAN)"; restored.

Run with the rest of the suite:
  $COMFY_DIR/venv/bin/python -m unittest discover -s comfy-nodes/tests -v
"""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import asyncio  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import shutil  # noqa: E402
import struct  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402
from unittest.mock import patch  # noqa: E402
import wave  # noqa: E402

os.environ["CUDA_VISIBLE_DEVICES"] = ""
COMFY_DIR = os.environ.get("COMFY_DIR") or os.path.join(os.path.expanduser("~"), "ComfyUI")
if not os.path.isfile(os.path.join(COMFY_DIR, "execution.py")):
    raise SystemExit(f"the prism template tests need a ComfyUI checkout at {COMFY_DIR} (set COMFY_DIR)")
sys.path.insert(0, COMFY_DIR)

import comfy.cli_args  # noqa: E402

comfy.cli_args.args.cpu = True

import torch  # noqa: E402

_cuda_availability = torch.cuda.is_available
with patch("torch.cuda.is_available", return_value=False):
    import execution  # noqa: E402
    import folder_paths  # noqa: E402
    import nodes  # noqa: E402
assert torch.cuda.is_available is _cuda_availability

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PACK_DIR = os.path.join(REPO, "comfy-nodes", "cockpit-taps")
LTXV_DIR = os.path.join(COMFY_DIR, "custom_nodes", "ComfyUI-LTXVideo")
TEMPLATES = {
    "ltx25-lab-prism-i2v-two-stage.json": "i2v",
    "ltx25-lab-prism-i2v-two-stage-breaktest.json": "i2v",
    "ltx25-lab-prism-a2v.json": "a2v",
    "ltx25-lab-prism-a2v-breaktest.json": "a2v",
}
MODEL_INPUTS = ("unet_name", "vae_name", "clip_name", "model_name", "lora_name")

_LOADED = False


def _load_nodes() -> None:
    global _LOADED
    if _LOADED:
        return
    asyncio.run(nodes.init_builtin_extra_nodes())
    if not os.path.isdir(LTXV_DIR):
        raise AssertionError(f"ComfyUI-LTXVideo is needed for LTXFloatToInt and is not at {LTXV_DIR}")
    if not asyncio.run(nodes.load_custom_node(LTXV_DIR)):
        raise AssertionError("ComfyUI-LTXVideo did not load")
    if not asyncio.run(nodes.load_custom_node(PACK_DIR)):
        raise AssertionError("cockpit-taps did not load through ComfyUI's own loader")
    _LOADED = True


def _write_png(path: str) -> None:
    from PIL import Image

    Image.new("RGB", (64, 36), (120, 40, 200)).save(path)


def _write_wav(path: str, seconds: float = 3.0) -> None:
    rate = 48000
    with wave.open(path, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"".join(struct.pack("<h", 0) for _ in range(int(rate * seconds))))


class PrismTemplatesValidate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _load_nodes()
        cls.tmp = tempfile.mkdtemp(prefix="prism-validate-")
        cls._previous_input = folder_paths.get_input_directory()
        folder_paths.set_input_directory(cls.tmp)
        _write_png(os.path.join(cls.tmp, "start.png"))
        _write_wav(os.path.join(cls.tmp, "song.wav"))
        cls._previous_list = folder_paths.get_filename_list
        names = set()
        for name in TEMPLATES:
            with open(os.path.join(REPO, "templates", name), encoding="utf-8") as handle:
                for node in json.load(handle).values():
                    for key in MODEL_INPUTS:
                        value = node["inputs"].get(key)
                        if isinstance(value, str):
                            names.add(value)
        original = cls._previous_list

        def widened(folder_name, *args, **kwargs):
            return sorted(set(original(folder_name, *args, **kwargs)) | names)

        folder_paths.get_filename_list = widened

    @classmethod
    def tearDownClass(cls):
        folder_paths.get_filename_list = cls._previous_list
        folder_paths.set_input_directory(cls._previous_input)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def _bound(self, name: str) -> dict:
        with open(os.path.join(REPO, "templates", name), encoding="utf-8") as handle:
            graph = json.load(handle)
        graph["1000"]["inputs"]["image"] = "start.png"
        graph["1007"]["inputs"]["text"] = "a kettle begins to whistle"
        graph["1001"]["inputs"]["filename_prefix"] = "video/lab/prism-validate"
        if TEMPLATES[name] == "a2v":
            graph["1300"]["inputs"]["audio"] = "song.wav"
            graph["1301"]["inputs"]["start_index"] = 0.5
        return graph

    def _validate(self, graph: dict):
        return asyncio.run(execution.validate_prompt("prism-validate", graph, None))

    def test_every_prism_template_validates_with_every_arm_off_and_every_arm_on(self):
        for name in TEMPLATES:
            for value in (0, 1):
                graph = self._bound(name)
                for switch in ("1210", "1211", "1212", "1213", "1214"):
                    graph[switch]["inputs"]["value"] = value
                valid, error, outputs, node_errors = self._validate(graph)
                with self.subTest(template=name, arms=value):
                    self.assertTrue(valid, json.dumps({"error": error, "node_errors": node_errors})[:2000])
                    self.assertEqual(node_errors, {})
                    self.assertIn("1001", outputs, "the take is saved")
                    self.assertIn("1230", outputs, "and the manifest is declared")

    def test_a_guider_input_fed_conditioning_is_refused_so_the_validation_above_means_something(self):
        graph = self._bound("ltx25-lab-prism-i2v-two-stage.json")
        graph["1201"]["inputs"]["guider"] = ["1006", 0]
        valid, _error, _outputs, node_errors = self._validate(graph)
        self.assertFalse(valid)
        self.assertIn("1201", json.dumps(node_errors))


if __name__ == "__main__":
    unittest.main()
