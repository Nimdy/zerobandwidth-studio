"""Installer contracts: exercise real shell entry points with disposable owners."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[2]


class SparkCleanInstall(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="zb-clean-install-contract-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "source with spaces"
        self.home = self.root / "home"
        self.bin = self.root / "bin"
        self.home.mkdir()
        self.bin.mkdir()
        self.log = self.root / "calls"
        for name in ["studio-host.sh", "security-notice.sh", "spark/setup-studio.sh", "spark/install-next-user.sh",
                     "spark/start-next.sh", "spark/write-comfy-unit.sh", "spark/fetch-models.sh",
                     "spark/start-comfy.sh"]:
            dest = self.repo / "scripts" / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(REPO / "scripts" / name, dest)
        self.env = {**os.environ, "HOME": str(self.home), "PATH": f"{self.bin}:{os.environ['PATH']}",
                    "COCKPIT_HARDWARE_PROFILE": "dgx-spark", "NVM_DIR": str(self.home / "nvm"),
                    "COMFY_DIR": str(self.root / "comfy"), "ZB_COMFY_ROOT": str(self.root / "comfy"),
                    "ZB_STUDIO_DIR": str(self.root / "services"), "CALL_LOG": str(self.log)}
        for name in ["COCKPIT_DB_PATH", "ZB_STUDIO_ROOT", "ZB_UNIT_DIR", "ZB_NEXT_UNIT", "COMFY_URL",
                     "ZB_UNIT_COMFY_URL", "ZB_TEST_ACCOUNT_HOME",
                     "COMFY_MODELS_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"]:
            self.env.pop(name, None)
        self.stub("uname", "printf 'aarch64\\n'")
        self.stub("node", 'if [ "$1" = --version ]; then echo v22.22.2; else printf "node:%s\\n" "$*" >> "$CALL_LOG"; fi')
        self.stub("npm", 'if [ "$1" = --version ]; then echo 10.9.7; else printf "npm:%s\\n" "$*" >> "$CALL_LOG"; fi')
        self.stub("systemctl", 'printf "systemctl:%s\\n" "$*" >> "$CALL_LOG"')
        self.stub("curl", "exit 0")

    def stub(self, name, script):
        file = self.bin / name
        file.write_text("#!/bin/bash\nset -eu\n" + script + "\n")
        file.chmod(0o755)

    def run_script(self, name, *args, expected=0):
        result = subprocess.run(["bash", str(self.repo / "scripts" / name), *args],
                                cwd=self.repo, env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout

    def calls(self):
        return self.log.read_text() if self.log.exists() else ""

    def test_plan_is_read_only_even_with_install_stages(self):
        before = sorted(str(p.relative_to(self.root)) for p in self.root.rglob("*"))
        output = self.run_script("spark/setup-studio.sh", "--plan", "--all")
        self.assertIn("PLAN ONLY", output)
        # The owner's security warning is part of the install (2026-11-23), in the plan as well as after the stages.
        self.assertIn("SECURITY: ZeroBandwidth Studio is for one operator", output)
        self.assertEqual(before, sorted(str(p.relative_to(self.root)) for p in self.root.rglob("*")))
        self.assertEqual(self.calls(), "")

    def test_new_app_initializes_only_the_empty_database(self):
        output = self.run_script("spark/setup-studio.sh", "--app")
        self.assertRegex(output, r"Selected stages completed[\s\S]*SECURITY: ZeroBandwidth Studio is for one operator")
        self.assertIn("npm:ci --no-audit --no-fund", self.calls())
        self.assertIn("npm:run db:init", self.calls())
        self.assertIn("COCKPIT_HARDWARE_PROFILE=dgx-spark", (self.repo / ".env.local").read_text())
        # Next.js telemetry off for anything that loads this config (owner, 2026-11-23).
        self.assertIn("NEXT_TELEMETRY_DISABLED=1", (self.repo / ".env.local").read_text().splitlines())
        self.assertEqual((self.repo / ".env.local").stat().st_mode & 0o777, 0o600)

    def test_existing_data_symlink_and_private_config_survive_rerun(self):
        data = self.root / "accepted-data"
        data.mkdir()
        project = data / "db.json"
        project.write_bytes(b'{"accepted":"source bytes"}\n')
        (self.repo / "data").symlink_to(data, target_is_directory=True)
        config = self.repo / ".env.local"
        config.write_text("COCKPIT_HARDWARE_PROFILE=dgx-spark\nPRIVATE_SETTING=kept\n")
        original = config.read_bytes(), project.read_bytes(), os.readlink(self.repo / "data")
        self.run_script("spark/setup-studio.sh", "--app")
        self.assertNotIn("db:init", self.calls())
        self.assertEqual(original, (config.read_bytes(), project.read_bytes(), os.readlink(self.repo / "data")))

    def test_external_database_is_not_initialized_again(self):
        database = self.root / "external.db"
        database.write_bytes(b"existing SQLite bytes")
        self.env["COCKPIT_DB_PATH"] = str(database)
        self.run_script("spark/setup-studio.sh", "--app")
        self.assertNotIn("db:init", self.calls())
        self.assertEqual(database.read_bytes(), b"existing SQLite bytes")

    def test_dangling_private_config_link_is_not_followed_or_replaced(self):
        target = self.root / "external-config"
        config = self.repo / ".env.local"
        config.symlink_to(target)
        self.run_script("spark/setup-studio.sh", "--app", expected=1)
        self.assertTrue(config.is_symlink())
        self.assertFalse(target.exists())
        self.assertEqual(self.calls(), "")

    def test_unwired_external_comfy_storage_is_refused_before_any_install(self):
        self.env["COMFY_INPUT_DIR"] = str(self.root / "external-input")
        self.run_script("spark/setup-studio.sh", "--app", expected=1)
        self.assertFalse((self.repo / ".env.local").exists())
        self.assertEqual(self.calls(), "")

    def test_initial_service_stage_refuses_existing_units(self):
        unit = self.home / ".config/systemd/user/zb-studio-next.service"
        unit.parent.mkdir(parents=True)
        unit.write_bytes(b"existing accepted unit\n")
        self.run_script("spark/setup-studio.sh", "--services", expected=1)
        self.assertEqual(unit.read_bytes(), b"existing accepted unit\n")
        self.assertEqual(self.calls(), "")

    def installed_comfy(self):
        comfy = self.root / "comfy"
        (comfy / "venv/bin").mkdir(parents=True)
        (comfy / "main.py").write_text("# fixture\n")
        python = comfy / "venv/bin/python"
        python.write_text("#!/bin/bash\nexit 0\n")
        python.chmod(0o755)
        lines = [f"COMFY_URL={self.env.get('COMFY_URL', 'http://127.0.0.1:8188')}", f"COMFY_DIR={comfy}"] + [f"{key}={comfy / leaf}" for key, leaf in
                 (("COMFY_MODELS_DIR", "models"), ("COMFY_INPUT_DIR", "input"), ("COMFY_OUTPUT_DIR", "output"))]
        (self.repo / ".env.local").write_text("COCKPIT_HARDWARE_PROFILE=dgx-spark\n" + "\n".join(lines) + "\n")

    def test_app_writes_the_selected_loopback_comfy_url(self):
        self.env["COMFY_URL"] = "http://127.0.0.1:38188"
        self.run_script("spark/setup-studio.sh", "--app")
        self.assertIn("COMFY_URL=http://127.0.0.1:38188\n", (self.repo / ".env.local").read_text())

    def test_non_loopback_comfy_url_is_refused_before_any_write(self):
        for url in ("http://0.0.0.0:8188", "http://192.168.1.10:8188", "https://127.0.0.1:8188",
                    "http://127.0.0.1:8188/x", "http://127.0.0.1:0"):
            self.env["COMFY_URL"] = url
            self.run_script("spark/setup-studio.sh", "--app", expected=1)
            self.assertFalse((self.repo / ".env.local").exists(), url)
            self.assertEqual(self.calls(), "", url)

    def test_relative_unit_directory_is_refused_before_any_write(self):
        self.installed_comfy()
        self.env["ZB_UNIT_DIR"] = "relative/units"
        self.run_script("spark/setup-studio.sh", "--services", expected=1)
        self.assertFalse((self.repo / "relative").exists())
        self.assertFalse((self.root / "services").exists())
        self.assertEqual(self.calls(), "")

    def test_isolated_service_stage_writes_only_the_selected_unit_directory(self):
        self.installed_comfy()
        units = self.root / "isolated-units"
        self.env["ZB_UNIT_DIR"] = str(units)
        self.run_script("spark/setup-studio.sh", "--services")
        self.assertEqual(sorted(p.name for p in units.iterdir()), ["zb-comfy.service", "zb-studio-next.service"])
        self.assertIn(f"WorkingDirectory={self.repo}\n", (units / "zb-studio-next.service").read_text())
        self.assertIn(f"WorkingDirectory={self.root / 'comfy'}\n", (units / "zb-comfy.service").read_text())
        self.assertFalse((self.home / ".config").exists())
        self.assertEqual(self.calls(), "", "a unit outside the user manager's directory is never reloaded")
        # The rerun refuses rather than replacing the units it wrote.
        before = {p.name: p.read_bytes() for p in units.iterdir()}
        self.run_script("spark/setup-studio.sh", "--services", expected=1)
        self.assertEqual(before, {p.name: p.read_bytes() for p in units.iterdir()})

    def test_service_stage_writes_the_installation_comfy_url_into_the_next_unit(self):
        self.env["COMFY_URL"] = "http://127.0.0.1:38188"
        self.installed_comfy()
        units = self.root / "isolated-units"
        self.env["ZB_UNIT_DIR"] = str(units)
        self.run_script("spark/setup-studio.sh", "--services")
        self.assertIn("Environment=COMFY_URL=http://127.0.0.1:38188\n", (units / "zb-studio-next.service").read_text())
        self.assertNotIn(":8188", (units / "zb-studio-next.service").read_text())

    def test_service_stage_refuses_a_private_config_with_another_comfy_url(self):
        self.installed_comfy()
        self.env["COMFY_URL"] = "http://127.0.0.1:38188"
        self.env["ZB_UNIT_DIR"] = str(self.root / "isolated-units")
        self.run_script("spark/setup-studio.sh", "--services", expected=1)
        self.assertFalse((self.root / "isolated-units").exists())
        self.assertEqual(self.calls(), "")

    def test_next_unit_comfy_url_comes_only_from_the_validated_service_stage(self):
        self.env["COMFY_URL"] = "http://127.0.0.1:38188"  # an ambient value is not the unit's
        output = self.run_script("spark/install-next-user.sh", "--plan")
        self.assertIn("Environment=COMFY_URL=http://127.0.0.1:8188\n", output)
        self.env["ZB_UNIT_COMFY_URL"] = "http://127.0.0.1:38188"
        self.assertIn("Environment=COMFY_URL=http://127.0.0.1:38188\n", self.run_script("spark/install-next-user.sh", "--plan"))
        for url in ("http://0.0.0.0:8188", "http://127.0.0.1:8188/", "http://localhost:8188"):
            self.env["ZB_UNIT_COMFY_URL"] = url
            self.run_script("spark/install-next-user.sh", "--no-reload", expected=2)
        self.assertFalse((self.home / ".config").exists())

    def test_comfy_unit_uses_absolute_roots_when_home_is_not_the_account_home(self):
        # systemd expands %h from the passwd entry, so the %h shorthand under another
        # HOME would point the unit at the account's own (live) ComfyUI.
        self.env["ZB_COMFY_ROOT"] = str(self.home / "work/zb-studio/ComfyUI")
        self.env["ZB_STUDIO_DIR"] = str(self.home / "work/zb-studio")
        self.env["ZB_TEST_ACCOUNT_HOME"] = str(self.root / "account-home")
        self.run_script("spark/write-comfy-unit.sh")
        comfy = (self.home / ".config/systemd/user/zb-comfy.service").read_text()
        self.assertNotIn("%h/work", comfy)
        self.assertIn(f"WorkingDirectory={self.home / 'work/zb-studio/ComfyUI'}\n", comfy)
        self.assertIn(f'ExecStart=/bin/bash "{self.home / "work/zb-studio"}/start-comfy.sh"\n', comfy)

    def test_service_stage_reloads_only_the_user_manager_directory_unless_told_not_to(self):
        self.installed_comfy()
        self.run_script("spark/setup-studio.sh", "--services", "--no-reload")
        self.assertTrue((self.home / ".config/systemd/user/zb-comfy.service").exists())
        self.assertEqual(self.calls(), "")
        for unit in (self.home / ".config/systemd/user").iterdir():
            unit.unlink()
        (self.root / "services/start-comfy.sh").unlink()
        self.run_script("spark/setup-studio.sh", "--services")
        self.assertEqual(self.calls(), "systemctl:--user daemon-reload\n" * 2)

    def test_next_unit_uses_selected_checkout_and_can_render_without_reload(self):
        for key in ["COMFY_MODELS_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"]:
            self.env[key] = str(self.root / key.lower())
        output = self.run_script("spark/install-next-user.sh", "--plan")
        self.assertIn(f'WorkingDirectory={self.repo}\n', output)
        self.assertIn(f'Environment="ZB_STUDIO_ROOT={self.repo}"', output)
        self.assertNotIn("ai-cockpit", output)
        for key in ["COMFY_MODELS_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"]:
            self.assertIn(f'Environment="{key}={self.env[key]}"', output)
        self.assertFalse((self.home / ".config").exists())
        self.run_script("spark/install-next-user.sh", "--no-reload")
        self.assertTrue((self.home / ".config/systemd/user/zb-studio-next.service").exists())
        self.assertEqual(self.calls(), "")

    def test_next_unit_writer_never_reloads_for_a_custom_directory(self):
        units = self.root / "isolated-next-units"
        self.env["ZB_UNIT_DIR"] = str(units)
        self.run_script("spark/install-next-user.sh")
        self.assertTrue((units / "zb-studio-next.service").exists())
        self.assertEqual(self.calls(), "")

    def test_unit_working_directories_are_unquoted_absolute_paths(self):
        # systemd keeps quote characters in WorkingDirectory= and then refuses the
        # whole unit as "path is not absolute"; the checkout path here has spaces.
        self.run_script("spark/install-next-user.sh", "--no-reload")
        self.run_script("spark/write-comfy-unit.sh")
        units = self.home / ".config/systemd/user"
        next_unit = (units / "zb-studio-next.service").read_text()
        comfy = (units / "zb-comfy.service").read_text()
        self.assertIn(f"WorkingDirectory={self.repo}\n", next_unit)
        self.assertIn(f"WorkingDirectory={self.root / 'comfy'}\n", comfy)
        self.assertIn(f'Environment="ZB_COMFY_ROOT={self.root / "comfy"}"\n', comfy)
        self.assertIn(f'ExecStart=/bin/bash "{self.root / "services"}/start-comfy.sh"\n', comfy)
        for unit in (next_unit, comfy):
            for line in unit.splitlines():
                if line.startswith("WorkingDirectory="):
                    self.assertNotIn('"', line)

    def test_default_comfy_roots_keep_the_installed_unit_text(self):
        self.env.pop("ZB_COMFY_ROOT")
        self.env.pop("ZB_STUDIO_DIR")
        self.env["ZB_TEST_ACCOUNT_HOME"] = str(self.home)  # HOME is the account's own home
        self.run_script("spark/write-comfy-unit.sh")
        unit = self.home / ".config/systemd/user/zb-comfy.service"
        comfy = unit.read_text()
        self.assertIn("WorkingDirectory=%h/work/zb-studio/ComfyUI\n", comfy)
        self.assertIn("ExecStart=/bin/bash %h/work/zb-studio/start-comfy.sh\n", comfy)
        self.assertNotIn("ZB_COMFY_ROOT", comfy)
        # up-studio.sh exports the default roots explicitly; the text stays the same.
        self.env["ZB_COMFY_ROOT"] = str(self.home / "work/zb-studio/ComfyUI")
        self.env["ZB_STUDIO_DIR"] = str(self.home / "work/zb-studio")
        self.run_script("spark/write-comfy-unit.sh")
        self.assertEqual(unit.read_text(), comfy)

    def test_initial_next_build_starts_in_production_mode(self):
        (self.repo / ".next").mkdir()
        (self.repo / ".next/BUILD_ID").write_text("isolated-build")
        (self.repo / ".env.local").write_text("COCKPIT_HARDWARE_PROFILE=dgx-spark\n")
        self.env["ZB_NEXT_PORT"] = "39001"
        self.run_script("spark/start-next.sh")
        self.assertIn("next start --hostname 127.0.0.1 --port 39001", self.calls())
        self.assertNotIn("next dev", self.calls())

    def test_model_check_needs_no_downloader_and_creates_no_stage(self):
        model = self.root / "models/vae/tiny.bin"
        model.parent.mkdir(parents=True)
        model.write_bytes(b"abc")
        manifest = self.root / "models.tsv"
        manifest.write_text(f"owner/model\ttiny.bin\tvae\t{hashlib.sha256(b'abc').hexdigest()}\t3\tfixture\n")
        stage = self.root / "unused-stage"
        self.env.update(COMFY_MODELS_DIR=str(model.parents[1]), ZB_MODELS_LIST=str(manifest),
                        ZB_MODELS_STAGE=str(stage), ZB_HF_BIN=str(self.root / "missing-hf"))
        self.run_script("spark/fetch-models.sh", "--check")
        self.assertFalse(stage.exists())
        model.unlink()
        self.run_script("spark/fetch-models.sh", "--check", expected=1)
        self.assertFalse(stage.exists())

    def test_both_model_downloaders_receive_the_selected_sibling_root(self):
        for name in ["ComfyUI/download-models.sh", "scripts/spark/fetch-models.sh"]:
            target = self.repo / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text('#!/bin/bash\nprintf "models:%s\\n" "$COMFY_MODELS_DIR" >> "$CALL_LOG"\n')
        self.run_script("spark/setup-studio.sh", "--models")
        expected = f"models:{self.root / 'comfy/models'}\n"
        self.assertEqual(self.calls(), expected * 2)


if __name__ == "__main__":
    unittest.main()
