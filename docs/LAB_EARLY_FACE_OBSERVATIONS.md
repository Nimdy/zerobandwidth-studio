# Advisory early face observations in the Lab

The **Observed two-stage** lane selects an existing Prism package explicitly. Ordinary House remains the default. The separate **Record early face measurements** checkbox defaults off. By itself it requests measurements without Stop or a reroll. The distinct **Request Stop if no faces are detected in all six approximate frames** option also defaults off. It records policy version 2; the original measure-only policy version 1 and historical bytes remain unchanged.

The current CPU decoder supports a 1920×1088 render with 121 output frames (for example, 5 seconds at 24 fps). Its approximate frames are 960×544. The form uses the package's existing frame-count function. If geometry changes after opt-in, the policy stays checked and the form explains how to restore compatible settings or explicitly uncheck it. The API preserves a valid historical request even when today's instrument cannot measure it; unsupported or missing instruments produce unavailable evidence rather than changing rendering policy.

## What is recorded

The existing detached workflow worker observes stage-1 callback indices 1 and 2: sampler steps 2 and 3. It reads only the accepted Run/prompt's verified `x0/video` tap. The pinned tiny decoder decodes the full causal 121-frame sequence and retains output frames 0, 60 and 120. The shared offline CPU face instrument measures those exact PNGs.

Each fact includes the immutable source/policy, accepted submission, package/revision, model manifest, tap/index/pack, decoder/model/code/runtime, PNG and RGB identities. It retains every returned face box, confidence and available yaw/pitch/roll. A measured empty list means the detector returned no faces in that approximate frame. Missing callbacks, unknown pose, unavailable instruments, cancellation and failed reads remain distinct. These are neither identity judgments nor claims about the final video, frontalness, craft, or general detector accuracy.

The optional policy creates source version 2. Unrequested Runs retain version 1 and its existing bytes/hash. Reproduce, New seed, Change one thing and ladders carry an opted-in Run's exact historical policy. Historical graph parity cannot certify the added observation workload. A completed observation workload is qualified only by its own matching receipt-bound parity evidence; an unrelated graph or workload PASS does not transfer.

## Ownership and recovery

The worker uses its existing observation loop and strict lease/generation owner. There is no additional job claimant or polling loop. A Linux kernel file lock limits Prism CPU inference across Next and the detached worker, not just within one JavaScript process. A child verifies its parent, dies if that parent disappears, and releases the lock on exit. Inference stays CPU-only with fixed thread/provider limits, requested niceness 10, bounded input/output and a 30-second process timeout per instrument. Recorded runtime reports actual supported settings. The policy cannot supply paths, commands, providers, timeouts or work limits.

Each callback has a distinct durable attempt token. Publication checks the owner after every await. An immutable picture bundle and exact attempt cursor allow recovery of completed work. A missing cursor records the interrupted attempt as unavailable; it does not rerun inference. A crash between bundle publication and cursor publication can leave a private orphan file; it is never receipt evidence, and its Run prefix lets the existing purge owner identify it. Sealed receipt insertion and checkpoint acknowledgment share the existing SQLite transaction owner. Output settlement, failure, manual Stop and worker replacement retain their existing authority; no late CPU result may revive or alter them.

A bad pixel/provenance check cannot become measured facts. Cache capacity or storage failure may leave valid receipt facts without pictures. The cache is bounded to 512 MiB and 256 files, with no read-side eviction or repair. The existing Lab permanent-delete manifest and maintenance fence remove verified Run-owned bundles/cursors; append-only receipt facts remain. Foreign or unverifiable files are not removed.

## Reads and setup

For an opted-in Run, the existing preview GET reads worker observations and never starts decoding. The running card refreshes from existing events/listing revisions; settled details load on demand. Navigation cancels stale reads, the accepted output keeps precedence, and manual Stop remains independent. Historical Runs explicitly show that observations were not requested. Unopted manual RGB/tiny preview behavior remains available, subject to the same shared CPU slot.

Setup remains explicit and offline: `COCKPIT_PYTHON` selects the installed interpreter, `COCKPIT_CPU_INSTRUMENTS_DIR` holds the pinned tiny decoder installed through `lib/qa/prism_tiny_preview.py --install-local`, and `COCKPIT_FACE_MODELS_DIR` may select the already-installed pinned face model directory. GET performs no installation, model download or automatic fallback to another instrument.

This slice does not complete issue #186. The explicit six-zero policy is defined below. The limited front/back controls at two seeds do not establish general detector accuracy or a frontalness threshold.

## Explicit six-zero Stop policy

The separate option requires all three approximate frames (0, 60, 120) at both early callbacks to have available, pinned, recorded detector measurements with zero faces. Missing, unavailable or cancelled observations continue rendering. It makes no identity, frontalness, quality or absence-of-a-person claim. Reproduce and New seed preserve the original explicit policy and instrument pins.

The existing worker records one immutable six-zero decision before setting its fenced Stop request. Reclaim reuses that decision without new inference or a new Run. Manual Stop remains independent, and a completion race keeps successful output. The decision and Stop flag do not prove Comfy received an interrupt: the existing cancellation owner records its marker before sending, so a crash at that boundary can finish normally without an interrupt. The UI reports the Run outcome separately.

This Stop workload cannot inherit measure-only v4 parity, even when it completes without stopping. A separately scoped future comparison is required. A stopped take has no final-output parity claim. Decision receipts are additive control evidence and cannot satisfy output-measurement readiness.
