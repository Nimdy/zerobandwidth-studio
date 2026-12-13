#!/usr/bin/env python3
"""Replay a REAL ai-toolkit log through the supervisor's pipe (issue #181).

g0-aitk-int8-x1.log is the training tail of the G0 smoke ladder's first rung on
the DGX Spark (2026-09-28, ai-toolkit ecee894, dev INT8 ConvRot, 960x544 x1, 30
steps; ~/work/zb-studio/trainers/smoke-ladder/results/ladder-20260928-073107/
aitk-int8.x1.train.log), with the smoke runner's per-line timestamps and
ai-toolkit's timer table removed: the bytes ai-toolkit printed. Progress bars
go to stderr behind a carriage return, as tqdm writes them; every other line to
stdout. usage: replay_log.py <log> [seconds between bar lines]
"""
import sys
import time

path = sys.argv[1]
pause = float(sys.argv[2]) if len(sys.argv) > 2 else 0.01
with open(path, encoding="utf-8") as f:
    for line in f.read().splitlines():
        if "%|" in line:
            sys.stderr.write("\r" + line)
            sys.stderr.flush()
            time.sleep(pause)
        else:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()
sys.stderr.write("\n")
