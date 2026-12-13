#!/usr/bin/env python3
"""Install/verify existing Brain artifacts; never start a service or a model.

The small pinned runtime archive is retained to verify installed files against
its actual contents. Existing mismatched files are preserved and refused.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import stat
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


class InstallationError(RuntimeError):
    pass


def digest_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_lock(artifact):
    if not re.fullmatch(r"[0-9a-f]{64}", artifact["sha256"]):
        raise InstallationError("An artifact requires an exact SHA-256 lock")
    if not isinstance(artifact["bytes"], int) or artifact["bytes"] <= 0:
        raise InstallationError("An artifact requires an exact positive byte length")
    url = urlsplit(artifact["url"])
    if url.scheme != "https" or not url.netloc or url.username or url.password:
        raise InstallationError("Artifact URLs must use HTTPS without embedded credentials")


def verify_file(artifact, destination):
    validate_lock(artifact)
    if destination.is_symlink() or not destination.is_file():
        raise InstallationError(f"Missing regular artifact file: {destination}")
    if destination.stat().st_size != artifact["bytes"] or digest_file(destination) != artifact["sha256"]:
        raise InstallationError(f"Artifact identity mismatch; existing bytes preserved: {destination}")


def acquire(artifact, destination, verify_only=False):
    validate_lock(artifact)
    if destination.exists() or destination.is_symlink() or verify_only:
        verify_file(artifact, destination)
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=f".{destination.name}.", delete=False) as output:
            temporary = Path(output.name)
            request = Request(artifact["url"], headers={"User-Agent": "ZeroBandwidth-artifact-installer"})
            with urlopen(request, timeout=60) as response:
                size = 0
                for chunk in iter(lambda: response.read(1024 * 1024), b""):
                    size += len(chunk)
                    if size > artifact["bytes"]:
                        raise InstallationError(f"Download exceeds locked byte length: {destination.name}")
                    output.write(chunk)
        verify_file(artifact, temporary)
        # Link, rather than replace: a concurrently created destination wins
        # only if it also has the exact expected bytes.
        try:
            os.link(temporary, destination)
        except FileExistsError:
            verify_file(artifact, destination)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def runtime_members(archive, directory_name):
    members = archive.getmembers()
    for member in members:
        parts = PurePosixPath(member.name).parts
        if not parts or PurePosixPath(member.name).is_absolute() or ".." in parts or parts[0] != directory_name:
            raise InstallationError("Runtime archive contains an unexpected extraction path")
        if not (member.isdir() or member.isfile() or member.issym() or member.islnk()):
            raise InstallationError("Runtime archive contains an unsupported special file")
        if member.issym():
            target = PurePosixPath(member.linkname)
            if target.is_absolute() or ".." in target.parts:
                raise InstallationError("Runtime archive contains an escaping symbolic link")
        if member.islnk():
            target = PurePosixPath(member.linkname)
            if target.is_absolute() or ".." in target.parts or target.parts[0] != directory_name:
                raise InstallationError("Runtime archive contains an escaping hard link")
    return members


def verify_runtime_contents(archive_path, runtime_directory):
    if runtime_directory.is_symlink() or not runtime_directory.is_dir():
        raise InstallationError(f"Missing regular runtime directory: {runtime_directory}")
    expected_paths = set()
    with tarfile.open(archive_path, "r:gz") as archive:
        for member in runtime_members(archive, runtime_directory.name):
            relative = PurePosixPath(member.name).relative_to(runtime_directory.name)
            if member.isdir():
                continue
            expected_paths.add(str(relative))
            installed = runtime_directory / relative
            if member.issym():
                if not installed.is_symlink() or os.readlink(installed) != member.linkname:
                    raise InstallationError(f"Runtime symbolic-link mismatch: {installed}")
            else:
                if installed.is_symlink() or not installed.is_file():
                    raise InstallationError(f"Runtime file missing: {installed}")
                source = archive.extractfile(member)
                if source is None:
                    raise InstallationError(f"Unreadable runtime archive member: {member.name}")
                with source:
                    digest = hashlib.sha256()
                    for chunk in iter(lambda: source.read(1024 * 1024), b""):
                        digest.update(chunk)
                if installed.stat().st_size != member.size or digest_file(installed) != digest.hexdigest():
                    raise InstallationError(f"Runtime file mismatch; existing bytes preserved: {installed}")
                if stat.S_IMODE(installed.stat().st_mode) != member.mode & 0o777:
                    raise InstallationError(f"Runtime file permission mismatch: {installed}")
    actual_paths = {
        str(file.relative_to(runtime_directory))
        for file in runtime_directory.rglob("*") if file.is_file() or file.is_symlink()
    }
    if actual_paths != expected_paths:
        raise InstallationError(f"Unexpected runtime files; preserve/review this directory: {runtime_directory}")
    server = runtime_directory / "llama-server"
    if not server.is_file() or not os.access(server, os.X_OK):
        raise InstallationError("Pinned archive did not provide executable llama-server")


def install_runtime(artifact, root, tag, verify_only=False):
    archive_path = root / ".archives" / artifact["filename"]
    runtime_directory = root / f"llama-{tag}"
    acquire(artifact, archive_path, verify_only)
    if runtime_directory.exists() or runtime_directory.is_symlink() or verify_only:
        verify_runtime_contents(archive_path, runtime_directory)
        return runtime_directory
    stage = Path(tempfile.mkdtemp(prefix=".runtime-install-", dir=root))
    try:
        with tarfile.open(archive_path, "r:gz") as archive:
            runtime_members(archive, runtime_directory.name)
            archive.extractall(stage, filter="data")
        candidate = stage / runtime_directory.name
        verify_runtime_contents(archive_path, candidate)
        if runtime_directory.exists() or runtime_directory.is_symlink():
            verify_runtime_contents(archive_path, runtime_directory)
        else:
            candidate.rename(runtime_directory)
    finally:
        shutil.rmtree(stage)
    return runtime_directory


def configured_model(locked, environment):
    artifact = dict(locked)
    prefix = artifact["environmentPrefix"]
    filename = environment.get(f"{prefix}_FILE", artifact["filename"])
    url = environment.get(f"{prefix}_URL", artifact["url"])
    if Path(filename).name != filename or filename in ("", ".", ".."):
        raise InstallationError(f"{prefix}_FILE must be a filename, not a path")
    if filename != artifact["filename"] or url != artifact["url"]:
        sha = environment.get(f"{prefix}_SHA256", "")
        size = environment.get(f"{prefix}_BYTES", "")
        if not sha or not size.isdecimal():
            raise InstallationError(f"Custom {prefix} requires explicit {prefix}_SHA256 and {prefix}_BYTES")
        artifact.update(filename=filename, url=url, sha256=sha, bytes=int(size))
    validate_lock(artifact)
    return artifact


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("role", choices=("chat", "vlm", "planner"))
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--verify", action="store_true", help="check local bytes only; no writes/network")
    actions.add_argument("--plan", action="store_true", help="show locked paths/downloads; no writes/network")
    parser.add_argument("--runtime-only", action="store_true", help="install/check only the small CPU runtime; no GGUF download")
    arguments = parser.parse_args(argv)
    manifest = json.loads(Path(__file__).with_name("artifacts.json").read_text())
    architecture = {"arm64": "aarch64", "amd64": "x86_64"}.get(platform.machine(), platform.machine())
    if architecture not in manifest["runtimes"]:
        raise InstallationError(f"No pinned runtime for architecture {architecture}")
    if arguments.role == "planner" and architecture != "aarch64":
        raise InstallationError("The planner setup is DGX Spark/ARM64-only; its host guard is unchanged")
    tag = os.environ.get("LLAMA_TAG", manifest["runtimeTag"])
    if tag != manifest["runtimeTag"]:
        raise InstallationError(f"No artifact lock for LLAMA_TAG={tag}; expected {manifest['runtimeTag']}")
    if os.environ.get("PLANNER_MODEL_PATH") and arguments.role == "planner":
        raise InstallationError("Custom PLANNER_MODEL_PATH is not an acquisition destination; preserve it and provision separately")
    root = Path(os.environ.get("BRAIN_DIR", str(Path.home() / "cockpit-brain"))).expanduser().absolute()
    runtime = manifest["runtimes"][architecture]
    models = [] if arguments.runtime_only else [configured_model(item, os.environ) for item in manifest["models"][arguments.role]]
    if arguments.plan:
        print(json.dumps({"role": arguments.role, "architecture": architecture, "root": str(root),
                          "runtime": runtime, "models": models, "startsServices": False}, indent=2))
        return 0
    install_runtime(runtime, root, tag, arguments.verify)
    for model in models:
        acquire(model, root / "models" / model["filename"], arguments.verify)
    print(f"Verified {arguments.role} artifacts ({architecture}); no services started.")
    return 0


if __name__ == "__main__":
    try:
        os.umask(0o077)
        sys.exit(main())
    except (InstallationError, OSError, ValueError, tarfile.TarError) as error:
        print(f"Brain artifact setup failed: {error}", file=sys.stderr)
        sys.exit(1)
