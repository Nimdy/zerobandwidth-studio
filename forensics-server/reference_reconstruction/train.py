"""Reference 3DGS training loop. Discovery-phase execution, not forensic qualification."""
from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
import torch

from .config import ReferenceConfig
from .datasets import Scene, load_image
from .evaluate import (
    alpha_image,
    contact_sheet,
    depth_image,
    numpy_metrics,
    residual_image,
    save_rgb,
    ssim_numpy,
)
from .gaussian_model import (
    create_privileged_surface_splats,
    create_random_splats,
    create_ray_splats,
    make_optimizers,
    rasterize,
    set_means_lr,
)
from .loss import photometric_loss


def _import_gsplat():
    import gsplat
    from gsplat.strategy import DefaultStrategy

    return gsplat, DefaultStrategy


def means_lr_at(cfg: ReferenceConfig, scene_scale: float, step: int) -> float:
    init = cfg.means_lr * scene_scale
    final = init * cfg.means_lr_final_ratio
    t = min(step / max(cfg.max_steps, 1), 1.0)
    return init * (final / init) ** t


def splat_stats(splats) -> dict:
    with torch.no_grad():
        scales = torch.exp(splats["scales"])
        opa = torch.sigmoid(splats["opacities"])
        aniso = (scales.max(dim=-1).values / scales.min(dim=-1).values.clamp_min(1e-8)).cpu().numpy()
        return {
            "count": int(splats["means"].shape[0]),
            "scaleMean": float(scales.mean().cpu()),
            "scaleMedian": float(scales.median().cpu()),
            "scaleMin": float(scales.min().cpu()),
            "scaleMax": float(scales.max().cpu()),
            "anisoP50": float(np.median(aniso)),
            "anisoP95": float(np.quantile(aniso, 0.95)),
            "opacityMean": float(opa.mean().cpu()),
            "opacityP50": float(opa.median().cpu()),
            "opacityLt005": float((opa < 0.005).float().mean().cpu()),
        }


def evaluate_split(gsplat, splats, cameras, cfg, device, sh_degree, out_dir: Path | None, tag: str, limit: int):
    results = []
    vis_count = 0
    for cam in cameras[:limit]:
        with torch.no_grad():
            renders, alphas, _ = rasterize(gsplat, splats, cam, sh_degree, cfg, device, render_mode="RGB+ED")
            pred = renders[0, ..., :3].clamp(0, 1)
            depth = renders[0, ..., 3]
            alpha = alphas[0, ..., 0]
        target_np = load_image(cam)
        target = torch.tensor(target_np, device=device, dtype=pred.dtype)
        pred_np = pred.detach().cpu().numpy()
        metrics = numpy_metrics(pred_np, target_np)
        metrics["ssim"] = ssim_numpy(pred, target)
        metrics["name"] = cam.name
        metrics["split"] = cam.split
        results.append(metrics)
        if out_dir is not None and vis_count < cfg.save_vis_limit:
            vis_count += 1
            stem = f"{tag}-{cam.name.replace('/', '_').replace(':', '_')}"
            save_rgb(out_dir / f"{stem}-target.png", target_np)
            save_rgb(out_dir / f"{stem}-pred.png", pred_np)
            save_rgb(out_dir / f"{stem}-residual.png", residual_image(pred_np, target_np))
            save_rgb(out_dir / f"{stem}-depth.png", depth_image(depth.detach().cpu().numpy()))
            save_rgb(out_dir / f"{stem}-alpha.png", alpha_image(alpha.detach().cpu().numpy()))
            save_rgb(
                out_dir / f"{stem}-sheet.png",
                contact_sheet(
                    [
                        target_np,
                        pred_np,
                        residual_image(pred_np, target_np),
                        depth_image(depth.detach().cpu().numpy()),
                        alpha_image(alpha.detach().cpu().numpy()),
                    ]
                ),
            )
    if not results:
        return {"n": 0}
    keys = ["psnrDb", "ssim", "nMAE", "p95Residual", "edgeMae"]
    summary = {k: float(np.mean([r[k] for r in results if r[k] is not None])) for k in keys}
    summary["n"] = len(results)
    summary["perView"] = results
    return summary


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, default=str))


def train_scene(
    scene: Scene,
    cfg: ReferenceConfig,
    out_dir: Path,
    init: str = "random",
    surfaces: list | None = None,
    held_out_until_end: bool = True,
) -> dict:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    vis_dir = out_dir / "visuals"
    vis_dir.mkdir(exist_ok=True)
    gsplat, DefaultStrategy = _import_gsplat()
    device = torch.device("cuda")
    torch.manual_seed(cfg.seed)
    torch.cuda.manual_seed_all(cfg.seed)
    np.random.seed(cfg.seed)
    torch.cuda.reset_peak_memory_stats()

    if init == "random":
        splats = create_random_splats(scene, cfg, device)
    elif init == "rays":
        splats = create_ray_splats(scene, cfg, device)
    elif init == "privileged-surfaces":
        if not surfaces:
            raise ValueError("privileged-surfaces init requires generator surfaces")
        splats = create_privileged_surface_splats(scene, surfaces, cfg, device)
    else:
        raise ValueError(init)

    optimizers = make_optimizers(splats, cfg, scene.scene_scale)
    strategy = None
    strategy_state = None
    if cfg.densify:
        strategy = DefaultStrategy(
            prune_opa=cfg.prune_opa,
            grow_grad2d=cfg.grow_grad2d,
            grow_scale3d=cfg.grow_scale3d,
            grow_scale2d=cfg.grow_scale2d,
            prune_scale3d=cfg.prune_scale3d,
            prune_scale2d=cfg.prune_scale2d,
            refine_start_iter=cfg.refine_start_iter,
            refine_stop_iter=cfg.refine_stop_iter,
            reset_every=cfg.reset_every,
            refine_every=cfg.refine_every,
            verbose=True,
        )
        strategy.check_sanity(splats, optimizers)
        strategy_state = strategy.initialize_state(scene_scale=scene.scene_scale)

    train_cams = scene.train
    if not train_cams:
        raise ValueError("scene has no train cameras")
    images = [torch.tensor(load_image(c), device=device) for c in train_cams]
    rng = np.random.default_rng(cfg.seed)

    history = []
    density = [{"iteration": 0, "count": int(splats["means"].shape[0]), "reason": f"init:{init}"}]
    evals = []
    started = time.monotonic()
    write_json(
        out_dir / "config.json",
        {
            "lane": "REFERENCE-RD",
            "qualificationAuthority": False,
            "productionAuthority": False,
            "heldOutPolicy": "held-out is evaluated only after the last step; validation is logged and does not select a checkpoint",
            "init": init,
            "privileged": init.startswith("privileged"),
            "scene": {
                "name": scene.name,
                "family": scene.family,
                "sceneScale": scene.scene_scale,
                "focus": scene.focus.tolist(),
                "nTrain": len(scene.train),
                "nVal": len(scene.val),
                "nTest": len(scene.test),
                "notes": scene.notes,
            },
            "config": cfg.as_dict(),
            "gsplatVersion": gsplat.__version__,
        },
    )

    for step in range(1, cfg.max_steps + 1):
        set_means_lr(optimizers, means_lr_at(cfg, scene.scene_scale, step))
        index = int(rng.integers(0, len(train_cams)))
        cam = train_cams[index]
        sh_degree = min(step // cfg.sh_degree_interval, cfg.sh_degree)
        for opt in optimizers.values():
            opt.zero_grad(set_to_none=True)
        renders, alphas, info = rasterize(gsplat, splats, cam, sh_degree, cfg, device, render_mode="RGB")
        pred = renders[0]
        loss, l1, ssim = photometric_loss(pred, images[index], cfg.ssim_lambda)
        if not torch.isfinite(loss):
            raise RuntimeError(f"non-finite loss at step {step}")
        if strategy is not None:
            strategy.step_pre_backward(splats, optimizers, strategy_state, step, info)
        loss.backward()
        for opt in optimizers.values():
            opt.step()
        if strategy is not None:
            strategy.step_post_backward(splats, optimizers, strategy_state, step, info, packed=cfg.packed)
        with torch.no_grad():
            splats["quats"].copy_(torch.nn.functional.normalize(splats["quats"], dim=-1))
        count = int(splats["means"].shape[0])
        if strategy is not None and count >= cfg.max_gaussians:
            strategy = None
            print(
                f"Gaussian cap {cfg.max_gaussians} reached at step {step} N={count}; densify/prune frozen",
                flush=True,
            )
        if step % cfg.log_every == 0 or step == 1:
            rec = {
                "iteration": step,
                "loss": float(loss.detach()),
                "l1": float(l1.detach()),
                "ssim": float(ssim.detach()),
                "count": count,
                "shDegree": sh_degree,
                "elapsedSeconds": time.monotonic() - started,
                "trainFrame": cam.name,
            }
            history.append(rec)
            print(
                f"[{scene.name} {init}] step {step}/{cfg.max_steps} loss={rec['loss']:.5f} "
                f"l1={rec['l1']:.5f} ssim={rec['ssim']:.4f} N={count} sh={sh_degree}",
                flush=True,
            )
        if step % 500 == 0:
            density.append({"iteration": step, "count": count})
        do_eval = step % cfg.eval_every == 0 or step == cfg.max_steps
        if do_eval:
            sh_eval = min(step // cfg.sh_degree_interval, cfg.sh_degree)
            payload = {
                "iteration": step,
                "stats": splat_stats(splats),
                "train": evaluate_split(
                    gsplat, splats, scene.train, cfg, device, sh_eval, vis_dir if step == cfg.max_steps else None, f"{step:06d}-train", cfg.eval_train_limit
                ),
                "val": evaluate_split(
                    gsplat, splats, scene.val, cfg, device, sh_eval, vis_dir if step == cfg.max_steps else None, f"{step:06d}-val", cfg.eval_val_limit
                ),
            }
            if (not held_out_until_end) or step == cfg.max_steps:
                payload["heldOut"] = evaluate_split(
                    gsplat,
                    splats,
                    scene.test,
                    cfg,
                    device,
                    sh_eval,
                    vis_dir,
                    f"{step:06d}-heldout",
                    cfg.eval_test_limit,
                )
            evals.append(payload)
            write_json(out_dir / "eval-latest.json", payload)
            print(
                f"  eval step {step} trainPSNR={payload['train'].get('psnrDb')} "
                f"valPSNR={payload['val'].get('psnrDb')} N={payload['stats']['count']}",
                flush=True,
            )
        if step % cfg.save_every == 0 or step == cfg.max_steps:
            ckpt = {k: v.detach().cpu() for k, v in splats.items()}
            torch.save({"step": step, "splats": ckpt, "config": cfg.as_dict()}, out_dir / f"ckpt-{step:06d}.pt")

    torch.cuda.synchronize()
    report = {
        "schema": "f5-reference-training-report/v1",
        "lane": "REFERENCE-RD",
        "init": init,
        "scene": scene.name,
        "elapsedSeconds": time.monotonic() - started,
        "torchPeakAllocatedBytes": int(torch.cuda.max_memory_allocated()),
        "torchPeakReservedBytes": int(torch.cuda.max_memory_reserved()),
        "finalStats": splat_stats(splats),
        "history": history,
        "densityHistory": density,
        "evals": evals,
        "final": evals[-1] if evals else None,
    }
    write_json(out_dir / "report.json", report)
    print(f"DONE {scene.name} {init} elapsed={report['elapsedSeconds']:.1f}s final={report['final']}", flush=True)
    return report
