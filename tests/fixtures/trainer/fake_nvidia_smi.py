#!/usr/bin/env python3
"""A stand-in for nvidia-smi on the DGX Spark's GB10, for the supervisor's 1 Hz sampler.

It answers the two queries the supervisor makes, in the shapes the real GB10
answered during G0 (~/work/zb-studio/trainers/smoke-ladder/results/
ladder-20260928-073107/*.nvsmi.jsonl on the Spark): memory.used and
memory.total are "[N/A]" on the unified pool, utilisation, temperature and
power are numbers, and --query-compute-apps lists each compute process's pid
with its used_memory in MiB.

    --query-gpu=memory.used,memory.total,utilization.gpu,temperature.gpu,power.draw
        -> "[N/A], [N/A], 87, 61, 42.50"
    --query-compute-apps=pid,used_memory
        -> "<pid>, 40500" for every pid in $FAKE_NVSMI_PIDS_FROM's trainer.json
           process group, plus a stranger's "1, 999" that must not be counted

$FAKE_NVSMI_PIDS_FROM names a run folder; the fake reads its trainer.json
(pgid) and lists every process in that group from /proc.
"""
import json
import os
import sys


def group_pids(pgid):
    out = []
    for d in os.listdir("/proc"):
        if not d.isdigit():
            continue
        try:
            with open(f"/proc/{d}/stat") as f:
                s = f.read()
            if int(s[s.rindex(")") + 2:].split()[2]) == pgid:
                out.append(int(d))
        except (OSError, ValueError, IndexError):
            pass
    return out


args = " ".join(sys.argv[1:])
if "--query-gpu" in args:
    print("[N/A], [N/A], 87, 61, 42.50")
elif "--query-compute-apps" in args:
    print("1, 999")
    folder = os.environ.get("FAKE_NVSMI_PIDS_FROM")
    if folder:
        try:
            with open(os.path.join(folder, "trainer.json")) as f:
                pgid = json.load(f)["pgid"]
            for pid in group_pids(pgid):
                print(f"{pid}, 40500")
        except (OSError, ValueError, KeyError):
            pass
else:
    sys.exit(2)
