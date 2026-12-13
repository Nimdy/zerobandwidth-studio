#!/usr/bin/env python3
"""GET-only guard over one live project, snapshotted before and after an acceptance session (editor acceptance, zs#2).

A session that must not change the artist's project (a sandbox run, a read-only browser baseline) takes a snapshot
before and after and compares them. Only two routes are read, both documented as writing nothing:
`GET /api/projects` (the stored records) and `GET /api/projects/<id>/edit-sequence` (the cut's history, its `expected`
identity and the source bin). The single-project GET is deliberately not used: it can settle an orphaned Scene Builder
planning Run.

The snapshot keeps the whole record's canonical SHA-256 and `updatedAt`, the cut's `expected` digest, revision, cursor,
history, versions, exports (id, bytes, sha256), requests (id, status) and verdicts. `compare` fails (exit 1) on ANY
difference and prints each one.

Usage:
  live-guard.py snapshot --live http://127.0.0.1:3000 --project ID --out FILE
  live-guard.py compare BEFORE AFTER
"""
import argparse
import hashlib
import json
import sys
import time
import urllib.request
from pathlib import Path


def get(base, path):
    request = urllib.request.Request(base.rstrip("/") + path, method="GET", headers={"accept": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def canonical_sha(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def snapshot(base, project_id):
    taken = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    listed = get(base, "/api/projects")
    rows = listed["projects"] if isinstance(listed, dict) else listed
    record = next((row for row in rows if row.get("id") == project_id), None)
    if record is None:
        raise SystemExit(f"project {project_id} is not listed by {base}")
    cut = get(base, f"/api/projects/{project_id}/edit-sequence")
    editor = cut.get("editor") or {}
    return {
        "schema": "zb-editor-live-guard/v1", "takenAt": taken, "live": base, "projectId": project_id,
        "record": {"sha256": canonical_sha(record), "updatedAt": record.get("updatedAt"), "shots": len(record.get("shots", [])),
                   "name": record.get("name")},
        "cut": {
            "expected": cut.get("expected"),
            "revision": editor.get("revision"), "cursor": editor.get("cursor"),
            "history": [row.get("id") for row in editor.get("history", [])],
            "redoIds": list(editor.get("redoIds", [])),
            "versions": [row.get("id") for row in editor.get("versions", [])],
            "exports": [{"id": row.get("id"), "sha256": row.get("sha256"), "byteLength": row.get("byteLength"),
                         "entryId": row.get("entryId")} for row in editor.get("exports", [])],
            "requests": [{"id": row.get("id"), "status": row.get("status")} for row in editor.get("requests", [])],
            "exportVerdicts": [row.get("id") for row in (editor.get("exportVerdicts") or [])],
            "sources": len(cut.get("sources", [])),
        },
    }


def differences(before, after):
    found = []
    for section in ("record", "cut"):
        for key in sorted(set(before[section]) | set(after[section])):
            if before[section].get(key) != after[section].get(key):
                found.append(f"{section}.{key}: {json.dumps(before[section].get(key))[:300]} -> {json.dumps(after[section].get(key))[:300]}")
    if before.get("projectId") != after.get("projectId"):
        found.append("the snapshots name different projects")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    take = sub.add_parser("snapshot")
    take.add_argument("--live", required=True)
    take.add_argument("--project", required=True)
    take.add_argument("--out", required=True, type=Path)
    check = sub.add_parser("compare")
    check.add_argument("before", type=Path)
    check.add_argument("after", type=Path)
    args = parser.parse_args()
    if args.command == "snapshot":
        value = snapshot(args.live, args.project)
        with args.out.open("x") as stream:
            json.dump(value, stream, indent=2, sort_keys=True)
            stream.write("\n")
        print(json.dumps({"snapshot": str(args.out), "record": value["record"]["sha256"][:16], "expected": value["cut"]["expected"],
                          "revision": value["cut"]["revision"], "exports": len(value["cut"]["exports"])}))
        return 0
    before, after = json.loads(args.before.read_text()), json.loads(args.after.read_text())
    found = differences(before, after)
    print(json.dumps({"unchanged": not found, "before": before["takenAt"], "after": after["takenAt"], "differences": found}, indent=2))
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
