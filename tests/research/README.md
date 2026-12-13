# F5 research suite: EXPERIMENTAL / UNQUALIFIED

The frozen F5 spatial research lane, kept and run on its own so the supported product
has a gate of its own. Nothing here is deleted, weakened, re-pinned or renamed.

```bash
npm test                # the supported product: zero failures, zero skips
npm run test:research   # this suite, compared exactly with EXPECTED_FAILURES.json
```

On the Spark, `npm test` needs the rig's two test settings (`FORENSICS_TEST_PYTHON`
and `COMFY_DIR`) and this suite needs `FORENSICS_TEST_PYTHON`; see
docs/RIG_DGX_SPARK.md, "Running npm test here". This suite also needs a Git
checkout: two F5 tests read `HEAD`.

## Why it is separate

The owner's F5 disposition (2026-11-23) keeps F5 experimental and scientifically
unqualified: its historical hashes are not re-pinned, its scientific constraints and
evidence are not changed, and its failing tests are not deleted or weakened to make a
report green. The F5 campaign tests pin the bytes the lane was frozen with. Mainline
Forensics work has since changed four shared files they pin (first in `3f65d70`), so
some of them fail, and stay failing until the owner makes a research decision
(#18 of the private development tracker). While they sat in
`npm test`, a red supported regression could hide behind them, and the two Python
composites put hundreds of supported tests under one assertion with the F5 modules.

## What a run means

`npm run test:research` (`scripts/run-research-suite.mjs`) runs every file here, under
the same CPU fence, loader and flags as `npm test`, and the F5 Python modules through
`forensics-server/tests/interpreter_share.py`, which also writes one result per test and
subtest. It then prints every recorded failure by name with its first error line, and
compares every result with [EXPECTED_FAILURES.json](EXPECTED_FAILURES.json), so a new
inner Python failure cannot hide behind a composite that is already red.

**A recorded failure is a failure, not a pass.** The runner exits non-zero on any
drift from the record: an unrecorded failure, a recorded test that passes or fails
differently, any skip, todo, cancellation or timeout, a listed test that did not run,
a test the record does not list, or missing Python results. A run with no drift still
reports its recorded failures; never describe it as passing.

## Membership

A file belongs here only if it asserts frozen F5 campaign state (sealed Lane A or
frozen-source hashes, a pinned F5 profile, the frozen campaign HEAD) or needs a
research environment or opt-in the supported suite does not provide. Moving a failing
supported test here to turn `npm test` green is exactly what this suite must never be
used for.

- **Node:** the seven F5 campaign files moved here by `git mv` on 2026-11-23. Each
  differs from its baseline bytes (tree `4aeba480`) only in the path anchors the move
  requires: `ROOT` resolves `../..`, and the coverage file's two fixture imports gain a
  `../`. `forensic-f5-bounded-v2-contracts` and `forensic-f5-v3-admission` pin no frozen
  campaign state and stay in `npm test`.
- **Python:** `forensics-server/tests/research-modules.json` names the ten research
  modules: the eight that pin sealed Lane A or frozen-source hashes, and the two that
  need a research environment or opt-in. `interpreter_share.py` crosses that list with
  the interpreter split, so the supported `service` and `science` shares and the
  `research-service` and `research-science` shares cover every module exactly once.
  `test_spatial_registry_availability` and `test_spatial_gsplat_wiring` guard supported
  registry and routing safety; their stale fixtures were repaired on 2026-11-23 and
  they stay in the supported service share.

`tests/research-suite-boundary.test.mjs` runs inside `npm test` and fails if a research
file or module is dropped, renamed, edited or emptied, if the directory or the module
list gains a member the closed membership does not name, or if the record lists a test
that does not exist, uses an unknown class or classifies anything as supported
behaviour.

## Changing the record

An entry changes only in a reviewed commit that cites its evidence: the failing
assertion, the commit that first turned it red, and why the change is right. An
`f5-qualification` or `historical-contract` entry also needs the owner's research
decision in #18; re-pinning a frozen hash is never the fix. When a supported fixture
is repaired, its test belongs in `npm test`, not here.
