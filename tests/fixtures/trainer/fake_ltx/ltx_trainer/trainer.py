"""A stand-in for ltx-trainer 1.6.2's LtxvTrainer that never touches a GPU (tests only).

The shapes are the vendor's own, read from LTX-2 f0f2f860 (packages/ltx-trainer/src/ltx_trainer/trainer.py):
  - train(disable_progress_bars, step_callback) runs the initial validation when validation.interval is set and
    skip_initial_validation is false (trainer.py 357), then per optimization step, IN THIS ORDER: global_step += 1,
    validation on its cadence, checkpoint on its cadence, then the step's metrics through self._wandb.log (its
    _log_step, 372-461); after the loop the final checkpoint unless the last step already wrote one (_finalize, 517);
  - _run_validation(progress) writes <output_dir>/samples/step_<step:06d>_<n>.png, n from 1 (validation/runner.py 324);
  - _save_checkpoint() writes <output_dir>/checkpoints/step_<step:05d>/{weights.safetensors, state.pt, metadata.json}
    atomically (checkpoint_manager.py) and returns that directory;
  - checkpoints.load_checkpoint names the checkpoints/ folder: training resumes from its highest step.
Knobs from $FAKE_LTX: step_s (seconds a step), sample_s (seconds a preview).
"""
import json
import os
import struct
import time
import zlib
from pathlib import Path

from ltx_trainer.wandb_logger import WandbRun

KNOBS = json.loads(os.environ.get("FAKE_LTX") or "{}")
STEP_S = float(KNOBS.get("step_s", 0.03))
SAMPLE_S = float(KNOBS.get("sample_s", 0.01))


def _lora(path: Path, step: int) -> None:
    """The vendor's saved key shape: diffusion_model.transformer_blocks.N.<module>.lora_A/B.weight (strategy.py 367-369)."""
    hdr, off = {}, 0
    for b in range(2):
        for m in (".attn1.to_q", ".attn1.to_k", ".attn1.to_v", ".attn1.to_out.0", ".attn2.to_q", ".attn2.to_k",
                  ".attn2.to_v", ".attn2.to_out.0", ".ff.net.0.proj", ".ff.net.2"):
            for k, sh in ((f"diffusion_model.transformer_blocks.{b}{m}.lora_A.weight", [32, 64]),
                          (f"diffusion_model.transformer_blocks.{b}{m}.lora_B.weight", [64, 32])):
                hdr[k] = {"dtype": "BF16", "shape": sh, "data_offsets": [off, off + 4096]}
                off += 4096
    h = json.dumps(hdr).encode()
    h += b" " * ((8 - len(h) % 8) % 8)
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(h)))
        f.write(h)
        f.write(bytes([step % 251]) * off)


def _png(path: Path, step: int, index: int) -> None:
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    w, h = 16, 9
    row = b"\x00" + bytes([step % 256, index * 40 % 256, 90]) * w
    body = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    body += chunk(b"IDAT", zlib.compress(row * h, 6)) + chunk(b"IEND", b"")
    path.write_bytes(body)


class LtxvTrainer:
    def __init__(self, config):
        self._config = config.raw
        self._global_step = 0
        self._last_checkpoint_step = None
        self._wandb = WandbRun()

    def _out(self) -> Path:
        return Path(self._config["output_dir"])

    def _run_validation(self, progress):
        samples = self._config["training_strategy"].get("validation", {}).get("samples") or []
        folder = self._out() / "samples"
        folder.mkdir(parents=True, exist_ok=True)
        for n in range(1, len(samples) + 1):
            time.sleep(SAMPLE_S)
            _png(folder / f"step_{self._global_step:06d}_{n}.png", self._global_step, n)
        return None

    def _save_checkpoint(self) -> Path:
        step_dir = self._out() / "checkpoints" / f"step_{self._global_step:05d}"
        tmp = self._out() / "checkpoints" / f".tmp_step_{self._global_step:05d}"
        tmp.mkdir(parents=True, exist_ok=True)
        _lora(tmp / "weights.safetensors", self._global_step)
        (tmp / "state.pt").write_bytes(b"optimizer")
        (tmp / "metadata.json").write_text(json.dumps({"step": self._global_step}))
        os.replace(tmp, step_dir)
        self._last_checkpoint_step = self._global_step
        return step_dir

    def train(self, disable_progress_bars=False, step_callback=None):
        cfg = self._config
        # The vendor's dataset refuses an empty latents folder (run 5483ed5d's error, word for word).
        latents = Path(cfg["training_strategy"]["data"]["preprocessed_data_root"]) / "latents"
        if not any(latents.rglob("*.pt")):
            raise ValueError(f"No data files found in {latents}")
        steps = int(cfg["optimization"]["steps"])
        every_v = cfg["validation"].get("interval")
        every_c = cfg["checkpoints"].get("interval")
        load = cfg["checkpoints"].get("load_checkpoint")
        if load:
            done = [int(p.name.split("_")[1]) for p in Path(load).iterdir() if p.name.startswith("step_")]
            if done:
                self._global_step = max(done)
        if every_v and not cfg["validation"].get("skip_initial_validation"):
            self._run_validation(None)
        while self._global_step < steps:
            time.sleep(STEP_S)
            self._global_step += 1
            if every_v and self._global_step % every_v == 0:
                self._run_validation(None)
            if every_c and self._global_step % every_c == 0:
                self._save_checkpoint()
            self._wandb.log({"train/loss": 0.5 + 0.01 * (self._global_step % 7), "train/learning_rate/lora": 1e-4,
                             "train/step_time": STEP_S, "train/global_step": self._global_step})
        if self._last_checkpoint_step != self._global_step:
            self._save_checkpoint()
        return self._out(), None
