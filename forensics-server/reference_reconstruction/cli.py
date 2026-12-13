"""CLI for Lane B reference reconstruction. No forensic analyzer registration."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .config import d2_config, public_lego_config
from .datasets import load_blender_scene, load_d2_scene
from .sanity import run_sanity
from .train import train_scene


def _surfaces(path: Path) -> list:
    spec = json.loads(Path(path).read_text())
    return spec["surfaces"]


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="reference_reconstruction")
    sub = p.add_subparsers(dest="cmd", required=True)

    def add_common(sp):
        sp.add_argument("--out", required=True)
        sp.add_argument("--lego-root", default="")
        sp.add_argument("--d2-cameras", default="")
        sp.add_argument("--d2-scene", default="")
        sp.add_argument("--steps", type=int, default=None)
        sp.add_argument("--seed", type=int, default=None)
        sp.add_argument("--init", default="random", choices=["random", "rays", "privileged-surfaces"])
        sp.add_argument("--init-num-pts", type=int, default=None)
        sp.add_argument("--eval-every", type=int, default=None)
        sp.add_argument("--eval-test-limit", type=int, default=None)
        sp.add_argument("--eval-train-limit", type=int, default=None)
        return sp

    add_common(sub.add_parser("sanity-lego"))
    add_common(sub.add_parser("sanity-d2"))
    add_common(sub.add_parser("train-lego"))
    add_common(sub.add_parser("train-d2"))
    return p


def _apply(cfg, args):
    if args.steps is not None:
        cfg.max_steps = args.steps
        cfg.save_every = max(1, min(cfg.save_every, cfg.max_steps))
        cfg.eval_every = max(1, min(cfg.eval_every, cfg.max_steps))
        cfg.refine_stop_iter = min(cfg.refine_stop_iter, cfg.max_steps)
    if args.seed is not None:
        cfg.seed = args.seed
    if args.init_num_pts is not None:
        cfg.init_num_pts = args.init_num_pts
    if args.eval_every is not None:
        cfg.eval_every = args.eval_every
    if args.eval_test_limit is not None:
        cfg.eval_test_limit = args.eval_test_limit
    if args.eval_train_limit is not None:
        cfg.eval_train_limit = args.eval_train_limit
    return cfg


def main(argv=None) -> None:
    args = build_parser().parse_args(argv)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if args.cmd.endswith("lego"):
        if not args.lego_root:
            raise SystemExit("--lego-root is required")
        cfg = _apply(public_lego_config(), args)
        scene = load_blender_scene(Path(args.lego_root))
        surfaces = None
    else:
        if not args.d2_cameras:
            raise SystemExit("--d2-cameras is required")
        cfg = _apply(d2_config(), args)
        scene = load_d2_scene(Path(args.d2_cameras))
        surfaces = _surfaces(Path(args.d2_scene)) if args.d2_scene else None
    if args.cmd.startswith("sanity"):
        run_sanity(scene, cfg, out / "sanity.json")
        return
    train_scene(scene, cfg, out, init=args.init, surfaces=surfaces, held_out_until_end=True)
