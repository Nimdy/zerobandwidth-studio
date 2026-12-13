#!/usr/bin/env python3
"""Seed a private acceptance sandbox with a byte-identical copy of one live project (editor acceptance, zs#2).

No route copies a Film project or attaches its takes elsewhere, so a sandbox is seeded from reads alone:

  fetch        GET the live project's stored record (`GET /api/projects`, which returns stored records) and its cut
               (`GET .../edit-sequence`, for the `expected` identity a faithful copy must reproduce), then copy every
               file the record names (every ComfyRef: takes, stills, sketches, place and cast pictures, masters)
               byte for byte out of ComfyUI's trees. Sources are opened read-only, never through a symlink. Every
               object in the record that pins a file (`ref` beside `sha256`/`byteLength`: the cut's frozen sources,
               the plan's entries, every master) is checked against the copied bytes; any mismatch refuses the seed.
  materialize  Build a fresh sandbox STATE from a fetched SEED: `projects/db.json` holding only that record,
               `comfy-<type>/<subfolder>/<filename>` copies re-verified against the seed manifest, and the empty
               stores the sandbox launcher expects. Refuses an existing STATE unless --replace, and --replace only
               removes a directory this tool made (it carries `.zb-sandbox-state`).

Nothing is written to the live install: the live app is read with GET only, and ComfyUI's trees are only read.

Usage:
  seed-project.py fetch --live http://127.0.0.1:3000 --project ID --comfy-output DIR [--comfy-input DIR] --seed SEED
  seed-project.py materialize --seed SEED --state STATE [--replace]
"""
import argparse
import hashlib
import json
import os
import shutil
import stat
import sys
import time
import urllib.request
from pathlib import Path

TYPES = ("output", "input", "temp")
STATE_DIRS = ("projects", "ingredients", "comfy-input", "comfy-output", "comfy-temp", "comfy-models", "comfy-workflows",
              "trainers", "forensics", "forensics-state", "lab-evidence", "studio-state", "cache", "exports")
MARKER = ".zb-sandbox-state"


def get(base, path):
    request = urllib.request.Request(base.rstrip("/") + path, method="GET", headers={"accept": "application/json"})
    with urllib.request.urlopen(request, timeout=300) as response:
        return json.load(response)


def is_ref(value):
    return isinstance(value, dict) and isinstance(value.get("filename"), str) and "type" in value


def ref_key(ref):
    return (ref.get("type") or "output", ref.get("subfolder") or "", ref["filename"])


def walk_refs(value, path="", refs=None, pins=None):
    """Every ComfyRef in the record, and every object that pins one to bytes (ref + sha256 [+ byteLength])."""
    refs = {} if refs is None else refs
    pins = [] if pins is None else pins
    if isinstance(value, dict):
        if is_ref(value):
            refs.setdefault(ref_key(value), set()).add(path)
        if is_ref(value.get("ref")) and isinstance(value.get("sha256"), str) and len(value["sha256"]) == 64:
            pins.append({"path": path, "key": ref_key(value["ref"]), "sha256": value["sha256"], "byteLength": value.get("byteLength")})
        for key, item in value.items():
            walk_refs(item, f"{path}.{key}", refs, pins)
    elif isinstance(value, list):
        for item in value:
            walk_refs(item, f"{path}[]", refs, pins)
    return refs, pins


def safe_part(text):
    parts = Path(text).parts
    if any(part in ("..", "/") for part in parts) or Path(text).is_absolute():
        raise SystemExit(f"refused: unsafe path component in {text!r}")
    return text


def copy_verified(source, target):
    """Copy one regular file, never through a symlink, hashing the bytes read. Returns (bytes, sha256)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    descriptor = os.open(source, flags)
    digest, total = hashlib.sha256(), 0
    try:
        if not stat.S_ISREG(os.fstat(descriptor).st_mode):
            raise SystemExit(f"refused: {source} is not a regular file")
        with os.fdopen(descriptor, "rb", closefd=False) as reader, open(target, "xb") as writer:
            while chunk := reader.read(1 << 20):
                digest.update(chunk)
                total += len(chunk)
                writer.write(chunk)
            writer.flush()
            os.fsync(writer.fileno())
    finally:
        os.close(descriptor)
    return total, digest.hexdigest()


def sha_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        while chunk := stream.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(args):
    seed = args.seed
    if seed.exists():
        raise SystemExit(f"refused: {seed} already exists; fetch writes a new seed only")
    roots = {"output": args.comfy_output.resolve(strict=True),
             "input": (args.comfy_input or args.comfy_output.parent / "input").resolve(),
             "temp": (args.comfy_output.parent / "temp").resolve()}
    listed = get(args.live, "/api/projects")
    rows = listed["projects"] if isinstance(listed, dict) else listed
    record = next((row for row in rows if row.get("id") == args.project), None)
    if record is None:
        raise SystemExit(f"project {args.project} is not listed by {args.live}")
    cut = get(args.live, f"/api/projects/{args.project}/edit-sequence")
    seed.mkdir(mode=0o700, parents=True)
    (seed / "record.json").write_text(json.dumps(record, sort_keys=False))
    (seed / "edit-sequence.json").write_text(json.dumps(cut, sort_keys=False))
    refs, pins = walk_refs(record)
    files, missing = [], []
    for key in sorted(refs):
        kind, subfolder, filename = key
        if kind not in TYPES:
            raise SystemExit(f"refused: unknown ComfyRef type {kind!r}")
        safe_part(subfolder)
        if "/" in filename or filename in ("", ".", ".."):
            raise SystemExit(f"refused: unsafe filename {filename!r}")
        source = roots[kind] / subfolder / filename
        resolved = source.resolve()
        if os.path.commonpath((str(resolved), str(roots[kind]))) != str(roots[kind]) or source.is_symlink():
            raise SystemExit(f"refused: {source} leaves ComfyUI's {kind} tree or is a symlink")
        if not source.exists():
            missing.append({"type": kind, "subfolder": subfolder, "filename": filename, "namedBy": sorted(refs[key])[:5]})
            continue
        size, digest = copy_verified(source, seed / "media" / kind / subfolder / filename)
        files.append({"type": kind, "subfolder": subfolder, "filename": filename, "byteLength": size, "sha256": digest,
                      "namedBy": sorted(refs[key])})
    by_key = {(row["type"], row["subfolder"], row["filename"]): row for row in files}
    # The cut's pins (frozen sources, plan entries, masters) must match or the seed is refused. A pin elsewhere in the
    # record (a still direction's input, a cast source) is recorded when it differs, since the editor never plays it.
    mismatches, other_mismatches = [], []
    for pin in pins:
        row = by_key.get(pin["key"])
        problem = None
        if row is None:
            problem = {"problem": "pinned file is missing"}
        elif row["sha256"] != pin["sha256"] or (pin["byteLength"] is not None and row["byteLength"] != pin["byteLength"]):
            problem = {"problem": "bytes differ from the record", "copied": row["sha256"]}
        if problem:
            (mismatches if pin["path"].startswith(".editor.") else other_mismatches).append({**pin, "key": list(pin["key"]), **problem})
    manifest = {
        "schema": "zb-editor-sandbox-seed/v1", "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "live": args.live, "projectId": args.project, "projectName": record.get("name"),
        "recordSha256": hashlib.sha256((seed / "record.json").read_bytes()).hexdigest(),
        "liveExpected": cut.get("expected"), "liveRevision": (cut.get("editor") or {}).get("revision"),
        "files": files, "missing": missing, "pinsChecked": len(pins),
        "editorPinsChecked": sum(1 for pin in pins if pin["path"].startswith(".editor.")), "mismatches": mismatches,
        "otherPinMismatches": other_mismatches, "totalBytes": sum(row["byteLength"] for row in files),
    }
    (seed / "MANIFEST.json").write_text(json.dumps(manifest, indent=1) + "\n")
    print(json.dumps({"seed": str(seed), "files": len(files), "bytes": manifest["totalBytes"], "missing": len(missing),
                      "pinsChecked": len(pins), "editorPinsChecked": manifest["editorPinsChecked"], "mismatches": len(mismatches),
                      "otherPinMismatches": len(other_mismatches), "liveExpected": manifest["liveExpected"]}))
    if mismatches or missing:
        print("SEED REFUSED: the copied bytes do not match the record" if mismatches else "SEED REFUSED: referenced files are missing",
              file=sys.stderr)
        return 1
    return 0


def materialize(args):
    seed, state = args.seed.resolve(strict=True), args.state
    manifest = json.loads((seed / "MANIFEST.json").read_text())
    if manifest.get("mismatches") or manifest.get("missing"):
        raise SystemExit("refused: the seed recorded mismatches or missing files")
    if hashlib.sha256((seed / "record.json").read_bytes()).hexdigest() != manifest["recordSha256"]:
        raise SystemExit("refused: record.json changed since it was fetched")
    if state.exists():
        if not args.replace:
            raise SystemExit(f"refused: {state} exists (pass --replace to rebuild a sandbox state this tool made)")
        if not (state / MARKER).is_file():
            raise SystemExit(f"refused: {state} has no {MARKER}; it was not made by this tool")
        shutil.rmtree(state)
    state.mkdir(mode=0o700, parents=True)
    for name in STATE_DIRS:
        (state / name).mkdir(mode=0o700)
    record = json.loads((seed / "record.json").read_text())
    (state / "projects" / "db.json").write_text(json.dumps({"projects": [record]}))
    for row in manifest["files"]:
        source = seed / "media" / row["type"] / row["subfolder"] / row["filename"]
        target = state / f"comfy-{row['type']}" / row["subfolder"] / row["filename"]
        size, digest = copy_verified(source, target)
        if size != row["byteLength"] or digest != row["sha256"]:
            raise SystemExit(f"refused: {source} no longer matches the seed manifest")
    (state / MARKER).write_text(json.dumps({"schema": "zb-editor-sandbox-state/v1", "seedManifestSha256": sha_file(seed / "MANIFEST.json"),
                                            "projectId": manifest["projectId"], "liveExpected": manifest["liveExpected"],
                                            "materializedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, indent=1) + "\n")
    print(json.dumps({"state": str(state), "files": len(manifest["files"]), "bytes": manifest["totalBytes"], "projectId": manifest["projectId"]}))
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("fetch")
    one.add_argument("--live", required=True)
    one.add_argument("--project", required=True)
    one.add_argument("--comfy-output", required=True, type=Path)
    one.add_argument("--comfy-input", type=Path)
    one.add_argument("--seed", required=True, type=Path)
    two = sub.add_parser("materialize")
    two.add_argument("--seed", required=True, type=Path)
    two.add_argument("--state", required=True, type=Path)
    two.add_argument("--replace", action="store_true")
    args = parser.parse_args()
    return fetch(args) if args.command == "fetch" else materialize(args)


if __name__ == "__main__":
    sys.exit(main())
