"""Write ONE real cockpit-taps session, for the cockpit's adoption tests.

The cockpit reads what cockpit-taps writes (lib/lab/lab-prism-taps-server.ts),
so its tests must read what the pack REALLY writes, not a hand-typed imitation
of it. This samples the tiny random-weight LTXAV of test_cockpit_taps.py
through the real SamplerCustomAdvanced with a CockpitLatentTap around a
CockpitObservingGuider (DEAF on), exactly as the prism templates wire nodes
1201/1022 -> 1023 for stage 1 and 1202/1110 -> 1111 for stage 2 (labels
"stage1" and "stage2", as a real take records both), then runs
CockpitTapManifest, and prints the manifest node's history declaration
(`{"ui": {"cockpit_taps": [...]}}`) as JSON.

    $COMFY_DIR/venv/bin/python comfy-nodes/tests/make_tap_session.py OUTPUT_DIR PROMPT_ID [ARMS]

OUTPUT_DIR stands in for ComfyUI's output directory; the session lands in
OUTPUT_DIR/cockpit-taps/PROMPT_ID. ARMS is a comma list (default "deaf"; ""
is the pure observer); the token "breaktest" sets real_pass to the break-test
(which needs a text arm, so pass it with "negative"), as the -breaktest
template wires it.
Not a test module (unittest discovers test*.py only); tests/lab-prism-fixtures.mjs
runs it for tests/lab-prism-adoption.test.mjs and tests/lab-prism-parity-harness.test.mjs.
CPU only.
"""

from __future__ import annotations

import json
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import test_cockpit_taps as t  # noqa: E402  (builds the tiny model and loads the pack under test)


def main(argv: list[str]) -> int:
    if len(argv) not in (3, 4):
        print("usage: make_tap_session.py OUTPUT_DIR PROMPT_ID [ARMS]", file=sys.stderr)
        return 2
    output_dir, prompt_id = argv[1], argv[2]
    tokens = [token for token in (argv[3] if len(argv) == 4 else "deaf").split(",") if token]
    real_pass = t.taps.REAL_PASS_BREAK_TEST if "breaktest" in tokens else t.taps.REAL_PASS_ALONE
    arms = [token for token in tokens if token != "breaktest"]
    t.folder_paths.set_output_directory(output_dir)
    result = None
    for label, node in (("stage1", "1023"), ("stage2", "1111")):
        guider = t._observing(label=label, real_pass=real_pass, **{f"arm_{arm}": True for arm in arms})
        tapped = t.taps.CockpitLatentTap().tap(guider, label)[0]
        result = t._run(tapped, prompt=prompt_id, node=node)
    with t.CurrentNodeContext(prompt_id, "1230"):
        declared = t.taps.CockpitTapManifest().declare(result[0])
    print(json.dumps(declared))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
