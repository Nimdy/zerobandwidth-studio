#!/usr/bin/env python3
"""Inherited device fence for the ordinary CPU suite; never used by live GPU tests.

Landlock denies GPU-device read, write and ioctl before Node or any test code
starts. This survives threads, native bindings, Python -I, exec and erased env.
"""
import ctypes
import errno
import hashlib
import json
import os
import pathlib
import stat
import shutil
import sys
import tempfile

EXECUTE = 1 << 0
READ_FILE = 1 << 2
WRITE_FILE = 1 << 1
IOCTL_DEV = 1 << 15
REFER = 1 << 13
DEVICE_RIGHTS = READ_FILE | WRITE_FILE | IOCTL_DEV
GPU_NAMES = ("nvidia",)
DENIED_TOOLS = ("curl", "wget", "nc", "ncat", "netcat", "socat", "ssh", "scp",
                "rsync", "systemd-run", "systemctl", "docker", "podman", "sudo",
                "powershell", "pwsh", "cmd", "wsl", "powershell.exe", "pwsh.exe",
                "cmd.exe", "wsl.exe", "llama-server", "nvidia-smi", "nvcc",
                "torchrun", "accelerate", "sglang")


class CpuGpuDenied(RuntimeError):
    pass


class Ruleset(ctypes.Structure):
    _fields_ = [("handled_access_fs", ctypes.c_uint64)]


class PathRule(ctypes.Structure):
    _fields_ = [("allowed_access", ctypes.c_uint64), ("parent_fd", ctypes.c_int32)]


def denied_node(name):
    return name.startswith(GPU_NAMES) or name in ("dri", "kfd", "dxg", "accel")


def temporary_script(candidate):
    try:
        actual = candidate.resolve(strict=True)
        if not actual.is_relative_to(pathlib.Path(tempfile.gettempdir()).resolve()):
            return False
        with actual.open("rb") as source:
            return source.read(2) == b"#!"
    except OSError:
        return False


def known_executables(extra_denials):
    candidates = set()
    for directory in os.environ.get("PATH", os.defpath).split(os.pathsep):
        for name in DENIED_TOOLS:
            candidate = pathlib.Path(directory) / name
            if candidate.is_file() and os.access(candidate, os.X_OK) and not temporary_script(candidate):
                candidates.add(candidate.resolve(strict=True))
    roots = {pathlib.Path.home() / "cockpit-brain"}
    if os.environ.get("BRAIN_DIR"):
        roots.add(pathlib.Path(os.environ["BRAIN_DIR"]))
    for root in roots:
        for pattern in ("llama-*/llama-server", "src/llama.cpp-*/build-cuda/bin/llama-server"):
            for candidate in root.glob(pattern):
                if candidate.is_file() and not temporary_script(candidate):
                    candidates.add(candidate.resolve(strict=True))
    # This option only adds denials; focused regressions use CPU shebang files.
    candidates.update(pathlib.Path(file).resolve(strict=True) for file in extra_denials)
    return candidates


def identity(location):
    metadata = location.stat()
    return (metadata.st_dev, metadata.st_ino)


def cpu_device_fence(device_root="/dev", extra_denials=()):
    if sys.platform != "linux":
        raise CpuGpuDenied("CPU_TEST_GPU_DENIED: Linux Landlock device fence required")
    device_root = pathlib.Path(device_root).resolve(strict=True)
    if not device_root.is_dir():
        raise CpuGpuDenied("CPU_TEST_GPU_DENIED: device root must be a directory")
    denied_executables = known_executables(extra_denials)
    executable_identities = {identity(file) for file in denied_executables}
    subdivide_identities = {identity(parent) for file in denied_executables for parent in file.parents}
    subdivide_identities.update(identity(parent) for parent in device_root.parents)
    # Do not carry a previously opened GPU device or banned real tool past the
    # new fence, including standard input/output or an aliased tool descriptor.
    inherited = []
    for entry in pathlib.Path("/proc/self/fd").iterdir():
        try:
            target = os.readlink(entry)
        except OSError:
            continue
        descriptor = int(entry.name)
        metadata = os.fstat(descriptor)
        if target.startswith(("/dev/nvidia", "/dev/dri/", "/dev/kfd", "/dev/dxg", "/dev/accel/")) or (metadata.st_dev, metadata.st_ino) in executable_identities:
            inherited.append(int(entry.name))
    if inherited:
        raise CpuGpuDenied("CPU_TEST_GPU_DENIED: inherited GPU device or real tool descriptor")
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    abi = libc.syscall(444, 0, 0, 1)
    if abi < 1:
        raise CpuGpuDenied("CPU_TEST_GPU_DENIED: Landlock unavailable")
    # READ/WRITE denial prevents obtaining a new GPU-device descriptor on
    # every Landlock ABI. ABI 5+ also denies ioctl directly (the Spark is ABI 8).
    # No descriptor above stdio is carried through exec, and GPU stdio is refused.
    handled_rights = EXECUTE | READ_FILE | WRITE_FILE | (REFER if abi >= 2 else 0) | (IOCTL_DEV if abi >= 5 else 0)
    ruleset = Ruleset(handled_rights)
    fd = libc.syscall(444, ctypes.byref(ruleset), ctypes.sizeof(ruleset), 0)
    if fd < 0:
        raise CpuGpuDenied("CPU_TEST_GPU_DENIED: cannot create Landlock device fence")
    grants = []
    inaccessible_paths = []

    def grant(location):
        # A symlink's target has its own rule; never grant a GPU alias here.
        if location.is_symlink():
            return
        try:
            pfd = os.open(location, os.O_PATH | os.O_CLOEXEC | os.O_NOFOLLOW)
        except (FileNotFoundError, PermissionError):
            inaccessible_paths.append(str(location))
            return
        try:
            mode = os.fstat(pfd).st_mode
            rights = handled_rights if stat.S_ISDIR(mode) else READ_FILE | WRITE_FILE | (EXECUTE if stat.S_ISREG(mode) else 0) | (IOCTL_DEV if abi >= 5 and stat.S_ISCHR(mode) else 0)
            rule = PathRule(rights, pfd)
            if libc.syscall(445, fd, 1, ctypes.byref(rule), 0) != 0:
                raise CpuGpuDenied("CPU_TEST_GPU_DENIED: cannot add device fence rule: " + str(location))
            grants.append(str(location))
        finally:
            os.close(pfd)

    def divide(location):
        # Subdivide only ancestors of GPU devices and known real CLI files.
        # Ordinary trees and newly created temporary CPU stubs stay usable.
        for item in location.iterdir():
            try:
                if item.is_symlink():
                    continue
                item_identity = identity(item)
            except (PermissionError, FileNotFoundError):
                # Existing filesystem ACLs can hide Windows system files.
                # Omit their grant, preserving denial without failing CPU work.
                inaccessible_paths.append(str(item))
                continue
            if item == device_root:
                for node in item.iterdir():
                    if not denied_node(node.name):
                        grant(node)
            elif item_identity in executable_identities:
                # No READ/WRITE/EXECUTE grant: a real tool cannot be copied into
                # an allowed temporary path. O_PATH metadata remains available.
                continue
            elif item.is_dir() and item_identity in subdivide_identities:
                divide(item)
            else:
                grant(item)

    try:
        divide(pathlib.Path("/"))
        if libc.prctl(38, 1, 0, 0, 0) != 0:
            raise CpuGpuDenied("CPU_TEST_GPU_DENIED: cannot set no_new_privs")
        if libc.syscall(446, fd, 0) != 0:
            raise CpuGpuDenied("CPU_TEST_GPU_DENIED: cannot enforce Landlock device fence")
    finally:
        os.close(fd)
    return {"schema": "cpu-test-device-fence/v2", "landlockAbi": int(abi),
            "launcherPath": str(pathlib.Path(__file__).resolve()),
            "launcherSha256": hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),
            "handledRights": handled_rights, "deviceRoot": str(device_root),
            "ioctlDirectlyDenied": bool(abi >= 5),
            "ordinaryDirectoryReferGranted": bool(abi >= 2),
            "deniedRealExecutablePaths": sorted(str(file) for file in denied_executables),
            "realToolReadAndExecuteDenied": True,
            "deniedDeviceClasses": ["nvidia*", "dri/*", "kfd", "dxg", "accel/*"],
            "ordinaryGrants": len(grants), "noNewPrivs": True,
            "inaccessiblePathsNotGranted": inaccessible_paths,
            "inheritedGpuOrToolDescriptors": [], "capabilityProbe": "Landlock ABI syscall only",
            "gpuApiProbePerformed": False}


def main():
    arguments = sys.argv[1:]
    device_root = "/dev"
    extra_denials = []
    while arguments[:1] in (["--device-root"], ["--deny-executable"]):
        if len(arguments) < 3:
            raise CpuGpuDenied("CPU_TEST_GPU_DENIED: missing fixture device root")
        if arguments[0] == "--device-root":
            device_root = arguments[1]
        else:
            extra_denials.append(arguments[1])
        arguments = arguments[2:]
    if arguments[:1] != ["--"] or len(arguments) < 2:
        raise CpuGpuDenied("CPU_TEST_GPU_DENIED: expected -- and CPU test command")
    proof = cpu_device_fence(device_root, extra_denials)
    proof_dir = os.environ.get("ZB_CPU_TEST_DENIAL_EVIDENCE_DIR")
    if proof_dir:
        target = pathlib.Path(proof_dir) / ("CPU_DEVICE_FENCE_" + str(os.getpid()) + ".json")
        with target.open("x") as output:
            json.dump(proof, output, sort_keys=True)
            output.write("\n")
    os.environ["ZB_CPU_TEST_MODE"] = "1"
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    os.environ["NVIDIA_VISIBLE_DEVICES"] = "void"
    os.environ["ZB_CPU_DEVICE_FENCE"] = "landlock-device-tools/v2"
    command = arguments[1:]
    command[0] = shutil.which(command[0], path=os.environ.get("PATH", os.defpath)) or command[0]
    descriptors = [int(item.name) for item in pathlib.Path("/proc/self/fd").iterdir()]
    os.closerange(3, max(descriptors, default=2) + 1)
    os.execvpe(command[0], command, os.environ)


if __name__ == "__main__":
    try:
        main()
    except (CpuGpuDenied, OSError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(97)
