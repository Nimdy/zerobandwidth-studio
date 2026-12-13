#!/usr/bin/env python3
"""Start a built Studio (`next start`) as a private, fenced acceptance sandbox (editor acceptance, zs#2).

Run it from the root of a code tree that holds a production build (`--dist-dir`, e.g. `.next/slot-a`) and no `.env*`
file, INSIDE the reviewed CPU fence (Landlock: only the sandbox root is writable and TCP reaches only the fence's
ports). It never starts anything a live install runs:

- every store lives under STATE: the project store (ZB_TEST_PROJECT_DATA_DIR, which the store honours only under
  NODE_TEST_CONTEXT), the ingredients library, the cockpit database, ComfyUI's input/output/models trees, the edit
  media cache and export area (beside the database), trainers, forensics and Lab evidence;
- every service URL the code reads is CLOSED (http://127.0.0.1:1): BRAIN_URL, BRAIN_PLANNER_URL, BRAIN_READER_URL,
  COCKPIT_VLM_URL, VOICE_SERVER_URL. COMFY_URL points at the read-only /view stand-in (comfy-view-standin.py), which
  refuses /prompt and everything else, so the sandbox's GPU worker can never submit. The launcher refuses to start
  when the code tree reads a `*_URL` variable this list does not close, so a new service cannot slip past it;
- NODE_TEST_CONTEXT also makes the Spark's unit probe and ComfyUI restart script refuse to run; COCKPIT_DEV_FIXTURES=0
  keeps developer fixtures off, as in production.

Usage (inside the fence, cwd = the code tree):
  sandbox-next.py --state STATE --port PORT --comfy-url http://127.0.0.1:VIEWPORT [--dist-dir .next/slot-a]
                  [--python PYTHON] [--hardware-profile dgx-spark] [--encode-profile spark-master]
                  [--compute-mode studio] [--print-env] [--allow-unfenced]
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

CLOSED = "http://127.0.0.1:1"
CLOSED_URLS = ("BRAIN_URL", "BRAIN_PLANNER_URL", "BRAIN_READER_URL", "COCKPIT_VLM_URL", "VOICE_SERVER_URL")
FENCE = "landlock-device-tools/v2"
ENV_FILES = (".env", ".env.local", ".env.production", ".env.production.local", ".env.development",
             ".env.development.local")
URL_READ = re.compile(r"process\.env(?:\.|\[\s*[\"'])([A-Z][A-Z0-9_]*_URL)\b")
SOURCE_DIRS = ("lib", "app", "components")
SOURCE_FILES = ("instrumentation.ts", "instrumentation-node.ts", "next.config.ts")


def url_variables_read(tree):
    """Every `process.env.X_URL` the code tree's server and client sources read (tests excluded)."""
    found = set()
    files = [tree / name for name in SOURCE_FILES if (tree / name).is_file()]
    for directory in SOURCE_DIRS:
        base = tree / directory
        if base.is_dir():
            files += [p for p in base.rglob("*") if p.suffix in (".ts", ".tsx", ".mjs", ".js") and ".test." not in p.name]
    for path in files:
        found.update(URL_READ.findall(path.read_text(encoding="utf-8", errors="replace")))
    return found


def sandbox_environment(state, port, comfy_url, dist_dir, python=None, hardware_profile="dgx-spark",
                        encode_profile="spark-master", compute_mode="studio", base=None):
    """The complete environment for the sandbox's `next start` (pure: no filesystem access)."""
    state = Path(state)
    env = dict(base if base is not None else os.environ)
    # Drop any inherited app configuration; the fence's own identity (ZB_CPU_*) stays visible to children.
    for key in [k for k in env if k.startswith(("COMFY_", "BRAIN_", "COCKPIT_", "FORENSICS_", "EDIT_", "LAB_", "ZB_", "VOICE_"))
                and not k.startswith("ZB_CPU_")]:
        del env[key]
    env.update({
        "NODE_ENV": "production",
        "NODE_TEST_CONTEXT": "editor-acceptance-sandbox",
        "COCKPIT_DEV_FIXTURES": "0",
        "ZB_NEXT_DIST_DIR": dist_dir,
        "COCKPIT_DB_PATH": str(state / "cockpit.db"),
        "ZB_TEST_PROJECT_DATA_DIR": str(state / "projects"),
        "ZB_TEST_INGREDIENTS_DATA_DIR": str(state / "ingredients"),
        "COMFY_URL": comfy_url,
        "COMFY_DIR": str(state / "absent-comfyui"),
        "COMFY_INPUT_DIR": str(state / "comfy-input"),
        "COMFY_OUTPUT_DIR": str(state / "comfy-output"),
        "COMFY_MODELS_DIR": str(state / "comfy-models"),
        "COMFY_WORKFLOWS_DIR": str(state / "comfy-workflows"),
        "COMFY_LOG": str(state / "comfy.log"),
        "EDIT_MEDIA_CACHE_DIR": str(state / "cache" / "edit-media"),
        "EDIT_EXPORT_DIR": str(state / "exports"),
        "LAB_POSTER_CACHE_DIR": str(state / "cache" / "lab-posters"),
        "LAB_EVIDENCE_ROOT": str(state / "lab-evidence"),
        "ZB_STUDIO_STATE_DIR": str(state / "studio-state"),
        "COCKPIT_COMPUTE_MODE": compute_mode,
        "ZB_TRAINERS_DIR": str(state / "trainers"),
        "COCKPIT_TRAINERS_DIR": str(state / "trainers"),
        "COCKPIT_FORENSICS_ROOT": str(state / "forensics"),
        "FORENSICS_STATE_DIR": str(state / "forensics-state"),
        "FORENSICS_RUNTIME_DIR": str(state / "absent-forensics-runtime"),
        "FORENSICS_SOCKET": str(state / "absent-forensics.sock"),
        "FORENSICS_RESEARCH_SCENES": "",
        "FORENSICS_SPATIAL_CAPSULE": "",
        "FORENSICS_CAPSULE": "",
        "FORENSICS_RESEARCH_BROWSER_ASSET_ROOT": str(state / "absent-scene-assets"),
        "COCKPIT_FACE_MODELS_DIR": str(state / "absent-face-models"),
        "COCKPIT_CPU_INSTRUMENTS_DIR": str(state / "absent-cpu-instruments"),
        "ZB_NVIDIA_SMI": str(state / "absent-nvidia-smi"),
        "START_BRAIN": "0",
        "COCKPIT_HARDWARE_PROFILE": hardware_profile,
        "COCKPIT_ENCODE_PROFILE": encode_profile,
        "PORT": str(port),
        "HOSTNAME": "127.0.0.1",
        "NEXT_TELEMETRY_DISABLED": "1",
    })
    for name in CLOSED_URLS:
        env[name] = CLOSED
    if python:
        env["COCKPIT_PYTHON"] = str(python)
    else:
        env["COCKPIT_PYTHON"] = str(state / "absent-python")
    env.pop("AI_STUDIO_AGENT_TOKEN", None)
    return env


def refusals(tree, state, env, dist_dir, allow_unfenced):
    problems = []
    if not allow_unfenced and os.environ.get("ZB_CPU_DEVICE_FENCE") != FENCE:
        problems.append("not inside the reviewed CPU fence (ZB_CPU_DEVICE_FENCE is not set by isolation.py)")
    for name in ENV_FILES:
        if (tree / name).exists():
            problems.append(f"{name} exists in the code tree; Next would load the live configuration from it")
    if not (tree / dist_dir / "BUILD_ID").is_file():
        problems.append(f"no build at {dist_dir}/BUILD_ID")
    if not (tree / "node_modules" / "next").is_dir():
        problems.append("node_modules/next is missing")
    for name in ("projects", "comfy-output", "comfy-input"):
        if not (Path(state) / name).is_dir():
            problems.append(f"state/{name} is missing")
    unclosed = sorted(name for name in url_variables_read(tree) if name != "COMFY_URL" and env.get(name) != CLOSED)
    if unclosed:
        problems.append("the code reads service URLs this sandbox does not close: " + ", ".join(unclosed))
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--comfy-url", required=True)
    parser.add_argument("--dist-dir", default=".next/slot-a")
    parser.add_argument("--python", type=Path)
    parser.add_argument("--hardware-profile", default="dgx-spark")
    parser.add_argument("--encode-profile", default="spark-master")
    parser.add_argument("--compute-mode", default="studio")
    parser.add_argument("--tree", type=Path, default=Path.cwd())
    parser.add_argument("--print-env", action="store_true", help="print the environment as JSON and exit")
    parser.add_argument("--allow-unfenced", action="store_true", help="only with --print-env, for tests")
    args = parser.parse_args()
    if not re.fullmatch(r"http://127\.0\.0\.1:\d+", args.comfy_url):
        raise SystemExit("--comfy-url must be a loopback http://127.0.0.1:<port> stand-in")
    env = sandbox_environment(args.state.absolute(), args.port, args.comfy_url, args.dist_dir, args.python,
                              args.hardware_profile, args.encode_profile, args.compute_mode)
    tree = args.tree.absolute()
    if args.print_env:
        unclosed = sorted(name for name in url_variables_read(tree) if name != "COMFY_URL" and env.get(name) != CLOSED)
        print(json.dumps({"environment": {k: env[k] for k in sorted(env) if k.endswith("_URL") or k.startswith(
            ("COMFY_", "COCKPIT_", "ZB_", "EDIT_", "LAB_", "FORENSICS_", "NODE_", "BRAIN_", "VOICE_", "AI_"))
            or k in ("PORT", "HOSTNAME", "START_BRAIN")},
            "urlVariablesRead": sorted(url_variables_read(tree)), "unclosed": unclosed}, indent=2, sort_keys=True))
        return 1 if unclosed else 0
    if args.allow_unfenced:
        raise SystemExit("--allow-unfenced only applies to --print-env")
    problems = refusals(tree, args.state, env, args.dist_dir, False)
    if problems:
        for problem in problems:
            print("SANDBOX_REFUSED: " + problem, file=sys.stderr)
        return 97
    os.chdir(tree)
    os.execvpe("node", ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1",
                        "--port", str(args.port)], env)


if __name__ == "__main__":
    sys.exit(main())
