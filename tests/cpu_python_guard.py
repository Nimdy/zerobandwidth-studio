"""Deterministic CPU-test CUDA refusal, loaded explicitly even with Python -I."""
import importlib.abc
import importlib.machinery
import hashlib
import json
import os
import pathlib
import runpy
import shutil
import subprocess
import sys
import tempfile

GUARD = str(pathlib.Path(__file__).resolve())
os.environ["CUDA_VISIBLE_DEVICES"] = ""
os.environ["NVIDIA_VISIBLE_DEVICES"] = "void"


def denied(*_args, **_kwargs):
    record("denied", "CUDA/native GPU execution")
    raise RuntimeError("CPU_TEST_GPU_DENIED: CUDA/native GPU execution")


def record(event, operation, **details):
    directory = os.environ.get("ZB_CPU_TEST_DENIAL_EVIDENCE_DIR")
    if directory:
        with (pathlib.Path(directory) / ("CPU_PYTHON_BOUNDARIES_" + str(os.getpid()) + ".jsonl")).open("a") as output:
            output.write(json.dumps({"schema": "cpu-test-python-side-effect-audit/v1", "pid": os.getpid(), "event": event, "operation": operation, **details}) + "\n")


class TorchLoader(importlib.abc.Loader):
    def __init__(self, original):
        self.original = original
    def create_module(self, spec):
        return self.original.create_module(spec) if hasattr(self.original, "create_module") else None
    def exec_module(self, module):
        self.original.exec_module(module)
        for name in ("init", "_lazy_init", "is_available", "device_count", "current_device", "get_device_properties", "set_device", "synchronize"):
            if hasattr(module.cuda, name):
                setattr(module.cuda, name, torch_denial(getattr(module.cuda, name), "torch.cuda", name))
        # CPU manual_seed consults fork bookkeeping without driver access.
        for name in dir(module._C):
            if name.startswith("_cuda") and name != "_cuda_isInBadFork" and callable(getattr(module._C, name)):
                setattr(module._C, name, torch_denial(getattr(module._C, name), "torch._C", name))


def torch_denial(original, module_name, name):
    # Dynamo indexes functions by identity. Distinct API names must keep distinct
    # identities even though every CUDA API deterministically refuses execution.
    def refuse(*_args, **_kwargs):
        record("denied", module_name + "." + name)
        raise RuntimeError("CPU_TEST_GPU_DENIED: " + module_name + "." + name)
    refuse.__name__ = getattr(original, "__name__", name)
    refuse.__qualname__ = getattr(original, "__qualname__", name)
    refuse.__module__ = getattr(original, "__module__", module_name)
    refuse.__doc__ = getattr(original, "__doc__", None)
    return refuse


class TorchFinder(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname.startswith(("cupy", "pycuda", "gsplat", "numba.cuda")):
            denied()
        if fullname == "torch":
            spec = importlib.machinery.PathFinder.find_spec(fullname, path)
            if spec and spec.loader:
                spec.loader = TorchLoader(spec.loader)
            return spec
        return None


sys.meta_path.insert(0, TorchFinder())


def audit(event, arguments):
    if event == "ctypes.dlopen" and arguments[0] and any(token in str(arguments[0]).lower() for token in ("libcuda", "libcudart", "libnvrtc", "libnvidia", "libcublas")):
        denied()
    if event == "open" and isinstance(arguments[0], (str, bytes)):
        name = os.fsdecode(arguments[0])
        if name.startswith(("/dev/nvidia", "/dev/dri/", "/dev/kfd", "/dev/dxg", "/dev/accel/")):
            denied()
    if event in ("os.exec", "os.posix_spawn") and len(arguments) >= 3:
        assert_process([arguments[0], *arguments[1][1:]], arguments[2] or os.environ)
    if event == "os.system" and arguments:
        command = os.fsdecode(arguments[0])
        if any(word in command for word in ("llama-server", "nvidia-smi", "systemd-run", "nvcc", "ssh ", "planner-server.sh", "powershell", "cmd.exe", "wsl.exe", "curl", "wget", "netcat", "ncat", "socat", "nc ")):
            denied()
    if event == "socket.connect" and len(arguments) > 1:
        address = arguments[1]
        if isinstance(address, tuple):
            host, port = address[:2]
            permitted = set(filter(None, os.environ.get("ZB_CPU_TEST_ALLOWED_PORTS", "").split(",")))
            if host not in ("127.0.0.1", "localhost", "::1") or str(port) not in permitted or int(port) in (3000,3080,3081,8000,8001,8090,8091,8092,8188):
                denied()
        elif isinstance(address, (str, bytes)):
            name = os.fsdecode(address)
            if not name.startswith("\0") and not name.startswith(tempfile.gettempdir() + os.sep):
                denied()


sys.addaudithook(audit)
real_popen = subprocess.Popen


def temporary_script(executable):
    try:
        target = pathlib.Path(executable).resolve(strict=True)
        if not str(target).startswith(tempfile.gettempdir() + os.sep):
            return False
        with target.open("rb") as stream:
            return stream.read(2) == b"#!"
    except (OSError, TypeError):
        return False


def resolve_command(command, env):
    return command if os.sep in command else shutil.which(command, path=env.get("PATH", os.defpath)) or command


def assert_process(argv, env):
    name = pathlib.Path(os.fsdecode(argv[0])).name
    resolved = resolve_command(os.fsdecode(argv[0]), env)
    if name in ("systemd-run", "ssh", "docker", "podman", "llama-server", "nvidia-smi", "nvcc", "torchrun", "accelerate", "powershell", "pwsh", "cmd", "wsl", "curl", "wget", "nc", "ncat", "netcat", "socat") or name.lower().endswith(".exe"):
        if not temporary_script(resolved):
            denied()
    if name == "systemctl" and any(action in argv for action in ("start", "stop", "restart", "daemon-reload", "enable", "reset-failed")) and not temporary_script(resolved):
        denied()
    if name in ("bash", "sh", "dash"):
        if "-c" in argv:
            command = str(argv[argv.index("-c") + 1]) if argv.index("-c") + 1 < len(argv) else ""
            if any(word in command for word in ("llama-server", "nvidia-smi", "systemd-run", "nvcc", "ssh ", "curl", "wget", "netcat", "ncat", "socat", "nc ")):
                denied()
        planner = any(str(arg).endswith(("planner-server.sh", "brain-server.sh", "vlm-server.sh")) for arg in argv[1:])
        if planner and any(action in argv for action in ("--start", "--stop", "--restart")):
            brain = env.get("BRAIN_DIR") or (str(pathlib.Path(env["HOME"]) / "cockpit-brain") if env.get("HOME") else "")
            tag = env.get("LLAMA_TAG", "b9864")
            binaries = [str(pathlib.Path(brain) / ("llama-" + tag) / "llama-server"), str(pathlib.Path(brain) / "src" / ("llama.cpp-" + tag) / "build-cuda" / "bin" / "llama-server")]
            if not any(temporary_script(binary) for binary in binaries) or any(pathlib.Path(binary).exists() and not temporary_script(binary) for binary in binaries):
                denied()
            tool = resolve_command("systemd-run", env)
            if env.get("BRAIN_OWN_SCOPE") != "0" and pathlib.Path(tool).exists() and not temporary_script(tool):
                denied()
        service_script = next((str(arg) for arg in argv[1:] if str(arg).endswith(("comfyui-server.sh", "forensics-server.sh", "restart-comfy-user.sh"))), None)
        if service_script:
            if not any(env.get(key, "").startswith(tempfile.gettempdir() + os.sep) for key in ("HOME", "FORENSICS_RUNTIME_DIR", "ZB_COMFY_ROOT")):
                denied()
            tools = ("curl", "systemctl") if service_script.endswith("restart-comfy-user.sh") else ("systemd-run", "systemctl")
            for tool in tools:
                resolved = resolve_command(tool, env)
                if pathlib.Path(resolved).exists() and not temporary_script(resolved):
                    denied()


def cpu_popen(argv, *args, **kwargs):
    if kwargs.get("env") is not None:
        environment = dict(kwargs["env"])
        for key in ("ZB_CPU_DEVICE_FENCE", "ZB_CPU_TEST_MODE", "ZB_CPU_TEST_DENIAL_EVIDENCE_DIR"):
            if key in os.environ:
                environment[key] = os.environ[key]
            else:
                environment.pop(key, None)
        environment["CUDA_VISIBLE_DEVICES"] = ""
        environment["NVIDIA_VISIBLE_DEVICES"] = "void"
        kwargs["env"] = environment
    if kwargs.get("shell"):
        if any(word in str(argv) for word in ("llama-server", "nvidia-smi", "systemd-run", "nvcc", "ssh ", "curl", "wget", "netcat", "ncat", "socat", "nc ")):
            denied()
    elif isinstance(argv, (list, tuple)) and argv:
        assert_process(argv, kwargs.get("env") or os.environ)
        name = pathlib.Path(os.fsdecode(argv[0])).name
        if name.startswith("python") and GUARD not in argv and not temporary_script(resolve_command(os.fsdecode(argv[0]), kwargs.get("env") or os.environ)):
            index = 1
            while index < len(argv) and str(argv[index]).startswith("-") and argv[index] not in ("-c", "-m", "--"):
                index += 1
            argv = [*argv[:index], GUARD, "--", *argv[index:]]
    details = {}
    if isinstance(argv, (list, tuple)) and argv:
        resolved = resolve_command(os.fsdecode(argv[0]), kwargs.get("env") or os.environ)
        details["resolvedExecutablePath"] = resolved
        if temporary_script(resolved):
            target = pathlib.Path(resolved).resolve(strict=True)
            details["fixtureProof"] = {"path": str(target), "temporaryScript": True,
                                       "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}
    record("process-admitted-cpu", pathlib.Path(os.fsdecode(argv[0])).name if isinstance(argv, (list, tuple)) and argv else "shell", **details)
    child = real_popen(argv, *args, **kwargs)
    record("process-spawned-cpu", pathlib.Path(os.fsdecode(argv[0])).name if isinstance(argv, (list, tuple)) and argv else "shell", childPid=child.pid)
    return child


subprocess.Popen = cpu_popen
arguments = sys.argv[1:]
if arguments[:1] != ["--"]:
    raise RuntimeError("CPU_TEST_GPU_DENIED: malformed CPU Python bootstrap")
arguments = arguments[1:]
if arguments[:1] == ["-c"]:
    sys.argv = ["-c", *arguments[2:]]
    if not sys.flags.isolated:
        sys.path.insert(0, "")
    exec(compile(arguments[1], "<string>", "exec"), {"__name__": "__main__", "__builtins__": __builtins__})
elif arguments[:1] == ["-m"]:
    sys.argv = [arguments[1], *arguments[2:]]
    if not sys.flags.isolated:
        sys.path.insert(0, "")
    runpy.run_module(arguments[1], run_name="__main__", alter_sys=True)
elif arguments:
    script = arguments[0]
    sys.argv = arguments
    if not sys.flags.isolated:
        sys.path.insert(0, str(pathlib.Path(script).resolve().parent))
    runpy.run_path(script, run_name="__main__")
else:
    raise RuntimeError("CPU_TEST_GPU_DENIED: CPU Python bootstrap has no payload")
