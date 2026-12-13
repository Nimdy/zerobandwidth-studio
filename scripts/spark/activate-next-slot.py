#!/usr/bin/env python3
"""Switch the Spark's Next to a candidate build in its idle slot, and roll it back completely (stdlib only).

    activate-next-slot.py preflight --config CONFIG.json [--wait-idle SECONDS] [--owner-decision keep-database]
    activate-next-slot.py execute   --config CONFIG.json [--wait-idle SECONDS] [--owner-decision keep-database]
    activate-next-slot.py rollback  --record RECORD_DIR [--owner-decision keep-database|restore-snapshot] [--wait-idle S]
    activate-next-slot.py resume    --record RECORD_DIR [--owner-decision keep-database|restore-snapshot] [--wait-idle S]
    activate-next-slot.py status    --record RECORD_DIR
    activate-next-slot.py prune-snapshots --root QUALIFICATION_DIR [--keep 3] [--execute]

Run it as `python3 -I -B`. It replaces the per-deploy copies of `activate-main.py` that lived outside Git
(orchestration unit 5, 2026-11-23) and keeps every check they made: an idle `/api/queue` (every row, planning passes
included) before anything stops, the live pointer and serving BUILD_ID equal to the ones the config names, the
candidate build present, `node_modules` a real directory holding the expected Next, the protected units active
before and after, every copied file checked by SHA-256, and a refusal of any live path that is not a plain file.

WHAT IT DOES. `execute` copies every file of the candidate source tree that the live tree lacks or holds with other
bytes (never `.next/`, `node_modules/`, `data/`, `.git/`, the pointer files, `.env.local`, the native forensic
service's `forensics-server/` and ComfyUI's `ComfyUI/` whatever the config says, nor the config's `exclude`
prefixes), moves the target slot's previous build aside, installs the candidate build in the target slot, writes
`.zb-next-slot` and `.zb-deploy-revision`, starts the Next unit and verifies it. It writes only inside the live root
and the record directory, which must lie inside the deploy root. It stops and starts only the configured Next unit;
it never touches ComfyUI, the forensic service, the voice server or the brains.

THE RECORD. Every activation has its own record directory: `activation.json` (the frozen config and the plan,
written once), `phases.jsonl` (append-only, each line fsynced BEFORE the action it names) and `rollback/` (the
replaced files, the two pointer files, the target slot's previous build as `previous-<slot>`, and a database
snapshot when the schema changes). The phases are

    planned > stopped > [db-snapshot] > files-copied > slot-moved > slot-installed > pointer-written > started > verified
    failed > rolling-back > rolled-back {verified, reason} | rollback-refused (an owner decision is needed)

`resume` reads the last phase: a verified activation or a verified rollback needs nothing; ANY other record is
rolled back, exactly as `rollback` would, so an interrupted activation is never rolled forward.

THE ROLLBACK restores the replaced files, removes the added files and the directories the activation created,
moves `previous-<slot>` back into `.next/<slot>`, restores the pointer files, starts Next and verifies that the
process answering serves the previous build. Its verdict rests on served identity, `GET /api/system` 200,
`GET /api/queue` 200, the protected units, a fresh unit process and the restored bytes on disk. The data probes
(a project page, the forensic registry) gate the ACTIVATION only, never the rollback's verdict: the only rollback
run before this tool (deploy 88328f4, 2026-11-19) ended "NOT VERIFIED" because its probe project had been deleted.
A rollback refuses when the live pointer is no longer the one this activation wrote or found (a later deploy).

SERVED IDENTITY. `GET /api/health` reports `build: {buildId, slot, servedRevision}` since this tool's change
(lib/system/build-identity.ts). A build whose source has that module must report it. A build from before it is
verified by its static build manifest instead: `/_next/static/<BUILD_ID>/_buildManifest.js` answers 200 for the
build being served and 404 for the other slot's. The method for each side is decided at planning, from the sources,
and preflight proves the rollback's method on the serving build before anything changes.

THE SCHEMA GATE. The SQLite schema has no version (lib/server/sqlite.ts applies it idempotently on every open). When
the config's schema files differ between the live tree and the candidate, the database is copied with SQLite's
backup API while Next is stopped, into `rollback/`. Once the pointer names the new build, anything that starts the
unit (a reboot, a hand) runs it, so from then on a rollback compares the database's schema with the snapshot's.
When it changed, or the snapshot is gone, the rollback REFUSES (exit 3) and writes `rollback/owner-decision.json`:
the schema objects the new build added or changed and the rows each table gained since the snapshot (what restoring
it would take out of the live database). The owner decides, each time: `--owner-decision keep-database` rolls the
code back over the newer database, `--owner-decision restore-snapshot` rolls it back and puts the snapshot in place
(only a snapshot whose SHA-256 still matches its record), moving the current database files into `rollback/` (never
deleting them). Restoring is never automatic. `prune-snapshots` keeps the newest three snapshots across deploy roots and
deletes older ones only with `--execute`, never one whose record awaits a decision or is unfinished.

STANDING COMPATIBILITY (owner decision 2026-12-01, first for deploy 243: "prefer retaining the current database if
compatibility is verified. Take a recovery snapshot first. Never silently restore an older database over newer user
data."). `scripts/spark/rollback-compatibility.json` (or the config's `rollbackCompatibility`) holds recorded
verifications, each for a pair (the schema revision of the build rolled back TO, the schema revision of the build
that wrote the database), optionally limited to named target sources, with its evidence. The revisions are read
from `SQLITE_RUNTIME_SCHEMA_REVISION` in the schema files (frozen in the record at planning; for an older record,
from the replaced file kept in `rollback/files/` and from the live tree). A crossed rollback with no decision given
takes `keep-database` by policy ONLY when a valid record matches that pair AND the live database differs from the
snapshot by ADDED objects alone (nothing removed or changed). Every `keep-database` crossing, by policy or by the
owner's word, first takes a recovery snapshot of the CURRENT database (backup API while Next is stopped,
quick_check, SHA-256, and its schema and row counts equal to the live database's) into `rollback/recovery-db-*`;
if that snapshot cannot be taken and verified, the rollback refuses (exit 3) and leaves the new build serving.
`restore-snapshot` is never chosen by policy. With no matching record the rollback refuses exactly as above, and
`owner-decision.json` says which pair was looked up and why nothing matched.
The way back to an older build whose slot has since been reused (deploy 243 today: its slot holds a later build) is
an ACTIVATION of that build. When the candidate's schema revision is older than the serving one, preflight refuses
(exit 2, nothing changed) unless a record covers (candidate revision, serving revision) for that source, or the
owner passes `--owner-decision keep-database`; the database snapshot the activation takes while Next is stopped is
the recovery snapshot, and the newer database stays in place. `restore-snapshot` is refused for an activation.

ADAPTERS. `systemd-unit` runs `systemctl --user stop|start <unit>` (production: zb-studio-next.service).
`transient` starts a `systemd-run --user --collect` unit and is allowed only in a drill: `"drill": true`, a unit
named `zb-drill-*`, protected units named `zb-drill-*`, a port no live service uses, and a live root inside a
directory marked disposable (`.zb-disposable.json`, written by `_housekeeping/tools/new-disposable.sh`).

FAULT INJECTION (drills and tests only). With `"faultInjection": true` in the config, `ZB_ACTIVATOR_FAULT` may be
`kill-after:<phase>` (SIGKILL this process once that phase's action is done) or `build-id-mismatch` (rewrite the
installed slot's BUILD_ID, so the server answers with a build the activator did not install) or
`recovery-snapshot-differs` (the recovery snapshot gains a table, so its verification fails). It is refused for the
production unit or live root.

EXIT CODES. 0 done and verified (or nothing to do); 1 the activation failed and its rollback verified; 2 refused
before anything changed; 3 a rollback across a schema change awaits the owner; 4 a rollback that did not verify;
5 an internal error (read the record's last phase before anything else). The last line printed is a JSON summary.

The config (schema zb-next-activation-config/v1), an example with placeholder values:
    {"schema": "zb-next-activation-config/v1",
     "liveRoot": "~/work/zb-studio/zerobandwidth-studio",
     "deployRoot": ".../qualification/dev-deploy-<sha7>-main-<yyyymmdd>",
     "recordDir": ".../dev-deploy-<sha7>-main-<yyyymmdd>/controlled-deployment",      (default; inside deployRoot)
     "candidateSource": ".../dev-deploy-<sha7>-main-<yyyymmdd>/candidate/build-source",
     "source": "<sha7>", "activeSlot": "slot-b", "activeBuild": "<served build id>",
     "targetSlot": "slot-a", "targetBuild": "<new build id>", "port": 3000,
     "service": {"adapter": "systemd-unit", "unit": "zb-studio-next.service"},
     "protectedUnits": ["zb-forensics.service", "zb-comfy.service"],
     "exclude": ["forensics-server/", "ComfyUI/"],
     "nodeModules": {"requireDirectory": true, "nextVersion": "16.4.3"},
     "deployRevision": "{source}+native-next{nextVersion}+native-0064866a",
     "deployNote": "dev-main-1to1 Next-only, main exact (native and ComfyUI unchanged)",
     "database": "data/cockpit.db", "schemaFiles": ["lib/server/sqlite.ts"],
     "dataProbes": [{"kind": "status", "path": "/projects/<id>?stage=still", "expect": 200},
                    {"kind": "forensics-registry", "path": "/api/forensics/analyzers", "expectFile": ".../expected.json"}],
     "verifySeconds": 180}
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import http.client
import json
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

CONFIG_SCHEMA = "zb-next-activation-config/v1"
RECORD_SCHEMA = "zb-next-activation/v1"
SNAPSHOT_SCHEMA = "zb-next-activation-db-snapshot/v1"
DECISION_SCHEMA = "zb-next-activation-owner-decision/v1"
COMPATIBILITY_SCHEMA = "zb-rollback-compatibility/v1"
RECOVERY_SCHEMA = "zb-next-activation-recovery-snapshot/v1"
DEFAULT_COMPATIBILITY = Path(__file__).resolve().with_name("rollback-compatibility.json")
SCHEMA_REVISION = re.compile(r"\bSQLITE_RUNTIME_SCHEMA_REVISION\s*=\s*(\d{6,12})\s*;")
SLOTS = ("slot-a", "slot-b")
POINTERS = (".zb-next-slot", ".zb-deploy-revision")
TOP_LEVEL_NEVER_COPIED = {".next", "node_modules", "data", ".git"}
# zb-forensics runs forensics-server/server.py from the live tree, and ComfyUI/ holds ComfyUI's service scripts: each
# has its own activation. A Next activation never copies them, even under a config that leaves them out of `exclude`
# (the per-deploy activate-main.py this replaces excluded both unconditionally).
TREES_NEVER_COPIED = ("forensics-server/", "ComfyUI/")
FILES_NEVER_COPIED = {".zb-next-slot", ".zb-deploy-revision", ".env.local"}
ACTIVATION_PHASES = ("planned", "stopped", "db-snapshot", "files-copied", "slot-moved", "slot-installed",
                     "pointer-written", "started", "verified")
LIVE_PORTS = {3000, 3001, 3080, 3081, 8000, 8001, 8090, 8091, 8092, 8095, 8188}
PRODUCTION_UNIT = "zb-studio-next.service"
PRODUCTION_ROOT = Path.home() / "work" / "zb-studio" / "zerobandwidth-studio"
OWNER_DECISIONS = ("keep-database", "restore-snapshot")
EXIT_OK, EXIT_ROLLED_BACK, EXIT_REFUSED, EXIT_OWNER_DECISION, EXIT_UNVERIFIED, EXIT_ERROR = 0, 1, 2, 3, 4, 5
UNIT_NAME = re.compile(r"^[A-Za-z0-9@._-]+$")
DRILL_UNIT = re.compile(r"^zb-drill-[a-z0-9-]+(\.service)?$")
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # loopback only: never through a proxy


class Refused(Exception):
    """Refused before anything in the live tree changed."""


class RollbackRefused(Exception):
    """The schema gate: a rollback across a schema change waits for the owner."""

    def __init__(self, report: dict):
        super().__init__("a rollback across a SQLite schema change needs the owner's decision")
        self.report = report


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def log(*parts) -> None:
    print(now(), *parts, flush=True)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fsync_dir(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def atomic_write(path: Path, data: bytes, mode: int | None = None) -> None:
    temporary = path.with_name(f".{path.name}.tmp-{os.getpid()}")
    with open(temporary, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    if mode is not None:
        os.chmod(temporary, mode)
    os.replace(temporary, path)
    fsync_dir(path.parent)


def read_text(path: Path) -> str | None:
    try:
        return path.read_text()
    except OSError:
        return None


def inside(child: Path, parent: Path) -> bool:
    return child == parent or child.is_relative_to(parent)


# ---------------------------------------------------------------------------------------------------------- config

def load_config(path: Path) -> dict:
    try:
        raw = json.loads(path.read_text())
    except (OSError, ValueError) as error:
        raise Refused(f"cannot read the config {path}: {error}") from error
    return normalize_config(raw)


def normalize_config(raw: dict) -> dict:
    """Validate a config and resolve its paths; the record freezes the result."""
    if not isinstance(raw, dict) or raw.get("schema") != CONFIG_SCHEMA:
        raise Refused(f"the config is not {CONFIG_SCHEMA}")
    cfg = dict(raw)

    def directory(key: str) -> Path:
        value = cfg.get(key)
        if not isinstance(value, str) or not os.path.isabs(value):
            raise Refused(f"{key} must be an absolute path")
        return Path(os.path.realpath(value))

    live, deploy, candidate = directory("liveRoot"), directory("deployRoot"), directory("candidateSource")
    record = Path(os.path.realpath(cfg.get("recordDir") or str(deploy / "controlled-deployment")))
    if not record.is_relative_to(deploy) or record == deploy:
        raise Refused("recordDir must lie inside deployRoot: the activator writes only there and in the live root")
    for key, value in (("liveRoot", live), ("deployRoot", deploy), ("candidateSource", candidate)):
        if not value.is_dir():
            raise Refused(f"{key} {value} is not a directory")
    if inside(live, deploy) or inside(deploy, live):
        raise Refused("the live root and the deploy root must be separate trees")
    for key in ("activeSlot", "targetSlot"):
        if cfg.get(key) not in SLOTS:
            raise Refused(f"{key} must be slot-a or slot-b")
    if cfg["activeSlot"] == cfg["targetSlot"]:
        raise Refused("the target slot must be the idle slot, not the serving one")
    for key in ("source", "activeBuild"):
        if not isinstance(cfg.get(key), str) or not re.match(r"^[A-Za-z0-9._-]{1,64}$", cfg[key]):
            raise Refused(f"{key} must be a short identifier")
    if cfg.get("targetBuild") is not None and not re.match(r"^[A-Za-z0-9._-]{1,64}$", str(cfg["targetBuild"])):
        raise Refused("targetBuild must be a BUILD_ID")
    port = cfg.get("port")
    if not isinstance(port, int) or not 0 < port < 65536:
        raise Refused("port must be a TCP port")
    service = cfg.get("service")
    if not isinstance(service, dict) or service.get("adapter") not in ("systemd-unit", "transient"):
        raise Refused("service.adapter must be systemd-unit or transient")
    unit = service.get("unit")
    if not isinstance(unit, str) or not UNIT_NAME.match(unit):
        raise Refused("service.unit must be a unit name")
    protected = cfg.get("protectedUnits", [])
    if not isinstance(protected, list) or not all(isinstance(u, str) and UNIT_NAME.match(u) for u in protected):
        raise Refused("protectedUnits must be unit names")
    if service["adapter"] == "transient":
        command = service.get("command")
        if not isinstance(command, list) or not command or not all(isinstance(part, str) for part in command):
            raise Refused("a transient service needs its command as a list")
        if not cfg.get("drill"):
            raise Refused("the transient adapter runs only a drill (\"drill\": true)")
    if cfg.get("drill"):
        if service["adapter"] != "transient":
            raise Refused("a drill runs its Next as a transient unit")
        if not DRILL_UNIT.match(unit) or not all(DRILL_UNIT.match(u) for u in protected):
            raise Refused("a drill's units must be named zb-drill-*")
        if port in LIVE_PORTS:
            raise Refused(f"a drill never uses a live service port ({port})")
        if live == Path(os.path.realpath(PRODUCTION_ROOT)) or not any(
                (folder / ".zb-disposable.json").is_file() for folder in (live, *live.parents)):
            raise Refused("a drill's live root must lie inside a directory marked disposable (.zb-disposable.json)")
    if cfg.get("faultInjection") and (normalize_unit(unit) == PRODUCTION_UNIT
                                      or live == Path(os.path.realpath(PRODUCTION_ROOT))):
        raise Refused("fault injection is refused for the production unit and live root")
    exclude = cfg.get("exclude", [])
    if not isinstance(exclude, list) or not all(isinstance(e, str) and e and not e.startswith("/") for e in exclude):
        raise Refused("exclude must be relative path prefixes")
    database = Path(os.path.realpath(live / cfg.get("database", "data/cockpit.db")))
    if not database.is_relative_to(live):
        raise Refused("the database must lie inside the live root")
    schema_files = cfg.get("schemaFiles", ["lib/server/sqlite.ts"])
    if not isinstance(schema_files, list) or not all(isinstance(f, str) and not f.startswith("/") for f in schema_files):
        raise Refused("schemaFiles must be relative paths")
    probes = cfg.get("dataProbes", [])
    if not isinstance(probes, list):
        raise Refused("dataProbes must be a list")
    for probe in probes:
        if not isinstance(probe, dict) or probe.get("kind") not in ("status", "forensics-registry") \
                or not isinstance(probe.get("path"), str) or not probe["path"].startswith("/"):
            raise Refused(f"invalid data probe {probe!r}")
        if probe["kind"] == "forensics-registry" and not Path(str(probe.get("expectFile", ""))).is_file():
            raise Refused(f"the forensic registry probe's expectFile is missing: {probe.get('expectFile')}")
    modules = cfg.get("nodeModules", {"requireDirectory": True})
    if not isinstance(modules, dict):
        raise Refused("nodeModules must be an object")
    revision = cfg.get("deployRevision", "{source}+native-next{nextVersion}")
    note = cfg.get("deployNote", "Next-only activation")
    try:
        rendered = revision.format(source="x", nextVersion="x")
    except (KeyError, IndexError, ValueError, AttributeError) as error:
        raise Refused("deployRevision may name only {source} and {nextVersion}") from error
    if "\n" in rendered or not isinstance(note, str) or "\n" in note:
        raise Refused("deployRevision and deployNote are single lines")
    for item in service.get("properties", []):
        if not isinstance(item, str) or "\n" in item or "=" not in item:
            raise Refused(f"invalid unit property {item!r}")
    compatibility = cfg.get("rollbackCompatibility")
    if compatibility is not None and (not isinstance(compatibility, str) or not os.path.isabs(compatibility)):
        raise Refused("rollbackCompatibility must be an absolute path")
    cfg.update({
        "liveRoot": str(live), "deployRoot": str(deploy), "candidateSource": str(candidate), "recordDir": str(record),
        "database": str(database), "schemaFiles": schema_files, "exclude": exclude, "protectedUnits": protected,
        "dataProbes": probes, "nodeModules": modules,
        "deployRevision": revision, "deployNote": note,
        "verifySeconds": int(cfg.get("verifySeconds", 180)), "stopQuietSeconds": int(cfg.get("stopQuietSeconds", 30)),
        "faultInjection": bool(cfg.get("faultInjection", False)), "drill": bool(cfg.get("drill", False)),
    })
    return cfg


def normalize_unit(unit: str) -> str:
    return unit if "." in unit else f"{unit}.service"


# -------------------------------------------------------------------------------------------------------- service

class Service:
    """The Next unit and the protected units, through the user manager."""

    def __init__(self, cfg: dict):
        self.cfg = cfg
        service = cfg["service"]
        self.adapter = service["adapter"]
        self.unit = normalize_unit(service["unit"])
        self.systemctl = service.get("systemctl", "systemctl")
        self.systemd_run = service.get("systemdRun", "systemd-run")

    def run(self, *argv: str, check: bool = True) -> subprocess.CompletedProcess:
        result = subprocess.run(list(argv), capture_output=True, text=True, timeout=120)
        if check and result.returncode != 0:
            raise RuntimeError(f"{' '.join(argv)} exited {result.returncode}: {(result.stderr or result.stdout).strip()}")
        return result

    def show(self, unit: str | None = None) -> dict:
        out = self.run(self.systemctl, "--user", "show", normalize_unit(unit or self.unit),
                       "--property=ActiveState,MainPID,LoadState").stdout
        return dict(line.split("=", 1) for line in out.strip().splitlines() if "=" in line)

    def stop(self) -> None:
        result = self.run(self.systemctl, "--user", "stop", self.unit, check=False)
        if result.returncode != 0 and self.show().get("ActiveState") not in ("inactive", "failed"):
            raise RuntimeError(f"systemctl --user stop {self.unit} exited {result.returncode}: "
                               f"{(result.stderr or result.stdout).strip()}")
        # A unit already down is stopped. A transient unit that stopped earlier has been collected, and stopping it
        # again exits 5 ("not loaded"): found by the 2026-11-23 drill, where a resume after a kill hit exactly that.

    def start(self) -> None:
        if self.adapter == "systemd-unit":
            self.run(self.systemctl, "--user", "start", self.unit)
            return
        service = self.cfg["service"]
        self.run(self.systemctl, "--user", "reset-failed", self.unit, check=False)
        argv = [self.systemd_run, "--user", f"--unit={self.unit}", "--collect", "--quiet"]
        argv += [f"--property={item}" for item in service.get("properties", [])]
        if service.get("workingDirectory"):
            argv.append(f"--working-directory={service['workingDirectory']}")
        self.run(*argv, "--", *service["command"])

    def main_pid(self) -> int:
        try:
            return int(self.show().get("MainPID", "0") or 0)
        except (RuntimeError, ValueError):
            return 0

    def protected_inactive(self) -> list[str]:
        return [unit for unit in self.cfg["protectedUnits"] if self.show(unit).get("ActiveState") != "active"]


# ----------------------------------------------------------------------------------------------------------- http

def http_get(port: int, path: str, timeout: float = 30) -> tuple[int, bytes]:
    """(status, body) for any HTTP answer; raises OSError when nothing answers."""
    try:
        with HTTP.open(f"http://127.0.0.1:{port}{path}", timeout=timeout) as response:
            return response.status, response.read(16 * 1024 * 1024)
    except urllib.error.HTTPError as error:
        return error.code, error.read(1024 * 1024)
    except (urllib.error.URLError, http.client.HTTPException) as error:
        raise OSError(str(error)) from error


def http_status(port: int, path: str, timeout: float = 30) -> int | None:
    try:
        return http_get(port, path, timeout)[0]
    except OSError:
        return None


def port_quiet(port: int, seconds: int) -> bool:
    """True once nothing answers HTTP on the port (any answer means something still holds it)."""
    deadline = time.monotonic() + seconds
    while True:
        if http_status(port, "/api/health", timeout=3) is None:
            return True
        if time.monotonic() > deadline:
            return False
        time.sleep(1)


def queue_items(port: int) -> list | None:
    try:
        status, body = http_get(port, "/api/queue")
        return json.loads(body).get("items", []) if status == 200 else None
    except (OSError, ValueError, AttributeError):
        return None


def wait_queue_idle(port: int, wait_seconds: int) -> None:
    deadline = time.monotonic() + max(0, wait_seconds)
    while True:
        items = queue_items(port)
        if items == []:
            return
        if time.monotonic() >= deadline:
            what = "did not answer" if items is None else f"holds {len(items)} item(s): {json.dumps(items[:3])[:600]}"
            raise Refused(f"the queue is not idle: /api/queue {what}")
        time.sleep(min(20, max(1, deadline - time.monotonic())))


# ------------------------------------------------------------------------------------------------------- identity

def slot_build(live: Path, slot: str) -> str | None:
    text = read_text(live / ".next" / slot / "BUILD_ID")
    return text.strip() if text is not None else None


def pointer_revision(data: bytes | None) -> str | None:
    """Line 2 of a pointer, read exactly as lib/system/build-identity.ts reads it."""
    if data is None:
        return None
    lines = data.decode("utf-8", "replace").strip().split("\n")
    return lines[1] if len(lines) > 1 else None


def identity_method(tree: Path) -> str:
    """A build whose source has lib/system/build-identity.ts reports its identity in GET /api/health."""
    return "health" if (tree / "lib" / "system" / "build-identity.ts").is_file() else "static-manifest"


def check_identity(cfg: dict, expected: dict, method: str, other_build: str | None) -> tuple[bool | None, dict]:
    """True when the answering server serves `expected`, False when it definitely serves something else, None when
    nothing (or nothing readable) answers yet."""
    port, live = cfg["port"], Path(cfg["liveRoot"])
    try:
        status, body = http_get(port, "/api/health", timeout=20)
    except OSError as error:
        return None, {"health": f"no answer: {error}"}
    if status != 200:
        return None, {"health": f"HTTP {status}"}
    try:
        build = json.loads(body).get("build")
    except (ValueError, AttributeError):
        return None, {"health": "unreadable JSON"}
    if isinstance(build, dict):
        got = {key: build.get(key) for key in ("buildId", "slot", "servedRevision")}
        return got == expected, {"method": "health", "expected": expected, "got": got}
    if method == "health":
        return False, {"method": "health", "expected": expected,
                       "got": "no build block, from a build whose source reports one"}
    own = http_status(port, f"/_next/static/{expected['buildId']}/_buildManifest.js")
    other = http_status(port, f"/_next/static/{other_build}/_buildManifest.js") if other_build else 404
    on_disk = slot_build(live, expected["slot"])
    detail = {"method": "static-manifest", "expected": expected, "ownManifest": own, "otherBuild": other_build,
              "otherManifest": other, "slotBuildOnDisk": on_disk}
    if own == 200 and other == 404 and on_disk == expected["buildId"]:
        return True, detail
    if own == 404 and other in (200, 404):
        return False, detail
    return None, detail


def data_probe(cfg: dict, probe: dict) -> tuple[bool, str]:
    try:
        status, body = http_get(cfg["port"], probe["path"], timeout=float(probe.get("timeoutSeconds", 60)))
    except OSError as error:
        return False, f"no answer: {error}"
    if probe["kind"] == "status":
        return status == int(probe.get("expect", 200)), f"HTTP {status}"
    if status != 200:
        return False, f"HTTP {status}"
    try:
        registry = json.loads(body)
        got = {"service": registry["service"]["available"],
               "availability": {a["id"]: a["available"] for a in registry["analyzers"]},
               "implementations": sorted({a["revision"]["implementationSha256"]
                                          for a in registry["analyzers"] if a.get("revision")})}
    except (ValueError, KeyError, TypeError) as error:
        return False, f"unreadable registry: {error!r}"
    expected = json.loads(Path(probe["expectFile"]).read_text())
    return got == expected, "registry matches" if got == expected else "registry differs"


def verify_serving(cfg: dict, svc: Service, expected: dict, method: str, other_build: str | None,
                   pid_before: int, probes: list) -> tuple[bool, dict]:
    """Served identity, /api/system 200, /api/queue 200 and the given probes, then the units. Fails fast on a
    definite identity mismatch."""
    deadline = time.monotonic() + cfg["verifySeconds"]
    checks: dict = {}
    while True:
        ok, checks["identity"] = check_identity(cfg, expected, method, other_build)
        if ok is False:
            checks["reason"] = "the server answering is not the expected build"
            return False, checks
        if ok:
            checks["system"] = http_status(cfg["port"], "/api/system")
            checks["queue"] = http_status(cfg["port"], "/api/queue")
            results = [(probe["path"], *data_probe(cfg, probe)) for probe in probes]
            checks["dataProbes"] = [{"path": path, "ok": passed, "detail": detail} for path, passed, detail in results]
            if checks["system"] == 200 and checks["queue"] == 200 and all(passed for _, passed, _ in results):
                break
        if time.monotonic() > deadline:
            checks["reason"] = f"not verified within {cfg['verifySeconds']} s"
            return False, checks
        time.sleep(2)
    unit = svc.show()
    checks["unit"] = {"ActiveState": unit.get("ActiveState"), "MainPID": unit.get("MainPID"), "pidBefore": pid_before}
    if unit.get("ActiveState") != "active" or int(unit.get("MainPID", "0") or 0) in (0, pid_before):
        checks["reason"] = "the Next unit is not active with a new process"
        return False, checks
    inactive = svc.protected_inactive()
    checks["protectedInactive"] = inactive
    if inactive:
        checks["reason"] = f"protected units not active: {', '.join(inactive)}"
        return False, checks
    return True, checks


# --------------------------------------------------------------------------------------------------------- record

class Record:
    def __init__(self, directory: Path):
        self.dir = directory
        self.rollback = directory / "rollback"
        self.activation_path = directory / "activation.json"
        self.phases_path = directory / "phases.jsonl"

    def create(self) -> None:
        if self.dir.exists():
            raise Refused(f"the record directory already exists: {self.dir} (resume or roll it back, or name another)")
        self.dir.parent.mkdir(parents=True, exist_ok=True)
        self.dir.mkdir(mode=0o700)
        for sub in ("", "files", "pointers"):
            (self.rollback / sub).mkdir(mode=0o700)

    def write_activation(self, record: dict) -> None:
        atomic_write(self.activation_path, (json.dumps(record, indent=1) + "\n").encode())

    def activation(self) -> dict:
        try:
            record = json.loads(self.activation_path.read_text())
        except (OSError, ValueError) as error:
            raise Refused(f"no readable activation record in {self.dir}: {error}") from error
        if record.get("schema") != RECORD_SCHEMA:
            raise Refused(f"{self.activation_path} is not {RECORD_SCHEMA}")
        return record

    def phases(self) -> list[dict]:
        try:
            lines = self.phases_path.read_text().split("\n")
        except OSError:
            return []
        out = []
        for line in lines:
            if line.strip():
                try:
                    out.append(json.loads(line))
                except ValueError:
                    # A line torn by a crash (power, a full disk): the action it named never ran, because each line is
                    # written before its action. Lines a later resume or rollback wrote after it still count.
                    continue
        return out

    def phase(self, name: str, **details) -> None:
        line = json.dumps({"phase": name, "at": now(), "pid": os.getpid(), **details}).encode()
        with open(self.phases_path, "a+b") as stream:
            # A torn line has no newline. End it first, or this line would be glued onto it and lost with it.
            size, torn = stream.seek(0, os.SEEK_END), False
            if size:
                stream.seek(size - 1)
                torn = stream.read(1) != b"\n"
            stream.write((b"\n" if torn else b"") + line + b"\n")  # appended at the end whatever the position
            stream.flush()
            os.fsync(stream.fileno())
        log("phase", name, json.dumps(details)[:400] if details else "")


def last_phase(phases: list[dict]) -> str | None:
    return phases[-1]["phase"] if phases else None


def reached(phases: list[dict], name: str) -> bool:
    return any(p.get("phase") == name for p in phases)


FAULT = os.environ.get("ZB_ACTIVATOR_FAULT", "")


def fault_point(cfg: dict, after: str, live: Path | None = None) -> None:
    if not cfg.get("faultInjection") or not FAULT:
        return
    if FAULT == f"kill-after:{after}":
        log("FAULT INJECTED: SIGKILL after", after)
        os.kill(os.getpid(), signal.SIGKILL)
    if FAULT == "build-id-mismatch" and after == "slot-installed" and live is not None:
        build_file = live / ".next" / cfg["targetSlot"] / "BUILD_ID"
        log("FAULT INJECTED: the installed slot's BUILD_ID is rewritten")
        build_file.write_text(build_file.read_text().strip() + "-fault-injected")


# ----------------------------------------------------------------------------------------------------------- plan

def compute_plan(cfg: dict) -> tuple[list[dict], list[str], int]:
    """Every candidate file the live tree lacks or holds with other bytes, outside the protected trees, and the
    directories the copy will create (recorded before they are)."""
    live, candidate = Path(cfg["liveRoot"]), Path(cfg["candidateSource"])
    excludes = TREES_NEVER_COPIED + tuple(cfg["exclude"])
    rows, created, skipped_links = [], set(), 0
    for folder, dirs, names in os.walk(candidate):
        rel_dir = Path(folder).relative_to(candidate)
        if rel_dir == Path("."):
            dirs[:] = [d for d in dirs if d not in TOP_LEVEL_NEVER_COPIED]
        dirs.sort()
        for name in sorted(names):
            source = Path(folder) / name
            rel = name if rel_dir == Path(".") else str(rel_dir / name)
            if source.is_symlink():
                skipped_links += 1
                continue
            if rel in FILES_NEVER_COPIED or rel.startswith(excludes):
                continue
            target = live / rel
            if not inside(Path(os.path.realpath(target.parent)), live):
                raise Refused(f"live path leaves the live tree through a link: {rel}")
            if target.is_symlink():
                raise Refused(f"live path is a link, not a plain file: {rel}")
            if not target.exists():
                rows.append({"path": rel, "kind": "add", "sha": sha256_file(source)})
                parent = Path(rel).parent
                while parent != Path(".") and not (live / parent).exists():
                    created.add(str(parent))
                    parent = parent.parent
            elif not target.is_file():
                raise Refused(f"live path is not a plain file: {rel}")
            else:
                source_sha, live_sha = sha256_file(source), sha256_file(target)
                if source_sha != live_sha:
                    rows.append({"path": rel, "kind": "replace", "sha": source_sha, "liveSha": live_sha})
    return rows, sorted(created, key=lambda d: (d.count("/"), d)), skipped_links


def schema_change(cfg: dict) -> dict:
    live, candidate = Path(cfg["liveRoot"]), Path(cfg["candidateSource"])
    files = []
    for rel in cfg["schemaFiles"]:
        serving = sha256_file(live / rel) if (live / rel).is_file() else None
        incoming = sha256_file(candidate / rel) if (candidate / rel).is_file() else None
        files.append({"path": rel, "servingSha256": serving, "candidateSha256": incoming})
    return {"changed": any(f["servingSha256"] != f["candidateSha256"] for f in files), "files": files,
            "servingRevision": schema_revision(live, cfg["schemaFiles"]),
            "candidateRevision": schema_revision(candidate, cfg["schemaFiles"])}


def schema_revision(tree: Path, schema_files: list) -> int | None:
    """The first SQLITE_RUNTIME_SCHEMA_REVISION found in the schema files under `tree` (None when none says)."""
    for rel in schema_files:
        text = read_text(tree / rel)
        match = SCHEMA_REVISION.search(text) if text is not None else None
        if match:
            return int(match.group(1))
    return None


def next_version(modules: Path) -> str | None:
    try:
        return json.loads((modules / "next" / "package.json").read_text())["version"]
    except (OSError, ValueError, KeyError):
        return None


def downgrade_gate(cfg: dict, schema: dict, decision: str | None) -> dict | None:
    """Activating a build whose schema revision is OLDER than the serving one (the way back to deploy 243 once its
    slot has been reused) runs old code on the newer database. Owner policy 2026-12-01: allowed only when a recorded
    verification covers (candidate revision, serving revision), or the owner says keep-database; the database
    snapshot this activation takes before anything changes is the recovery snapshot. Never a restore."""
    older, newer = schema.get("candidateRevision"), schema.get("servingRevision")
    if not schema.get("changed") or older is None or newer is None or older >= newer:
        return None
    found = match_compatibility(cfg, {"targetSchemaRevision": older, "currentSchemaRevision": newer,
                                      "targetSource": cfg["source"]})
    if "record" in found:
        return {**found, "applies": True, "by": "policy"}
    if decision == "keep-database":
        return {**found, "applies": True, "by": "owner decision keep-database"}
    raise Refused(f"the candidate's schema revision {older} is older than the serving {newer}: it would run on a newer "
                  f"database. {found.get('why')}. Record a verification in {found['file']}, or pass "
                  "--owner-decision keep-database (the database is snapshotted first and never restored)")


def preflight(cfg: dict, svc: Service, wait_idle: int, decision: str | None = None) -> dict:
    """Read-only checks; Refused on any failure. Returns what the activation needs."""
    live, candidate = Path(cfg["liveRoot"]), Path(cfg["candidateSource"])
    active, target = cfg["activeSlot"], cfg["targetSlot"]
    pointer = read_text(live / ".zb-next-slot")
    if pointer is None or pointer.split("\n")[0].strip() != active:
        raise Refused("the live slot is not the recorded active slot")
    if slot_build(live, active) != cfg["activeBuild"]:
        raise Refused("the serving build differs from activeBuild")
    candidate_slot = candidate / ".next" / target
    candidate_build = slot_build(candidate, target)
    if not candidate_build:
        raise Refused(f"the candidate build is missing: {candidate_slot}/BUILD_ID")
    if cfg.get("targetBuild") and candidate_build != cfg["targetBuild"]:
        raise Refused(f"the candidate build is {candidate_build}, not targetBuild {cfg['targetBuild']}")
    if candidate_build == cfg["activeBuild"]:
        raise Refused("the candidate is the build already serving")
    server_files = candidate_slot / "required-server-files.json"
    if server_files.is_file():
        dist = json.loads(server_files.read_text()).get("config", {}).get("distDir")
        if dist not in (None, f".next/{target}"):
            raise Refused(f"the candidate was built for {dist}, not .next/{target}")
    modules = live / "node_modules"
    if cfg["nodeModules"].get("requireDirectory", True) and (not modules.is_dir() or modules.is_symlink()):
        raise Refused("live node_modules is not a directory")
    wanted = cfg["nodeModules"].get("nextVersion")
    if wanted and next_version(modules) != wanted:
        raise Refused(f"live Next is {next_version(modules)}, not {wanted}")
    if not (live / ".next").is_dir():
        raise Refused("the live tree has no .next directory")
    if os.stat(live / ".next").st_dev != os.stat(cfg["deployRoot"]).st_dev:
        raise Refused("the deploy root is on another filesystem than the live .next: slot moves must be renames")
    if svc.show().get("ActiveState") != "active":
        raise Refused(f"{svc.unit} is not active: the build to roll back to must be serving")
    inactive = svc.protected_inactive()
    if inactive:
        raise Refused(f"protected units not active: {', '.join(inactive)}")
    wait_queue_idle(cfg["port"], wait_idle)
    previous = {"slot": active, "buildId": cfg["activeBuild"],
                "servedRevision": pointer_revision((live / ".zb-next-slot").read_bytes())}
    methods = {"previous": identity_method(live), "target": identity_method(candidate)}
    ok, detail = check_identity(cfg, previous, methods["previous"], candidate_build)
    if not ok:
        raise Refused(f"the serving build cannot be verified by the rollback's method: {json.dumps(detail)[:600]}")
    if decision == "restore-snapshot":
        raise Refused("restore-snapshot is a rollback decision; an activation never restores a database")
    schema = schema_change(cfg)
    downgrade = downgrade_gate(cfg, schema, decision)
    if downgrade:
        schema["downgrade"] = downgrade
    rows, created, links = compute_plan(cfg)
    target_previous = slot_build(live, target)
    return {"rows": rows, "createdDirs": created, "skippedLinks": links, "candidateBuild": candidate_build,
            "previous": previous, "methods": methods, "schema": schema, "servingProof": detail,
            "targetPrevious": {"existed": (live / ".next" / target).exists(), "buildId": target_previous}}


# -------------------------------------------------------------------------------------------------------- database

def open_read(database: Path) -> sqlite3.Connection:
    """Read-only first; a WAL database whose -shm a stopped server left behind may need an ordinary open to read."""
    try:
        connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=30)
        connection.execute("SELECT count(*) FROM sqlite_master").fetchone()
        return connection
    except sqlite3.OperationalError:
        return sqlite3.connect(str(database), timeout=30)


def schema_rows(database: Path) -> list:
    connection = open_read(database)
    try:
        return [list(row) for row in connection.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")]
    finally:
        connection.close()


def fingerprint(rows: list) -> str:
    return sha256_bytes(json.dumps(rows).encode())


def table_counts(database: Path) -> dict:
    connection = open_read(database)
    try:
        tables = [r[0] for r in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table' "
                                                   "AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        return {t: connection.execute(f'SELECT count(*) FROM "{t.replace(chr(34), chr(34) * 2)}"').fetchone()[0]
                for t in tables}
    finally:
        connection.close()


def take_snapshot(cfg: dict, record: Record) -> dict:
    """A consistent copy through SQLite's backup API, taken while Next is stopped."""
    database = Path(cfg["database"])
    if not database.is_file():
        return {"schema": SNAPSHOT_SCHEMA, "database": str(database), "existed": False}
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = record.rollback / f"cockpit-db-{stamp}.sqlite"
    source = sqlite3.connect(str(database), timeout=60)
    try:
        copy = sqlite3.connect(str(target))
        try:
            source.backup(copy)
        finally:
            copy.close()
    finally:
        source.close()
    check = sqlite3.connect(f"file:{target}?mode=ro", uri=True)
    try:
        quick = check.execute("PRAGMA quick_check").fetchall()
    finally:
        check.close()
    if quick != [("ok",)]:
        raise RuntimeError(f"the database snapshot failed its quick_check: {quick[:3]}")
    rows = schema_rows(target)
    meta = {"schema": SNAPSHOT_SCHEMA, "database": str(database), "existed": True, "file": target.name,
            "sha256": sha256_file(target), "bytes": target.stat().st_size, "takenAt": now(), "quickCheck": "ok",
            "schemaFingerprint": fingerprint(rows), "recordDir": str(record.dir)}
    atomic_write(record.rollback / "cockpit-db-snapshot.json", (json.dumps(meta, indent=1) + "\n").encode())
    return meta


def schema_gate(cfg: dict, record: Record, phases: list[dict], decision: str | None) -> dict:
    """Decide a rollback over the database. Raises RollbackRefused when the owner must decide."""
    # The new build can run from the moment the pointer names its slot, not from the "started" line: an activation
    # killed between the two leaves a pointer that a reboot or a hand starts, and that build migrates the database.
    if not record.activation()["schemaChange"]["changed"] or not reached(phases, "pointer-written"):
        return {"crossed": False, "why": "no schema change, or the pointer never named the new build"}
    meta_path = record.rollback / "cockpit-db-snapshot.json"
    meta = json.loads(meta_path.read_text()) if meta_path.is_file() else {"existed": False, "missing": True}
    if meta.get("existed") and not (record.rollback / meta["file"]).is_file():
        # Pruned or removed: there is nothing to compare with or restore, and opening the path would create an empty
        # database there that restore-snapshot would then put in place of the live one.
        meta = {**meta, "existed": False, "missing": True, "fileGone": meta["file"]}
    database = Path(cfg["database"])
    now_rows = schema_rows(database) if database.is_file() else None
    snapshot_rows = schema_rows(record.rollback / meta["file"]) if meta.get("existed") else None
    if now_rows is not None and snapshot_rows is not None and fingerprint(now_rows) == fingerprint(snapshot_rows):
        return {"crossed": False, "why": "the database schema still equals the snapshot's"}
    if now_rows is None and snapshot_rows is None and not meta.get("missing"):
        return {"crossed": False, "why": "no database before or after"}
    report = owner_report(cfg, record, meta, now_rows, snapshot_rows)
    if decision is None:
        # The owner's standing policy: keep the current database when a recorded verification covers this pair and
        # the database gained objects only. Never restore-snapshot; without a match, refuse exactly as before.
        policy = standing_compatibility(cfg, record, report)
        report["compatibility"] = policy
        if policy.get("applies"):
            return {"crossed": True, "decision": "keep-database", "byPolicy": policy, "report": report}
    if decision not in OWNER_DECISIONS or (decision == "restore-snapshot" and not meta.get("existed")):
        if decision == "restore-snapshot":
            report["refusedDecision"] = "restore-snapshot: there is no snapshot of this database to restore"
        raise RollbackRefused(report)
    return {"crossed": True, "decision": decision, "report": report}


def rollback_revisions(cfg: dict, record: Record) -> dict:
    """The schema revisions of the build rolled back TO and of the build that wrote the database, and the target's
    source id (the first token of the replaced .zb-deploy-revision)."""
    change = record.activation()["schemaChange"]
    target = change.get("servingRevision")
    if target is None:  # a record frozen before revisions were recorded: the replaced schema file is kept
        target = schema_revision(record.rollback / "files", cfg["schemaFiles"])
    current = change.get("candidateRevision")
    if current is None:
        current = (schema_revision(Path(cfg["candidateSource"]), cfg["schemaFiles"])
                   or schema_revision(Path(cfg["liveRoot"]), cfg["schemaFiles"]))
    pointer = read_text(record.rollback / "pointers" / ".zb-deploy-revision") or ""
    source = re.split(r"[+\s]", pointer.strip(), maxsplit=1)[0] if pointer.strip() else None
    return {"targetSchemaRevision": target, "currentSchemaRevision": current, "targetSource": source}


def load_compatibility(path: Path) -> tuple[list[dict], list[str]]:
    """Valid compatibility records, and why any entry (or the file) was not accepted."""
    problems: list[str] = []
    try:
        data = json.loads(path.read_text())
    except FileNotFoundError:
        return [], [f"no compatibility file at {path}"]
    except (OSError, ValueError) as error:
        return [], [f"the compatibility file {path} is unreadable: {error}"]
    if not isinstance(data, dict) or data.get("schema") != COMPATIBILITY_SCHEMA or not isinstance(data.get("records"), list):
        return [], [f"{path} is not {COMPATIBILITY_SCHEMA}"]
    valid = []
    for index, entry in enumerate(data["records"]):
        name = entry.get("id") if isinstance(entry, dict) else None
        why = None
        if not isinstance(entry, dict) or not isinstance(name, str) or not name:
            why = "no id"
        elif not all(isinstance(entry.get(k), int) and not isinstance(entry.get(k), bool)
                     for k in ("targetSchemaRevision", "currentSchemaRevision")):
            why = "the two schema revisions must be integers"
        elif entry.get("verdict") != "compatible" or entry.get("basis") != "additive-only":
            why = "only a verdict 'compatible' on the basis 'additive-only' can keep a database by policy"
        elif not isinstance(entry.get("evidence"), list) or not entry["evidence"] \
                or not all(isinstance(e, str) and e.strip() for e in entry["evidence"]):
            why = "no evidence"
        elif not isinstance(entry.get("verifiedAt"), str) or not isinstance(entry.get("verifiedBy"), str):
            why = "verifiedAt and verifiedBy are required"
        elif "targetSources" in entry and (not isinstance(entry["targetSources"], list) or not entry["targetSources"]
                                           or not all(isinstance(s, str) and len(s) >= 7 for s in entry["targetSources"])):
            why = "targetSources, when given, is a list of source ids of 7 or more characters"
        if why:
            problems.append(f"record {index} ({name or '?'}): {why}")
        else:
            valid.append(entry)
    return valid, problems


def match_compatibility(cfg: dict, pair: dict) -> dict:
    """Look up a recorded verification for pair {targetSchemaRevision, currentSchemaRevision, targetSource}."""
    path = Path(cfg.get("rollbackCompatibility") or DEFAULT_COMPATIBILITY)
    out = {"file": str(path), **pair, "applies": False}
    records, problems = load_compatibility(path)
    if problems:
        out["problems"] = problems
    if pair["targetSchemaRevision"] is None or pair["currentSchemaRevision"] is None:
        out["why"] = "a schema revision could not be read, so no recorded verification can apply"
        return out
    source = pair["targetSource"] or ""
    matches = [r for r in records if r["targetSchemaRevision"] == pair["targetSchemaRevision"]
               and r["currentSchemaRevision"] == pair["currentSchemaRevision"]
               and ("targetSources" not in r or any(source.startswith(s) or (len(source) >= 7 and s.startswith(source))
                                                     for s in r["targetSources"]))]
    if not matches:
        out["why"] = (f"no verified record for target revision {pair['targetSchemaRevision']} (source {source or '?'}) "
                      f"under current revision {pair['currentSchemaRevision']}")
        return out
    out["record"] = matches[0]["id"]
    return out


def standing_compatibility(cfg: dict, record: Record, report: dict) -> dict:
    out = match_compatibility(cfg, rollback_revisions(cfg, record))
    if "record" not in out:
        return out
    if report["schemaObjectsRemoved"] or report["schemaObjectsChanged"]:
        out["why"] = ("a record matches, but the database lost or changed schema objects since the snapshot; "
                      "a recorded additive-only verification does not cover that")
        return out
    out.update(applies=True, why="a recorded additive-only verification matches and the database only gained objects")
    return out


def take_recovery_snapshot(cfg: dict, record: Record) -> dict:
    """Before the code rolls back over a newer database it keeps: a verified copy of that CURRENT database (Next is
    stopped). Raises when the copy cannot be verified; the caller then refuses the rollback."""
    database = Path(cfg["database"])
    if not database.is_file():
        raise RuntimeError(f"there is no database at {database} to keep")
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    target = record.rollback / f"recovery-db-{stamp}.sqlite"
    source = sqlite3.connect(str(database), timeout=60)
    try:
        copy = sqlite3.connect(str(target))
        try:
            source.backup(copy)
        finally:
            copy.close()
    finally:
        source.close()
    if cfg.get("faultInjection") and FAULT == "recovery-snapshot-differs":
        log("FAULT INJECTED: the recovery snapshot gains an object the live database does not have")
        tamper = sqlite3.connect(str(target))
        tamper.execute("CREATE TABLE zb_fault_injected (x)")
        tamper.commit()
        tamper.close()
    check = sqlite3.connect(f"file:{target}?mode=ro", uri=True)
    try:
        quick = check.execute("PRAGMA quick_check").fetchall()
    finally:
        check.close()
    if quick != [("ok",)]:
        raise RuntimeError(f"the recovery snapshot failed its quick_check: {quick[:3]}")
    copy_rows, live_rows = schema_rows(target), schema_rows(database)
    if fingerprint(copy_rows) != fingerprint(live_rows) or table_counts(target) != table_counts(database):
        raise RuntimeError("the recovery snapshot's schema or row counts differ from the live database's")
    meta = {"schema": RECOVERY_SCHEMA, "database": str(database), "file": target.name, "sha256": sha256_file(target),
            "bytes": target.stat().st_size, "takenAt": now(), "quickCheck": "ok",
            "schemaFingerprint": fingerprint(copy_rows), "rowsEqualLive": True, "recordDir": str(record.dir)}
    atomic_write(record.rollback / f"recovery-db-{stamp}.json", (json.dumps(meta, indent=1) + "\n").encode())
    if sha256_file(target) != meta["sha256"]:
        raise RuntimeError("the recovery snapshot changed after it was recorded")
    return meta


def owner_report(cfg: dict, record: Record, meta: dict, now_rows: list | None, snapshot_rows: list | None) -> dict:
    database = Path(cfg["database"])
    def keyed(rows):
        return {(r[0], r[1]): r[3] for r in rows or []}
    current, before = keyed(now_rows), keyed(snapshot_rows)
    counts_now = table_counts(database) if now_rows is not None else {}
    counts_then = table_counts(record.rollback / meta["file"]) if snapshot_rows is not None else {}
    rows = [{"table": t, "snapshot": counts_then.get(t), "now": n, "gained": n - counts_then.get(t, 0)}
            for t, n in sorted(counts_now.items()) if n != counts_then.get(t)]
    files = record.activation()["schemaChange"]["files"]
    return {
        "schema": DECISION_SCHEMA, "at": now(), "recordDir": str(record.dir),
        "question": "The new build changed the SQLite schema and the database now carries that change. "
                    "Roll the code back over it, and keep or restore the database?",
        "schemaFiles": files, "snapshot": meta,
        "schemaObjectsAdded": sorted(f"{t} {n}" for (t, n) in current if (t, n) not in before),
        "schemaObjectsRemoved": sorted(f"{t} {n}" for (t, n) in before if (t, n) not in current),
        "schemaObjectsChanged": sorted(f"{t} {n}" for (t, n) in current if (t, n) in before
                                       and current[(t, n)] != before[(t, n)]),
        "rowsSinceSnapshot": rows,
        "countsLimit": "Row counts show rows added or removed since the snapshot; an update in place is not counted.",
        "options": {
            "keep-database": "Roll the code back and keep every write. The previous build then runs on the newer "
                             "schema: it ignores tables and columns it does not know, and fails on any write a "
                             "new trigger, CHECK or NOT NULL column refuses.",
            "restore-snapshot": "Roll the code back and put the snapshot taken at the switch "
                                f"({meta.get('takenAt')}) in place. Every write since then leaves the live database: "
                                "the rows listed above. The current database files are moved into the record's "
                                "rollback/ directory, never deleted."
                                if meta.get("existed") else
                                "Not available: there is no snapshot of this database to restore"
                                + (f" ({meta['fileGone']} is gone)." if meta.get("fileGone") else "."),
        },
        "command": f"python3 -I -B {Path(__file__).resolve()} rollback --record {record.dir} "
                   "--owner-decision keep-database|restore-snapshot",
    }


def restore_snapshot(cfg: dict, record: Record, meta: dict) -> dict:
    database = Path(cfg["database"])
    snapshot = record.rollback / meta["file"]
    # Checked before the live database is touched: a snapshot that is gone or altered is never put in its place.
    if not snapshot.is_file() or sha256_file(snapshot) != meta["sha256"]:
        raise RuntimeError(f"the snapshot {meta['file']} is missing or differs from its record; "
                           "the live database was not touched")
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    aside = record.rollback / f"db-before-restore-{stamp}"
    aside.mkdir(mode=0o700)
    moved = []
    for suffix in ("", "-wal", "-shm", "-journal"):
        path = Path(f"{database}{suffix}")
        if path.exists():
            shutil.move(str(path), str(aside / path.name))
            moved.append(path.name)
    shutil.copy2(snapshot, database)
    if sha256_file(database) != meta["sha256"]:
        raise RuntimeError("the restored database does not match the snapshot")
    return {"restored": meta["file"], "currentMovedTo": str(aside), "moved": moved}


# ------------------------------------------------------------------------------------------------------- activate

def render_pointers(cfg: dict, build_id: str) -> dict[str, bytes]:
    stamp = now()
    version = next_version(Path(cfg["liveRoot"]) / "node_modules") or "unknown"
    revision = cfg["deployRevision"].format(source=cfg["source"], nextVersion=version)
    return {".zb-next-slot": f"{cfg['targetSlot']}\n{cfg['source']} BUILD_ID={build_id} {stamp}\n".encode(),
            ".zb-deploy-revision": f"{revision}\n{stamp} {cfg['deployNote']}\n".encode()}


def execute(cfg: dict, wait_idle: int, decision: str | None = None) -> int:
    svc = Service(cfg)
    facts = preflight(cfg, svc, wait_idle, decision)
    live, candidate = Path(cfg["liveRoot"]), Path(cfg["candidateSource"])
    record = Record(Path(cfg["recordDir"]))
    record.create()
    try:
        pointers = {}
        for name in POINTERS:
            path = live / name
            if path.is_file():
                shutil.copy2(path, record.rollback / "pointers" / name)
                pointers[name] = {"existed": True, "sha256": sha256_file(path)}
            else:
                pointers[name] = {"existed": False, "sha256": None}
        for row in facts["rows"]:
            if row["kind"] == "replace":
                backup = record.rollback / "files" / row["path"]
                backup.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(live / row["path"], backup)
                if sha256_file(backup) != row["liveSha"]:
                    raise Refused(f"{row['path']} changed while it was being planned")
        activation = {
            "schema": RECORD_SCHEMA, "createdAt": now(), "config": cfg,
            "configSha256": sha256_bytes(json.dumps(cfg, sort_keys=True).encode()),
            "plan": facts["rows"], "createdDirs": facts["createdDirs"], "skippedLinks": facts["skippedLinks"],
            "targetBuild": facts["candidateBuild"], "previous": facts["previous"], "identityMethods": facts["methods"],
            "targetPrevious": facts["targetPrevious"], "pointers": pointers, "schemaChange": facts["schema"],
            "servingProof": facts["servingProof"],
            "faultInjection": {"enabled": cfg["faultInjection"], "fault": FAULT or None} if cfg["faultInjection"] else None,
        }
        record.write_activation(activation)
        wait_queue_idle(cfg["port"], 0)  # once more, just before anything stops
    except BaseException:
        # Nothing in the live tree has changed yet: take back this record's own backups, so the same config runs again.
        shutil.rmtree(record.dir, ignore_errors=True)
        raise
    adds = sum(r["kind"] == "add" for r in facts["rows"])
    record.phase("planned", added=adds, replaced=len(facts["rows"]) - adds, createdDirs=len(facts["createdDirs"]),
                 targetSlot=cfg["targetSlot"], targetBuild=facts["candidateBuild"], schemaChanged=facts["schema"]["changed"])
    try:
        pid_before = svc.main_pid()
        record.phase("stopped", unit=svc.unit, mainPid=pid_before)
        svc.stop()
        if not port_quiet(cfg["port"], cfg["stopQuietSeconds"]):
            raise RuntimeError(f"something still answers on port {cfg['port']} after {svc.unit} stopped")
        fault_point(cfg, "stopped")
        if facts["schema"]["changed"]:
            record.phase("db-snapshot", database=cfg["database"])
            take_snapshot(cfg, record)
            fault_point(cfg, "db-snapshot")
        record.phase("files-copied", files=len(facts["rows"]))
        for directory in facts["createdDirs"]:
            (live / directory).mkdir(exist_ok=True)
        for row in facts["rows"]:
            destination = live / row["path"]
            shutil.copy2(candidate / row["path"], destination)
            if sha256_file(destination) != row["sha"]:
                raise RuntimeError(f"copied bytes differ: {row['path']}")
        fault_point(cfg, "files-copied")
        target = live / ".next" / cfg["targetSlot"]
        previous = record.rollback / f"previous-{cfg['targetSlot']}"
        record.phase("slot-moved", previousExisted=target.exists(), previousBuild=facts["targetPrevious"]["buildId"])
        if target.exists():
            os.rename(target, previous)
        fault_point(cfg, "slot-moved")
        record.phase("slot-installed", build=facts["candidateBuild"])
        staging = live / ".next" / f".{cfg['targetSlot']}.installing"
        if staging.exists():
            shutil.rmtree(staging)
        shutil.copytree(candidate / ".next" / cfg["targetSlot"], staging, symlinks=True)
        os.rename(staging, target)
        if slot_build(live, cfg["targetSlot"]) != facts["candidateBuild"]:
            raise RuntimeError("the installed slot does not hold the candidate build")
        fault_point(cfg, "slot-installed", live)
        written = render_pointers(cfg, facts["candidateBuild"])
        record.phase("pointer-written", **{f"{name}Sha256": sha256_bytes(data) for name, data in written.items()})
        for name, data in written.items():
            atomic_write(live / name, data)
        fault_point(cfg, "pointer-written")
        record.phase("started", unit=svc.unit)
        svc.start()
        fault_point(cfg, "started")
        expected = {"slot": cfg["targetSlot"], "buildId": facts["candidateBuild"],
                    "servedRevision": pointer_revision(written[".zb-next-slot"])}
        ok, checks = verify_serving(cfg, svc, expected, facts["methods"]["target"], cfg["activeBuild"], pid_before,
                                    cfg["dataProbes"])
        if not ok:
            raise RuntimeError(f"activation not verified: {checks.get('reason')}: {json.dumps(checks)[:900]}")
        record.phase("verified", checks=checks)
        print(json.dumps({"phase": "verified", "serving": {"slot": cfg["targetSlot"], "buildId": facts["candidateBuild"]},
                          "next": next_version(live / "node_modules"), "record": str(record.dir)}), flush=True)
        return EXIT_OK
    except (Exception, KeyboardInterrupt) as error:
        phases = record.phases()
        record.phase("failed", reason=repr(error)[:2000], during=last_phase(phases))
        code = rollback(record, "automatic", None, 0)
        return EXIT_ROLLED_BACK if code == EXIT_OK else code


# -------------------------------------------------------------------------------------------------------- rollback

def assert_current(cfg: dict, activation: dict, phases: list[dict]) -> None:
    """Refuse a rollback of an activation that a later deploy (or a hand) has already moved past."""
    pointer = Path(cfg["liveRoot"]) / ".zb-next-slot"
    live_sha = sha256_file(pointer) if pointer.is_file() else None
    before = activation["pointers"][".zb-next-slot"]
    allowed = {before["sha256"] if before["existed"] else None}
    allowed |= {p.get(".zb-next-slotSha256") for p in phases if p.get("phase") == "pointer-written"}
    if live_sha not in allowed:
        raise Refused("the live .zb-next-slot is neither the one this activation found nor the one it wrote: "
                      "a later deploy owns the tree, and rolling this record back would undo it")


def restore_tree(cfg: dict, record: Record, activation: dict) -> dict:
    """Idempotent: running it twice leaves the same tree."""
    live = Path(cfg["liveRoot"])
    notes: dict = {"dirsLeft": []}
    for row in activation["plan"]:
        path = live / row["path"]
        if row["kind"] == "add":
            if path.is_file() or path.is_symlink():
                path.unlink()
        elif not path.is_file() or sha256_file(path) != row["liveSha"]:
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(record.rollback / "files" / row["path"], path)
    for directory in sorted(activation["createdDirs"], key=lambda d: (-d.count("/"), d)):
        path = live / directory
        if path.is_dir():
            try:
                path.rmdir()
            except OSError:
                notes["dirsLeft"].append(directory)  # something else wrote there since; left as found
    slot = cfg["targetSlot"]
    target, previous = live / ".next" / slot, record.rollback / f"previous-{slot}"
    staging = live / ".next" / f".{slot}.installing"
    if staging.exists():
        shutil.rmtree(staging)
    if previous.exists():
        if target.exists():
            shutil.rmtree(target)  # the installed candidate; the candidate tree keeps its own copy
        os.rename(previous, target)
        notes["slot"] = f"previous-{slot} moved back"
    elif activation["targetPrevious"]["existed"]:
        if slot_build(live, slot) != activation["targetPrevious"]["buildId"]:
            raise RuntimeError(f".next/{slot} does not hold its previous build and previous-{slot} is gone")
        notes["slot"] = f".next/{slot} already holds its previous build"
    elif target.exists():
        shutil.rmtree(target)
        notes["slot"] = f".next/{slot} had no build before; the installed one is removed"
    for name in POINTERS:
        info, path = activation["pointers"][name], live / name
        if info["existed"]:
            backup = record.rollback / "pointers" / name
            if not path.is_file() or sha256_file(path) != info["sha256"]:
                atomic_write(path, backup.read_bytes(), backup.stat().st_mode & 0o777)
        elif path.exists():
            path.unlink()
    return notes


def tree_restored(cfg: dict, record: Record, activation: dict) -> list[str]:
    live, wrong = Path(cfg["liveRoot"]), []
    for row in activation["plan"]:
        path = live / row["path"]
        if row["kind"] == "add" and path.exists():
            wrong.append(f"added file still present: {row['path']}")
        if row["kind"] == "replace" and (not path.is_file() or sha256_file(path) != row["liveSha"]):
            wrong.append(f"replaced file not restored: {row['path']}")
    previous = activation["targetPrevious"]
    if slot_build(live, cfg["targetSlot"]) != (previous["buildId"] if previous["existed"] else None):
        wrong.append(f".next/{cfg['targetSlot']} does not hold its previous build")
    if (record.rollback / f"previous-{cfg['targetSlot']}").exists():
        wrong.append(f"previous-{cfg['targetSlot']} was not returned")
    for name in POINTERS:
        info, path = activation["pointers"][name], live / name
        now_sha = sha256_file(path) if path.is_file() else None
        if now_sha != (info["sha256"] if info["existed"] else None):
            wrong.append(f"{name} not restored")
    return wrong


def rollback(record: Record, trigger: str, decision: str | None, wait_idle: int) -> int:
    activation = record.activation()
    phases = record.phases()
    if not reached(phases, "planned"):
        log("nothing to undo: the activation never reached planned, so the live tree was not changed")
        print(json.dumps({"phase": None, "record": str(record.dir), "result": "nothing to undo"}), flush=True)
        return EXIT_OK
    cfg = activation["config"]
    svc = Service(cfg)
    try:
        assert_current(cfg, activation, phases)
        if trigger != "automatic" and queue_items(cfg["port"]) not in (None, []):
            wait_queue_idle(cfg["port"], wait_idle)  # an answering Next with work queued is never restarted
    except Refused as error:
        log("rollback refused:", error)
        print(json.dumps({"phase": last_phase(phases), "record": str(record.dir), "refused": str(error)}), flush=True)
        return EXIT_REFUSED
    pid_before = svc.main_pid()
    record.phase("rolling-back", trigger=trigger, ownerDecision=decision, after=last_phase(phases), mainPid=pid_before)
    checks: dict = {}
    stopped = False
    try:
        try:
            # Read first while the server may still run: a crossing already made refuses without a restart. The
            # decision that counts is the one read after the stop, with the database quiet.
            schema_gate(cfg, record, phases, decision)
            svc.stop()
            stopped = True
            checks["portQuietAfterStop"] = port_quiet(cfg["port"], cfg["stopQuietSeconds"])
            gate = schema_gate(cfg, record, phases, decision)
            if gate.get("crossed") and gate.get("decision") == "keep-database":
                # Owner 2026-12-01: a recovery snapshot of the database being kept comes first, by policy or by word.
                try:
                    checks["recoverySnapshot"] = take_recovery_snapshot(cfg, record)
                except Exception as error:  # noqa: BLE001 - any failure here means: do not roll back over it
                    raise RollbackRefused({**gate["report"], "compatibility": gate.get("byPolicy"),
                                           "refusedDecision": f"keep-database: the recovery snapshot failed: {error!r}"[:1000]})
        except RollbackRefused as refusal:
            atomic_write(record.rollback / "owner-decision.json", (json.dumps(refusal.report, indent=1) + "\n").encode())
            record.phase("rollback-refused", reason=str(refusal), decision=str(record.rollback / "owner-decision.json"),
                         added=refusal.report["schemaObjectsAdded"][:40], rows=refusal.report["rowsSinceSnapshot"][:40])
            if stopped:
                svc.start()  # leave it serving what it served
            print(json.dumps(refusal.report, indent=1), flush=True)
            print(json.dumps({"phase": "rollback-refused", "record": str(record.dir),
                              "ownerDecision": str(record.rollback / "owner-decision.json")}), flush=True)
            return EXIT_OWNER_DECISION
        checks["schemaGate"] = {k: v for k, v in gate.items() if k != "report"}
        if gate.get("decision") == "restore-snapshot":
            meta = json.loads((record.rollback / "cockpit-db-snapshot.json").read_text())
            checks["databaseRestore"] = restore_snapshot(cfg, record, meta)
        checks["tree"] = restore_tree(cfg, record, activation)
        svc.start()
        previous = activation["previous"]
        ok, serving = verify_serving(cfg, svc, previous, activation["identityMethods"]["previous"],
                                     activation["targetBuild"], pid_before, [])
        checks["serving"] = serving
        wrong = tree_restored(cfg, record, activation)
        checks["treeProblems"] = wrong
        verified = ok and not wrong and checks["portQuietAfterStop"]
        reason = ("the previous build serves and the tree is restored" if verified else
                  serving.get("reason") or ("; ".join(wrong) if wrong else "the port was still held after the stop"))
    except (Exception, KeyboardInterrupt) as error:
        verified, reason = False, f"rollback failed: {error!r}"[:2000]
    record.phase("rolled-back", verified=verified, reason=reason, checks=checks)
    log("rollback", "verified" if verified else "NOT VERIFIED", reason)
    print(json.dumps({"phase": "rolled-back", "verified": verified, "reason": reason, "record": str(record.dir),
                      "serving": {"slot": activation["previous"]["slot"], "buildId": activation["previous"]["buildId"]}}),
          flush=True)
    return EXIT_OK if verified else EXIT_UNVERIFIED


def resume(record: Record, decision: str | None, wait_idle: int) -> int:
    phases = record.phases()
    last = phases[-1] if phases else None
    if last and last["phase"] == "verified":
        log("the activation verified; nothing to resume")
        print(json.dumps({"phase": "verified", "record": str(record.dir), "result": "nothing to resume"}), flush=True)
        return EXIT_OK
    if last and last["phase"] == "rolled-back" and last.get("verified"):
        log("already rolled back and verified; nothing to resume")
        print(json.dumps({"phase": "rolled-back", "record": str(record.dir), "result": "nothing to resume"}), flush=True)
        return EXIT_OK
    return rollback(record, "resume", decision, wait_idle)


def status(record: Record) -> int:
    activation, phases = record.activation(), record.phases()
    cfg = activation["config"]
    pointer = Path(cfg["liveRoot"]) / ".zb-next-slot"
    try:
        assert_current(cfg, activation, phases)
        current = True
    except Refused:
        current = False
    try:
        served = json.loads(http_get(cfg["port"], "/api/health", timeout=10)[1]).get("build")
    except (OSError, ValueError, AttributeError):
        served = None
    print(json.dumps({
        "record": str(record.dir), "source": cfg["source"], "activeSlot": cfg["activeSlot"],
        "activeBuild": cfg["activeBuild"], "targetSlot": cfg["targetSlot"], "targetBuild": activation["targetBuild"],
        "plan": {"added": sum(r["kind"] == "add" for r in activation["plan"]),
                 "replaced": sum(r["kind"] == "replace" for r in activation["plan"])},
        "schemaChanged": activation["schemaChange"]["changed"], "identityMethods": activation["identityMethods"],
        "phases": [{"phase": p["phase"], "at": p["at"]} for p in phases], "last": phases[-1] if phases else None,
        "recordIsCurrent": current, "livePointer": read_text(pointer), "servedBuild": served,
    }, indent=1), flush=True)
    return EXIT_OK


# ----------------------------------------------------------------------------------------------------------- prune

def prune_snapshots(root: Path, keep: int, execute_it: bool) -> int:
    found = []
    for folder, dirs, names in os.walk(root):
        depth = len(Path(folder).relative_to(root).parts)
        if depth >= 5:
            dirs[:] = []
        dirs[:] = [d for d in dirs if d not in ("candidate", "isolation-runtime", "node_modules", ".next")]
        if "cockpit-db-snapshot.json" in names:
            try:
                meta = json.loads((Path(folder) / "cockpit-db-snapshot.json").read_text())
            except (OSError, ValueError):
                continue
            if meta.get("schema") == SNAPSHOT_SCHEMA and meta.get("existed") and (Path(folder) / meta["file"]).is_file():
                found.append((meta.get("takenAt", ""), Path(folder), meta))
    found.sort(key=lambda item: item[0], reverse=True)
    plan = []
    for index, (taken, folder, meta) in enumerate(found):
        phases = Record(folder.parent).phases()
        last = phases[-1] if phases else {}
        settled = last.get("phase") == "verified" or (last.get("phase") == "rolled-back" and last.get("verified"))
        action = "keep" if index < keep else ("delete" if settled else "keep: its record is unfinished or awaits the owner")
        plan.append({"snapshot": str(folder / meta["file"]), "takenAt": taken, "bytes": meta.get("bytes"), "action": action})
        if action == "delete" and execute_it:
            (folder / meta["file"]).unlink()
            atomic_write(folder / "cockpit-db-snapshot.pruned.json",
                         (json.dumps({"prunedAt": now(), "file": meta["file"], "keep": keep}) + "\n").encode())
    print(json.dumps({"keep": keep, "executed": execute_it, "snapshots": plan}, indent=1), flush=True)
    return EXIT_OK


# ------------------------------------------------------------------------------------------------------------ main

def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Activate a Next build into the idle slot, with a complete rollback.")
    parser.add_argument("mode", choices=("preflight", "execute", "rollback", "resume", "status", "prune-snapshots"))
    parser.add_argument("--config", type=Path)
    parser.add_argument("--record", type=Path)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--keep", type=int, default=3)
    parser.add_argument("--execute", action="store_true", dest="execute_it")
    parser.add_argument("--wait-idle", type=int, default=0, help="seconds to wait for an idle /api/queue")
    parser.add_argument("--owner-decision", choices=OWNER_DECISIONS)
    args = parser.parse_args(argv)
    try:
        if args.mode in ("preflight", "execute"):
            if not args.config:
                raise Refused(f"{args.mode} needs --config")
            cfg = load_config(args.config)
            if args.mode == "execute":
                return execute(cfg, args.wait_idle, args.owner_decision)
            facts = preflight(cfg, Service(cfg), args.wait_idle, args.owner_decision)
            rows = facts["rows"]
            print(json.dumps({
                "ok": True, "added": sum(r["kind"] == "add" for r in rows),
                "replaced": sum(r["kind"] == "replace" for r in rows), "createdDirs": facts["createdDirs"],
                "targetBuild": facts["candidateBuild"], "targetPrevious": facts["targetPrevious"],
                "identityMethods": facts["methods"], "schema": facts["schema"], "skippedLinks": facts["skippedLinks"],
                "runtimeReplaced": [r["path"] for r in rows if r["kind"] == "replace" and r["path"].startswith(
                    ("app/", "lib/", "components/", "public/", "package", "tsconfig", "scripts/spark/",
                     "voice-server/", "brain/"))][:40]}, indent=1), flush=True)
            return EXIT_OK
        if args.mode == "prune-snapshots":
            if not args.root:
                raise Refused("prune-snapshots needs --root")
            if args.keep < 1:
                raise Refused("prune-snapshots keeps at least one snapshot (--keep 1 or more)")
            return prune_snapshots(args.root.resolve(), args.keep, args.execute_it)
        if not args.record:
            raise Refused(f"{args.mode} needs --record")
        record = Record(Path(os.path.realpath(args.record)))
        if args.mode == "status":
            return status(record)
        if args.mode == "rollback":
            return rollback(record, "explicit", args.owner_decision, args.wait_idle)
        return resume(record, args.owner_decision, args.wait_idle)
    except Refused as error:
        log("REFUSED:", error)
        print(json.dumps({"refused": str(error)}), flush=True)
        return EXIT_REFUSED
    except Exception as error:  # an unexpected failure must never read as "rolled back" (exit 1)
        log("ERROR:", repr(error))
        print(json.dumps({"error": repr(error)[:2000]}), flush=True)
        return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
