"""recon-eval: reconstruction evaluation harness (plan freezing, method adapters, scoring).

  freeze-plan  --dataset DIR --name NAME --out PLAN.json [--base 16] [--dense 60]
               [--published-calibration fx,fy,cx,cy --calibration-source TEXT]
  verify-plan  --plan PLAN.json --sha SHA256
  adapt        --method incremental|f4|learned --result OUTPUT.json --frame-map MAP.json --condition ID --set NAME
               [--repeat N] [--run-record RUN.json] --out RECON.json [--init-grid STRIDE,OFFSET] [--method-id ID]
               [--localization LOCALIZATION.json [--heldout-renders RENDERS.npz --heldout-evaluation EVALUATION.json]]
               (held-back photographs are looked up in the frame map by display SHA-256; `learned` reads a governed
               DA3-BASE run's reconstruction.json with its artifacts.json and arrays beside it and writes the checked
               arrays beside --out; --init-grid scores the da3-init reconstruction's step-0 points instead)
  score        --plan PLAN.json --plan-sha SHA256 --dataset DIR --reconstruction R.json [R.json ...] --out REPORT.json
               [--tolerance 0.10] [--min-support 3] [--table]

Run with the interpreter that has NumPy (and Pillow for TUM depth): python3 -I -B scripts/recon-eval/cli.py ...
The dataset is read from the path you give; nothing private is bundled. See docs/RECONSTRUCTION_EVALUATION.md.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import adapters  # noqa: E402
import evalcore  # noqa: E402
import tum  # noqa: E402


def _read_json(path):
    return json.loads(pathlib.Path(path).read_text())


def plan_sha(path) -> str:
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def verified_plan(path, expected: str) -> dict:
    actual = plan_sha(path)
    if actual != expected:
        raise evalcore.Refusal('the plan is not the frozen one: sha256 %s, recorded %s' % (actual, expected))
    return _read_json(path)


def plan_keys(plan: dict):
    keys = set()
    for entries in list(plan['sets'].values()) + [plan.get('heldOut', [])]:
        keys.update(e.get('key', e.get('timestamp')) for e in entries)
    return keys


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog='recon-eval')
    sub = p.add_subparsers(dest='cmd', required=True)
    f = sub.add_parser('freeze-plan')
    f.add_argument('--dataset', required=True)
    f.add_argument('--name', required=True)
    f.add_argument('--out', required=True)
    f.add_argument('--base', type=int, default=16)
    f.add_argument('--dense', type=int, default=60)
    f.add_argument('--published-calibration')
    f.add_argument('--calibration-source')
    v = sub.add_parser('verify-plan')
    v.add_argument('--plan', required=True)
    v.add_argument('--sha', required=True)
    a = sub.add_parser('adapt')
    a.add_argument('--method', required=True, choices=sorted(adapters.ADAPTERS))
    a.add_argument('--result', required=True)
    a.add_argument('--frame-map', required=True)
    a.add_argument('--condition', required=True)
    a.add_argument('--set', required=True)
    a.add_argument('--repeat', type=int, default=1)
    a.add_argument('--run-record')
    a.add_argument('--out', required=True)
    a.add_argument('--method-id', help='report this record under its own method id (e.g. the trained splat\'s held-back renders apart from the DA3 run\'s row); the adapted id is kept as adaptedMethodId')
    a.add_argument('--init-grid', help='learned only: STRIDE,OFFSET of the gaussian-reconstruction-da3-init/v1 configuration (its step-0 points)')
    a.add_argument('--localization', help='a scene-geometry-localize/v1 (or -da3/v1) record made against --result: its held-back poses become held-out frames')
    a.add_argument('--heldout-renders', help='gaussian-reconstruction/v1 heldout-renders.npz: its rendered depth joins the held-out frames')
    a.add_argument('--heldout-evaluation', help='the same job\'s evaluation.json (maps each render index to its photograph)')
    s = sub.add_parser('score')
    s.add_argument('--plan', required=True)
    s.add_argument('--plan-sha', required=True)
    s.add_argument('--dataset', required=True)
    s.add_argument('--reconstruction', required=True, nargs='+')
    s.add_argument('--out', required=True)
    s.add_argument('--tolerance', type=float, default=0.10)
    s.add_argument('--min-support', type=int, default=3)
    s.add_argument('--table', action='store_true')
    s.add_argument('--reference-focal', help='fx,fy of a published calibration: an EVALUATION-ONLY comparison for the focal estimates')
    s.add_argument('--reference-focal-source')
    args = p.parse_args(argv)
    try:
        if args.cmd == 'freeze-plan':
            out = pathlib.Path(args.out)
            if out.exists():
                raise evalcore.Refusal('%s exists; a frozen plan is never overwritten' % out)
            calibration = [float(x) for x in args.published_calibration.split(',')] if args.published_calibration else None
            plan = tum.freeze_plan(pathlib.Path(args.dataset), args.name, args.base, args.dense, calibration, args.calibration_source)
            raw = evalcore.canonical_bytes(plan)
            out.write_bytes(raw)
            sha = evalcore.sha256_bytes(raw)
            pathlib.Path(str(out) + '.sha256').write_text('%s  %s\n' % (sha, out.name))
            print(sha)
        elif args.cmd == 'verify-plan':
            verified_plan(args.plan, args.sha)
            print('plan verified')
        elif args.cmd == 'adapt':
            raw = pathlib.Path(args.result).read_bytes()
            frame_map_doc = _read_json(args.frame_map)
            record = _read_json(args.run_record) if args.run_record else None
            mapping = adapters.frame_map_from(frame_map_doc)
            extra = {}
            if args.method == 'learned':
                grid = [int(x) for x in args.init_grid.split(',')] if args.init_grid else None
                if grid is not None and len(grid) != 2:
                    raise evalcore.Refusal('--init-grid takes STRIDE,OFFSET')
                extra = {'source_dir': pathlib.Path(args.result).parent, 'out_dir': pathlib.Path(args.out).parent, 'init_grid': grid}
            elif args.init_grid:
                raise evalcore.Refusal('--init-grid applies to --method learned only')
            recon = adapters.ADAPTERS[args.method](json.loads(raw), mapping, args.condition, args.set,
                                                   args.repeat, record, hashlib.sha256(raw).hexdigest(), **extra)
            if bool(args.heldout_renders) != bool(args.heldout_evaluation) or (args.heldout_renders and not args.localization):
                raise evalcore.Refusal('--heldout-renders and --heldout-evaluation go together, with --localization')
            if args.localization:
                depth = None
                if args.heldout_renders:
                    with adapters.np.load(args.heldout_renders, allow_pickle=False) as renders:
                        depth = adapters.heldout_depth_files(renders, _read_json(args.heldout_evaluation), mapping, pathlib.Path(args.out).parent)
                recon = adapters.add_localization(recon, _read_json(args.localization), mapping, depth)
            if args.method_id:
                recon = dict(recon, methodId=args.method_id, adaptedMethodId=recon['methodId'])
            evalcore.load_reconstruction(recon, pathlib.Path(args.out).parent)  # validate before writing
            pathlib.Path(args.out).write_text(json.dumps(recon, indent=1) + '\n')
        else:
            plan = verified_plan(args.plan, args.plan_sha)
            focal = [float(x) for x in args.reference_focal.split(',')] if args.reference_focal else None
            if focal is not None and (len(focal) != 2 or not args.reference_focal_source):
                raise evalcore.Refusal('--reference-focal takes fx,fy and needs --reference-focal-source')
            reference = tum.load_reference(pathlib.Path(args.dataset), plan_keys(plan), focal, args.reference_focal_source)
            recons = [evalcore.load_reconstruction(_read_json(r), pathlib.Path(r).parent) for r in args.reconstruction]
            report = evalcore.score(plan, args.plan_sha, recons, reference, args.tolerance, args.min_support)
            pathlib.Path(args.out).write_text(json.dumps(report, indent=1, default=float) + '\n')
            if args.table:
                print(evalcore.table(report))
                print('### Coverage-aware summary per condition')
                print(evalcore.condition_summary(report))
                print()
                print('### Methods paired on the same frozen subset')
                print(evalcore.comparison(report))
    except evalcore.Refusal as refusal:
        print('REFUSED: %s' % refusal, file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
