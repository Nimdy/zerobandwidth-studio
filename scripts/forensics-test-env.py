#!/usr/bin/env python3
"""The DGX Spark's dedicated Forensics CPU test interpreter (#51).

Forensics geometry and spatial-CPU science runs in production under the frozen F4
geometry environment (forensics-server/geometry-tool-lock.json: CPython 3.12.14,
NumPy 2.5.3, Pillow, pycolmap, conda-forge linux-aarch64), while the service runs
on system python3. The tests of that science therefore run under the same frozen
environment, selected by FORENSICS_TEST_PYTHON. This builds a separate copy of it
for tests with the repository's own provisioner, offline from the lock's
hash-pinned archives. It never writes to the production environment, its capsule
or the service; the seed archives are only read and each is re-verified against
the lock before use.

  provision [--root DIR] [--seed-downloads DIR]
        Build DIR/env from the lock. Archives are copied from the seed directory
        (default: the production geometry root's downloads), never fetched.
  verify [--root DIR] [--print-python]
        Re-check DIR/env file for file against its installation witness and the
        current lock; print the interpreter path (only it, with --print-python).
"""
import argparse
import hashlib
import json
import os
import pathlib
import platform
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[1]
SERVICE = REPO / "forensics-server"
HOME = pathlib.Path.home()
DEFAULT_ROOT = HOME / ".local/share/zerobandwidth/test-envs/forensics-geometry-v1"
DEFAULT_SEED = HOME / ".local/share/zerobandwidth/forensics-geometry-v1/downloads"
BASE_CAPSULE = {"schema": "forensics-test-env-base/v1", "tools": {}}


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def lock():
    path = SERVICE / "geometry-tool-lock.json"
    return json.loads(path.read_text()), sha256(path)


def provisioner():
    sys.path.insert(0, str(SERVICE))
    import provision_geometry  # the production provisioner; imported, never modified
    return provision_geometry


def interpreter_facts(python):
    probe = "import json,sys,numpy,PIL,pycolmap;print(json.dumps({'python':sys.version.split()[0],'numpy':numpy.__version__,'pillow':PIL.__version__,'pycolmap':pycolmap.__version__}))"
    out = subprocess.run([str(python), "-I", "-B", "-c", probe], capture_output=True, text=True, check=True, timeout=120,
                         env={"PATH": "/usr/bin:/bin", "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"})
    return json.loads(out.stdout)


def provision(root, seed):
    if platform.machine() != "aarch64":
        raise SystemExit("The frozen geometry environment targets the Spark's linux-aarch64 only")
    root = root.resolve()
    production = (HOME / ".local/share/zerobandwidth/forensics-geometry-v1").resolve()
    if root == production or root.is_relative_to(production) or production.is_relative_to(root):
        raise SystemExit("The test environment must not overlap the production geometry root")
    if (root / "env").exists():
        raise SystemExit(f"{root}/env exists; verify it, or provision a fresh root")
    spec, lock_sha = lock()
    pg = provisioner()
    downloads = root / "downloads"
    downloads.mkdir(mode=0o700, parents=True, exist_ok=True)
    wanted = {"micromamba.tar.bz2": pg.BOOTSTRAP["sha256"]}
    wanted.update({package["url"].rsplit("/", 1)[-1]: package["sha256"] for package in spec["packages"]})
    for name, expected in sorted(wanted.items()):
        target = downloads / name
        if not target.exists():
            source = seed / name
            if not source.is_file() or source.is_symlink():
                raise SystemExit(f"Seed archive missing: {source}")
            shutil.copyfile(source, target)
        if sha256(target) != expected:
            raise SystemExit(f"Archive differs from the frozen lock: {name}")
    base = root / "test-base-capsule.json"
    if not base.exists():
        base.write_text(json.dumps(BASE_CAPSULE, sort_keys=True) + "\n")
    subprocess.run([sys.executable, "-B", str(SERVICE / "provision_geometry.py"), "--runtime-root", str(root),
                    "--existing-capsule", str(base), "--offline"], cwd=SERVICE, check=True, timeout=1800)
    facts = describe(root, lock_sha)
    (root / "TEST-ENV.json").write_text(json.dumps(facts, indent=1, sort_keys=True) + "\n")
    return facts


def describe(root, lock_sha):
    pg = provisioner()
    installed = pg.verify_environment(root / "env", root / "installed-environment.json", lock_sha)
    python = root / "env/bin/python"
    facts = dict(schema="forensics-test-env/v1", purpose="Forensics CPU tests only (FORENSICS_TEST_PYTHON); never a production runtime",
                 lockSha256=lock_sha, installedManifestSha256=sha256(root / "installed-environment.json"),
                 files=len(installed["files"]), interpreter=str(python), versions=interpreter_facts(python))
    return facts


def verify(root):
    root = root.resolve()
    if not (root / "installed-environment.json").is_file():
        raise SystemExit(f"No Forensics test environment at {root}; run: python3 scripts/forensics-test-env.py provision")
    _, lock_sha = lock()
    return describe(root, lock_sha)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    p = sub.add_parser("provision"); p.add_argument("--root", type=pathlib.Path, default=DEFAULT_ROOT)
    p.add_argument("--seed-downloads", type=pathlib.Path, default=DEFAULT_SEED)
    v = sub.add_parser("verify"); v.add_argument("--root", type=pathlib.Path, default=DEFAULT_ROOT); v.add_argument("--print-python", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    facts = provision(args.root, args.seed_downloads) if args.action == "provision" else verify(args.root)
    print(facts["interpreter"] if getattr(args, "print_python", False) else json.dumps(facts, indent=1, sort_keys=True))


if __name__ == "__main__":
    main()
