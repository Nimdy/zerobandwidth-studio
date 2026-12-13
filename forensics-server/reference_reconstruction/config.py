"""Reference reconstruction hyperparameters.

Sources (STANDARD reconstruction practice, not privileged):
- Kerbl et al. 2023, 3D Gaussian Splatting (ADC densify/prune, L1+SSIM, SH schedule, per-family LR)
- gsplat 1.6.0 DefaultStrategy and examples/simple_trainer.py
  https://docs.gsplat.studio/main/apis/strategy.html
  commit 512d366b67073d77ca099ede742683c165dfc23b (Spark candidate5 pin)
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Sequence


@dataclass
class ReferenceConfig:
    name: str = "reference-v1"
    seed: int = 42
    max_steps: int = 30_000
    sh_degree: int = 3
    sh_degree_interval: int = 1_000
    init_num_pts: int = 100_000
    init_opacity: float = 0.1
    init_scale: float = 1.0
    init_extent: float = 1.5
    means_lr: float = 1.6e-4
    means_lr_final_ratio: float = 0.01
    scales_lr: float = 5e-3
    opacities_lr: float = 5e-2
    quats_lr: float = 1e-3
    sh0_lr: float = 2.5e-3
    shN_lr: float = 2.5e-3 / 20.0
    ssim_lambda: float = 0.2
    near_plane: float = 0.01
    far_plane: float = 1e10
    eps2d: float = 0.3
    packed: bool = False
    rasterize_mode: str = "classic"
    background: Sequence[float] = field(default_factory=lambda: (1.0, 1.0, 1.0))
    eval_every: int = 2_000
    save_every: int = 7_000
    log_every: int = 100
    densify: bool = True
    prune_opa: float = 0.005
    grow_grad2d: float = 0.0002
    grow_scale3d: float = 0.01
    grow_scale2d: float = 0.05
    prune_scale3d: float = 0.1
    prune_scale2d: float = 0.15
    refine_start_iter: int = 500
    refine_stop_iter: int = 15_000
    reset_every: int = 3_000
    refine_every: int = 100
    max_gaussians: int = 4_000_000
    eval_train_limit: int = 8
    eval_val_limit: int = 8
    eval_test_limit: int = 200
    save_vis_limit: int = 4

    def as_dict(self) -> dict:
        d = asdict(self)
        d["background"] = list(self.background)
        return d


def public_lego_config() -> ReferenceConfig:
    return ReferenceConfig(
        name="public-lego-reference-v1",
        background=(1.0, 1.0, 1.0),
    )


def d2_config() -> ReferenceConfig:
    return ReferenceConfig(
        name="d2-reference-v1",
        background=(18.0 / 255.0, 18.0 / 255.0, 18.0 / 255.0),
        init_extent=1.2,
    )
