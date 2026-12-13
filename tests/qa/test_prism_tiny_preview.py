"""Pure/bounded protocol regressions: no Torch, model files, GPU, or network."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

worker_path = Path(sys.argv.pop(1))
spec = importlib.util.spec_from_file_location("tiny_preview_under_test", worker_path)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
RUN = "db86e194-dab7-486b-a4d3-a4f72dfbb75b"
PACK = "3" * 64


def fixture(shape=None, tensor="x0/video", metadata=None):
    shape = shape or worker.SHAPE
    elements = 1
    for axis in shape:
        elements *= axis
    raw = bytes(elements * 4)
    header = {tensor: {"dtype": "F32", "shape": shape, "data_offsets": [0, len(raw)]},
              "__metadata__": {"schema": "cockpit-taps/v1", "label": "stage1", "stream": "tap", "step": "2", "pack": PACK}}
    if metadata:
        header["__metadata__"].update(metadata)
    head = json.dumps(header).encode()
    data = len(head).to_bytes(8, "little") + head + raw
    request = {"version": 1, "kind": "verified-prism-stage1-x0", "runId": RUN, "promptId": RUN, "callbackIndex": 2, "requestedNiceness": 10,
               "sha256": hashlib.sha256(data).hexdigest(), "packSha256": PACK, "indexSha256": "a" * 64}
    return request, data


def parse(request, raw):
    return worker.request(io.BytesIO(json.dumps(request).encode() + b"\n" + raw))


class TinyPreviewProtocol(unittest.TestCase):
    def test_exact_source_accepts_only_measured_callback_without_importing_torch(self):
        request, raw = fixture()
        parsed = parse(request, raw)
        self.assertEqual(parsed[0], request)
        self.assertEqual(parsed[1], raw)
        self.assertEqual(parsed[2]["x0/video"]["shape"], [1, 128, 16, 17, 30])
        self.assertNotIn("torch", sys.modules)

    def test_priority_records_observed_and_unknown_without_requiring_the_requested_value(self):
        with patch.object(worker.os, "getpriority", return_value=0, create=True), patch.object(worker.os, "PRIO_PROCESS", 0, create=True):
            self.assertEqual(worker.cpu_priority(10), {"requestedNiceness": 10, "observedNiceness": 0})
        with patch.object(worker.os, "getpriority", side_effect=OSError("unavailable"), create=True):
            self.assertEqual(worker.cpu_priority(10), {"requestedNiceness": 10, "observedNiceness": None})
        with patch.object(worker.os, "getpriority", side_effect=AttributeError("unsupported"), create=True):
            self.assertEqual(worker.cpu_priority(10)["observedNiceness"], None)

    def test_tampered_or_unbound_input_refuses(self):
        request, raw = fixture()
        with self.assertRaisesRegex(ValueError, "hash"):
            parse(request, raw[:-1] + b"x")
        for changes in ({"promptId": "a" * 36}, {"callbackIndex": 3}, {"packSha256": "b" * 64}, {"sha256": None}, {"kind": "raw-prediction"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                parse({**request, **changes}, raw)

    def test_raw_final_stage2_and_wrong_shape_are_not_substituted(self):
        for arguments in ({"tensor": "pred/video"}, {"tensor": "samples/video"}, {"shape": [1, 128, 16, 17, 31]}, {"metadata": {"label": "stage2"}}, {"metadata": {"stream": "prediction"}}, {"metadata": {"step": "1"}}):
            with self.subTest(arguments=arguments), self.assertRaises(ValueError):
                parse(*fixture(**arguments))

    def test_protocol_and_tensor_allocation_are_bounded(self):
        with self.assertRaisesRegex(ValueError, "header"):
            worker.request(io.BytesIO(b" " * 4097 + b"\n"))
        request, raw = fixture()
        with self.assertRaisesRegex(ValueError, "bound"):
            parse(request, bytes(worker.MAX_INPUT + 1))
        with self.assertRaisesRegex(ValueError, "header"):
            worker.tensor_header((65537).to_bytes(8, "little") + b" " * 65537)
        duplicate = b'{"x":{},"x":{}}'
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            worker.tensor_header(len(duplicate).to_bytes(8, "little") + duplicate)

    def test_model_check_neither_imports_runtime_nor_creates_missing_store(self):
        with tempfile.TemporaryDirectory() as temporary:
            missing = Path(temporary) / "does-not-exist"
            # -S disables site packages. This owner must not need Torch/Pillow.
            result = subprocess.run([sys.executable, "-S", str(worker_path), "--check", "--instrument-dir", str(missing)], capture_output=True, timeout=3)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(json.loads(result.stderr)["status"], "unavailable")
            self.assertFalse(missing.exists())

    def test_bad_local_install_has_no_store_side_effect(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "truncated.safetensors"
            source.write_bytes(b"invalid")
            store = Path(temporary) / "instruments"
            result = subprocess.run([sys.executable, "-S", str(worker_path), "--install-local", str(source), "--instrument-dir", str(store)], capture_output=True, timeout=3)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(store.exists())
            self.assertIn("pinned size", result.stderr.decode())

    def test_regular_bound_rejects_symlink_fifo_and_extra_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            source = base / "source"; source.write_bytes(b"1234")
            link = base / "link"; link.symlink_to(source)
            fifo = base / "fifo"; os.mkfifo(fifo)
            for target in (link, fifo):
                with self.assertRaisesRegex(ValueError, "regular"):
                    worker.bounded_file(target, 8)
            with self.assertRaises(ValueError):
                worker.bounded_file(source, 3)
            self.assertEqual(worker.bounded_file(source, 4, 4), b"1234")

    def test_pinned_manifest_covers_worker_and_vendor_before_model_loading(self):
        pins, sha = worker.manifest()
        self.assertEqual(pins["architecture"], "taeltx2_3")
        self.assertEqual(pins["weights"]["bytes"], 23531296)
        self.assertEqual(pins["weights"]["sha256"], "f0773b4e3e57318e6aa4dd4a35e1d16213a5f160fbc0376163f06888bbcbe246")
        self.assertIn("prism_tiny_preview.py", pins["code"])
        self.assertIn("vendor/taeltx2_3.py", pins["code"])
        self.assertNotIn("torch", sys.modules)


if __name__ == "__main__":
    unittest.main()
