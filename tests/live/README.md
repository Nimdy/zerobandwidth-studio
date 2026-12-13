# Live end-to-end suite

Drives the **running** cockpit over HTTP. Real projects, real shots, real stores,
and — behind a flag — real renders on the real GPU.

```bash
npm run test:live       # 109 tests, no GPU work, ~2 min
npm run test:live:gpu   # + real keyframe and clip renders, ~5 min
```

Both need `npm run dev` up on :3000. The GPU run also needs ComfyUI on :8188 and
an **idle rig**.

## Why this exists alongside `npm test`

The hermetic suite proves functions behave. It cannot prove the app is *wired*:
every store is sandboxed, every route bypassed, and a control that posts to an
endpoint nobody implemented passes it happily.

Every serious bug in the 2.3 → 2.5 migration was invisible to unit tests and
obvious the moment something real ran:

- a parity check that threw **after** the ComfyUI POST, wedging a render for 59
  attempts with `last_error` null,
- telemetry scraping node ids from a template that no longer existed, so every
  render recorded `null` for width, height, fps, frames and duration,
- a panel confidently describing a fixed-size, fixed-length take while the controls
  above it submitted something else.

## The rules

**It fails, it does not skip.** If the server is down the suite goes red. A live
suite that quietly skips reports green for a run that tested nothing, which is
worse than red — silent success is the failure mode this exists to catch.

**It runs serially** (`--test-concurrency=1`). Not a workaround: project
PATCH/DELETE and shot PATCH run through the destructive maintenance fence, which
claims the shared LTX slot and reads ComfyUI's queue. Parallel files 409 each
other. `requireIdleGpu()` checks up front so a run started during a render gives
one clear failure naming the holder rather than a dozen confusing 409s.

**Heavy work lives in exactly one file.** `node --test` gives each file its own
process, so the in-process serialiser (`withGpu`) cannot reach across them. Two
files queueing renders would be two processes racing for one 32GB card.

**Nothing calls ComfyUI directly.** Everything goes through the cockpit's own
routes so `prepareEngine` and the LTX lock both run. `ZB_LIVE_GPU=1` gates every
render, so a casual `npm run test:live` cannot start a 25 GiB job by accident.

**Assertions go through the API** wherever the API can answer. If a fact the
producer needs is not observable through the API, the glass box is broken, and a
test that read around it would hide that. The one deliberate exception is the
telemetry attempt row — `fps`, `frames` and `actual_duration` have no field in
any API response, which is worth knowing and is read from SQLite instead.

## Files

| File | What it proves | GPU |
|---|---|---|
| `api-projects.test.mjs` | Project settings survive a write and a read; aspect reaches existing shots; validation refuses out-of-range values | no |
| `api-shots.test.mjs` | Shot geometry, take length, prompts, craft dials, scene assignment, negative override; render state cannot be forged | no |
| `api-scene-flows.test.mjs` | Scene cast/location attachment, scene and timeline reorder, take and candidate refusals, the project Director | no |
| `api-director.test.mjs` | The monitor beats on its own; the brain answers; every mutation route refuses; a GET starts no writer | no |
| `api-studio-and-batch.test.mjs` | Scene Builder Studio, conditioned keyframes, batch and paused lanes are real and fail closed | no |
| `governed-render.test.mjs` | A keyframe and a clip render; a concurrent heavy render is refused; the receipt records what was submitted; the slot is released | **yes** |

## Test data

Projects are named `zb-live-e2e-<what>-<pid>` and deleted in `after()`. A crashed
run leaves identifiable litter that `cleanupLiveProjects()` sweeps on the next
run. Nothing else in `data/` is touched.

If teardown reports a project it could not delete, the maintenance fence refused
it — re-run when the rig is idle.

## The control registry

`tests/live/control-registry.mjs` classifies **every** interactive control in the
producer-flow UI as LIVE / LOCAL / PAUSED / DEAD, and `tests/control-coverage.test.mjs`
(hermetic, part of `npm test`) fails if it disagrees with what
`scripts/scan-ui-controls.mjs` finds in the source — in either direction.

A LIVE entry must name the live test that proves it. So adding a control breaks
the build until someone says what it does, and deleting a live test breaks it
until the controls that relied on it are re-covered.

After adding or changing controls, regenerate from the folder that holds the
per-surface partials (`registry-<group>.js`):

```bash
ZB_REGISTRY_PARTS=<folder> node scripts/assemble-control-registry.mjs
```

It reports any LIVE endpoint with no covering test rather than inventing a name —
that report is the honest list of what still has no proof.
