#!/usr/bin/env python3
"""Lightricks' ltx-trainer, as ONE Training Run attempt (2026-11-13, owner GO: "lets do what you recommend").

The Cockpit's trainer supervisor (scripts/trainer/trainer_supervisor.py) starts this file with the trainer's OWN
python (~/work/zb-studio/trainers/ltx-trainer-1.6.2/venv) and nothing else; the supervisor keeps the process group,
the memory watchdog, the stop signals and every record. This file only runs the vendor's code, unedited, and says
what it did in lines the supervisor's "ltx" parser reads:

    COCKPIT_LTX {"kind": ..., ...}

    resume           {"step"}            a checkpoint folder is there: the vendor resumes from it
    preprocess-start / preprocess-done   the vendor's scripts/preprocess.py (captions through Gemma, media through the VAE)
    train-start      {"step"}            the vendor's trainer is built and its loop is about to run
    step             {"step", "loss", "lr", "dt"}   one optimizer step, the numbers the trainer logs itself
    samples-start    {"step", "n"} / sample-done {"step", "index"} / samples-done {"step", "n"}   its validation
    save-start / save-done {"step", "path"} / optimizer-saved {"step", "saved"}   its checkpoint, and our copy of it
    done / error     {"message"}

THE NUMBERS AND THE PICTURES ARE THE TRAINER'S OWN. The step line is the dict the trainer hands its W&B sink
(train/loss, train/learning_rate/<name>, train/step_time, train/global_step), read by wrapping the log() of the very
sink instance the trainer holds (trainer._wandb, a WandbRun in 1.6.2), which is a no-op when W&B is off. No class
name is assumed: the first launch on the Spark (run c8a213a4) died on one. The previews are the files its validation runner writes
(samples/step_<step:06d>_<n>.<png|mp4>), copied under ai-toolkit's naming ("<ms>__<step:09d>_<n-1>.<ext>") into the
folder the supervisor watches, so the strip, its hashes and the stop-at-checkpoint wait stay one code path. Each
checkpoint's weights.safetensors (the vendor's own envelope checkpoints/step_NNNNN/ is left whole, so a resume works)
is copied to "<prefix>_<step:09d>.safetensors", the last one to "<prefix>.safetensors", where the Cockpit inspects,
hashes and registers every checkpoint already. Nothing here computes a loss, draws a picture or edits vendor code.

    <trainer python> ltx_trainer_launch.py CONFIG.json

CONFIG.json is lib/training/trainer-backends.ts's ltx-trainer config: {"format": "cockpit-ltx-trainer/v1",
"trainer": <the vendor's YAML, as JSON>, "dataset": {...}, "outputs": {...}, "trainerCwd": ...}.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

PREFIX = "COCKPIT_LTX "
FORMAT = "cockpit-ltx-trainer/v1"
MEDIA = re.compile(r"\.(png|jpg|jpeg|webp|mp4|mov)$", re.IGNORECASE)
SAMPLE = re.compile(r"^step_(\d{6})_(\d+)\.(png|mp4)$")


def emit(kind: str, **fields) -> None:
    # On a line of its own: the vendor's children can leave a line unterminated (preprocess.py's last nanobind
    # warning did, 2026-11-13, run c8a213a4), and a marker glued to its end was not read.
    print("\n" + PREFIX + json.dumps({"kind": kind, **fields}, separators=(",", ":")), flush=True)


def atomic_copy(source: Path, target: Path) -> None:
    """Copy into a .tmp beside the target and rename it into place, so a watcher never reads half a file."""
    tmp_dir = target.parent / ".tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp = tmp_dir / f"{target.name}.{os.getpid()}"
    shutil.copyfile(source, tmp)
    os.replace(tmp, target)


def dataset_rows(dataset: dict, dataset_file: Path) -> list:
    """Every media file of the run's materialised folders with its caption (the same <name>.txt ai-toolkit reads),
    paths relative to the dataset file's folder, sorted, so a resume writes the same bytes."""
    rows = []
    for key in ("stillsDir", "clipsDir"):
        folder = dataset.get(key)
        if not folder:
            continue
        folder = Path(folder)
        for media in sorted(p for p in folder.iterdir() if p.is_file() and MEDIA.search(p.name)):
            caption_file = media.with_suffix(".txt")
            if not caption_file.is_file():
                raise SystemExit(f"{media.name} has no caption file beside it")
            relative = os.path.relpath(media, dataset_file.parent)
            # The vendor writes each item's latent and condition at <latents|conditions>/<this path>.pt, so a path
            # that leaves the dataset folder lands outside both folders and training finds no data (run 5483ed5d).
            if relative.startswith(".."):
                raise SystemExit(f"{media} is outside the dataset file's folder {dataset_file.parent}; its latents would land outside latents/")
            # The caption exactly as the Cockpit wrote it (materializeTrainingRun): the artist's words, byte for byte.
            rows.append({"video": relative, "caption": caption_file.read_text(encoding="utf-8")})
    if not rows:
        raise SystemExit("The run's dataset folders hold no media")
    return rows


def write_text_once(path: Path, text: str) -> None:
    """Write a file, or check an existing one holds the same text (a resume must not train on something else)."""
    if path.exists():
        if path.read_text(encoding="utf-8") != text:
            raise SystemExit(f"{path} already holds different content; this run's inputs changed")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def checkpoint_steps(root: Path) -> list:
    if not root.is_dir():
        return []
    out = []
    for child in root.iterdir():
        m = re.fullmatch(r"step_(\d+)", child.name)
        if m and child.is_dir() and (child / "weights.safetensors").is_file():
            out.append(int(m.group(1)))
    return sorted(out)


def main(config_path: str) -> int:
    spec = json.loads(Path(config_path).read_text(encoding="utf-8"))
    if spec.get("format") != FORMAT:
        raise SystemExit(f"{config_path} is not a {FORMAT} config")
    vendor = spec["trainer"]
    outputs = spec["outputs"]
    data = vendor["training_strategy"]["data"]
    dataset_file = Path(data["dataset_file"])
    rows = dataset_rows(spec["dataset"], dataset_file)
    write_text_once(dataset_file, json.dumps(rows, indent=1, ensure_ascii=False) + "\n")

    output_dir = Path(vendor["output_dir"])
    ck_root = output_dir / "checkpoints"
    steps = checkpoint_steps(ck_root)
    if steps:
        vendor["checkpoints"]["load_checkpoint"] = str(ck_root)
        # The vendor draws its initial validation on a resume too; that step's previews were drawn before the stop,
        # so (as ai-toolkit, which samples first only on a fresh run) the resumed launch does not draw them again.
        vendor["validation"]["skip_initial_validation"] = True
        emit("resume", step=steps[-1])
    vendor_config = Path(outputs["vendorConfig"])
    vendor_config.parent.mkdir(parents=True, exist_ok=True)
    vendor_config.write_text(json.dumps(vendor, indent=1) + "\n", encoding="utf-8")  # JSON is YAML

    emit("preprocess-start", items=len(rows))
    Path(data["preprocessed_data_root"]).mkdir(parents=True, exist_ok=True)
    subprocess.run([sys.executable, "scripts/preprocess.py", str(vendor_config)], cwd=spec["trainerCwd"], check=True)
    emit("preprocess-done", items=len(rows))

    from ltx_trainer.config import LtxTrainerConfig
    from ltx_trainer.trainer import LtxvTrainer

    trainer = LtxvTrainer(LtxTrainerConfig.from_dict(vendor))
    sink = trainer._wandb
    original_log = sink.log

    def log(metrics, *, step=None):
        if "train/global_step" in metrics:
            lrs = [float(v) for k, v in metrics.items() if k.startswith("train/learning_rate")]
            loss = metrics.get("train/loss")
            dt = metrics.get("train/step_time")
            emit("step", step=int(metrics["train/global_step"]), loss=None if loss is None else float(loss),
                 lr=lrs[0] if lrs else None, dt=None if dt is None else round(float(dt), 4))
        return original_log(metrics, step=step)

    sink.log = log
    max_steps = int(outputs["maxSteps"])
    prefix = outputs["prefix"]
    checkpoint_dir = Path(outputs["checkpointDir"])
    samples_dir = Path(outputs["samplesDir"])
    vendor_samples = output_dir / "samples"
    n_samples = len(vendor["training_strategy"].get("validation", {}).get("samples") or [])

    run_validation = trainer._run_validation

    def validate(progress):
        step = int(trainer._global_step)
        emit("samples-start", step=step, n=n_samples)
        result = run_validation(progress)
        published = 0
        if vendor_samples.is_dir():
            for path in sorted(vendor_samples.iterdir()):
                m = SAMPLE.match(path.name)
                if not m or int(m.group(1)) != step:
                    continue
                index = int(m.group(2)) - 1
                target = samples_dir / f"{int(time.time() * 1000)}__{step:09d}_{index}.{m.group(3)}"
                atomic_copy(path, target)
                emit("sample-done", step=step, index=index, n=n_samples)
                published += 1
        emit("samples-done", step=step, n=published)
        return result

    trainer._run_validation = validate

    save_checkpoint = trainer._save_checkpoint

    def save():
        step = int(trainer._global_step)
        emit("save-start", step=step)
        step_dir = Path(save_checkpoint())
        name = f"{prefix}.safetensors" if step >= max_steps else f"{prefix}_{step:09d}.safetensors"
        target = checkpoint_dir / name
        atomic_copy(step_dir / "weights.safetensors", target)
        emit("save-done", step=step, path=str(target))
        emit("optimizer-saved", step=step, saved=(step_dir / "state.pt").is_file())
        return step_dir

    trainer._save_checkpoint = save

    emit("train-start", step=steps[-1] if steps else 0)
    try:
        trainer.train(disable_progress_bars=True)
    except KeyboardInterrupt:
        # The supervisor's stop (SIGINT): not an error. It classifies the outcome from its own stop request.
        emit("interrupted", step=int(trainer._global_step))
        return 130
    except BaseException as error:  # noqa: BLE001 - say what stopped it, then let it stop the process
        emit("error", message=f"{type(error).__name__}: {error}"[:300])
        raise
    emit("done", step=int(trainer._global_step))
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: ltx_trainer_launch.py CONFIG.json")
    sys.exit(main(sys.argv[1]))
