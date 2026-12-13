"""Compatibility entry point for the current proposed sidecar CPU proof.

Use the historical frozen bootstrap overlay to reproduce the earlier bootstrap
pack. The current sidecar also has the conditioning node and uses the widened
explicit conditioning/executor proof.
"""
import argparse
import json
from pathlib import Path

parser = argparse.ArgumentParser(add_help=False)
parser.add_argument('--overlay')
args, _ = parser.parse_known_args()
path = 'scripts/prism-attention-conditioning-cpu-proof.py'
overlay = json.loads(Path(args.overlay).read_text()) if args.overlay else {}
source = overlay[path] if path in overlay else Path(path).read_text()
exec(compile(source, path, 'exec'), {'__name__': '__main__', '__file__': path})
