# Reconstruction evaluation harness (`scripts/recon-eval/`)

A reusable, method-agnostic way to score a photographic reconstruction against a public dataset's evaluation data.
It ships with the methodology: it reads a dataset from the path you give and contains no private data, no results and
no paths of ours. Issue #18. It is a research instrument, not a qualification: a score does not grant any method F5
camera authority ([FORENSICS_RECONSTRUCTION.md](FORENSICS_RECONSTRUCTION.md#f5-boundary)).

## The language rule

Every number in a report says which frame it lives in:

- **after Sim(3) alignment** — the method's cameras are aligned to the evaluation trajectory by a similarity
  transform (Umeyama). The scale is *borrowed from the evaluation data*. A "metre" there is an evaluation metre, not a
  dimension the method measured.
- **per-frame median scaling** — depth only; the scale is borrowed per frame.
- **metric** — no scale applied. Reported only for a method whose output claims metric scale. For a relative method
  the harness writes `not applicable: relative scale` and `metric_ate` refuses outright.
- **gauge-free / scale-free** — relative rotation, reprojection in pixels, and cross-view agreement in the method's own
  units.

**Relative geometry never claims physical dimensions.** Every report repeats this (`languageRule`), and so must any
text that quotes one.

## Reporting rules (owner, 2026-12-11)

1. **Accuracy always comes with its coverage, in the same row** (`coverageRule`). ATE carries the registered share
   (`0.0289 over 60/60 registered (unregistered 0.0%)`); depth error carries pixel and frame coverage; point accuracy
   carries the point count and the false and unsupported rates. Every coverage denominator is the whole frozen subset
   (every plan frame with evaluation depth, registered or not), so a method cannot look more accurate by
   reconstructing fewer cameras or points, and no mean silently drops a missing frame. Each run has one
   coverage-aware `summary`, and `--table` prints one line per method, condition and subset: ATE over the registered
   frames next to the unregistered share.
2. **Similarity-aligned and absolute-scale results are separate sections** (`summary.similarityAligned`,
   `summary.perFrameMedianScaled`, `summary.scaleFree`, `summary.absoluteScale`). The absolute section is never
   omitted: for a relative method (DA3-BASE, the incremental pipeline, F4) it reads `not applicable: relative scale`.
   The comparison table pairs methods on the SAME frozen subset and condition; a run that registered nothing reads as
   `none: 0/8 registered (coverage 0.0%)`, never a blank, and a method with no run on a subset says
   `no run on this subset`.
3. **Model confidence is a model output, never verified physical accuracy.** `summary.modelConfidence` carries the
   label and that statement. Its one check, `calibrationCheck`, is labelled an EVALUATION of the model's calibration:
   Spearman rank correlation between confidence and the measured per-pixel AbsRel against evaluation depth (negative
   = higher confidence went with lower error) and the mean error per confidence quartile. Confidence never enters an
   accuracy section.

## Workflow

Run with an interpreter that has NumPy (Pillow too, for TUM depth PNGs). In this repository's own development that
means the DGX Spark, never the editing machine.

1. **Freeze the plan before any run.** `freeze-plan` reads only the input list and checksums
   (`inputs/rgb.txt`, `SHA256SUMS`), chooses every subset and the held-out frames, writes canonical JSON and its
   SHA-256 (`<plan>.sha256`), and refuses to overwrite an existing plan. Record the SHA-256 before running anything.
   Selection: nearest frame to evenly spaced time targets; held-out = the frame nearest the midpoint between base-set
   frames g and g+1 (g = 0, 2, …); the dense set skips held-out frames; sparse levels halve the base set.
2. **Declare conditions in the plan.** `images-only` always; `published-calibration` only with
   `--published-calibration fx,fy,cx,cy --calibration-source "…"`. The published-calibration arm is a separate,
   labelled condition; a reconstruction whose condition the plan does not declare is refused.
3. **Run the method** however it runs (outside the harness), keeping a frame map (method frame id → dataset key) and a
   run record (`wallSeconds`, `peakRssKiB`, optionally `peakDeviceBytes`).
4. **Adapt** the method's own output to `recon-eval-reconstruction/v1`:
   `adapt --method incremental|f4 --result … --frame-map … --run-record … --condition … --set … --out recon.json`.
5. **Score**: `score --plan plan.json --plan-sha <sha> --dataset DIR --reconstruction recon*.json --out report.json
   --table`. A plan whose bytes differ from the recorded SHA-256 is refused; so is a reconstruction that was given a
   held-out frame or whose input frames are not exactly the plan's set.

```sh
P=scripts/recon-eval/cli.py
python3 -I -B $P freeze-plan --dataset "$DATA" --name "TUM RGB-D freiburg1_desk" --out plan.json
python3 -I -B $P adapt --method incremental --result out/incremental-geometry.json --frame-map run.json \
  --run-record run.json --condition images-only --set dense60 --out recon/dense60.json
python3 -I -B $P score --plan plan.json --plan-sha "$(cut -d' ' -f1 plan.json.sha256)" --dataset "$DATA" \
  --reconstruction recon/*.json --out report.json --table
```

## Inputs: `recon-eval-reconstruction/v1`

One document per run: `methodId`, `condition`, `set`, `repeat`, `scale` (`relative` or `metric`), `inputFrames` (the
dataset keys given to the method), `runRecord`, `sourceSha256`, and `models`. Each model keeps its own gauge (it is
aligned separately and never merged) and holds:

- `frames`: `key`, `role` (`input` or `held-out`), `camera` (`SIMPLE_PINHOLE`, `PINHOLE`, `SIMPLE_RADIAL`, `RADIAL`,
  `OPENCV` with COLMAP parameter order, `width`, `height`), `worldToCameraR`, `worldToCameraT` (null when
  unobservable); optional `depth` (`.npy`, camera-z in method units, 0 or NaN = none); optional `confidence` (`.npy`),
  which must carry the label **"model output, not a calibrated probability"**.
- `points` (optional): `xyz`, `frames` (the frames the method records as seeing it), `support` (distinct views),
  optional `observations` (`key`, `xy`).

Adapters: `incremental` reads `forensic-geometry-incremental/v1` (`scene-geometry-incremental/v1`: every model, its
points with their frame ids, pixel observations from the primary view); `f4` reads F4's `forensic-geometry/v1`
(`scene-geometry`, one model, observations from the frames' features). Their method ids differ, and reports group by
method id: F4 and new-method results never share a table without it.

Held-back photographs (`adapt … --localization localization.json`): a `scene-geometry-localize/v1` record
(`forensic-localization/v1`) made against the very `--result` record (its model SHA-256 must equal the result's, and
unchanged) adds each registered held-back photograph to the primary model as a `held-out` frame with its localized
pose; each is found in the frame map by its display SHA-256, a held-back photograph that was a method input is refused,
and every localization failure is kept with its reason (`heldOutLocalization`). With `--heldout-renders
heldout-renders.npz --heldout-evaluation evaluation.json` from a `gaussian-reconstruction/v1` job, each held-back
rendered depth (`depth_XX`, expected camera-z in model units) is written beside the output as
`heldout-depth/<key>.npy` and scored as that frame's depth: rendered expected depth, not first-hit or measured depth.

DA3-BASE needs no adapter: its provider (`forensics-server/providers/da3_base/`, branch
`recon/da3-provider-20261210`) writes `recon-eval-reconstruction/v1` itself (`learned-estimate/da3-base@<revision>`,
`scale: relative`, one model with `points: null`, per-frame PINHOLE cameras, `depth/<key>.npy` camera-z and
`confidence/<key>.npy` with the label, `runRecord` filled by the run). The scorer reads its cameras, dense depth and
confidence; a test pins that exact shape, and the provider's own `reconstruct()` + `write_outputs()` with a stub network
was scored end to end on the Spark (2026-12-11).

## Metrics

Per run: registered share (primary model and any kept model) and the number of models (kept / discarded). Per model:

| Metric | Frame | Notes |
|---|---|---|
| ATE RMSE (camera centres) | after Sim(3) alignment | Umeyama; at least three posed frames; the Sim(3) scale is reported |
| ATE RMSE without scale | metric | metric-claiming methods only; else `not applicable: relative scale` |
| RPE rotation, consecutive and all pairs | gauge-free | angle of `(Gi⁻¹Gj)⁻¹(Pi⁻¹Pj)`; consecutive = plan (time) order |
| RPE translation, consecutive and all pairs | after Sim(3) alignment (and metric for metric methods) | |
| Held-out pose error (position, rotation) | after the Sim(3) fitted on the input cameras only | localized held-out frames; coverage = localized over every plan held-out frame (`heldOutPoses`) |
| Dense depth AbsRel, δ<1.25, median abs, false share | sim3, per-frame median, metric (metric methods only) | frames with a method depth map; held-out frames scored separately; `falseShare` = scored pixels whose relative error exceeds the false-geometry tolerance (default 0.10), over the scored pixels |
| Coverage | — | dense: share of valid evaluation-depth pixels of the whole plan set where the method gives a valid depth; sparse: distinct projected-point pixels over the same denominator; frames covered over the plan set. Unregistered frames stay in every denominator |
| Model confidence | model output | label + statement; `calibrationCheck` (Spearman of confidence vs measured AbsRel, error per confidence quartile) is an evaluation of the model's calibration, never accuracy |
| Multi-view consistency | scale-free | reprojection error into each observing view; a point against other views' predicted depth; depth maps unprojected and compared view to view |
| False geometry | the first available of sim3 / per-frame median | a point whose median relative depth error over the views that see it exceeds the tolerance (default 0.10) |
| Unsupported geometry | — | points seen by fewer than N views (default 3) |
| Focal estimates | pixels | per-frame fx/fy median and range, with the method's intrinsics claims; with `--reference-focal fx,fy --reference-focal-source …` also their relative error against a published calibration, an evaluation-only comparison that never reaches a method |
| Runtime, peak memory | — | from the run record, never re-measured |

Pixel lookup is the nearest pixel to the projection; evaluation depth is read where it is valid (> 0). Two runs of
the same method, condition and set are compared by output SHA-256 (`determinism`).

## Tests

`scripts/recon-eval/test_recon_eval.py` (wrapped by `tests/recon-eval-harness.test.mjs`) builds a synthetic world with
analytic depth and checks: a known Sim(3) transform of the truth scores ATE ≈ 0 and recovers the scale; a perturbed
camera does not; a planted off-surface point is the one false point; a one-view point is unsupported; scale ambiguity
is resolved only through labelled alignment (metric reads `not applicable`); metric ATE is refused for relative methods
and exposes a wrong scale for metric ones; held-out leaks, undeclared conditions, unlabelled confidence and an unfrozen
plan are refused; methods stay in separate tables; focal estimates are summarized against a published value; the
adapters read both formats; distortion round-trips. The reporting rules have their own: a half-registered run keeps
ATE beside its 50% unregistered share and halves its depth coverage; a run with no models reads as coverage 0 in every
table; the absolute section exists and says `not applicable: relative scale` for a relative method; the comparison
pairs methods on one subset; confidence that ranks error shows a negative Spearman and random confidence does not; and
the DA3 provider's exact document is read. Each guard was proved by deliberate mutation (2026-12-11, DGX Spark): all 21
mutations were caught. Held-out poses: a held-out camera under the input Sim(3) scores zero and a shifted one scores
its shift in evaluation units, the input ATE is unchanged by held-out frames, and a frame that failed to localize stays
in the coverage denominator; a localization against another or a changed model, or one whose held-back photograph was a
method input, is refused.

## TUM RGB-D layout

`inputs/rgb.txt`, `inputs/rgb/*.png`, `SHA256SUMS` (paths relative to the dataset directory) and
`evaluation/{groundtruth.txt, depth.txt, depth/*.png}`; the optional `evaluation/associations-rgb-*.txt` are used when
present, otherwise the TUM `associate.py` rule (greedy unique nearest timestamp, 0.02 s). Depth PNGs are metres × 5000.
Keep `evaluation/` away from any method: only the scorer reads it. freiburg1 images carry real lens distortion; a
PINHOLE published-calibration arm does not model it, and its label should say so.
