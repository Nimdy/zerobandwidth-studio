"""Behavior probes for acquisition and rerun safety; no real services/models."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock

sys.dont_write_bytecode = True
REPO = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("brain_artifact_installer", REPO / "brain/install-artifacts.py")
installer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)


def lock(payload, filename="fixture.gguf"):
    return {"filename": filename, "url": "https://fixture.invalid/artifact",
            "bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()}


class ArtifactCases(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="zb-artifact-contract-")
        self.root = Path(self.temporary.name)
        self.addCleanup(self.temporary.cleanup)

    def test_existing_exact_bytes_are_reused_without_network(self):
        target = self.root / "existing.gguf"
        target.write_bytes(b"expected")
        with mock.patch.object(installer, "urlopen", side_effect=AssertionError("network forbidden")):
            installer.acquire(lock(b"expected"), target)
        self.assertEqual(target.read_bytes(), b"expected")

    def test_existing_mismatched_bytes_are_preserved_and_refused(self):
        target = self.root / "existing.gguf"
        target.write_bytes(b"old data")
        with mock.patch.object(installer, "urlopen", side_effect=AssertionError("network forbidden")):
            with self.assertRaises(installer.InstallationError):
                installer.acquire(lock(b"expected"), target)
        self.assertEqual(target.read_bytes(), b"old data")

    def test_corrupt_download_never_becomes_the_final_file(self):
        target = self.root / "download.gguf"
        with mock.patch.object(installer, "urlopen", return_value=io.BytesIO(b"bad_data")):
            with self.assertRaises(installer.InstallationError):
                installer.acquire(lock(b"expected"), target)
        self.assertFalse(target.exists())
        self.assertEqual(list(self.root.iterdir()), [])

    def test_symlink_destination_is_refused_without_following_it(self):
        original = self.root / "original"
        original.write_bytes(b"expected")
        destination = self.root / "model.gguf"
        destination.symlink_to(original)
        with self.assertRaises(installer.InstallationError):
            installer.acquire(lock(b"expected"), destination)
        self.assertTrue(destination.is_symlink())
        self.assertEqual(original.read_bytes(), b"expected")

    def test_custom_locator_requires_an_explicit_corresponding_lock(self):
        artifact = {**lock(b"expected"), "environmentPrefix": "BRAIN_MODEL"}
        with self.assertRaises(installer.InstallationError):
            installer.configured_model(artifact, {"BRAIN_MODEL_URL": "https://fixture.invalid/other"})
        configured = installer.configured_model(artifact, {
            "BRAIN_MODEL_URL": "https://fixture.invalid/other", "BRAIN_MODEL_FILE": "other.gguf",
            "BRAIN_MODEL_SHA256": artifact["sha256"], "BRAIN_MODEL_BYTES": str(artifact["bytes"]),
        })
        self.assertEqual(configured["filename"], "other.gguf")

    def test_plan_and_missing_verify_are_non_mutating_and_offline(self):
        target = self.root / "not-created"
        with mock.patch.dict(os.environ, {"BRAIN_DIR": str(target)}, clear=True), \
             mock.patch.object(installer.platform, "machine", return_value="x86_64"), \
             mock.patch.object(installer, "urlopen", side_effect=AssertionError("network forbidden")), \
             contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(installer.main(["chat", "--plan"]), 0)
            self.assertFalse(json.loads(output.getvalue())["startsServices"])
            with self.assertRaises(installer.InstallationError):
                installer.main(["chat", "--verify"])
        self.assertFalse(target.exists())

    def test_planner_setup_remains_unavailable_on_x86(self):
        with mock.patch.object(installer.platform, "machine", return_value="x86_64"):
            with self.assertRaisesRegex(installer.InstallationError, "ARM64-only"):
                installer.main(["planner", "--plan"])

    def runtime_archive(self, escaping=False):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode="w:gz") as archive:
            filename = "../escape" if escaping else "llama-test/llama-server"
            content = b"#!/bin/sh\nexit 0\n"
            member = tarfile.TarInfo(filename)
            member.size, member.mode = len(content), 0o755
            archive.addfile(member, io.BytesIO(content))
        return stream.getvalue()

    def test_runtime_install_and_verification_detect_modified_installed_bytes(self):
        payload = self.runtime_archive()
        artifact = lock(payload, "runtime.tar.gz")
        root = self.root / "brain"
        with mock.patch.object(installer, "urlopen", return_value=io.BytesIO(payload)):
            runtime = installer.install_runtime(artifact, root, "test")
        with mock.patch.object(installer, "urlopen", side_effect=AssertionError("network forbidden")):
            installer.install_runtime(artifact, root, "test", verify_only=True)
            server = runtime / "llama-server"
            server.write_bytes(b"modified")
            with self.assertRaises(installer.InstallationError):
                installer.install_runtime(artifact, root, "test")
        self.assertEqual(server.read_bytes(), b"modified")

    def test_runtime_archive_cannot_write_outside_staging(self):
        payload = self.runtime_archive(escaping=True)
        artifact = lock(payload, "runtime.tar.gz")
        root = self.root / "brain"
        with mock.patch.object(installer, "urlopen", return_value=io.BytesIO(payload)):
            with self.assertRaises(installer.InstallationError):
                installer.install_runtime(artifact, root, "test")
        self.assertFalse((self.root / "escape").exists())
        self.assertFalse((root / "llama-test").exists())


class DatabaseAndVoiceCases(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="zb-install-contract-")
        self.root = Path(self.temporary.name)
        self.addCleanup(self.temporary.cleanup)

    def executable(self, path, body):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\n" + body + "\n")
        path.chmod(0o755)

    def run_setup_prefix(self, prepare=None, database=None):
        repository = self.root / "repository"
        scripts = repository / "ComfyUI"
        scripts.mkdir(parents=True)
        # Execute the real installer through its DB stage. Unrelated Python /
        # model installation stages are outside this focused contract probe.
        source = (REPO / "ComfyUI/setup.sh").read_text()
        prefix = source.split("# ── 2. Cockpit audio venv", 1)[0]
        self.assertLess(len(prefix), len(source), "probe must stop before unrelated install stages")
        script = scripts / "setup.sh"
        script.write_text(prefix)
        (scripts / "validated-runtime.env").write_bytes((REPO / "ComfyUI/validated-runtime.env").read_bytes())
        self.executable(scripts / "check-host-profile.sh", 'mkdir -p "$ZB_FIXTURE_REPO/data/runtime"\nprintf report > "$ZB_FIXTURE_REPO/data/runtime/host-qualification.json"')
        self.executable(repository / "scripts/studio-host.sh", 'studio_host_id() { printf rtx5090; }')
        fake_bin = self.root / "bin"
        log = self.root / "npm-calls"
        target = database or repository / "data/cockpit.db"
        self.executable(fake_bin / "node", '[ "$1" = --version ] && printf "v22.22.2\\n"; exit 0')
        self.executable(fake_bin / "python3", 'printf "3.12.3\\n"')
        self.executable(fake_bin / "npm", '''if [ "$1" = --version ]; then printf '10.9.7\\n'; exit 0; fi
printf '%s\\n' "$*" >> "$ZB_FIXTURE_NPM_LOG"
if [ "$1" = run ] && [ "$2" = db:init ]; then
  mkdir -p "$(dirname "$ZB_FIXTURE_DB")"
  printf initialized > "$ZB_FIXTURE_DB"
fi''')
        environment = {**os.environ, "PATH": f"{fake_bin}:{os.defpath}", "COMFY_DIR": str(self.root / "missing-comfy"),
                       "COCKPIT_AUDIO_VENV": str(self.root / "audio"), "PYTHON_BIN": str(fake_bin / "python3"),
                       "ZB_FIXTURE_REPO": str(repository), "ZB_FIXTURE_NPM_LOG": str(log), "ZB_FIXTURE_DB": str(target)}
        environment.pop("COCKPIT_DB_PATH", None)
        if database:
            environment["COCKPIT_DB_PATH"] = str(database)
        if prepare:
            prepare(repository)
        result = subprocess.run(["bash", str(script)], env=environment, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return repository, log.read_text().splitlines(), target

    def test_only_fresh_data_initializes_a_database(self):
        _, calls, target = self.run_setup_prefix()
        self.assertEqual(calls, ["ci", "run db:init"])
        self.assertEqual(target.read_bytes(), b"initialized")

    def test_existing_data_is_preserved_without_database_migration(self):
        def prepare(repository):
            (repository / "data").mkdir()
            (repository / "data/projects.json").write_bytes(b"unique project data")
        repository, calls, target = self.run_setup_prefix(prepare)
        self.assertEqual(calls, ["ci"])
        self.assertFalse(target.exists())
        self.assertEqual((repository / "data/projects.json").read_bytes(), b"unique project data")

    def test_existing_explicit_database_is_not_opened_or_rewritten(self):
        database = self.root / "existing.db"
        database.write_bytes(b"unique database")
        _, calls, _ = self.run_setup_prefix(database=database)
        self.assertEqual(calls, ["ci"])
        self.assertEqual(database.read_bytes(), b"unique database")

    def test_private_database_configuration_does_not_initialize_the_wrong_default(self):
        def prepare(repository):
            (repository / ".env.local").write_text("COCKPIT_DB_PATH=/private/example.db\n")
        _, calls, target = self.run_setup_prefix(prepare)
        self.assertEqual(calls, ["ci"])
        self.assertFalse(target.exists())

    def test_voice_home_and_explicit_model_directory_reach_the_real_server(self):
        for override in (False, True):
            voice_home = str(self.root / "voice")
            model_directory = str(self.root / "explicit") if override else str(Path(voice_home) / "models")
            environment = {**os.environ, "VOICE_HOME": voice_home}
            environment.pop("VOICE_MODEL_DIR", None)
            if override:
                environment["VOICE_MODEL_DIR"] = model_directory
            code = '''import json,runpy,sys,types
calls=[]
class Kokoro:
    def __init__(self,*args): calls.extend(args)
    def get_voices(self): return []
sys.modules['numpy']=types.SimpleNamespace()
sys.modules['soundfile']=types.SimpleNamespace()
sys.modules['kokoro_onnx']=types.SimpleNamespace(Kokoro=Kokoro)
runpy.run_path(sys.argv[1],run_name='installation_probe')
print(json.dumps(calls))
'''
            result = subprocess.run([sys.executable, "-c", code, str(REPO / "voice-server/server.py")], env=environment, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            paths = json.loads(result.stdout.splitlines()[-1])
            self.assertEqual(paths, [str(Path(model_directory) / "kokoro-v1.0.onnx"), str(Path(model_directory) / "voices-v1.0.bin")])

    def test_voice_setup_does_not_claim_success_after_verification_failure(self):
        venv = self.root / "voice-venv"
        self.executable(venv / "bin/python", "exit 1")
        self.executable(venv / "bin/pip", "exit 0")
        home = self.root / "voice"
        (home / "models").mkdir(parents=True)
        for name in ("kokoro-v1.0.onnx", "voices-v1.0.bin"):
            (home / "models" / name).write_bytes(b"fixture")
        environment = {**os.environ, "VOICE_HOME": str(home), "VOICE_VENV": str(venv)}
        environment.pop("VOICE_MODEL_DIR", None)
        result = subprocess.run(["bash", str(REPO / "voice-server/setup.sh")], env=environment, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("done —", result.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
