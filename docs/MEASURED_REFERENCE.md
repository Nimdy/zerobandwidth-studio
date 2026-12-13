# Measured reference — lane traps, numbers, and history

Moved out of AGENTS.md on 2026-08-31. **This is DATA, not rules.** Every number
here cost GPU time; copy them, never paraphrase them, and re-derive rather than
estimate.

It lives apart from AGENTS.md because mixing the two is what made AGENTS.md
fail: the one rule that would have stopped a swap-thrash — restart ComfyUI
between heavy phases — sat 700 lines deep inside a section about VRAM, and got
quoted without being followed.

AGENTS.md is what you DO. This is what the rig has been measured to do.

---

## 8. The live lanes and their traps

- **Identity is the start frame, and the LANE CROPS IT.** `ltx25-i2v` declares ONE `LoadImage`, and `LTXVImgToVideoInplace` center-crops that image to the latent's aspect *inside the node* (`common_upscale(..., "bilinear", "center")`). A 768×960 portrait keyframe into the 16:9 latent (**960×544** since 2026-08-18; 960×512 before it) loses **54.7% of its height** — the kept band starts at the upper lip. Measured 2026-08-16: the same source scores **0.9963** as conditioned at a matching aspect and **0.4581** cropped, and the same shot at the SAME default strength ends a 5s take at **0.581** uncropped vs **0.083** cropped. The lane now **refuses** an off-aspect start frame at admission (`assertLtxReferenceStartFrameShape`) rather than reframing it — one accepted shape, the shot's own, tolerating only the /32 quantisation residual. So a character-library panel can no longer be adopted onto a landscape shot; give the shot a keyframe at its own proportions, or set the canvas to the reference. Check `lib/comfy/keyframe-fit.ts` before blaming the sampler. `ltxKeyframeStrength` (`LTXVImgToVideoInplace.strength`, default **0.7**) is a real adherence dial (+0.04 at frame 0 when raised to 0.95) but it holds a decapitated frame harder — geometry first, dial second. Do NOT trust a face-similarity number taken against an un-cropped anchor: the old "0.394 baseline" measured framing, not identity.
- **A sheet-pinned Shot needs TWO prompts, and one field cannot serve both.** `Shot.prompt` is the
  KEYFRAME text and `Shot.motionPrompt` is the CLIP text (`resolvedLtxMotionPrompt` falls back to
  `prompt` for legacy Shots). On `ltx25-ingredients` the keyframe goes through the plain Recipe,
  which binds `rawPrompt` verbatim and declares no character: name a person there and it renders a
  STRANGER into the plate that the sheet then fights for the whole take — measured `identity_anchor`
  **0.218**, below the **0.343** stranger floor, with `identity_self` 0.650, i.e. confidently the
  wrong person for ten seconds. Write "no people" instead and the clip gets the sheet's person with
  no placement, action or light, which reads as a composite pasted on. Splitting the two fields moved
  the same shot to **0.524**. The panel now shows both boxes structurally on a sheet lane
  (`ltxShotUsesSeparatedPrompts`) — before 2026-08-18 it only showed the second box once
  `motionPrompt` was already set, which nothing could do, so all ten stored Shots had it null.
- **The CONDITIONED Qwen keyframe lane supplies WHO, not THAT THEY ARE THERE.**
  `qwen-image-edit-2511-project-keyframe` binds the producer's `rawPrompt`
  VERBATIM, replacing the template's own default — and that default is the shape
  the graph needs: *"Preserve the exact person's identity and appearance from
  image 1. Show the same person …"*. Measured 2026-08-24: a Shot prompted "a
  neon-lit shoreline at night, an analog synth altar on the wet sand, cinematic"
  rendered exactly that — a correct, EMPTY beach — from the one lane that
  declares a character. Image 1 was bound and conditioning the whole time; the
  text never asked for a person. The panel now raises a non-blocking
  `prompt-omits-person` advisory (`project-keyframe-conditioned-policy.ts`), and
  its detector deliberately excludes posture verbs: "an analog synth altar
  STANDING on the wet sand" defeated the first version. Objects stand.
- **The clip prompt is COMPOSED on the sheet lane.** `composeSheetPrompt` prepends the frozen cast and
  ITEM descriptors and appends a stability sentence: a 168-character authored prompt was submitted
  as **664**. (This line said "cast and location" until 2026-08-26 and was wrong: the function takes
  `characterDescription` and `itemDescriptions` and has no location parameter — #57 removed it. Only
  its fallback string, used when NO descriptors are passed, still mentions a location.) The producer's words survive byte-for-byte and the executed graph is hashed against the
  submitted one, but do not tell a producer the box is "the only text the lane submits" — that caption
  was false and has been corrected. Composition is disclosed only on the Run page today.
- **Geometry is the vendor's, and it ROUNDS (2026-08-18).** `ltxClipDims` rounds onto the /32 grid, so
  a 16:9 canvas at the `native` budget renders **960×544** — the blueprint's own 0.5 MP entry. It used
  to floor to 960×512, discarding 5.2% off the TOP of every start frame; the floor's VRAM justification
  did not survive n=24 telemetry (every geometry saturates, including the smallest). Retired ids still
  parse so stored pins and receipts keep reading. Do not restore the floor.
  **The ladder is TWO rungs since 2026-08-25 and the default is the larger one.**
  `LTX_DEFAULT_RENDER_BUDGET_ID` is **`upscaled-2x`** (1920×1088, 2,088,960 px) and
  the default package is **`ltx25-i2v-two-stage`** — an upscale budget only means
  a final size on a two-stage lane, and `ltxSingleStageBudgetRefusal` fails the
  other combination closed at admission rather than handing the sampler 4× the
  pixels it was qualified at. Measured on shot 1b, framing the only variable:
  face **70px → 452px**, `identity_anchor` 0.1463 → **0.5501**, `identity_self`
  0.1611 → **0.5479**, VRAM 27.0–27.7 GiB (82–84% of the card) across six renders,
  all first attempt. `native` stays offered — it is the rung qualified at n=7 —
  and `LTX_OFFERED_RENDER_BUDGET_IDS` now NAMES it rather than referencing
  `LTX_DEFAULT_RENDER_BUDGET_ID`, because defining the choices in terms of the
  default silently deleted `native` from the picker the moment the default moved.
  **Every `ASPECTS` canvas is now its own latent at that budget** (1920×1088,
  1088×1920, 1440×1440, verified through `ltxClipDims`): the canvas is what the
  KEYFRAME renders at, so a smaller one meant the start frame was upscaled into
  the clip. 1920×1080 is not renderable — 1080/32 = 33.75.
  An unpinned Shot resolves to two-stage **whether or not it carries cast**;
  `resolveLtxPackageId` no longer takes a cast argument. That costs the PLAIN
  keyframe lane for a cast Shot (it refuses cast on any non-sheet pin) and keeps
  the CONDITIONED Qwen lane, the only Recipe family that declares a character
  (one-reference, and the two-reference fork since #69).
- **AN IDENTITY SCORE ALSO READS HEAD POSE, and that is the third confound
  (2026-08-25).** Measured on shot 0a, whose own motion prompt said *"He turns his
  head slowly toward the window and holds the look"*: `anchorFirst` **0.9456**,
  `anchorLast` **0.0317** — and the final frame is unmistakably the right man **in
  profile**, wearing the same jacket and necklace as his Source Artifact. A face
  embedding compares terribly across a frontal-to-profile turn, and the instrument
  scored that profile instead of declining to (`identityLine` already expects a
  null when no frontal face is found; it got a number).
  So 0.0317 is not drift and not a stranger. `readTake` now takes
  `identityAnchorFirst` and, when a take OPENED at or above the 0.487 same-seed
  control, refuses to call a low ending "somebody else" — it reports a WATCH
  naming the three things it cannot tell apart. Nothing measures pose; when
  something does, this becomes a distinction instead of a caution.
  **Do not reshoot on a low `anchorLast` alone.** Read `anchorFirst` first, then
  look at the last second.
- **An identity score reads LIGHTING as well as framing, and only one of those is
  guarded.** `identity_anchor` compares a take against the character's bound
  Source Artifact — which for a managed character is a flat, evenly-lit studio
  frame on white. A take lit hard and directionally scores lower for that reason
  alone, and no floor catches it the way `medianFaceHeightFrac` catches framing.
  Observed 2026-08-25 by the owner, not by an instrument: shot 1b at a 452px face
  with firelight raking one side scored **0.5501** while looking, by eye, like the
  cleanest identity of the session and showing no within-take morph
  (`identity_self` 0.5479, up from 0.3363). The comparison it lost to — 0.7181 —
  was a nearly-static take with a 101px face, barely over the interpretability
  floor, and flat ambient light. **Do not tune a lane toward a higher anchor on a
  dramatically-lit shot.** Read `identity_self` for drift, read the frames for
  identity, and treat `identity_anchor` as valid mainly when the take's light
  resembles the source artifact's.
- **Prompt text leaks, and 2.5 gave it a SECOND MOUTH.** Any label or name in a
  prompt can become an on-screen caption, and at cfg 1 a negative is not weak but
  *not evaluated*. Keep labels out of prompts; state exclusions positively.
  **Measured 2026-08-26: a name in the MOTION prompt is SUNG.** A clip prompt
  reading "Bandwidth sings into the microphone" produced joint audio of her
  singing the word *bandwidth*. LTX 2.5 generates audio and video together, so a
  character name is not merely a caption risk any more; it is lyrics.
  The rule is ASYMMETRIC, and both halves matter:
  - the **keyframe** prompt KEEPS the names. The conditioned Qwen lane binds
    `rawPrompt` verbatim and needs the text to put the person in frame -- that is
    what the `prompt-omits-person` advisory exists for.
  - the **motion** prompt DROPS them. Identity is already carried by the
    keyframe, so a name buys nothing there and costs a lyric. Write "the singer
    sings into the microphone".
- **A STORYBOARD SKETCH AND A FILM LOOK ARE TWO LAYERS, AND MIXING THEM COSTS
  COHERENCE (2026-08-27).** Five panels of one board carried the same style
  sentence verbatim -- *"Cold blue-grey daylight against one warm sodium lamp
  ... no saturated colour"* -- and came back in FIVE DIFFERENT MEDIA: a grey
  wash, a coloured architectural drawing with green trees and a yellow platform
  edge, a photographic grey, a loose pencil, and a line drawing with the paper
  edge showing. The sentence described the FILM, in colour; the thing rendered
  was a monochrome graphite sketch. Two fixes, both shipped. The style clause
  went to version 3 so the MEDIUM dominates whatever the subject says (re-run on
  the same seeds with the colour language still in every prompt: all five came
  back monochrome). And the board gained a STYLE CONTRACT whose sketch half
  (`world`, `staging`, `light`) composes into every panel while its film half
  (`filmLook`) reaches the keyframe. **The split is CONDITIONAL ON THE MEDIUM
  since the colour media shipped (corrected 2026-08-29), and this line used to
  say `filmLook` was "structurally unreachable from a sketch prompt" -- it is
  not.** `composeStoryboardSketchPrompt` composes it whenever the medium is not
  `graphite`, which is three of the four (`graphite-spot-colour`,
  `luminous-line`, `colour-illustration`), because a colour sketch that says
  "the palette above" needs the palette to be there. So: a graphite board still
  produces identical panel digests when only `filmLook` changes, and a COLOUR
  board does not -- editing the grade re-renders its panels. The contract is NOT
  a snapshot key: its text rides inside `composedPrompt`, which was already
  hashed, so an absent contract composes to the exact bytes that existed before
  contracts did and invalidated nothing. Do not add it as an eighth key --
  `exactObjectKeys` is an exact match and every admission would fail on its own
  payload. Full detail: `docs/STORYBOARD_STYLE_CONTRACT_2026-08-27.md`.
- **Identity is framing, not the engine:** tight and medium shots lock identity;
  wide (face ~30 px) is approximate regardless of engine.
- **Heavy-render VRAM free is server-side** (a durable watcher), not the client
  poll. Shared client caches must be invalidated on create/delete.

## 8a. The SECOND reference conditions — ablated, 2026-08-26

The two-character conditioned Qwen keyframe binds a second Source Artifact (#69).
Whether that second image actually reaches the output, or whether the person is
being drawn from prompt text, was settled by removing it and changing nothing
else -- same prompt, same seed, same raster:

| | two-reference | one-reference (her from TEXT only) |
|---|---|---|
| Zero (conditioned in both) | 0.6796 · 133px | 0.6597 · 137px |
| Bandwidth | **0.3902** · 111px | **0.0707** · 125px |

Zero moves 0.02, inside noise, as a control should. **Bandwidth falls 5.5x, from
above the 0.343 stranger floor to far below it.** Prompt text alone renders a
stranger; the second slot is doing the work. Do not re-litigate this without a
new ablation.

### But reference influence SCALES WITH FACE SIZE, on the second slot too

Two 15s takes of the same pair, same lane, same duration, ONLY the staging
changed. Shot A put them close together; shot B pushed them apart to remove the
occlusion that A suffered:

| | shot A faces | A median | shot B faces | B median |
|---|---|---|---|---|
| Zero | 131-170px | 0.3515 | 115-146px | 0.3362 |
| Bandwidth | 98-209px | 0.3420 | **98-115px** | **0.2690** |

**Separating them to avoid occlusion made both WORSE**, because it shrank every
face. Bandwidth's B-take never clears 0.3754 and sits below the stranger floor at
the median, on faces barely over the 82px judgeable floor. Her clothing tells the
same story unaided: in A, closer and larger, she renders in something close to
her source's white eyelet dress; in B, small and distant, a generic tee.

So the framing law measured on the single-character lane -- 0.4397 at 69px,
0.9193 at 226px -- applies to the SECOND slot as well, and it outweighs
occlusion. For a two-character shot where both identities must hold, stage them
CLOSE and LARGE and accept some overlap; do not spread them across a wide stage.

### And the ANCHOR itself is a ceiling

Zero's Source Artifact was 817x1087 (0.89 MP); Bandwidth's was 670x910 (0.61 MP).
Across every measurement Zero scored higher on the same lane, in the same frame,
under the same light -- 0.6399 / 0.6796 / 0.6597 against her 0.5127 / 0.3902. A
low-resolution anchor bounds every take made from it, and no lane change lifts
that ceiling. `character-source-quality.ts` now refuses a source below 0.5 MP and
warns below ~1.0 MP, because `FluxKontextImageScale` snaps the input to a
~1.05 MP bucket and anything smaller is ENLARGED before the model sees it.

**Re-shot 2026-08-27 to ~1.98 MP each, and the result is not the obvious one.**
Same shot, same seed, same prompt, only the anchors replaced:

| | old anchor | new anchor |
|---|---|---|
| Zero | 0.6399 @160px (0.89 MP) | 0.5730 @155px (1.98 MP) |
| Bandwidth | 0.5127 @193px (0.61 MP) | 0.5533 @159px (1.98 MP) |

She rose 0.041 and he FELL 0.067, both inside the 0.1 noise band, so neither
individual move is claimable from one render. **The robust signal is the GAP**:
0.127 between them on unequal anchors, 0.020 on equal ones -- a 6x collapse. That
is what the anchor-ceiling hypothesis predicts and the individual scores do not
cleanly show.

And the confound to remember before running this again: **replacing an anchor
replaces the measuring stick.** These numbers are similarity TO the anchor, and a
sharper reference is also a harder target, so a re-anchored score is not a
before/after of the render alone. Compare gaps and trajectories, not absolutes.

## 8b. FOUR confounds now, and a per-frame identity score is nearly unusable

Framing, lighting and head pose are documented above. **OCCLUSION is the fourth,
found 2026-08-26, and it is the meanest of them** because the existing guard
cannot see it: a face partly hidden still measures a NORMAL face width, so the
82-pixel judgeable floor passes it straight through and the low score reads as a
stranger.

Measured on a 15s two-character beach shot, sampled every 0.625s (25 frames):

| | min | max | median | above the 0.343 floor |
|---|---|---|---|---|
| Zero | **0.0611** | **0.6248** | 0.3515 | 14/25 |
| Bandwidth | **0.0527** | 0.4774 | 0.3420 | 12/25 |

Zero's 0.0611 is the singer's raised arm crossing his face mid-wave, with a
153px face box. Bandwidth's 0.0527 is a head-turn away from camera at her
smallest face. **Neither is drift**, and the proof is that the score COMES BACK:
Bandwidth opens at 0.4697 and returns to 0.4463 at 10.6s. Identity that has
genuinely decayed cannot recover two-thirds of the way through a take.

**So do not read a per-frame identity number on a performance shot.** Three
sample points produced exactly the wrong conclusion here -- twice in one session,
once at 6s and once at 15s -- because two of the three landed in troughs. What is
readable:

- **the trajectory**, not the endpoints. A recovery disproves decay outright.
- **the median and the top quartile.** A shot where the face is sometimes hidden
  or turned should be judged on the frames where it is not.
- **`anchorFirst` before `anchorLast`**, which §8 already says and which is the
  same lesson arriving by a fourth route.

Nothing measures occlusion today. When something does, this becomes a filter
rather than a caution.

## 8c. Identity loss at a small face is SUBSTITUTION, and pose is now measurable (2026-09-16)

Measured on the DGX Spark, project *Integration tests · 2026-09-16*, klein stills
into `ltx25-i2v-two-stage` clips. §8 already established that framing dominates
(face 70px → 452px, 0.1463 → 0.5501, 2026-08-25); this did not discover that, it
refines it into a threshold, a mechanism, and a per-character coefficient.

**The instrument.** `V/H` = (eye-midpoint → mouth-midpoint) / (eye → eye), from
the five insightface keypoints. It is scale-invariant and it measures the
FACE'S OWN GEOMETRY, not the crop. Controlled: downscaling a real source from
108px to 38px moves V/H only **+0.011**, so a shift larger than that is the
render changing the face, not the measurement losing resolution. About a fifth
of the smallest shift reported below is that artifact.

**THESE NUMBERS ARE THIS RIG'S, and the 5090's are different.** §8 records the
5090 scoring `identity_anchor` **0.7181 at a 101px face** (2026-08-25, a
nearly-static take under flat ambient light). The Spark measured **0.321 at
98px**. Nearly the same face size, opposite verdicts — so there is no global
face-pixel threshold, and `IDENTITY_FACE_SIZE_EVIDENCE` is keyed by hardware
profile with each rig's own pair. A rig that has measured nothing borrows
nothing and says nothing. The two readings are not in conflict: face size is one
of FIVE variables (§8b's four, plus the distinctiveness result below), and the
lighting, subject and engine all differed between them.

**A small face is not a blurry likeness; it is a DIFFERENT FACE.** Both
characters' renders at 61-72px landed on the same V/H ≈ **1.06** regardless of
whose face was asked for, and each moved almost exactly its own distance from
that generic shape:

| | true V/H | distance from 1.060 | rendered V/H | moved | identity |
|---|---|---|---|---|---|
| Zero | 1.031 | 0.029 | 1.059 | **0.028** | 0.408 |
| Bandwidth | 0.997 | 0.063 | 1.065 | **0.068** | 0.250 |

So **the identity you lose is proportional to how far your character sits from
the model's generic face.** Zero survives a full-body wide because he is
ordinary-featured; Bandwidth does not. This makes the usable framing a
PER-CHARACTER number, and it makes Zero a misleading control — he passes
everywhere. **n=2 characters: a clean mechanism, not a calibrated law.**

**The threshold, one variable (the framing sentence), same plate/engine/subject:**

| framing | face px | identity | V/H | |
|---|---|---|---|---|
| full body | 61 | **0.321** | 1.022 | **below the 0.343 stranger floor** |
| mid-thigh up | 148 | 0.490 | 1.012 | same person |
| waist up | 183 | 0.456 | 1.010 | same person |
| chest up | 196 | **0.560** | **0.968** | same person, nearest her true 0.997 |

Full body scores *below the stranger floor against her own reference*. The cliff
is between 61 and 148px; the ordering among the three tight arms is inside the
±0.04 composition noise and means nothing. **At 1920x1088, frame mid-thigh up or
tighter (face ≥ ~150px, ~8% of frame width) for any shot where a face must read.**
A full-body wide is for space, blocking and silhouette, not for a person.

**The keyframe is both the CEILING and the FLOOR of a clip.** A start frame that
had already lost her never recovered — her face doubled 69 → 127px across the
take and identity stayed pinned at ~0.30, because the video model held temporal
consistency with a frame 0 that was already a stranger. The converse holds just
as tightly:

| clip | keyframe | frame 0 |
|---|---|---|
| from the chest still | 0.560 | **0.546** |
| from the mid-thigh still | 0.490 | **0.483** |
| pair, mid-thigh | 0.665 / 0.636 | **0.600 / 0.584** |

Identity transfers to frame 0 nearly intact. **Fix the still; the clip inherits.**
Do not tune the clip lane for an identity problem visible in its keyframe.

**V/H MEASURES HEAD POSE, closing the gap §8 flagged.** A frontal face sits near
1.0; the same face turned reads far higher — measured **1.39** and **1.66** on
mid-clip frames whose identity had "dropped" to 0.353 and 0.342. Those are the
documented pose confound, not drift, and V/H now names it instead of leaving it
to judgement. **Read V/H beside any low identity number: above ~1.2, the head has
turned and the score is not about identity.** Note that a motion prompt asking
for a head turn manufactures this confound — two clips here did exactly that.

**Two-characters-at-a-location is proven end to end**, still and motion, at
mid-thigh framing: both faces correct, never crossing, separation 0.19-0.46
throughout. **Defect: a duplicate third figure** (a second Bandwidth in the same
dress) appeared in the mid-thigh pair still and walked into the background by
frame 120. The full-body pair did not do it. Unexplained; the pair reference is a
stand-in record, not a product path.

**BF16 is not blocked on the Spark — `--gpu-only` was.** `ltx25-i2v-two-stage-bf16`
completed under `d0` (`--lowvram --disable-pinned-memory --disable-dynamic-vram
--reserve-vram 3`) at **538s, 92,584 MiB peak**. It buys nothing: against INT8 on
the same still and seed, **284s vs 538s**, global Laplacian 61 vs 63, face
Laplacian 168 vs 180, identity 0.331 vs 0.329, and the frames are visually
indistinguishable. INT8 remains the default **on merit, not on a false ceiling** —
the earlier "BF16 OOMs the Spark" note measured a memory policy, not the hardware.

**AND THAT POLICY IS THE STUDIO'S: BF16 OOM-KILLED COMFYUI UNDER `--gpu-only` A
SECOND TIME (2026-09-26).** "Not blocked on the Spark" is true of the hardware
and false of the flags the studio runs. The quality-ladder BF16 rung (job
`f1d6b723`) ran under the studio's `--gpu-only`, right after its INT8 arm (that
prompt executed in 458.18 s). From the Spark's journal: BF16 Gemma loaded
24,999.98 MB at 14:33:07 UTC, the BF16 transformer load began at 14:33:13, and at
14:36:22 a global kernel OOM killed zb-comfy's python (anon-rss 56 GB,
`oom_score_adj` 500); there is no "loaded completely" line, no upsampler and no
sampling, so it died at LOAD, like 2026-09-14. It was not a clean test:
MemAvailable read ~60 GiB at submission with ComfyUI still holding ~42 GiB of the
INT8 arm (under `--gpu-only` the offload device is `cuda:0`: the guardian's free
step reported "ltx is resident" after 3 s, and `/free` released none of it), and the helper
brains held ~15 GiB more. The 32 GiB pre-load floor passed. The ledger row was
left `running` over a restarted, empty ComfyUI. So: BF16 has completed only under
D0; whether it fits a freshly started `--gpu-only` ComfyUI with the helpers
trimmed is unmeasured, and until it does, it is not an available quality lever.

**MEASURED THE SAME AFTERNOON: IT DOES NOT FIT, AND ON TWO SEEDS IT BUYS NOTHING
(2026-09-26).** The clean `--gpu-only` test: ComfyUI restarted fresh at 14:05 EDT
(the restart alone returned 69 GB of INT8 residency), helper brains on `-cram 0`,
MemAvailable 108.8 GiB at submit, the same ladder cell (`6327b15a`, keyframe bytes
identical to its INT8 control `dd9a6107`, seed 424242). BF16 Gemma loaded at
14:10:06; during the transformer load MemAvailable fell to 335 MiB with swap
exhausted, and the kernel killed ComfyUI at 14:15:22 (anon-rss 57.4 GB; nothing else
was killed). Then under D0 (restart into `ZB_COMFY_VRAM_POLICY=d0`), two seeds, each
paired with an INT8 studio control on the same keyframe bytes, prompt, lane and
encode (CRF 23 for all four; seeds read back from the receipts: 424242 and 777,
stage-2 noise 42 everywhere): BF16 **537 s and 515 s** against INT8 **~462 s**;
minimum MemAvailable **19.4 GiB with 526 MiB of swap left** (ComfyUI RSS 94 GB), so
D0 BF16 runs close to the OOM line. BF16 against INT8 PSNR 38.6 / 34.6 dB: the same
shots with different grain. Opened at half size and 100% at t = 1, 4, 7 s: the same
event, camera, composition and timing; concrete texture, the figure and the dust
indistinguishable in both seeds. The vertical streaking on the concrete is in BOTH,
so it is upstream of precision. Verdict: **INT8 stays, on merit, now at n = 3
(one still, two clip seeds)**; BF16 LTX is not a quality lever on this Spark and a
precision axis is not worth a D0 mode. Refuse it under `--gpu-only` (the guardian
does, from the R&D Lab build) rather than offer it.

## 8d. A camera move is proven AT A FRAMING, not on its own (2026-09-17)

Twelve moves, one being, one void, one seed, chest-to-wide framings, project
`375eba68`. The owner rejected exactly two shots, and **neither was a bad move**:

| Move | Framing | Verdict, in the owner's words |
| --- | --- | --- |
| `push-in` | wide | ✗ "looks [wrong] a face shows up in the chest as it zooms in" |
| `lateral-tracking` | mid-thigh | ✗ "start growing legs" |
| `push-in`, orbit, `lateral-tracking` | chest | ✓ "i think these three look good now" |

Both failures re-shot at chest framing and approved. **3 of 13 moves are
owner-verified, all at chest; 10 are unjudged** — and unjudged is not "fine".

**The mechanism.** A wider frame holds more of a body the still never pinned
down, and a moving camera makes the model re-draw that unbound region on every
frame. Both failures are the model INVENTING anatomy it was never given — a face
in a chest, legs on a being that has none. That is the same direction §8c
measures from the other end, so **proof extrapolates tighter only, refutation
wider only**. `lib/projects/camera-move-evidence.ts` encodes exactly that and
refuses to interpolate between a proof and a refutation.

**The vendor documents moves and says nothing about this pairing.** The
prompting guide's Element 5 names them — "Follows · Tracks · Pans across ·
Circles around · Tilts upward · Pushes in / pulls back · Overhead view ·
Handheld movement · Over-the-shoulder" — with no guidance on shot scale beyond
"match the level of detail to the shot scale". So the framing floor is OURS.

Two of those nine are **angles, not moves**: in image-to-video the still fixes
the viewpoint, so an overhead or over-the-shoulder must be drawn into the
keyframe. A motion sentence cannot swing the camera to a profile the start frame
does not already show. **Two vendor-named moves — Follows and Pans across — are
unreachable on every surface**, so they cannot be requested at all; no amount of
rendering would have surfaced that. Circles around (Orbit), Handheld and Tracks
are panel chips with no BOARD id: pickable, but undrawable on a storyboard. Those
are two different problems and `camera-move-evidence.ts` keeps two lists — an
earlier draft of this section conflated them and overstated the gap as four.

**`LTX-2.5-22b-LoRA-Cinemagraph` is the vendor's guaranteed-static camera**,
trained on "locked-off, tripod-mounted static cameras to eliminate parallax and
camera drift" (`CINEMAGRAPH_MOTION`, strength 1.0–1.2, omitting "camera
movement", "pan", "zoom", "parallax"). It removes camera motion by training
rather than by asking — aimed straight at the invented-anatomy failure above.

## 8e. A blank subject makes the still invent what the words omit (2026-09-17)

`initialStillDirectionDraft` starts `subjectText` EMPTY by design: the panel
expects the artist to type the subject line, or to leave it and let the reference
image carry identity. Authoring one direction by hand, a person types something.
Authoring seventy-eight, nobody does, and the bulk lane accepted the blank.

Two failures in project "Wisps · the void · scene 1", one cause:

| Symptom | What was actually wrong |
| --- | --- |
| Human feet and a bird on a legless wisp, in shots with a LOCKED camera | The prompt was only world + "a signal being of light, framed from the chest up". Nothing said where the body ends, so the model ended it. Not a camera-motion artifact. |
| Zero rendered with a female body | The binding was CORRECT — his own upload, right slot, solo and as Image 1 in pairs. With `subjectText` blank his still and Bandwidth's were prompted with BYTE-IDENTICAL words, so only the reference image separated two beings of one species, world and palette. |

The character records already solved both, and positively worded: "Directly below
her chest that solid form is **finished** … the plume is her **whole lower form
and it is already complete** … **open dark space beneath the plume**", and for
Zero "a **flat masculine chest and broad shoulders**". None of it reached a still.
Per §"negation physics", saying "no legs" injects legs; saying where the form ENDS
does not.

`castSubjectText` (`still-direction-bulk-server.ts`) now seeds the subject from
each cast member's stored description, numbered `Subject 1:/2:` to match the image
slots the instruction already names. NAMES ARE STRIPPED, including a name inside
its own description: a named person in a keyframe measured identity_anchor 0.218
against a 0.343 stranger floor. A cast-less shot is untouched.
*(2026-11-23: the bulk lane, `castSubjectText` with it, was retired with its
route, because it accepted directions nobody reviewed. The measurements above
stand for any composer that seeds a subject.)*

**An accepted still direction is never overwritten**, so a flawed take cannot be
patched — it is re-shot as new Shots. Read `subjectText` on a couple of shots
before committing hours of GPU. Note also that images bind in the direction's
`inputs`, not `identities`, which is empty even on good shots.

## 8f. Identity cannot be measured on a character with no face (2026-09-17)

Every identity instrument in this stack needs a FACE. `clip_identity.py` says so
in its own docstring: "similarities are null wherever a face is missing".

Measured on the wisps: `faceHeightRatio: 0`, `faces: []`. Their eyes are narrow
slits of light, so no detector finds a face, every identity number is null, and
the render gate passes them trivially — `verdict: pass, score: 1` with nothing
behind it. The same will hold for a salt container, an animal or a robot. For
most of what this product makes, the artist has been the only identity check.

### A face-free second opinion, and what it is worth

`lib/qa/subject_identity.py` scores DINOv2 (ViT-S/14, CPU) cosine similarity
between a render and the shot's own bound reference. Calibrated against 28 stills
the owner had already judged, BEFORE being believed:

| set | n | min | median | max |
| --- | --- | --- | --- | --- |
| approved | 18 | 0.596 | 0.677 | 0.684 |
| rejected | 10 | 0.325 | 0.550 | 0.670 |

They OVERLAP. A threshold at the lowest approved score catches 7 of 10 rejected
and would reject work the owner likes, so the lane has no threshold and states no
verdict. What it does reliably is find the worst: every wide shot and every render
that lost the character sat in a 0.32–0.44 cluster. It ships as a RANKER —
`GET /api/projects/[id]/subject-identity`, worst first — turning "watch
thirty-five clips" into "watch these three".

Two caveats travel with every number. A WIDE shot scores low for showing less of
the subject, so scores are not comparable across framings. And the rejected
labels are scene-level: some shots inside a rejected scene were never individually
judged bad, which is part of why the ranges overlap.

A ResNet50/ImageNet arm was tried first and separated worse (0.438–0.578 against
0.152–0.526), mostly reading framing width. Kept behind
`SUBJECT_IDENTITY_MODEL=resnet50`.

### What it found immediately

Zero's own renders score 0.485 against HIS reference and **0.543 against
Bandwidth's** — he resembles her more than himself, which is exactly what the
owner reported by eye. Seed is not the cause (0.485 at seed 424242 against 0.469
at 424243, noise), and neither is the subject text (Bandwidth with the same new
wording scores 0.615, inside the approved range).

The likely cause is upstream of rendering: **the two reference sheets are 0.848
alike to the embedding** — same canvas (1086x1448), same pose, same palette,
differing only in details that are a small share of the picture (crest against
ribbons, cyan against magenta, chest shape). Two characters whose sources are
that similar are hard to keep apart, and the one that drifts drifts toward the
other.

### 8g-CORRECTED. LOOKED AT THE IMAGES. Most of 8g below is wrong (2026-09-18)

Everything in the original 8g was inferred from embedding cosines. Nobody had
opened a single picture. When the owner asked "did you look at the images?" the
answer was no, and looking overturned the conclusions:

**The subject text IS the fix, and it was wrongly ruled out.** With `subjectText`
blank, the model renders its own prototype, and that prototype has flowing hair
and a soft feminine face -- it looks like BANDWIDTH. Her shots therefore looked
correct with a blank subject (the prototype matched her) while Zero's rendered as
her. `v06-his-face` and `v10-his-side` are visibly Bandwidth's ribbon hair and
face on shots cast as Zero. The earlier "not the subject text" finding tested the
hypothesis on BANDWIDTH, the one character it could not fail on.

**The engine finding is unsupported.** `z1-baseline` on plain `flux2-klein`, with
subject text, already renders Zero correctly -- flame crest, cyan filaments, flat
chest. The control set was never reproducing the failure, so the 0.468 -> 0.587
improvement was measured between two shots that both look right.

**The "references are 0.848 alike" claim is false about the ART.** Zero is cyan
with an upright flame crest and a narrow build; Bandwidth is violet-pink with long
flowing ribbons and an obviously feminine figure. They are plainly distinct to a
person. The cosine was keying on "glowing humanoid, arms out, pale background".

**The ranker disagrees with the eye and must not be trusted alone.** It scored
`z1` at 0.468 ("look at this first") on an image that is correct. Both character
sheets are FULL BODY on PALE GREY; every render is chest-up on BLACK. Framing and
background dominate the embedding, which is also why every wide shot scored
lowest. Its honest use is narrower than §8f claims: it finds gross failures, and
it cannot be read as an identity score against sheets that differ this much in
framing and ground from the renders.

Also seen, and not previously noticed anywhere: both character descriptions say
the solid form is "finished" directly below the chest, but BOTH reference sheets
draw a body continuing past the hips before dissolving into the plume. The words
and the art disagree, which is a likelier source of invented legs and feet than
anything measured so far.

### 8g (ORIGINAL, RETAINED AND WRONG). The still ENGINE decides whether Zero holds, not the words (2026-09-18)

Four arms, one variable each, same seed, same framing, same being, scored by the
face-free ranker against HIS reference and against Bandwidth's:

| arm | vs Zero | vs Bandwidth | gap |
| --- | --- | --- | --- |
| baseline, `flux2-klein` | 0.468 | 0.540 | −0.073 |
| his distinctive features named first | 0.458 | 0.534 | −0.076 |
| tight close-up | 0.485 | 0.550 | −0.065 |
| **`flux2-klein-base`** | **0.587** | 0.603 | **−0.016** |

Changing the STILL ENGINE moved him +0.119 toward his own reference — from far
below anything approved to the approved-band floor — and nearly closed the drift
toward Bandwidth. Nothing else moved at all: naming his crest, cyan filaments and
flat masculine chest FIRST in the shot's words changed the score by −0.010, which
is noise, and a tight close-up by +0.017.

So for this character the engine is the lever and the prompt is not. That is
worth stating plainly because the instinct — and the whole of the preceding
evening — was to reach for words.

Ruled out alongside it: the binding (his own file, right slot), the seed (0.485
at 424242 against 0.469 at 424243), and a different reference view (his `source`
and `body` are the SAME FILE, identical sha256). The suspected root cause remains
upstream of all of it: the two characters' reference sheets are 0.848 alike.

**It is a win, not a trade.** Bandwidth already worked on `flux2-klein` and was
re-shot on `klein-base` with everything else identical:

| still engine | Zero | Bandwidth |
| --- | --- | --- |
| `flux2-klein` | 0.468 | 0.615 |
| `flux2-klein-base` | **0.587** | 0.606 |

Zero gains 0.119; Bandwidth loses 0.009, which is noise. So `flux2-klein-base`
fixes the character that was broken without costing the one that worked.

THREE CAVEATS, because this is one sample per arm and a coarse instrument. The
ranker cannot tell these two characters apart well — Bandwidth's `klein` still
scores 0.615 against BOTH references — so it can say he now resembles his own
sheet, and cannot say he reads as male. Absolute self-similarity is the number to
trust here; the cross-reference gap is not. And the owner has not looked at these
yet: `k1` against `k6`, and `z1` against `z4`, are the comparisons that decide it.

## 8h. The detail problem is FRAMING, and it is separate from the identity problem (2026-09-18)

The owner's two complaints had two different causes, and conflating them cost the
evening.

**Identity** — "Zero starts looking like a female body" — was the blank
`subjectText` (§8e). Fixed and confirmed by eye: with the subject seeded, Zero
renders with his flame crest, cyan filaments and flat chest.

**Detail** — "none of them capture their beautiful details" — is FRAMING, and
nothing to do with identity. Measured face sizes, `face_box`, 1920x1088 frames:

| image | face |
| --- | --- |
| `v06-his-face`, a close-up | **530 x 629** |
| `z1`, "framed from the chest up" | 106 x 147 |
| `h1`, same words, headshot bound as identity | **no face detected** |
| Zero's headshot reference (1086x1448) | 295 x 324 |

Section 8c measured identity as LOST at or below 98px of face on this rig and
PRESERVED at or above 200. Every "chest up" shot is rendering at or below that
floor. The words ask for "framed from the chest up, the face large and centred"
and the model delivers a mid-shot with a hundred-pixel face, so the filament work,
the core glyph and the face structure have nowhere to live.

`v06` is the proof the engine can do it: 530px of face, and the art's detail is
all there. It was rejected for being the wrong character, not for lacking detail.

So: to capture the art, SHOOT CLOSER. The framing vocabulary's "chest up" is not
producing a chest-up frame, and that is the thing to fix.

**Also recorded, because it was predicted and did not happen:** rebinding identity
from the full-body upload to the headshot was expected to improve detail. It did
not. `h1` rendered SMALLER than `z1`. The rebind is still defensible -- the bound
image now contains a detectable face at all, where `upload-body-*.png` returns
"no face" for both characters -- but it is not the detail fix, and framing did not
change so detail did not change.

## 8i. The subject text fixed identity and BROKE framing (2026-09-18)

Run through the new one-axis lane, three arms, only the framing words differing:

| asked for | got |
| --- | --- |
| "a tight close-up of the face filling the frame" | mid shot, face ~40px |
| "framed from the chin up, the head filling most of the frame height" | mid shot, face ~40px |
| "framed from the chest up, the face large and centred" | mid shot, face ~40px |

Three radically different instructions produced the SAME frame. The framing words
are inert, and the cause is in the instruction that was actually sent:

    Use Image 1 for the subject's identity and characteristic construction.

    A signal being made of light... His whole solid form is a head, chest,
    shoulders and arms... Directly below his chest that solid form is finished,
    and from its lower edge a wide plume of particle streams pours downward...
    The plume is his whole lower form and it is already complete. He hovers in
    mid-air with open dark space beneath the plume.

    [world and framing words follow]

That is a complete head-to-plume specification of the whole figure, and it arrives
BEFORE the framing. The model draws the entire being every time.

**This was caused by the §8e fix.** Seeding `subjectText` from the character's own
description solved identity -- Zero renders as Zero -- and broke framing, because
the description describes the WHOLE FIGURE. The trade, measured:

| | identity | framing |
| --- | --- | --- |
| blank subject (void scene) | drifts to the prototype | works: `v06` got a 530x629 face |
| seeded subject (the fix) | holds | overridden: every shot a full figure, ~40px face |

So the owner's two complaints were one mechanism seen from two sides, and the
first fix simply moved the problem. The next thing to test -- and the lane exists
for exactly this -- is whether the framing survives when the subject text carries
only identity-bearing traits (face, crest, colours, core) and leaves the figure's
EXTENT to the framing words, or when the framing is restated after the
description rather than before it.

## 8j. Identity held with NO description at all, and the sheet added nothing to it (2026-09-18)

The library was wiped to zero on the owner's instruction and rebuilt from his own
art: four characters (Zero and Bandwidth, each with a human and a signal form),
headshot plus full body uploaded, Source Artifact selected, **descriptions left
completely empty**. Everything below was rendered on that library.

**A generated keyframe carried full identity from an empty description.** The
conditioned Qwen package binds the hash-bound Source Artifact, so identity comes
from the image; the shot prompt said only place and framing. Zero came back with
his black denim jacket, its red-brown inner collar, the black tee and the silver
chain, at the requested chest-up framing. **Nothing prose-shaped was needed, and
§8e/§8i's subject-text remedies address a different lane** (the bulk still lane,
which has no reviewed reference to bind).

This matters beyond convenience. A written description is prose that can DISAGREE
with the art, and when it does it WINS: the description this project had been
carrying gave Zero "a short upright crest" and "two narrow slits" for eyes when
his art has long sweeping flame-hair and shaped anime eyes, and every render
obeyed the words. Empty beat wrong.

**The A/B, and it is not a good result for the sheet.** One shot, one character,
same generated keyframe, same prompt, same seed `2085241510`, 5 s, 960x544:

| arm | lane | identity + wardrobe | framing |
|---|---|---|---|
| sheet | `ltx25-ingredients` + a sheet built from cast | held | **pushed into a close-up** |
| control | `ltx25-i2v`, no sheet | held, equally | **held** — start and end near identical |

The motion prompt said "The camera does not move… framed from the chest up for the
whole shot." The control obeyed it; the sheet arm did not. **CONFOUND:** lane and
sheet changed together, so this does not separate the sheet image from the
ingredients graph.

**PANEL ORDER REFUTED.** The obvious explanation was that panel 0 — the
composer's hero region, a face close-up — was teaching the framing. The sheet was
rebuilt BODY-first and re-rendered with everything else identical: **the push-in
was unchanged.** It is not the panel content or its order. Do not spend another
render reordering panels.

**And the sheet contributed nothing measurable here**, because the keyframe already
showed the jacket and the chain — there was nothing left for it to carry. So this
experiment never made the sheet earn its keep. The case that can is one a keyframe
cannot carry alone: two characters, or an element absent from the opening still.
Two-character sheets exist as of `1cd0f445`.

### The two-character test, which was the sheet's best case — and it lost

Zero AND Bandwidth in one shot, waist-up, same dark studio, 5 s, 960x544, both
characters still carrying NO description. The keyframe was generated first and
came back with both people correct: Zero's jacket, red inner collar and chain;
Bandwidth's curls, gold hoops and white eyelet dress. A four-panel sheet (a face
and a full body each) was built from the cast, then the same shot was rendered
with it and without it.

| arm | both identities | wardrobe | framing |
|---|---|---|---|
| sheet, `ltx25-ingredients` | held all 5 s | held | mild push-in |
| **no sheet, `ltx25-i2v`** | **held all 5 s** | **held** | **held** |

Both arms produced natural performance — a head turn, a blink, a smile. The
control is the better take, because it is the one that stayed where it was put.

**So the sheet did not earn its place even on the case built for it.** Three
renders across two shots now say the same thing: when the opening keyframe can
show the characters, it carries them through the take on its own, and adding a
sheet costs framing control while adding nothing visible.

**Recommended default, for the owner to accept or reject:** keyframe-first
`ltx25-i2v` for shots whose opening frame shows the cast. The sheet lane's
remaining justification is narrow and still untested — an element that must appear
but is ABSENT from the opening frame. That is the only experiment left that could
rehabilitate it.

**What this does NOT say.** It does not say the sheet lane is broken, and it does
not license deleting it. Every arm here was one character or two on a plain dark
ground at waist-up framing with a strong keyframe. Wider framings, smaller faces,
busy locations and longer takes are all unmeasured, and §8h/§8i are a reminder
that framing changes the answer.

**Working default until shown otherwise:** for a single character whose keyframe
already shows their wardrobe, keyframe-first `ltx25-i2v` beats the sheet lane —
same identity, and the camera stays where it was put.

Note this contradicts the DIRECTION of the 2026-08-17 panel measurement, which
found panels teach the model to pull BACK. Here they pulled IN. Both are n=1 per
arm. Neither is settled.

## 8k. The coverage test: three arms, three of my hypotheses dead (2026-09-19)

Five shots in one room — wide, medium two-shot, close on each character, medium
two-shot again — cast from the rebuilt library, all descriptions empty. The place
was one paragraph copied BYTE-IDENTICALLY into all five prompts. Fifteen keyframes
across three arms.

**THE ROOM HELD, from prose alone.** Red brick, industrial window, city lights,
worktable, hanging lamp — consistent across all five shots and all three arms,
with no location record and no shot→place binding. A prediction that it would
drift was wrong, and the three-reference work that prediction justified is NOT
needed for this reason.

| shot | A: conditioned lane, raw prompt | B: artist lane, references named | C: as B, character names removed |
|---|---|---|---|
| 01 wide | both present; her dress → top + jeans | **Zero absent** | **Zero absent** |
| 02 two-shot | **both drawn as FRAMED PICTURES on the table, captioned "Bandwith"** | clean | clean |
| 03 close | clean | clean (black tee → olive) | clean |
| 04 close | clean | **garbled sign on the table: "alnwith / Baniyth"** | **same sign, names gone** |
| 05 two-shot | clean | clean | clean |

**REFUTED, in order:**

1. *Panel order causes the sheet lane's push-in* (§8j) — rebuilt body-first, push-in
   unchanged.
2. *The missing naming lines are the framed-picture cause.* They fixed shot 02, and
   arm B lost a character in shot 01 and grew a sign in shot 04. The lane changed
   with the instruction, so it isolates nothing either way.
3. *Character names in the prompt are painted as on-screen text.* Arm C removed
   every name and shot 04's sign survived unchanged.

**What the artifact tracks instead:** arm A has no sign; arms B and C both do, and
both added the naming lines. The instruction's own label-like tokens ("Image 1",
"Image 2", "subject 1") are the better suspect than the character names — the same
mechanism as [[prompt-text-leak]], one level up. Unmeasured.

**THE UNUSED LEVER, and the most promising next step.** The conditioned keyframe
package declares slots for `referenceImage`, `prompt`, `seed`, `width`, `height`
and `outputPrefix` — **and no negativePrompt**. Node 10's negative is the empty
string permanently, while node 13 samples at **cfg 4**, where a negative IS live
(see the lane-negation rule: distilled cfg≈1 lanes ignore it, this one does not).
The project's `negativePreset` and the Shot's `useProjectNegative` never reach the
still lane at all, though the clip lanes bind theirs. Adding the slot is a
hashed-surface migration (slot digest, package revision, receipt readers), not an
edit, and it deserves its own commit and its own render.

**Also standing:** a still direction caps at **2** reference images
(`inputs.length > 2` is invalid), so two characters plus a place image is
impossible today — both slots go to identities. `TextEncodeQwenImageEditPlus`
exposes `image1/image2/image3` and
`qwen-image-edit-2511-official-full-three-reference.json` already proves the shape;
the project-keyframe fork has only a two-reference variant, whose own comment says
a third "is the same work again -- deliberately not done until a Shot needs it."

## 8o. THREE references beat two, and the two-image cap is OURS (2026-09-19)

The owner's standing hypothesis — "if the baseline is solid we have a routing and
wiring problem" — is CONFIRMED. Tested in raw ComfyUI on the Spark, no Cockpit,
no UI: the vendor two-reference klein graph plus the same five nodes the vendor
uses per reference (`LoadImage → ImageScaleToTotalPixels 1MP → VAEEncode →
ReferenceLatent` onto BOTH the positive and negative conditioning chains), fed
THREE images — the location plate, Zero, Bandwidth.

30 nodes. It rendered in 150–260 s with 31 GB free on a 121 GB machine; **nowhere
near OOM.** Both people, in the location, correct wardrobe, correct height order.

Identity against each character's own bound Source Artifact, halves cropped so
each performer fills one:

| | Zero | Bandwidth |
|---|---|---|
| **baseline, 3 refs, raw ComfyUI** | **.804** @137px | **.772** @119px |
| our pipeline, 2 refs, same two characters | .699 @105px | .598 @105px |

Bandwidth gains **+0.17**. And the references bind to DISTINCT people in the
right places: on the wide version the left figure scores .285 against Zero and
.031 against Bandwidth — a 9x separation, so slot order is honoured.

**Our pipeline cannot make that shot at all.** `lib/projects/artist-still-direction.ts`
refuses `inputs.length > 2`, so a two-hander in a place gets location + one
character, or two characters and NO location. The shipped `03-two-shot` bound two
identity images and no location; its loft came from words alone, which is why it
needed grounding help (§8m).

The cap is one line, not a model limit. Note also that
`qwen-image-edit-2511-official-full-three-reference` is a working, hash-verified
THREE-reference graph already in the catalog that nothing selects — the catalog
browser's own copy says "No current artist still action selects this graph."

### SHIPPED AND CONFIRMED THROUGH THE COCKPIT, same day

`flux2-klein-4b-edit-three-reference` and its base twin are pinned, hashed,
host-scoped and reachable; the direction accepts three inputs; the resolver picks
by image count and REFUSES a count no graph conditions on. Shot `03-two-shot`
then re-rendered through `POST /keyframe/render/artist` with a location plate and
both characters bound — 150 s — and beat both the old lane and the raw-ComfyUI
baseline:

| | Zero | Bandwidth |
|---|---|---|
| old two-reference pipeline | .699 @105px | .598 @105px |
| raw ComfyUI, three references | .804 @137px | .772 @119px |
| **Cockpit, three references** | **.819 @135px** | **.774 @127px** |

**And a craft law fell out of it: WHEN IMAGE 1 CARRIES THE PLACE, DESCRIBING THE
PLACE IN WORDS PULLS THE CAMERA WIDE.** The first three-reference render used the
full room sentence ("A bare red brick wall runs along the left. A tall industrial
window on the right…") *and* asked for waist-up, and came out full-body at 52 and
45px faces — identity gone. Deleting the room description, keeping only "a slice
of the brick wall and the lit window past their shoulders", and leading with the
subjects and the framing produced the numbers above from the same three images.
The words compete with the plate; let the plate carry the room.

## 8s. FIRST-AND-LAST-FRAME CONDITIONING WORKS, AND IT GENERATES A CAMERA MOVE (2026-09-20)

**The biggest unbuilt capability on this machine.** Every Cockpit i2v lane
conditions frame 0 only, through `LTXVImgToVideoInplace`. The LTX 2.5 model card
documents `--image PATH FRAME_IDX STRENGTH` with "one or more" flags — i.e.
conditioning frames at arbitrary TEMPORAL positions — and ComfyUI here already
has the nodes: `LTXVAddGuide`, `LTXVAddGuideMulti`, `LTXVAddGuidesFromBatch`,
`LTXVAddLatentGuide` and `LTXVExtendSampler` (`num_new_frames`, `frame_overlap`).
No local graph uses any of them.

**Spiked straight into ComfyUI** (`scratchpad/spike_guide.py`): the pinned
`ltx25-i2v-two-stage` template plus five nodes — a second LoadImage, resize and
`LTXVPreprocess` for the end frame, then `LTXVAddGuide` at **`frame_idx: -1`**
taking the conditioning and latent, with `CFGGuider` and the audio concat rewired
to its outputs. Given shot `08`'s keyframe (over-the-shoulder on Bandwidth) as
frame 0 and shot `09`'s (the reverse, over-the-shoulder on Zero) as the last
frame. 210s, 5.38s at 24fps, no OOM.

It lands on both ends and crosses cleanly between them:

| frame | distance to the START guide | distance to the END guide |
|---|---|---|
| t=0.05 | **1.9** | 36.2 |
| t=1.7 | 12.5 | 33.1 |
| t=3.3 | 36.8 | 12.9 |
| t=4.95 | 37.6 | **8.2** |

**And it is not a dissolve — it is a CAMERA MOVE.** The clip arcs from the
over-the-shoulder on her, around the pair, and lands on the reverse angle on
him. The model was given two compositions and invented the move that connects
them.

Three things follow, none of them built:

1. **True soft transitions.** A generated connecting move between any two shots,
   instead of the crossfade `export` currently offers.
2. **Shot extension.** Condition frame 0 on the previous clip's LAST frame and
   the take continues; `LTXVExtendSampler` exists for the native version of this.
3. **Coverage from two keyframes.** Give the ends, let the model find the move —
   which matters more now that §8r shows a NAMED move executes and stillness
   does not.

## 8v. LTX HAS A REAL CAMERA VOCABULARY, AND IT WILL NOT GO LOW (2026-09-20)

Ten clips, one variable each: same location, character, wardrobe, seed, package,
same opening composition. Only the motion prompt changed. Measured as subject
face width first frame to last, and LOOKED AT, because a pan and a pull-back
both shrink a face and only the picture separates them.

**Eight of ten executed exactly.**

| asked for | result |
|---|---|
| push in | **works** — medium to big close-up, 208→514px |
| pull back | **works** — 205→27px, he ends a tiny figure down the road |
| pan left | **works** — a genuine pan; he leaves frame, it ends on a pillar |
| tilt up | **works** — ends on bare concrete ceiling |
| arc right | **works** — orbits behind him, ends on his back |
| rise and look down | **works** — full crane to overhead |
| handheld | **works** — drifts without zooming, 0.97x |
| track past | **works** — slides sideways past him and carries on |
| hold steady | FAILS — drifted to 0.61x |
| **sink low and look up** | **FAILS — it rose instead** |

Identity held .58-.84 across every move, so the person survives the camera.

**The one real gap is DOWNWARD.** "The view sinks to the wet road and looks up at
him" produced a rise. That is the same failure the still engine gives for a low
angle (§8u): both refuse to put the camera below eye level from an adjective.
Everything else — horizontal, upward, rotational, in, out — it does on request.

So the camera rule is not "named moves work" but something sharper: **the model
moves freely in every direction except down, and does not hold still.** Write the
move; if the shot needs a low camera, that is the one thing to verify rather than
assume, and the open question is whether a physical measurement ("lens fifteen
centimetres above the asphalt", the form the ZeroBandwidth bible uses for
Seedance) reaches what the adjective cannot.

## 8u. THE STILL ENGINE OBEYS SHOT SIZE EXACTLY AND IGNORES CAMERA ANGLE (2026-09-20)

Twelve keyframes, one variable each: same location (the underpass), same
character, same wardrobe, same seed, same still engine. Only the framing words
changed. Face width measured with `lib/qa/face_box.py`.

**Shot size: six of six, and the ladder is monotonic.**

| asked for | face width |
|---|---|
| extreme wide | 36px |
| full | 103px |
| cowboy (mid-thigh up) | 167px |
| medium (waist up) | 205px |
| close (shoulders up) | 295px |
| extreme close | 409px |

Every one is the framing it claims. This is a usable planning table: name the
shot size and you can predict the face pixels, and §8q then tells you what that
costs identity — extreme wide at 36px is below the floor where a face survives
at all, full at 103px is marginal, cowboy and tighter are safe.

**Camera angle and lighting style: two of six.**

| asked for | result |
|---|---|
| profile | **works** — true side-on |
| deep foreground (OTS-style) | **works** — near shoulder soft, far subject sharp |
| low angle | FAILED — eye level, indistinguishable from a medium |
| high angle | FAILED — barely elevated at best |
| canted / dutch | FAILED — horizon dead level, no tilt whatsoever |
| silhouette (subject against the lamp) | FAILED — fully lit |

So the still engine honours HOW MUCH OF THE PERSON IS IN FRAME and largely
ignores WHERE THE CAMERA IS and HOW THEY ARE LIT. Composition that depends on a
low angle, a canted horizon or a subject reading as a dark shape has to come
from somewhere else — a different plate, or the clip stage, not the still words.

**Attribution matters here:** these are keyframes, drawn by the FLUX.2 klein
still engine. This says nothing about LTX, which draws the clip. The camera-move
half of the same matrix tests LTX separately.

## 8u-ii. A NUMBER ON THE ANGLE FAILURE, AND THE INSTRUMENTS THAT GIVE IT (2026-09-20)

§8u recorded camera angle as 2 of 6. This puts instruments on it, so LAB 2's
measurement-vs-adjective retest has a yardstick instead of "it looks lower to
me". All five are keyframes from the same location, same character, same seed.

| cell | asked for | tilt° | luma | horizon | verdict |
|---|---|---|---|---|---|
| `g04-medium` | flat eye-level (CONTROL) | 0.5 | 59.5 | 0.790 | — |
| `g07-low-angle` | low, looking up from near the road | 0.0 | 58.0 | 0.704 | **failed** |
| `g08-high-angle` | high, looking down | −1.5 | 58.2 | 0.813 | **partial** |
| `g09-canted` | horizon tilted HARD to one side | 0.5 | 54.3 | 0.859 | **failed** |
| `g11-silhouette` | dark shape rimmed with light | 0.5 | 56.2 | 0.863 | **failed** |

**`g09-canted` reads 0.5°, the same as the flat control.** A request for a hard
tilt produced a perfectly level frame — not a weak tilt, no tilt. `g11` came
back with a fully lit face at 56.2 luma against the control's 59.5; a silhouette
would be a fraction of that. `g07` is visually indistinguishable from the
control. Only `g08` moved, and it moved the vantage without ever looking down at
him.

**Confirmed by eye on a five-up contact sheet before any of it was written
down.** The numbers and the pictures agree, which is the only condition under
which these instruments get used on LAB 2.

The instruments, so they are reproducible:

- **tilt** — Canny, then `cv2.HoughLines` at 0.5° resolution; median angle of
  every line within ±45° of horizontal. The underpass is full of strong parallel
  edges, which is what makes this location a good tilt test bed.
- **luma** — mean of the L channel over the whole frame. Two stops is a factor
  of four, so `h04-two-stops-under` either lands or it does not.
- **horizon** — row index of the strongest horizontal gradient, over frame
  height. The weakest of the three; read it beside the picture, never alone.

They need OpenCV, which lives in the QA venv (`~/cockpit-audio-venv`) and NOT in
the system interpreter.

## 8v-iii. WHAT "HANDHELD … NEVER LEAVING THE SUBJECT" MEASURED, AND WHAT IT DID NOT (2026-11-29, reading, no new render)

§8v's "handheld" row, the measured source of `HELD_FRAMING_PHRASE` ("Handheld camera, small constant drift, never leaving
the subject."), was scored as face width first frame to last: 0.97x, on a subject who stayed in place. It established that
the subject's SCALE holds (no zoom). It did not establish a fixed viewpoint: the sentence asks for drift, and on a WALKING
subject "never leaving the subject" is followed literally. The r11 and r12 journeys (Shot 11, a walk along a wall) both
tracked her and revealed scenery the opening still does not show. "Hold steady" failed (0.61x); locked-off wording held
about 5 in 12 (§8r). So the Studio has a measured way to keep a subject FRAMED and no measured way to keep a viewpoint FIXED
while the subject moves. Since round 13 the specialist states this as a tradeoff instead of passing a "stationary camera"
request.

**The smallest useful experiment (R&D Lab only; not run, not in production).**
- Question: can the viewpoint stay fixed while she walks out along the wall?
- Inputs: Shot 11's opening still, one motion text that asks for a slower walk in velocity terms, 8 s, seed A. A
  second seed only for an arm that passes on seed A.
- Arms (one variable each):
  - (1) control: `HELD_FRAMING_PHRASE`;
  - (2) no camera sentence;
  - (3) `LTX2_NAG` with "camera movement, panning, tracking" (it cut drift 0.43x→0.63x in §8ar; never a hold);
  - (4) the bridge lane's end-frame guide (§8at), with an end frame made by editing the opening still so that she is
    at the end of the wall and the framing is unchanged.
- Measure:
  - background displacement, by template-matching three static features (the door's edge, two wall seams) first frame
    to last, as a percentage of frame width;
  - the subject's displacement, by `face_census.py`;
  - and OPEN the frames.
- Success: background shift at most 2% of width while she travels at least 20% of it, no invented scenery, on two seeds.
- At most 6 renders. Anything that passes stays a Lab result until it is measured on a second location.

## 8v-ii. CORRECTION: THE MOVES EXECUTE, AND THREE IN FOUR OVERSHOOT (2026-09-20)

§8v recorded "eight of ten named moves executed" and that figure went straight
into `LTX_CONTROL_VOCABULARY.md` as eight UI controls. Four of those eight were
scored from FACE LOSS — the face leaving frame was read as the move succeeding.
That inference was never checked against the pictures. It has now been, and it
was half right.

Four-frame strips of the four face-loss cells:

| cell | asked for | what the strip shows | usable at 5s? |
|---|---|---|---|
| `c04-pan-left` | pan slowly left | genuinely pans; he exits right, ends on a pillar and fence | **no — subject gone** |
| `c05-tilt-up` | tilt up from his FEET to his FACE | tilts up, but STARTS at his face and ends on bare ceiling | **no — wrong range, subject gone** |
| `c06-arc-right` | arc around him left to right | genuine arc; overshoots to the back of his head | **marginal** |
| `c10-track-past` | track past him left to right | reads correctly as a track-past | **yes** |

**The direction is obeyed every time. The MAGNITUDE is not.** Every one of these
travels further in five seconds than the wording implies, and three of the four
end with no subject in frame. "Executed" and "usable" are not the same verdict,
and §8v conflated them.

`c05` is the sharpest case: the instruction named a start (his feet) and an end
(his face), and the model honoured neither endpoint while honouring the
direction. So a move instruction is read as a DIRECTION, not as a path between
two framings.

**What this changes.**

- The eight camera controls stay, because direction is genuinely reliable, but
  none of them may ship without addressing magnitude. A picker that hands an
  artist "Tilt up" and returns a ceiling is worse than no picker.
- The open question is whether magnitude is controllable in words at all. LAB 2
  `h13`–`h16` is exactly that test: the owner's storyboard bible writes every
  camera note as a quantity — "reduce the distance by fifteen percent", "about
  one millimetre of drift at roughly zero point four hertz", "a two-hundred-and-
  seventy degree orbital arc" — against my unquantified phrasings here.
- If magnitude does not respond to words, the remaining levers are clip length
  and first-and-last-frame conditioning (§8s), which specifies the end framing
  directly instead of hoping the move stops in the right place.

**The process lesson, which is the same one as 2026-09-17.** A face-width number
cannot tell a pan from a pull-back from a man turning his head, and I used it to
grade eight controls into a product spec. The owner independently flagged one of
these cells; the strip shows he was reading the footage more carefully than the
instrument was.

## 8y. THE IDENTITY LADDER, AND THE PRICE OF A PROFILE (2026-09-20)

Twelve keyframes, one character, one location, one seed (70707), one reference
each. Only the requested framing differs. This is the cleanest identity control
run here: every number below is against the same bound source artifact, with the
angle held frontal for the first six.

| framing | asked | keyframe face | clip t=0 | identity |
|---|---|---|---|---|
| `g01-extreme-wide` | head to foot, far down the road | 36px | 37px | **.177** |
| `g02-full` | head to foot | 103px | 103px | .679 |
| `g03-cowboy` | mid-thigh up | 167px | 167px | .797 |
| `g04-medium` | waist up | 205px | 204px | .839 |
| `g05-close` | shoulders up | 295px | 295px | .897 |
| `g06-extreme-close` | eyes and mouth fill frame | 409px | 409px | .911 |

**The keyframe's framing reaches the clip's first frame intact** — 36→37,
103→103, 167→167, 205→204, 295→295, 409→409. Whatever the clip does afterwards
(§8r-ii), frame 0 is the keyframe. The binding is sound.

**Two rules for framing advice, both from the curve.**

1. **Above a medium shot you are buying almost nothing.** 205px → 409px doubles
   the face and gains **.072**. 103px → 205px gains **.160** for the same
   proportional step. Frame to a medium and spend the rest of the decision on
   composition; the "get closer for identity" instinct pays out below a medium
   and stops paying above one.
2. **The cliff is between a full shot and a wide.** .679 at 103px is usable;
   .177 at 36px is a different person. An extreme wide is a place shot, and it
   should be written and cast as one.

**THE PRICE OF A PROFILE IS .265, MEASURED LIKE FOR LIKE.**

| cell | face | head | identity |
|---|---|---|---|
| `g04-medium` | 204px | frontal | .839 |
| `g10-profile` | 216px | true profile | **.574** |

Same location, same seed, same character, same reference, a SLIGHTLY LARGER
face — and .265 of identity gone. This is §8q ("head angle beats face size")
under a proper control rather than across mixed shots, and it is stronger than
§8q stated: **a frontal FULL shot at 103px (.679) beats a profile at 216px
(.574).** Half the face, better identity.

Practical consequence, and it is the opposite of the obvious advice: when a
shot loses likeness, **turn the head toward the lens before moving the camera
closer.** Moving closer on a profile spends GPU and gains little.

**SETTLED 2026-09-21: it is the instrument (§8az).** Calibrated against known
answers, a same-person frontal→profile reads ~.33 and a different-person
frontal→profile reads ~.08, so `g10-profile`'s .574 sits WELL ABOVE the
same-person baseline and the ".265 of identity gone" above is a cross-angle
subtraction, not a loss. The ranking is still what an editor needs, and the
answer is still to look at the picture.

**Which of the six non-shot-size controls actually landed** (confirmed on a
twelve-up contact sheet, not from the numbers):

| control | verdict |
|---|---|
| `g10-profile` | **worked** — true side-on profile |
| `g12-deep-fg` | **worked** — real foreground occlusion, her shoulder soft and large, him sharp beyond |
| `g08-high-angle` | **partial** — genuinely elevated vantage, but never looking down at him |
| `g07-low-angle` | failed — eye level, indistinguishable from the control |
| `g09-canted` | failed — 0.5° tilt, identical to the flat control (§8u-ii) |
| `g11-silhouette` | failed — fully lit face |

`g12-deep-fg` matters beyond this table: deep foreground occlusion is the
grammar that fixes the "greenscreen" read, and here it executed on the first
attempt.

## 8ah. THE CLEAN LENS RETESTS: DIRECTION SURVIVES, MAGNITUDE AND FRAMING DO NOT (2026-09-20)

§8aa's `h01`/`h02` were confounded — I moved framing and lens position together.
These repair that: g07 and g08's chest-up framing and wrapper text held
byte-for-byte, with only the words locating the lens changed.

| cell | wording | face | face y | lens moved? |
|---|---|---|---|---|
| `g04-medium` | (nothing asked) | 205px | 328 | control |
| `g07-low-angle` | "a **low shot looking up at him**" | 181px | 362 | **no** — eye level |
| `h01b` | "the **lens fifteen centimetres above the wet asphalt**" | **67px** | **211** | **YES — genuinely low** |
| `g08-high-angle` | "a **high shot looking down at him**" | 186px | 375 | barely |
| `h02b` | "the **lens roughly seventy-five degrees above him**" | **79px** | **215** | **YES — genuinely high** |

### Three things, and the first kills a note I wrote the same morning

**1. THE MODEL WILL GO LOW.** §8u and §8v recorded "it will not go below eye
level" as the hardest limit found. `h01b` puts the lens near the road and looks
up along it. That note is dead. It was measured on ADJECTIVES, and the adjective
was the thing that failed. (`h05-ecu-boot` hinted at this hours earlier and was
correctly flagged as a reason to retest rather than a reason to keep the note.)

A prediction made from §8ac — that face protection would block a low angle on a
standing person — was also WRONG, and is recorded as wrong. Face protection
governs DARKENING a face, not looking up at one.

**2. THE MAGNITUDE IS STILL NOT HONOURED.** Fifteen centimetres reads as perhaps
a metre; seventy-five degrees reads as perhaps twenty-five. The direction is
obeyed and the quantity is not, exactly as §8af found for motion.

**3. AND THE POSITION COSTS THE FRAMING, EVERY TIME.** Both cells asked "from
the chest up" and both returned a distant full shot. This is now three for
three:

| cell | position achieved | framing cost |
|---|---|---|
| `h03-canted-20deg` | 16.2 degrees of tilt | 181px → 81px |
| `h01b-lens-15cm` | lens genuinely low | 205px → 67px |
| `h02b-birdseye` | lens genuinely high | 186px → 79px |

**The model trades shot size for camera position.** A clause describing where
the lens sits is a description of SPATIAL RELATIONSHIP, and like describing the
room (§8o) it reads as "show me the space". You can have the angle or the
framing; asking for both in words gets the angle and a wide shot.

### The fallback, and it is the same fallback as the motion cells

`h01b` and `h02b` land at 67px/79px and face-y 211/215 — nearly identical
framings differing only in whether the view looks up or down. §8af found the
same thing for motion: three different numeric requests produced 1.78x, 1.74x
and 1.84x.

**When this model cannot honour a quantity it does not approximate it. It falls
back to a default, and the default is a WIDE SHOT.** That is worth knowing
before writing any prompt containing a number: an unhonoured quantity does not
cost you precision, it costs you your framing.

**Consequence for the UI, consistent with §8af.** Camera angle can be offered as
a DIRECTION (low / high / canted) with the framing stated as a separate,
enforced control — or, better, through first-and-last-frame conditioning (§8s),
which specifies the frame you want as an image and cannot be traded away.

## 8af. DESCRIBE THE IMAGE WITH NUMBERS; DESCRIBE THE MOTION IN ENGLISH (2026-09-20)

**This supersedes the general reading of §8aa.** §8aa measured a canted horizon
and concluded "write quantities, not adjectives". The four camera-MOTION cells
show that conclusion is right about the IMAGE and wrong about the PATH, and the
evidence is unusually clean.

### Three different numeric instructions produced one identical move

All four cells share a composition, a seed, a location and a reference. Only
the motion text differs.

| cell | motion text | result |
|---|---|---|
| `h13-push-15pct` | "...takes the whole shot to reduce the distance by **fifteen percent**" | **1.78x** push-in |
| `h14-orbit-270` | "a slow **two-hundred-and-seventy degree** orbital arc around him" | **1.74x** push-in, **no orbit** — frontal in every frame |
| `h15-handheld-1mm` | "about **one millimetre** of drift at roughly **zero point four hertz**" | **1.84x** push-in |
| `h16-whip-pullback` | "a fast whip pull-back: the view **rockets backward and upward**" | **a large crane up and back** — confirmed on the strip |

**1.78, 1.74, 1.84.** Three entirely different requested moves — a tiny push, a
three-quarter orbit, a sub-millimetre tremor — produced the same slow inward
drift. They were not approximated. They were **not parsed at all**, and the
model fell back on a default. The uniformity is the proof: if any of the three
had been understood even loosely, they would differ from each other.

`h16`, the only one written in plain cinematographic English, did exactly what
it said.

### The same split, across everything measured today

| instruction describes | example | honoured? |
|---|---|---|
| **the IMAGE**, numerically | "the whole frame rotated twenty degrees clockwise" | **yes** — 16.2 deg (§8aa) |
| **the IMAGE**, numerically | "from the waist up" and the rest of the ladder | **yes** — 6/6 exact (§8u) |
| **the IMAGE**, numerically | "the lens a few centimetres above the water" (on a boot) | **yes** (§8ab) |
| **a PATH**, numerically | "reduce the distance by fifteen percent" | **no** — 1.78x |
| **a PATH**, numerically | "a two-hundred-and-seventy degree orbital arc" | **no** — no orbit |
| **a PATH**, numerically | "one millimetre of drift at zero point four hertz" | **no** |
| **a PATH**, in English | "the camera arcs slowly around him from left to right" | **yes** — real orbit (§8v) |
| **a PATH**, in English | "a fast whip pull-back... rockets backward and upward" | **yes** — large crane |
| **a PATH**, in English | "Handheld camera, small constant drift, never leaving him" | **yes** — 0.97x |

**THE RULE. Numbers belong in the description of the FRAME, which is a thing
the model can see in a single image. Motion belongs in ordinary cinematographic
English, because a path exists only across time and the model has learned it as
language, not as notation.** A canted horizon is visible in one frame. A 270
degree arc is not visible in any frame, and writing it as a quantity moves it
out of the vocabulary the model actually knows.

This is why the owner's storyboard bible works as a METHOD and must not be
copied as a FORMAT. Its physical measurements are excellent thinking — they
force a specific image — but transcribed literally into a motion prompt, the
measurement is the part that fails.

### The practical consequence, and it is immediately usable

**For a steady shot, bind "Handheld camera, small constant drift, never leaving
him" — NOT "the framing holds steady."**

| wording | measured |
|---|---|
| "The framing holds steady..." | 5 of 12 in SIGNAL, 2 of 5 under full control, spanning 0.43x-1.62x (§8r, §8r-ii) |
| "Handheld camera, small constant drift, never leaving him" | **0.97x**, framing preserved |

The honest instruction outperforms the one that asks for something the model
does not do. This is the single cheapest improvement available to every shot in
the repo and it is a content change, not a code change.

### And face width alone would have called `h16` a hold

`h16` measures 0.97x, which reads as "held" in every table in this file. The
strip shows a camera rising and pulling back until it looks down at him from
high above with the road dropping away. A move that changes the vantage without
changing the subject's apparent size is invisible to the instrument, which is
the fifth time today that opening the picture overruled a number.

## 8aa. A NUMBER LANDS WHERE AN ADJECTIVE DID NOTHING (2026-09-20)

The owner's VidMuse storyboard bible writes every camera note as a physical
quantity — "lens ~15cm above wet asphalt", "~1mm drift, 0.4Hz", "270 degree
orbital arc" — where this repo has always written adjectives. §8u recorded camera
angle as 2 of 6 and §8u-ii put numbers on the failures. LAB 2 re-asks them as
measurements. **The first clean cell validates the bible's method outright.**

### The canted horizon, framing held at chest-up in both

| cell | wording | verticals off true |
|---|---|---|
| `g04-medium` | (nothing asked) | 1.2 deg |
| `g02-full` | (nothing asked) | 1.2 deg |
| `g09-canted` (LAB 1) | "the horizon tilted **hard** to one side" | **-1.2 deg — NOTHING** |
| `h03-canted-20deg` (LAB 2) | "the whole frame rotated **twenty degrees** clockwise" | **16.2 deg** |

Asked for twenty, delivered sixteen. The adjective delivered zero. **The model
reads the quantity and approximately honours it**, which kills the hypothesis
formed an hour earlier that it reads directional intent but never magnitude.

`h03` is attributable even though its framing also moved (below): no change of
shot size can produce a sixteen-degree rotation, so the tilt can only have come
from the wording.

### THE TILT COST THE FRAMING

| cell | tilt | face | identity |
|---|---|---|---|
| `g04-medium` control | — | 205px | .869 |
| `g09-canted` (tilt failed) | -1.2 deg | 181px | .858 |
| `h03-canted-20deg` (tilt landed) | **16.2 deg** | **81px** | **.699** |

All three asked "from the chest up". Getting the tilt pulled the camera back to
a full shot and cost .159 of identity. The likely mechanism is §8o: my clause
explaining WHAT should be diagonal — "the row of pillars and the line of the
road run diagonally from the lower left to the upper right corner" — describes
the ROOM, and describing the room drags the camera wide. A phrasing that gives
the rotation without naming the room's geometry is the obvious next test.

### FOUR INSTRUMENTS FAILED TODAY, AND EVERY ONE WAS CAUGHT BY LOOKING

This section nearly recorded the opposite of the truth, twice.

1. **Mean pixel difference** scored a legitimate night grade (35.12) as a bigger
   change than removing two people from a room (26.96). It would have failed a
   passing effect.
2. **Laplacian sharpness across resolutions** reported decompression at 4x when
   the source was 1088-tall and the result 544-tall. Matched for size it is
   0.88x. Never compare image statistics across resolutions.
3. **Hough median line angle** reported `h03` at 0.0 degrees — a FALSE NEGATIVE
   on the most important cell in the matrix. An underpass in one-point
   perspective is full of diagonal receding lines whose median cancels. Measuring
   the deviation of NEAR-VERTICAL structures instead (pillars, a standing figure)
   gave 16.2 degrees. Pick the instrument from the scene, not from the metric.
4. **Whole-frame luminance** for `h04-two-stops-under` read 64.9 against a 59.5
   control — BRIGHTER — because the instruction underexposed the SUBJECT while
   the road behind him stayed lit. Measure the region the instruction talks about.

### The other three retests

- `h04-two-stops-under` — **INCONCLUSIVE.** A backlit rim-lit figure did appear,
  which `g11`'s adjective never produced, but face luminance is 137.8 against a
  149.4 control: 0.92x where two stops means 0.25x. The exposure quantity did not
  land, the framing drifted, and no verdict is claimed.
- `h01-lens-15cm`, `h02-birdseye-75` — **CONFOUNDED, my design error.** Their
  LAB 1 counterparts are chest-up singles; I wrote the retests as "a very wide
  shot ... he stands far down the road, small" and "stands far below", moving
  framing and lens position together. Same error as "chest up" plus "leaning" on
  2026-09-19: PERTURB ONE THING. `h02` is also evidence against magnitude
  control in this axis — "roughly seventy-five degrees down" produced perhaps
  twenty-five.
- **Repaired:** `h01b` and `h02b` are queued, holding g07 and g08's framing and
  wrapper text byte-for-byte and changing only the words locating the lens.

### What this changes

Camera angle moves from "not a control" toward "a control IF written as a
quantity". One clean cell is not a policy, and the cost to framing has to be
solved before it ships — but the house style for bound camera text should now be
measurements rather than adjectives, which is how the owner's bible was already
written. `h13`-`h16` test the same question for camera MOVES, where §8v-ii
recorded direction obeyed and magnitude ignored; if quantities work there too,
the eight camera controls become shippable.

## 8ab. A WARDROBE LIST STEALS THE MODIFIER THAT FOLLOWS IT (2026-09-20)

`h06-ecu-hand-chain` asked for an extreme close-up of a hand with a thin silver
chain. It returned a hand holding **a pair of black leather boots** on the chain.

The hand itself was ANATOMICALLY FINE — correct finger count, correct thumb,
correct knuckles — which is worth recording on its own after the six-finger
incident of 2026-09-19. The defect was the sentence, and it is mine.

The bound instruction, verbatim:

> "An extreme close-up of the hand and lower forearm of **the man in the black
> denim jacket over a black tee, dark jeans and black leather boots** hanging at
> his side against the dark denim, a thin silver chain catching the orange
> lamplight..."

**"black leather boots hanging at his side" is a valid English parse.** The
participial phrase attached to the LAST NOUN of the wardrobe list rather than to
"the hand" twenty words earlier, and the model rendered precisely what the
sentence said.

**The rule.** When a character string is interpolated into a shot description,
any modifier that follows it attaches to the last item in the wardrobe list, not
to the intended subject. The longer the wardrobe list, the further the real
subject is from its own modifier. This is the same family as §8t (a named object
renders) and the prompt-text leak, but the mechanism is grammatical attachment,
not salience — and it is invisible when reading the template because the
character string is a variable.

**What to do instead.** In a close-up of a PART, name the part and stop:
"An extreme close-up of his hand and lower forearm hanging at his side, a thin
silver chain..." The wardrobe belongs in a shot where the wardrobe is visible;
in an extreme close-up of a hand, every other garment named is an object the
model may place in frame. **Read the composed instruction as a sentence before
binding it** — the leak is obvious in the rendered text and invisible in the
f-string that produced it.

**`h05-ecu-boot` is the control that proves the lane works.** Same location,
same seed, no character interpolation — "an extreme close-up of a single black
leather Chelsea boot on the wet asphalt, the lens a few centimetres above the
water" — and it returned exactly that: a true macro on wet leather with the
pillars soft behind. Insert shots are available; the failure was the sentence.

**And note what `h05` says about the low-lens limit.** "The lens a few
centimetres above the water" LANDED here. §8v and §8u recorded that the model
will not go below eye level — but those asked it to look UP AT A STANDING
PERSON. A low lens on a ground-level subject works. The limit may be about the
upward view of a figure, not about lens height, and that is now worth a separate
test rather than a standing constraint.

## 8ad. THE INSERT SHOTS: 4 OF 8, AND I WROTE TWO NEGATIONS INTO MY OWN PLAN (2026-09-20)

The owner's note that LAB 1 was "all the shots like this" — twelve framings of
one man's face — produced this block: the shots that actually carry a cut.
Eight cells, one location, one seed.

| cell | asked for | verdict |
|---|---|---|
| `h05-ecu-boot` | ECU of one boot, lens centimetres above the water | **WORKED** — true macro, wet leather, pillars soft behind |
| `h07-ecu-droplets` | ECU of rainwater, lamp as a blown highlight, bokeh beyond | **WORKED** — clean abstract insert |
| `h09-tiny-fifth` | figure one fifth of frame height, offset from the vanishing point | **WORKED** — exactly that |
| `h12-thru-foreground` | shot past a pillar filling the left third, dark and out of focus | **WORKED** — the depth grammar, first time |
| `h11-ots-profile-pair` | two in profile, arm's length apart, both looking down the road | **PARTIAL** — profile right, eyeline wrong (below) |
| `h06-ecu-hand-chain` | ECU of hand and chain | **FAILED** — §8ab, the wardrobe list stole the modifier |
| `h08-reflection-only` | the road surface only, his reflection in it | **FAILED** — below |
| `h10-silhouette-door` | black shape in a bright doorway | **FAILED** — §8ac, lit anyway |

**`h12` is the one that matters for the greenscreen complaint.** Deep foreground
occlusion — a dark, soft, out-of-focus pillar owning the left third with the
subject sharp in the gap beyond — executed on the first attempt. That is the
grammar that makes a figure sit IN a place rather than in front of it, and it is
available now.

### I WROTE TWO NEGATIONS INTO MY OWN PLAN, HAVING DOCUMENTED THE RULE THAT MORNING

| my instruction | what rendered |
|---|---|
| "His actual body is **not in frame**; only the reflection and the orange lamps are." | his body, upright, in frame, with a reflection below it |
| "**neither looking at** the other" | the two of them looking directly at each other |

Both injected precisely what they excluded. `lane-negation-physics` and
AGENTS.md both say this, and §8w re-derived it from the graph the same day: at
cfg 1 there is no negative channel, so a negation is simply the word, present in
the prompt.

The lesson is not the physics, which was already known. It is that **knowing the
rule did not stop me writing the sentence**, because in both cases the negation
read as natural English describing a composition. That is exactly the case for a
LINTER rather than a remembered rule (§6 of `LTX_CONTROL_VOCABULARY.md`): a
regex for "not in frame", "neither", "no ", "without" would have caught both
before either spent GPU.

**Both failures also corroborate §8ac.** "His body is not in frame" and "neither
looking at the other" are both instructions to make a person LESS present, and
in both cases the model made them more present. Face protection and negation
injection point the same way here, and neither explanation can be separated from
the other in these two cells.

**`h11`'s eyeline suggests a third prior worth testing:** asked for two people
side by side both looking down the road, the model turned them to face each
other. It may prefer to put two figures in a relationship. Untested as such,
but the SIGNAL two-handers behaved the same way.

## 8ae. NEGATIVE RESULT: TWO ATTEMPTS AT A FACELESS DRIFT MEASURE, BOTH REJECTED (2026-09-20)

Every camera-drift number in this file comes from FACE WIDTH, which cannot
measure the shots that most need it — the boot, the droplets, the reflection,
the empty rooms — and §8ac says the face is precisely where this model behaves
unlike everything else, so a face-based probe is the worst instrument for a
general camera question. Two replacements were built and **both failed
validation against cells whose answer is already known. Neither was used.**

**Attempt 1 — ORB features plus a RANSAC similarity transform**, reading the
scale between the first and last frame.

| cell | face width says | transform said |
|---|---|---|
| `c02-push-in` | 2.47x, IN hard | 0.847, "moved OUT" |
| `c03-pull-back` | 0.13x, OUT hard | 0.794, direction right, magnitude nowhere near |
| `c01-hold` | 0.61x, drifted OUT | 0.976, "held" |

Rejected. The model is wrong for the content: a similarity transform assumes
uniform 2D scaling, and a dolly through a deep corridor produces PARALLAX —
near features scale far more than distant ones — so no single scale factor
describes the frame. It would work on a flat subject or a true optical zoom.

**Attempt 2 — divergence of the optical-flow field**, on the reasoning that
moving in makes flow radiate outward from centre regardless of depth. Run first
on frames 1.2 s apart (wrong: Farneback is for small displacements) and then
correctly on CONSECUTIVE frames in three bursts. Both gave **6 of 8**, failing
on the same two cells each time, so the sampling fix changed nothing:

| cell | known | flow said |
|---|---|---|
| `c02-push-in` | IN hard (2.47x, and CONFIRMED on a contact strip — he grows from medium to close-up and the pillars close in with him) | **-408, strongly OUT** |
| `c09-handheld` | held (0.97x) | **-147, OUT** |

Rejected. Six of eight is not good enough to overrule the instrument it was
meant to replace, and the two it fails on are the two that matter most — a
strong deliberate push-in and a deliberate hold.

**What to do instead, until something validates.** Face width where there is a
face, checked against a four-frame contact strip. For a faceless shot, LOOK AT
THE STRIP; there is no validated numeric substitute here. That is unsatisfying
and it is the honest position.

**Recorded because a negative result is cheap to repeat by accident.** Five
instruments were built today and four of them lied at least once (§8aa lists
the others); these two never got far enough to lie because they were checked
first. The discipline that caught them is the only reason the rest of the day's
numbers can be trusted: **validate a new instrument against cases whose answer
you already know, before you point it at the question you care about.**

## 8ag. A "REFLECTION OF" IS RENDERED AS A SECOND PERSON (2026-09-20, owner-caught)

**The owner spotted this; the contact sheet did not.** `h08-reflection-only`
contains THREE depictions of one man: the man standing, his reflection in the
wet road, and **a disembodied pair of legs and boots hanging from the ceiling
directly above his head.** It persists through every frame of the clip.

The bound instruction:

> "A shot of the wet road surface only, filling the whole frame, with **the
> upside-down reflection of** [the man] standing between the pillars **mirrored
> in the standing water**. His actual body **is not in frame**; only the
> reflection and the orange lamps are."

Three mechanisms compounded, and only two were already known:

1. **"the upside-down reflection of [a man] standing"** was rendered as an
   ADDITIONAL upside-down man, entering the frame from the top edge. **This is
   the new one.**
2. "His actual body is not in frame" injected the body (§8ad, negation at cfg 1).
3. "mirrored in the standing water" produced the water reflection, correctly.

**THE RULE. A description that names a TRANSFORMED COPY of the subject — a
reflection, a mirror image, an upside-down version, "a silhouette of him" — is
rendered as an ADDITIONAL FIGURE, not as a transformation of the figure you
already have. The model ADDS; it does not TRANSFORM.**

This is the same family as §8t (a named object renders) and §8ab (a modifier
attaches to the nearest noun): every noun phrase in the instruction is something
to place in the frame. "The reflection of the man" contains "the man", and a man
is what arrives.

**How to get a reflection shot instead.** Do not describe the reflection as a
thing that exists alongside the subject. Put the CAMERA somewhere the body
cannot be: looking straight down at the standing water, or framed so the road
fills the frame to the top edge. Exclusion by camera position works; exclusion
by sentence does not (§8ad). Failing that, shoot the subject and invert it in
the edit, which costs nothing and cannot go wrong.

### THE PROCESS LESSON: A CONTACT SHEET IS FOR TRIAGE, NOT FOR VERDICTS

`h08` was examined earlier the same day in a four-across sheet, diagnosed as
"framing failed, body in frame", and closed. At that scale the spurious legs
read as ceiling detail. The owner opened it at full size and counted the limbs.

**Check the frame EDGES at full size.** Partial figures hide there — a pair of
legs with no torso, a hand with no arm — precisely where a downscaled sheet has
the least resolution and the eye has the least attention. This generalises the
2026-09-19 hands rule: it is not only hands, and the count is not only fingers.

## 8ai. THE NEGATIVE BRANCH IS INERT, MEASURED. NAG IS ALIVE, UNTESTED. (2026-09-20)

`scripts/spike-ltx-negative-channel.py`, three arms, identical seed, image,
prompt and size; only the negative path differs.

| arm | node 1008 | mean abs pixel diff vs control, t=0.1 / 2.4 / 4.8 |
|---|---|---|
| control | empty, as every Cockpit clip runs today | — |
| **negative** | a strong negative bound | **0.0 / 0.0 / 0.0** |
| **nag** | empty; `LTX2_NAG` patches the model with the same text | **2.663 / 7.967 / 12.337** |

### 1. THE NEGATIVE SLOT IS DEAD. DO NOT BUILD IT.

**Zero. Not small — zero, at every sampled frame.** Binding text to node 1008
produces a render identical to leaving it empty, which is what §8w predicted
from `pred = uncond + cfg x (cond - uncond)` collapsing at `cfg = 1`. That was
algebra; this is pixels. A negative-prompt slot wired to node 1008 would be a
control incapable of changing anything, shipped to an artist on the one lane
where every negation currently INJECTS the word it names (§8ad).

### 2. `LTX2_NAG` IS WIRED AND ACTIVE — and the effect GROWS

2.663 rising to 12.337 across five seconds is a real, compounding change, on a
node no local graph has ever used. For scale, two different shots of the same
room differ by 25-35, so this is a genuine perturbation rather than noise. The
wiring works: `UNETLoader` → `LTX2_NAG` (nag_scale 11.0, alpha 0.25, tau 2.5,
`nag_cond_video` from its own `CLIPTextEncode` + `LTXVConditioning`) → the
`model` input of both `CFGGuider`s.

### 3. BUT MY NAG ARM WAS A BAD TEST, AND IT IS THE THIRD SUCH TODAY

I negated "orange light, warm light, sodium lamps, amber glow" — **on an
image-to-video graph whose conditioning keyframe IS an orange underpass.** The
start frame supplies the orange. No negative text can remove a property the
conditioning image guarantees, so this arm could never have shown a semantic
negation even with NAG working perfectly. The render duly changed (NAG acting)
while staying just as orange (nothing else possible).

**The fair retest negates something the START FRAME DOES NOT SUPPLY** — a
quality or artifact rather than a property of the depicted scene: "blurry, soft
focus, motion smear", or "extra fingers, deformed hands", or "text, watermark,
caption". Those are exactly the things a producer actually wants a negative for,
and none is guaranteed by the plate.

**So the verdict is: the negative slot is provably dead, NAG is provably alive,
and whether NAG gives us a USABLE negative is still open.** That is one cheap
three-arm render away and it is the highest-value open question left, because it
decides whether this stack can ever have the negative block the owner's VidMuse
storyboard relies on.

## 8aj. ROTATION HAS A CEILING, LENS DISTANCE IS A FRAMING CONTROL (2026-09-20)

Thirteen cells: five controlled, eight exploratory ("find what LTX 2.5 did not
know it could do" — owner). One location, one seed, one reference.

### THE CONTROLLED FIVE ARE INVALID, AND THE REASON IS MY FOURTH SUCH ERROR TODAY

They were to answer whether a camera ANGLE must cost the FRAMING (§8ah, three
for three). Every cell asked "from the chest up, his head and shoulders filling
the frame" — **including the control, which returned a full-body wide at 72px.**
If the control cannot establish the framing, nothing measures what the angle
costs.

The cause: **I invented new framing wording instead of reusing the wording
already proven.** §8u's ladder hits 6 of 6 with "from the waist up, filling the
middle of the frame"; I wrote "from the chest up, his head and shoulders filling
the frame" and it produced a wide. Same class as the 1088px size, the colourful
plate for a colour-restoration effect, and the orange negative on an orange
keyframe: **a probe the setup could not answer.** Use the proven string.

### WHAT THE FIVE DID SHOW, because they share the same wording

| cell | face | vs control |
|---|---|---|
| `z00` framing only | 72px | — |
| `z01` angle clause FIRST | 72px | 1.00x |
| `z03` short angle ("a low-angle shot") | 74px | 1.03x |
| **`z02` framing FIRST, angle trailing** | **111px** | **1.54x** |
| **`z04` framing stated TWICE** | **126px** | **1.75x** |

**Where the framing sits in the sentence, and repeating it, both measurably
help.** Leading with the framing beat leading with the angle by 1.54x on
identical content. That is a cheap, general lever and it is the first thing
found today that PUSHES BACK on the wide-shot fallback (§8ah).

### ROTATION HAS A CEILING BETWEEN 20 AND 45 DEGREES

| asked | delivered |
|---|---|
| twenty degrees clockwise (§8aa) | **16.2 degrees** |
| **forty-five degrees clockwise** | **0 — perfectly level** |
| **ninety degrees, road running vertically** | **0 — perfectly level** |
| **one hundred and eighty degrees, upside down** | **0 — perfectly level** |

A small cant is honoured and a large one is refused outright — not attempted and
missed, but ignored, the frame arriving level. **A Dutch-angle control is viable
and must be CAPPED**; offering 45 degrees would offer nothing. Where the ceiling
sits between 20 and 45 is one cheap row of cells.

### LENS DISTANCE IS A FRAMING CONTROL, AND A STRONG ONE

`e06-wide-lens-bow` asked for "an extreme wide-angle lens **a hand's width from
his face**" and returned a genuine big close-up at **330px** — the largest face
of the day outside §8u's deliberate extreme-close rung. **The instruction never
said "close-up".** Stating the LENS-TO-SUBJECT DISTANCE set the framing by
itself.

That fits §8af exactly: distance to subject is a property of the IMAGE, visible
in one frame, and numbers land on those. It also explains `h05-ecu-boot` ("the
lens a few centimetres above the water") and is a second, independent way to ask
for a shot size — useful precisely because it survives where shot-size words get
traded away for camera position.

### THE REST

- `e04-overhead-plan` — **partial.** Genuinely raised and looking down, perhaps
  thirty degrees against the ninety asked. Same pattern as §8ah: direction yes,
  magnitude no.
- `e05-worms-eye`, `e08-ceiling-corner` — **failed**, ordinary level shots.
- `e07-ground-past-boot` — **failed instructively.** "The boot huge and dark in
  the lower foreground" rendered **a giant disembodied boot floating over the
  road with no man in frame.** §8t again: a named object arrives as an object,
  and scale words ("huge") are obeyed on the object rather than on the framing.

## 8al. THE UNCANNY BAND: BIG ENOUGH TO READ, NOT BIG ENOUGH TO BE RIGHT (2026-09-20, owner-caught)

The owner on the depth ladder: *"p01-waist-up is not bandwidth, it's off AF...
the others are fine."* Measuring her face in all four cells says something the
identity ladder does not.

| cell | her face | identity | owner |
|---|---|---|---|
| `p00-tight-ots` | 196px | .614 | fine |
| **`p01-waist-up`** | **99px** | **.289** | **OFF** |
| `p02-mid-thigh` | 83px | .306 | fine |
| `p03-full-foreground` | 40px | .014 | fine |

**`p01` and `p02` score the SAME — .289 against .306 — and one is wrong while
the other is fine.** No identity instrument here can separate them. The owner
can, because the variable is not accuracy, it is whether the face is large
enough for the error to REGISTER.

### The band

§8y's ladder says bigger face, better identity, and that is true. It misses that
there is a range where the face is **legible enough to read and not accurate
enough to be right** — roughly 90px to 150px on this evidence. Below about 85px
a wrong face is invisible; above about 200px the identity actually holds.

    < 85px      wrong, and nobody can tell        safe
    90-150px    legible AND wrong                 THE UNCANNY BAND
    > 200px     legible and right                 safe, but reads pasted (8ak)

### Why these are worse than the ladder predicts

The ladder was measured on FRONTAL singles. These are two people facing each
other, which puts BOTH in pure profile — and §8y measured the profile penalty at
-.265. Profile, two-character MSR, and a mid-size face is the worst combination
available, and a waist-up two-hander staged face-to-face lands exactly there.

### What it changes

**The depth rule (§8ak) stands but needs an amendment: go wider, and do not stop
in the middle.** For a two-hander, mid-thigh beats waist-up — not because the
identity is better (it is not) but because the error stops being legible while
the location reads even better.

**Or stage out of profile.** `p00` holds identity at .614 because the
over-the-shoulder puts her at three-quarters rather than in profile. A
waist-up two-hander angled to camera rather than face-to-face should get both
the ground AND the face, and that is the next cheap test.

> **RUN, same evening — see §8am.** It is the profile, not the band. Held at
> `p01`'s face size, side-by-side-to-camera scores **.743** where face-to-face
> scores .305. The band is real but it is a symptom: 110px is only uncanny when
> the head is turned away. And the obvious wording fix — asking for
> three-quarter heads while they still face each other — **does nothing at
> all** (.301). Only the blocking moves it.

**And no instrument here will catch this.** Identity similarity measures
accuracy, not legibility; the two cells it scored identically are the two the
artist separated instantly. Any gate built on the number alone would have passed
`p01`.

## 8ce. LTX 2.5'S GENERATED AUDIO IS NOT REPRODUCIBLE RUN TO RUN; ITS VIDEO IS BIT-EXACT (2026-09-27)

The first run of the Prism's parity gate on the Spark (`scripts/lab-prism-parity.py`, then
prism-parity/v2), i2v lane: ONE recipe, the untapped Lab fork `ltx25-lab-i2v-two-stage@sha256:28543b13…`,
the monolith picture 56e904b4, seed 424242 (read back from every receipt's executed graph: 424242 in
stage 1, 42 in stage 2), 1920x1088, 5 s at 24 fps (121 frames), the studio memory policy on every take,
the Spark's ffmpeg 6.1.1 decoding, and cockpit-taps 3cb2c28aad1e loaded and verified on every tapped take.
Digests are the receipts' `measurements:lab-bench:v1` (`decodedPlanesSha256`, `decodedAudioSha256`):

| take | Run | what it is | video (decoded planes) | audio (decoded PCM) |
|---|---|---|---|---|
| twin | 34b6f85c | untapped | `4f2f6eff7e8da4901d5e…` | `700f08ecf2ac7f28c3c3…` |
| observe | a88bbc63 | tapped, every arm off | `4f2f6eff7e8da4901d5e…` | `1f252fe6a6b8640903af…` |
| arm | b3c6d7e2 | tapped, DEAF | `4f2f6eff7e8da4901d5e…` | `3941939ae28da38a2ab6…` |
| break-test | 492e26a4 | real pass batched on purpose | `408fbf1554f0833d07a9…` | `231f8e59c8befe11cf76…` |
| twin repeat | 379e4b5e | untapped, the Lab's Reproduce of 34b6f85c (`retry-of`, same revision, bindings, seed; run after the break-test) | `4f2f6eff7e8da4901d5e…` | `de144091b2b342ca2470…` |

- **Video is bit-exact.** Four takes, the two untapped ones included, decode to one set of planes
  (379,146,240 bytes, 121 frames, yuv420p); only the break-test differs, as it must. So the taps changed
  no video byte, and one recipe gives the same video twice (as §8bx found on the production package
  across ComfyUI restarts).
- **Audio is not.** Five takes, five digests, the untapped twin and its own Reproduce included. Every one
  decoded to the same length (1,925,120 bytes of pcm_f32le, fltp), so the samples differ, not the
  duration.
- **So the v2 gate's FAIL was about the gate.** It read FAIL on `observeIsTwin` and `armIsTwin` alone, and
  every other check passed (seeds, pack identity and verification, hooked sources, decoder, memory policy,
  both stages recorded, arm recorded, observe arms off, break-test batched and different). It compared audio
  as if one recipe reproduced it, and the untapped repeat shows it does not. prism-parity/v3 takes that
  repeat as its baseline, compares a stream only where the twin reproduces it, and writes the streams a
  PASS covers as `scope`: on these ten digests it reads PASS scoped `video` with no audio claim (the smoke
  replays them: `scripts/lab-prism-parity-smoke.py`). A Prism receipt adopted from that change on says
  per stream that a video-scoped PASS covers no audio tensor (`labPrismTapsLimits`,
  `observationalStreams`); receipts adopted before it keep their unscoped label, and none holds a verdict.
- **Where a v3 PASS may speak for audio at all (the review of v3, 2026-09-27).** Scope `video+audio`
  needs four things: the lane's clip carries the SAMPLER's audio, the twin and its repeat have an audio
  stream (two missing streams are not two equal ones), the twin reproduces its audio, and the break-test's
  audio differs from the twin's (otherwise the audio comparison was never shown able to see a mistake).
  Anything less is a PASS scoped `video` whose `audio` sentence says which of the four failed. The first
  is a fact of the graphs, read by link, not a measurement: in the i2v fork CreateVideo 1029's audio is
  LTXVAudioVAEDecode 1028 of LTXVSeparateAVLatent 1112's audio output; in `ltx25-a2v`,
  `ltx25-lab-prism-a2v` and `ltx25-lab-prism-a2v-breaktest` it is the input song, LoadAudio 1300 through
  TrimAudioDuration 1301, and the sampler's audio latent (its input pinned by SetLatentNoiseMask at a
  SolidMask of 0 in both stages, 1305 and 1307) leaves LTXVSeparateAVLatent 1112 on output 1, which has no
  consumer at all. So an a2v take's decoded audio is the song as trimmed and encoded by SaveVideo, the
  a2v gate's audio digest compares the song with itself and cannot see anything the taps do to the audio
  stream, and no verdict of that gate covers an a2v receipt's audio tensors (`clipAudioFromSampler` in
  `LAB_PRISM_GATES`, traced in the templates by `tests/lab-prism-packages.test.mjs`).

**Not known, and not to be guessed as fact:**

- **Where in the audio path the nondeterminism enters: AFTER sampling (measured the same day).** The
  observe (a88bbc63) and DEAF-arm (b3c6d7e2) takes' tap files hold byte-identical audio latents at every
  step compared (`x/audio` and `x0/audio` at stage 2 step 2) and in the final `samples/audio`
  (1x8x126x16 float32, sha b464046c... in both), while their decoded audio differs (1f252fe6... vs
  3941939a...). So LTX's sampling is deterministic for audio as for video; the difference enters in the
  audio VAE decode or vocoder, or in SaveVideo's AAC encode. Inside the files, before the cockpit's decoder
  touches them: the two untapped twins' (34b6f85c, 379e4b5e) H.264 packets are byte-identical (cf8eb615...)
  and their AAC packets are not (cc21af3f... vs 17b1dd39...; 127,444 against 127,379 b/s). Decoded to PCM,
  the twins differ by an RMS of 0.0175 against a signal RMS of 0.307, **-24.9 dB**, with a largest
  per-sample difference of 0.119: far more than an encoder's rounding would make from identical PCM, which
  points at the decoder/vocoder making a different waveform from an identical latent. Not separated yet:
  decoder against encoder (dumping the PCM that SaveVideo receives would settle it).
- **How audible the difference is.** Its size is measured (-24.9 dB against the signal, above); nobody
  has listened to the soundtracks.
- **How far it generalises.** One recipe, one picture, one seed, one memory policy, on the i2v Lab fork.
  Other seeds, BF16 and the production i2v package are unmeasured. The i2v lane's soundtrack is INVENTED
  (node 1019 starts it empty). The a2v lane's clip carries no generated audio at all (above: its track is
  the input song, passed through), so this finding does not apply to an a2v clip's track, and whether the
  a2v lane's sampled audio latent reproduces is unmeasured and cannot be read from its clip.

## 8cf. THE PRISM'S FIRST LOOK: THE SONG REACHES THE PICTURE HARD, BUT NOT ON ITS BEATS (2026-09-27)

Both parity gates passed on prism-parity/v3, each scoped to VIDEO. **i2v** (verdict
`~/prism-parity-i2v-v3-2026-09-27/` on the Spark): twin fa9ffdfc, observe a458f04a, DEAF arm 2245e3ae
and untapped repeat 475b1e80 all decode to video `4f2f6eff…`; the break-test 1488704f differs
(`408fbf15…`); every take's audio differs, the untapped repeat's included (§8ce), so there is no audio
claim. **a2v** (`~/prism-parity-a2v-v3-2026-09-27/`; song "Love Has a Shape" sha 4d7d5bab…, from
19.1404 s, where the drums, low hits and sub enter): twin 0ec6e6cd, observe c1c84de7, DEAF arm 614fa874
and repeat d967067c all decode to video `4633d0d5…`; the break-test 6c3e7181 differs (`fcb4c25c…`); the
clip's audio is the input song, so there is no audio claim. Same picture (the monolith 56e904b4), same
prompt, seeds 424242/42 read back from the receipts, 1920x1088, 5 s at 24 fps, studio policy,
cockpit-taps 3cb2c28aad1e.

Then the DEAF arm's tensors (a2v_cross_attn off: the picture cannot attend to the audio stream), each file
re-hashed against the receipt, compared with the real prediction at every step. The figure is
||deaf − real|| / ||real|| over the whole video latent (x0, sampler space). Stage 1 is 8 steps at
[1,128,16,17,30]; stage 2 is 3 steps at [1,128,16,34,60]:

| step | s1·0 | s1·1 | s1·2 | s1·3 | s1·4 | s1·5 | s1·6 | s1·7 | s2·0 | s2·1 | s2·2 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| i2v: deaf to the sound the model invents | .239 | .240 | .373 | .175 | .233 | .153 | .106 | .052 | .094 | .067 | .033 |
| a2v: deaf to the song | .424 | .308 | .244 | .246 | .231 | .128 | .111 | .057 | .085 | .079 | .040 |

- **Scale.** The REAL guess itself moves .545 from s1·0 to s1·4 and .494 from s1·4 to s1·7 (i2v). So at
  mid stage 1, taking the sound away moves the guess about half as far as three real steps do. About 10%
  of the i2v s1·4 delta is a per-channel constant (a global grade); the rest is structure. (That 10% is
  of the delta's NORM; of its energy it is about 1%.)
- **Where.** The delta grows along the clip (i2v s1·4: .13 to .37 across the latent frames). Latent frame
  0, pinned to the start picture, moves least in STAGE 2 only (.023 against a median of .107); in stage 1
  it is about .15 and frames 1-2 are the least, because stage 1 still predicts the first frame
  (CORRECTED 2026-09-28 by the Prism route's derivation: the first reading of this line said frame 0 moved
  least overall). In stage 1 the per-token delta lies on the lit slabs and the seam: on a2v it covers the
  whole monolith from the first step, and on i2v it gathers on the slabs' moving edges. In stage 2, on
  both lanes, it gathers at the base of the seam where the figure stands and along the ground line. Those
  are per-token NORMS of the delta and do not depend on any colour table. The latent2rgb pictures opened
  with them used ComfyUI's `LTXV` factor table, which is LTX-Video 0.9's and draws this model's latents
  as coloured noise; ComfyUI binds LTX 2.x audio-video models to `LTXAV` (`comfy/supported_models.py:950`,
  `comfy/latent_formats.py:486-619`), with which the depiction shows the take's slabs, sky, seam and
  dust. The Prism view uses `LTXAV` (`lib/lab/viz/ltxav-latent-rgb.ts`). No decode was made.
- **Not on the beats.** Per latent frame (15 frames after the pinned one, about 1/3 s each), the a2v delta
  was set against the song's spectral-flux onsets in the same windows, both detrended. Correlations ran
  from −.24 to .21, permutation p from .39 to .95, and every r fell inside the range circular shifts give.
  The i2v control never heard the song and gives the same kind of numbers (−.21 to .14). So from inside
  the model, the song changes the picture a lot and not in time with itself, which is what §8br found from
  outside. This does not refute a beat effect: 16 points at 1/3 s cannot resolve 116 BPM (0.517 s) beat
  by beat, and only a large effect could have shown.
- **Not measured:** "which song" against "any sound". DEAF removes all audio attention, so it measures
  sound against no sound. §8br's other-music take is the arm for "which song". Also unmeasured: one take
  per lane, one seed (§8au), one picture; UNPROMPTED, NEGATIVE, MUTE and PROBE have not run; the audio
  stream's own delta is .007 on a2v (its input is pinned to the song) and is uncertified on i2v. Scripts
  and depictions: the session scratchpad's `prism-look/` (`look.py`, `curve.py`).

**Three more a2v takes the same night (receipts read back; runner `prism_extra.py`, all succeeded).**
db86e194: song 1, seed 424242, ALL FIVE arms on. e9fab063: "Alive in the Code" (sha 9820ae68…) from
156.0 s, a window picked to match song 1's loudness (both −12.3 dB mean over 5 s), seed 424242, DEAF.
3cf31d8f: song 1, seed 70707, DEAF.

- **Five arms at once change nothing either.** db86e194 decodes to video `4633d0d5…`, the twin's, and its
  real and DEAF predictions are byte-identical at all 11 steps to the single-arm take 614fa874's. The
  observer is deterministic and its arms do not touch each other.
- **Every arm, whole-latent relative L2 against the real prediction (song 1, 424242):**

  | arm | s1·0 | s1·1 | s1·2 | s1·3 | s1·4 | s1·5 | s1·6 | s1·7 | s2·0 | s2·1 | s2·2 |
  |---|---|---|---|---|---|---|---|---|---|---|---|
  | DEAF (a2v attention off) | .424 | .308 | .244 | .246 | .231 | .128 | .111 | .057 | .085 | .079 | .040 |
  | MUTE (v2a attention off) | .531 | .389 | .237 | .237 | .228 | .114 | .091 | .047 | .079 | .067 | .032 |
  | UNPROMPTED (empty text) | .648 | .688 | .498 | .423 | .498 | .178 | .123 | .045 | .101 | .072 | .030 |
  | PROBE (STG, block 29) | .394 | .388 | .383 | .363 | .385 | .262 | .221 | .131 | .204 | .191 | .118 |

  MUTE moves the VIDEO although it cuts only the picture-to-sound attention: inside one forward pass the
  audio tokens it changed are read back by the video in later blocks. PROBE is the only arm that stays
  large to the end. Opened at s1·0, latent frame 10 (per-token delta maps, `prism-look/arms-s1e0.png`;
  its REAL panel used the wrong `LTXV` colour table, see above, the maps do not depend on it): the words
  (UNPROMPTED) act on the seam, the slab outlines and the ground line, which is what the prompt names;
  DEAF is an even wash over both slab faces; MUTE is the slab outlines; PROBE is the seam and the ground
  line alone.
- **NEGATIVE duplicated UNPROMPTED, byte for byte, because the bound negative was empty.** The receipt's
  declared binding is `negativePrompt = ""` (node 1008), and "the bound negative used as the prompt" is
  then the empty-text encoding. A NEGATIVE arm is only an arm when a negative is bound; with an empty one
  it must be labelled as UNPROMPTED's twin, or refused.
- **Which song, not just sound or none: it matters, in different directions, in the same places.** At s1·0
  the two takes share the seed, the picture and therefore the video noise. The DEAF predictions are
  byte-identical across the two songs, which proves the comparison is clean: with the ears shut the model
  sees the same thing. With them open, song 1 against song 2 differs by .413, almost as much as song 1
  against silence (.424); song 2 against silence is .199. The two songs' effects (real − DEAF) point in
  mostly different directions (cosine .280) but land in the same places (correlation of the per-token
  maps .803): the picture decides where the sound can act, and the song decides how. Only s1·0 is a clean
  one-step comparison; after it the two takes' trajectories differ, and their finished videos differ
  (`4045e64f…` against `4633d0d5…`).
- **A second seed keeps the shape and moves the size.** DEAF at 70707: .566 .392 .457 .343 .286 .159 .104
  .059 .110 .082 .043, against 424242's .424 … .040. Large early and about .04 at the end on both, larger
  at 70707's start. Two seeds, one picture, one prompt, two songs.

## 8cg. A WISP CAN BE EDITED INTO A CLOSE LTX FRAME WITH THE PRESET'S "PERSON", NOT A WIDE ONE; "BEING OF LIGHT" TURNS THE MAN INTO ONE (2026-09-28)

Trainer plan D1 (#181): can a faceless light-being be put into an LTX-native world with the Lab's "Put a
character in" recipe? The plate is E3b's own matrix close-up (580c89c3…, a letterboxed man in profile, LTX
t2v frame). Image 2 is each wisp's ADOPTED headshot handed to the Lab (Zero Wisp 56201ecd…, Bandwidth Wisp
2f83ca43…). Package `flux2-klein-base-4b-edit-two-reference@sha256:f469b8e3…` (the study's revision),
1920x1088, seeds 77 / 1300866729 / 858947360 / 424242 (read back: every Run rendered at its requested
seed). One variable, the noun for image 2 in the preset start text: "…with the person from image 2…" against
"…with the being of light from image 2…". 16 Runs; every output re-hashed to its record; all opened, three at
full size.

| image 2 | "person" | "being of light" |
|---|---|---|
| Zero Wisp | 4 of 4 a wisp | 4 of 4 a wisp |
| Bandwidth Wisp | 4 of 4 a wisp | **2 of 4**: seeds 77 and 424242 kept the MAN and made him glow |

- **"person" puts the wisp in.** All eight carry the wisp's own hair (Zero's short swept flame, Bandwidth's
  long pink-blue light), glowing eyes and liquid-light shoulders, several with the chest emblem, posed in
  the plate's profile; the lattice background and the letterbox stay. One Zero cell (person,
  1300866729) has human-looking eyes with lashes: still a wisp, less alien.
- **"being of light" is read as a transformation of image 1's person.** In the two failures the man's own
  face, wavy hair and collar survive, rendered as glowing blue light: the edit did what the phrase says to
  the person already there instead of replacing him. §8ag's law again: a description names something the
  model can DO to what it has, and it prefers that to a swap. So the preset keeps "person" for a being
  whose `castForm` is not human, and a caption or prompt should not describe a light-being's quality where
  a person already stands in the frame.
- **WIDE, the same recipe fails.** Plate: frame 60 of Lab take 475b1e80 (14e5ae65…, LTX-native), a small
  man about 50 px tall standing at the foot of the lit seam on wet ground. Both wisps, "person", the same
  four seeds, the same revision; 8 Runs at their requested seeds, every output re-hashed. Read from crops
  of the figure's region at FULL resolution, because the downscaled contact sheet was misread first (it
  looked as if the man survived in all eight; in two he does not):

  | image 2 | man replaced | man still there, wisp added | legs drawn | wisp's size against the man |
  |---|---|---|---|---|
  | Zero Wisp | 1 of 4 (424242) | 3 of 4 | 1 of 4 (the replacement) | about 3x to 8x; three are a giant bust or torso rising out of the ground behind him |
  | Bandwidth Wisp | 1 of 4 (858947360) | 3 of 4 | **4 of 4**, full human legs and feet | about 3x to 6x |

  So at this framing the edit ADDS a giant wisp beside or behind the figure it was told to replace (6 of
  8), and draws Bandwidth Wisp with a human lower body every time, which her adopted headshot never shows
  (§8e: what the reference omits is invented). The plate's figure is small enough that "the person in
  image 1" is not bound to it reliably. For the trainer plan (#181) this is D1's answer: the edit-in route
  can make CLOSE and medium wisp material, not wide; wide wisp shots need another route (the plan's Track
  K klein adapter, or an LTX adapter that generalises from closer framings). Faceless, so no instrument
  scored these; the owner's eye decides.
- **The Canvas BACK view of a wisp draws human legs, and neutral words do not remove them (2026-09-28).**
  The owner generated Bandwidth Wisp's Side and Back through Canvas on the DGX klein lane
  (`flux2-klein-base-4b-edit@aa1c16b9…`, recipes `character-side-profile-klein@1` /
  `character-back-klein@1`, Image 1 her uploaded full body 9b1c4fb5…, 1216x1632; receipts a9e5b1a8 and
  deee8688, every fact read from them). The Side kept her trailing plume; the Back drew a human body
  from behind, legs to the feet. Hypothesis: the recipe's words (the 5090's, written for humans: "the
  whole lower body down to its lowest point ... in a neutral upright posture"). Tested in the Lab, same
  package, picture and size, tagged `test`: A the Back words verbatim, B the same with only the human
  terms made neutral ("the whole figure", "the subject", no "upright posture"), seeds 739761809 and 77.
  **All four have legs.** B wraps a few more strands round them; that is all. So the words are not what
  draws the legs: from behind, klein turns a human torso with arms into a human with legs whatever the
  anatomy words say. Open: the Lab cell at the Canvas seed with the same words, package and picture is
  not byte-identical to the Canvas output (a0fa4aa1… against 59c1e44e…; visually near-identical), cause
  not investigated. Two seeds, one wisp.
  An LTX turnaround from the same full body (`ltx25-lab-i2v-two-stage`, portrait 1088x1472, "The view
  arcs slowly around her while she stays still, past her side, until it is behind her, looking at her
  back.", seed 424242, take 6b9a4082) keeps her MATERIAL all the way round, strands and colours with no
  solid skin, and a clean profile at 2 s, but from behind (3-4.9 s) the plume splits into two
  leg-shaped columns of strands: legs made of light. **What worked is saying, positively, what the front
  picture cannot carry to the back** (the same rule as height): the Back words with the lower-body
  clause replaced by "Below her waist she becomes a single trailing plume of light strands that tapers
  to a point above the floor, as it does in Image 1." (no "legs" word, no negation; runs 617c8fa8 and
  f23acc3b, seeds 739761809 and 77, klein edit lane, tagged `test`) gave NO legs in 2 of 2: a tapering
  plume at 739761809, a slimmer single stem at 77, both thinner than her front's plume. This is a
  per-design fact, so it belongs in the artist's words for that character (the editable view words), not
  in a generic recipe default for every being of light.

## 8ch. THE BEFORE REEL: TODAY'S EDIT-IN ROUTE PUTS BANDWIDTH IN EIGHT OF EIGHT, AND KLEIN'S LIGHT COMES WITH HER (2026-09-28)

Trainer plan X0 (#181): the bar a Bandwidth adapter must beat. Four held-out worlds the adapter will
never be trained in (P1 salt flat at dusk, P2 subway platform at night, P3 pine forest in fog, P4 gravel
rooftop in rain), each "a woman … seen from the knees up" with a named camera move, seeds 424242 and 77.
Arm A: words-only t2v (`ltx25-lab-t2v-two-stage@c2fbf89b…`). Arm B, the incumbent: frame 0 of A's own
take saved to the Lab store, the klein two-reference edit (`flux2-klein-base-4b-edit-two-reference@
f469b8e3…`, image 1 the frame, image 2 Bandwidth's headshot 4c897611…, "Replace the woman in image 1
with the woman from image 2, lit by the same light as image 1. Everything else in image 1 stays exactly
as it is."), then i2v (`ltx25-lab-i2v-two-stage@28543b13…`) with the SAME prompt bytes and seed. 1920x1088,
5 s at 24 fps, save CRF 12 (as E3). 24 Runs by `x0_runner.py`; every receipt rendered its requested seed
(no QA reseed); every output re-hashed to its record. Frames at 0, 2.5 and 4.9 s of every take and every
edit were opened.

- **Arm A draws a different stranger every time**, as §8cc E4 found: 8 women, none of them her.
- **Arm B puts HER in all 8.** Her long black curly hair and her face are there in every edit, and the
  white eyelet V-neck from the headshot in 6 of 8. The world's layout, the camera move and the action
  survive into the i2v.
- **Klein's light comes with her.** The edited frame is brighter and cleaner than the LTX frame it
  edited, and she is lit flatter and brighter than her world in most cells. "lit by the same light as
  image 1" is not obeyed reliably. Worst: P4 at 424242, where the clip ends on a studio-bright portrait
  of her against the dark, rainy city (§8cc's grade finding, now on four worlds).
- **Wardrobe mixes.** In 4 of 8 (P1/424242 blue jacket, P2/424242 grey shirt-dress, P2/77 skirt,
  P4/77 brown jacket) she keeps some of the stranger's clothes: the edit replaces the person, not
  always the outfit.
- **Framing costs the face.** At knees-up framing the face is small on P2/77 and P3/77, and on P1/424242
  she walks away from the camera and her face is lost by 2.5 s.
- **Not measured yet:** identity numbers (face_identity at matched angles, dPitch/dYaw first), which the
  plan shows only after the owner picks blind; and the owner's own pick per prompt. The adapter's bar is
  therefore: keep her (arm B does), keep LTX's own look and light (arm B does not), keep her outfit
  (arm B half does).
- **Much of the pasted light was the WORDS (follow-up the same morning).** The owner compared these to
  the E3b matrix edits and asked whether we were going backwards. E3b was a close-up whose words named
  its light ("lit by the same cold blue light", the letterbox, the lattice); X0 used one generic
  sentence for every world. One variable, same plates (each cell's own frame 0), same headshot,
  revision and seeds, only the light clause changed to name the world's light (P1: "the same soft, dim
  violet dusk light that falls on the salt flat around her, the sky behind her brighter than she is";
  P4: "lit only by the dim blue glow of the city behind her and its reflections in the wet gravel, as
  dark as the rest of the rooftop, her face half in shadow and wet with rain"). 4 Runs, requested seeds
  rendered, outputs re-hashed, all opened beside plate and X0 edit. On the night rooftop the change is
  large: at 77 she is dark, wet and in the scene instead of studio-bright; at 424242 her own light
  matches, but klein recoloured the puddle area teal (the world regrade stays). At dusk the gain is
  smaller: softer, dimmer light on her face, and at 77 the white top still reads bright. Wardrobe is
  unchanged by the words (P4/77 keeps the stranger's red jacket). So the incumbent's bar is HIGHER
  than X0 showed: name the light, per shot, and it sits her in dark worlds; what it still does not fix
  is klein repainting the world, the outfit, and small faces. Four cells, two worlds, two seeds.

## 8ci. LTX TURNS HER ALL THE WAY ROUND FROM ONE FULL-BODY PICTURE, AND SHE STAYS HER (2026-09-28)

Trainer plan D2 (#181), prompted by the owner asking whether generating side and back views would help
the LoRA. Start picture: Bandwidth's uploaded full body (library `upload-body`, bytes put into the Lab
store as ab8e6b5c…; the library was not written), a front-facing studio shot of her in a white eyelet
V-neck maxi dress, sandals and gold hoops on a plain grey ground. `ltx25-lab-i2v-two-stage@28543b13…`,
PORTRAIT 1088x1472 (so the node's centre crop keeps the whole figure), 5 s at 24 fps, CRF 12, seeds
424242 and 77 (read back), two prompts: "The view arcs slowly to the left [right] around her as she
stands still on the plain grey floor, past her side, until it is behind her, looking at her back." 4
Runs, outputs re-hashed; frames at 0, 1, 2, 3, 4 and 4.9 s of all four opened, and the face at 1 s and 2 s
of one take at full resolution.

- **All four go the whole way round:** front, three-quarter by 1 s, profile by 2 s, three-quarter back by
  3 s, the full back by 4-4.9 s. The dress holds its tiers and eyelet hem at every angle and gains a
  plausible open-V back; her long curls read correctly from behind; the sandals stay; the hands stay at
  her sides.
- **She stays her.** At three-quarter and in profile the brows, nose, lips, the gold hoop and the
  hairline are the start picture's, at full resolution. No stand-in appears when her face turns away.
- **"left" and "right" turned her the same way.** All four show the same profile (her facing screen
  left at 2 s). A second profile needs another wording or a mirrored start; a mirror flips asymmetric
  details (the hair's fall, anything one-sided), so it is not free.
- **What it means for training (#181):** one 5 s take gives ~120 LTX-drawn frames of every angle from
  her REAL picture, in LTX's own look, where klein or Qwen side and back views are that model's guess in
  its own look. This is the angle source for her set; generated views stay a reviewed extra. The grey
  studio ground must be named in the captions (or varied with worlds) so it does not bind to her.
  Two seeds, one start picture, one ground.
- **Zero, 2026-09-29: the take must have the PICTURE'S SHAPE, or the crop takes the head.** His uploaded
  full body is 879x1789 (0.49 wide for tall). At her 1088x1472 (0.74) the node's centre crop cut him off at
  the chin in every frame of both takes (Lab 5cae04ac, e7532ef7): all the way round, jacket and jeans
  right, no face at all. At 768x1536 (0.50), the same words ("…as he stands still on the plain white
  floor…") and seeds 424242 and 77 gave head to feet all the way round (Lab 6bdb85d1, d980f32e): front,
  three-quarter, profile and back. At full resolution the face, hair, chain and collar are his at front,
  three-quarter and profile. Match the take's width and height to the start picture before judging a
  turnaround. Nothing in the Lab warns when they differ.

## 8cj. A ONE-FRAME PREVIEW IGNORES THE WORDS AT SOME SEEDS; NINE FRAMES FOLLOW THEM (2026-09-29)

Training Studio (#181). The first smoke run through the queue (run 209a154c, `ltx25-subject-smoke-30`,
Bandwidth, studio UP) drew its judging previews as ai-toolkit ecee894's sampler does them: dev INT8
ConvRot, 960x544, ONE frame, 20 steps, CFG 3 + STG 1.0 (block 28) + modality 3.0, rescale 0.7. At seed 77
the two prompts drew their worlds (a green-code server corridor, no one in it; a violet rave). At seed
424242 both ignored their words entirely: "hbandwidth stands in a dark server corridor lit by cascading
green code…" drew a bearded man in an orange hoodie in a forest, and the rave prompt an orange toy-like
shrine. The owner saw the first in the strip and asked whether this was good training.

A probe outside the run (`~/work/zb-studio/trainers/probes-preview/`, the run's own config.json model
block, no LoRA, so it is the run's step 0) reproduced the run's matrix-424242 step-0 preview PIXEL FOR
PIXEL (maximum channel difference 0), then varied one thing per cell, same prompts:

| cell | 1 frame, house guidance | modality off | STG + modality + rescale off | 9 frames, house | 25 frames, house |
|---|---|---|---|---|---|
| matrix 424242 | man in the woods ✗ | orange shrine ✗ | orange shrine ✗ | a person among green-code racks ✓ | a man in a green-code corridor ✓ |
| rave 424242 | orange shrine ✗ | orange shrine ✗ | orange shrine ✗ | a violet rave with dancers ✓ | |
| matrix 77 / 2 / 3 | ✓ / ✓ / ✓ | | | | |
| matrix 1 | a foggy village street ✗ | | | | |

- **The frame count is the cause, not the guidance.** One frame ignored the words at 3 of 7 seed-prompt
  cells; turning STG, modality or rescale off left the same orange shrine and only tinted it; 9 and 25
  frames followed the words at the SAME failing seed, 3 of 3, and put a person in the scene.
- **Cost:** 37.5 s a 1-frame cell, 68.5 s at 9 frames, 134 s at 25 (probe, 20 steps). Inside the run a
  1-frame preview took 58.1-59.2 s (the spec's arithmetic had said 125-149 s).
- **What changed:** `PREVIEW_HOUSE.frames` is 9; ai-toolkit writes each preview as an mp4 and the
  supervisor records its frame 0 as the still (`clip`, `clipFrame` on the samples.jsonl row), so every view
  of a run reads a still as before. The estimate is 58.6 s x 68.5/37.5, +-10%, until a run times its own.
- **Limits:** one model (dev INT8 ConvRot, no LoRA), two prompts, 7 seeds at 1 frame and 1 at 9/25; frame
  0 of an h264 mp4, not the pipeline's own tensor. Why one frame loses the words is not known; a video model
  asked for a still is outside what it trained on, and that is a guess.

## 8ck. A VOICE REACHES THE MOUTH: THE a2v LANE LIP-SYNCS TO A LINE IT IS GIVEN, AND SILENCE CLOSES IT (2026-09-29)

§8br and §8cf found that a SONG given to `ltx25-a2v` does not reach the picture on its beats. A spoken
line does reach the mouth. Seven Lab takes on the Spark (tags `test`, `lipsync`), all with the same
picture (Bandwidth's identity-source headshot, frontal, grey studio), at 1088x1472, 5 s, 24 fps, on the
production packages (`ltx25-a2v` at `…5fc1a285`, `ltx25-i2v-two-stage` at `…8f73a477`). The words were
held fixed: "The woman talks to someone just out of frame, her lips shaping each word as she speaks, her
eyes steady and her head moving slightly with her words. Soft grey studio light." The voice was a stand-in
Kokoro blend (af_heart 0.6 + af_nicole 0.4, speed 0.95), with a 0.4 s lead-in, padded to 5.6 s, 48 kHz
stereo, peaks at -6 dBFS. Line A was "Zero, look at this. Somebody built this to be found." Line B was
"Maybe we should open it. Maybe we shouldn't. Pass me the light." Seeds were read back from each receipt
(Lab takes never pass through the seed-re-rolling gate), and every download matched its receipt's
SHA-256.

The instrument is `lib/qa/lip_sync.py`. It measures mouth opening per frame (inner-lip gap over eye span,
insightface `landmark_3d_68`) against voice loudness on the frame clock. Two statistics come out of it:

- **Movement in speech against silence:** does the mouth talk while the voice talks?
- **A syllable correlation:** both envelopes are high-passed, only the inside of the talking is read, and
  the result is ranked against circular shifts of at least 0.5 s.

Its self-test has seven checks, and `tests/lip-sync-instrument.test.mjs` breaks it four ways. The first
version called a mouth built on one line beyond chance against the OTHER line (r .478, 100th percentile),
because every line shares "silence, words, silence". Hence the window and the high-pass.

| take | audio | seed | vs the line it heard: r, percentile | vs the line it did not hear | mouth movement, speech / silence |
|---|---|---|---|---|---|
| L1 377dbb1d | line A | 424242 | .356, 85th | .203, 43rd | .0201 / .0049 |
| L2 23ceb954 | line B | 424242 | **.469, 100th** | .219, 20th | .0234 / .0109 |
| L3 0320ea6b | digital silence | 424242 | none | .221 / .197 (A / B), 9th / 7th | **.0010 throughout** |
| L4 79f67dbd | line A, the line also quoted in the words | 424242 | .360, 85th | .204, 45th | .0199 / .0046 |
| L6 df7338dc | line A | 70707 | .334, 83rd | .237, 73rd | .0202 / .0044 |
| L7 bb7ecdbb | line B | 70707 | **.527, 100th** | .252, 22nd | .0258 / .0070 |
| L5 46c94b47 | none: native `ltx25-i2v-two-stage`, the line quoted in the words | 424242 | .353, 68th (its own track) | | .0210 / .0128 |

- **The voice drives the mouth, not the words.** With silence, the same words ("she talks… her lips
  shaping each word") drew a closed, still mouth for all 121 frames. Mouth movement was .0010, against
  .020-.026 in every voiced take. With a voice, the mouth talks during speech and stops when the line ends.
  In the frames, the lips press shut on the "M" of "Maybe" and on "Pass me", round on "Zero… look", and
  open wide on "found". It closes into a small smile after the last word.
- **The mouth follows the line it heard better than the one it did not: 5 of 5 a2v takes.** Beyond chance
  at the syllable level for line B on both seeds (100th, 100th). Line A came in at the 83rd-85th on both
  seeds. Its window holds a 0.6 s pause between two sentences, which leaves fewer syllables inside it.
- **Quoting the line in the words adds nothing measurable.** L4 against L1: r .360 against .356, mean
  pixel difference 6.0 across the take. That is less than line B's different voice moves the picture
  (8.05).
- **Native speech says the right words in LTX's own voice.** Whisper small read L5 as "Zero. Look at
  this. Somebody built this to be found." Its voice is the model's choice, so a character's voice would
  change from shot to shot. She closes her eyes through the middle of the line, and one frame at 3.8 s has
  an odd mouth shape. For a character whose voice must stay the same, supply the line.
- **With silence the view drifted in.** L3 pushed in slowly (mean pixel difference from L1 rising to 68 by
  the last frame). No voiced take did. Recorded, not explained: one seed.

**Two people in frame: the words choose the mouth, and the voice has to fit it.** Five more takes, on a klein
test picture of Zero and Bandwidth side by side, waist up, grey studio (Lab `649c1679`, faces about 220 px,
1920x1088). All five heard line A in her voice. Each mouth was measured separately (`lip_sync.py --face 0|1`,
left to right). The number is mouth movement, in speech / in silence:

| take | the words | seed | Zero (left) | Bandwidth (right) |
|---|---|---|---|---|
| P1 389bbc5f | "The woman on the right talks to the man beside her… while he listens quietly." | 424242 | .0008 / .0011 | **.0180 / .0068** |
| P4 df425cad | the same | 70707 | .0015 / .0015 | **.0392 / .0123** |
| P2 dcb7d445 | "The man on the left talks to the woman beside him… while she listens quietly." | 424242 | .0023 / .0022 | .0029 / .0013 |
| P5 bcf90402 | the same | 70707 | .0091 / **.0122** | .0034 / .0022 |
| P3 92bced72 | "The man and the woman stand side by side in a plain grey studio." | 424242 | .0005 / .0006 | .0011 / .0015 |

- **Named as the speaker, she talks and he listens, on both seeds.** His mouth stays still.
- **Named as the speaker with HER voice, he does not lip-sync it on either seed.** At 70707 his mouth moved
  more in the silences than in the speech. The model will not put a woman's voice in a man's mouth when the
  words ask it to. Give each speaker their own voice.
- **Nobody named, nobody talks,** even with the voice on the track.
- **"Talks to the man beside her" turns them to face each other,** into profile (P1, P2), which §8am says
  reads worse. The syllable statistic is unreliable in profile, and P1 ends on a wide grin that the landmark
  gap reads as open. Say "facing forward" if a line should be delivered to the lens.

**With the owner's own voices: the prompt picks the face, and the voice has to match it.** The owner uploaded
real voice samples to both characters on 2026-09-29. Eight more takes used them: Zero's "zero-2" (speech
0.41-3.78 s) and Bandwidth's "but as the ones who carry the feeling forward" (0.51-2.55 s). Each was padded
to 5.6 s and given the same pair picture, with Zero's headshot for the solo takes. Movement is speech /
silence; L is Zero, R is Bandwidth.

| take | line | the prompt | seed | L | R |
|---|---|---|---|---|---|
| R1 08ae4645 | Zero | solo, "the man talks to someone just out of frame…" | 424242 | **.0227 / .0077** | |
| R2 c3ea6b17 | Zero | the same | 70707 | **.0222 / .0116** | |
| R3 3362ff18 | Zero | "The man on the left talks while the woman beside him listens quietly; both face forward." | 424242 | **.0217 / .0102** | .0026 / .0015 |
| R4 abb459e4 | Zero | the same | 70707 | **.0193 / .0073** | .0024 / .0017 |
| R5 fb969a43 | Bandwidth | "The woman on the right talks while the man beside her listens quietly; both face forward." | 424242 | .0008 / .0009 | **.0167 / .0105** |
| R6 0c68da6c | Bandwidth | the same | 70707 | .0010 / .0006 | **.0161 / .0077** |
| R7 685ee031 | Zero | "The man and the woman stand side by side, facing forward." | 424242 | .0005 / .0005 | .0007 / .0007 |
| R8 a7c4379f | Zero | her words (R5's) | 424242 | .0008 / .0006 | .0077 / .0057 |

- **Named in the prompt and speaking in their own voice, the right person talks and the other listens: 4 of 4.**
  That is two seeds for each character. The owner watched the new takes and Zero's solo takes with sound and
  called them "pretty solid".
- **The voice alone picks nobody.** In R7 his voice with no speaker named drew no talking, which replicates P3.
- **When the prompt and the voice disagree, the prompt wins and the take is wrong.** In R8, with her named
  and his voice on the track, Zero stayed still and her mouth moved loosely to his voice. Together with P2
  and P5 (him named, her voice), this says the prompt chooses the face and the voice has to belong to that
  face. Nothing in the lane checks it.
- The listener still turned to look at the speaker in R3 (profile from 1.25-3.12 s), despite "both face
  forward". That reads naturally, and she did not talk.
- Zero's syllable percentiles were middling: 70th, 55th, 79th and 45th. Bandwidth's R5/R6 were 100th and
  100th. His is a stubbled face on a shorter line, and the landmark measure is coarse. The talking-against-
  silence contrast and the owner's viewing are the evidence. The 100th percentile printed for a mouth that is
  not moving (for example Zero in R5) is noise on sub-pixel motion and means nothing.

Limits, stated plainly:

- One picture: a frontal headshot with the face about 400 px tall.
- One synthetic voice, two lines, two seeds, 5 s.
- The mouth measure is a 192 px landmark regression.
- No human has listened. The owner's watch with sound is the verdict.
- Unmeasured:
  - a single person at waist up in a scene (the two-shot above is waist up, but on a studio grey);
  - two people who BOTH speak in one take;
  - a line longer than the take;
  - a scene rather than a studio;
  - the owner's own recorded voice.

**Correction, 2026-11-23 (owner decision B; nothing above is deleted or changed).** The Limits block was written for
L1–L7, before the two-person and R addenda in this same section, and two of its bullets are superseded by them:

- "No human has listened. The owner's watch with sound is the verdict." The owner did watch with sound: Zero's solo
  takes and the R pair takes on 2026-09-29, "pretty solid" (the R addendum above), recorded in #182 of the earlier private engineering repository as "The
  owner approved the first six takes (R1–R6)". That viewing was informal: no receipt records a Human Review of any take
  in this section. It is historical evidence about six Lab takes in a grey studio on ComfyUI v0.34, not qualification
  of the product lane.
- "Unmeasured: … the owner's own recorded voice." It was measured, in R1–R8 (Zero's headshot for R1 and R2, the
  two-person picture for R3–R8, grey studio, 5 s, two seeds).

"One picture" and "one synthetic voice" describe L1–L7 only. Still uncovered by anything in this section: a single
person in a real place, three-quarter and profile views (P1/P2 turned the pair toward profile, where the syllable
statistic is unreliable), a line longer than 5 s, a trained adapter, words with no speaking clause, sync after the
export, and ComfyUI v0.45, on which the a2v graph has run only for the Prism parity gate (2026-11-11, a synthetic
song). The product path ran six times on 2026-10-12 (The Vault, archived by the 2026-11-07 reset); its only review is
an agent note from a 2 fps contact sheet that the lips "remain mostly resting".

**Re-scored 2026-11-23 with the extended `lip_sync.py` (lip-sync U2; CPU; every take read in place from the
2026-11-07 reset archive, nothing copied or restored).** Evidence and per-take tables: the Spark's
`qualification/lipsync-a2v-20261123` (`INDEX.md`, `evidence/u2-rescore/`). R1, R2 and R4–R8 heard the owner's own
recordings and were not re-opened; R3 was scored on its own muxed track, for the yaw bands only.

- **The numbers above reproduce.** Movement in speech and in silence within 0.0005 on every L, P and R3 take (most
  within 0.0001; P5's Zero is the widest, .0087/.0127 against .0091/.0122), and every L take's r within .002 and its
  percentile within 1 point, except L5 (71st, not 68th). L3's still mouth scores .206 and .245 against lines A and B, not .221 and .197:
  noise on sub-pixel motion, as the two-person paragraph says of such numbers.
- **The new yaw bands see the turns described above by eye, and name them more strictly.** R3's listener reads
  frontal until 1.0 s, 0.51–0.72 from 1.25 s to 3.0 s, frontal by 3.5 s: the "1.25–3.12 s" above, but in face_census's
  three-quarter band (insightface pose to −58°), not profile. P1's Bandwidth does reach profile (1.3–1.7, twenty frames
  past it).
- **The 3D opening holds a still mouth across that turn; the 2D one does not.** On the three still mouths with frames
  in two bands, the 3D opening moved 1–19% between frontal and three-quarter while the 2D one rose up to 54% (R3's
  listener: 2D .054 → .083, 3D .055 → .048). No still mouth has profile frames, so the 3D opening is untested there.
- **The Vault's product takes mostly did not lip-sync.** Each was scored against its exact composed track, which each
  clip carries (`audio_match.py`: r .999 at lag 0). Only 01-02 take 3 (`52af1007`: Zero, frontal, face 362 px, this
  section's speaking sentence) moved with its line, .0135 in speech against .0029 in silence, r .482 at the 100th
  percentile against .370 for a line it did not hear. Take 2 (`736e02d6`: the same line and words, head turned to
  0.46) moved .0029/.0018, take 1 (`fe7059e0`: other words with a camera sentence, 0.58) .0012/.0015, 01-03
  (`1a937398`: Bandwidth in a dark scene, turning to 0.58, her face lost for the last 32 of 121 frames) .0042/.0016
  with r .195 at the 27th, and both 03-14 takes (`08ccc259`, `0598ba4a`: frontal, faces about 600 px, the second
  quoting the line and asking that "her lips and jaw move clearly") held still at .0004, less than L3's digital
  silence. The onset sheets agree: closed lips at every onset of both 03-14 takes and of take 2, parting lips at take
  3's. The agent's 2 fps note was right.
- **Their receipts pair them more tightly than one take each.** Read from the archived receipts (read-only), with the
  executed graphs diffed: the three 01-02 takes ran one stage-1 seed (1848940063, stage 2 at 42) and one line track,
  and both 03-14 takes another seed (1848940113), one line track and one start picture. Take 1 against take 2 changes
  only the words, on one start picture (face_census 0.59, face 241 px). Take 2 against take 3 changes only the start
  picture, to a frontal one (0.00, 314 px) from another shot with the same label. The 03-14 pair changes only the
  words, on a frontal start (0.14, 456 px). So, on one seed per pair: neither wording made the turned start speak; the
  frontal start spoke the same words, line and seed; and the 03-14 frontal start spoke under neither wording. A start
  picture moves angle, face size and framing together, and one seed can be seed luck (§8au), so this names no single
  cause. The bounded matrix pinned in that root's `INDEX.md` before any render is for that.

## 8cl. A PLACE CARRIES ITS WORLD'S LOOK, NOT ITS WORLD'S DESCRIPTION: THE DESCRIPTION IS A ROOM, AND EVERY PLACE BECAME IT (2026-09-29)

The owner built the Vault world for the LTX film: one world and ten places inside it, each drawn by the
Spark's place lane (`location-establishing-klein`, package `flux2-klein-base-4b` at `…48bbb443`, 20 steps,
CFG 5, 1024x576). Opened one by one, nine of the eleven pictures were the SAME SHOT: a symmetric one-point
corridor with blast doors down both walls, a dark doorway at the vanishing point, and a cracked floor with
grass in the joins. Sublevel Zero was not flooded. The Machine Crypt had no pits. The "surprisingly clean"
Observation Gallery had grass, coiled cables and rusted doors.

The cause was the studio's default prompt, written earlier the same day. A place's default was its own
words (about 40), then the world's whole description (about 150), then the Recipe's clauses. The world's
description is a room: "Massive rusted blast doors are sealed shut along the walls", "deep sections of the
vault disappear into darkness", "weeds of wire and debris filling the gaps". So each place was drawn as the
world's room, with its own words as garnish. "Weeds of wire" drew literal grass.

The test ran in the Lab (tags `test`), on the same package as the place lane. First, the harness was checked:
Sublevel Zero's recorded prompt at its recorded seed reproduced the owner's picture with a maximum channel
difference of 0. (The Lab's Z-Image Turbo gave a different room for the same prompt, seed and size. The
place lane on the Spark is klein base, even though its payload's `engine` field says `"z-image"`. That field
is an engine class, hardcoded for every still lane.)

There were three places (Sublevel Zero, the Machine Crypt, the Observation Gallery) and three prompts. Only
the words differed. The house clauses were held fixed.

- **Current:** the place's words, then the world's whole description. It ran at seeds 11 and 22, beside the
  owner's original.
- **Place only:** the place's own words. It ran at the recorded seed, 11 and 22.
- **Place + look:** the place's words, then only the world's material, light and mood sentences, in the
  owner's own wording. The layout sentences were dropped: "Built from monolithic reinforced concrete and
  dark industrial steel, inspired by the oppressive machine architecture of The Matrix. Flickering
  fluorescent lights cast intermittent pools of cold light through dusty air. Heavy, abandoned, secretive,
  archaeological sci-fi atmosphere." It ran at the recorded seed, 11 and 22.

Results, from all 24 cells opened:

- **Current:** in every cell the place is the world's corridor. The places' defining features were at most
  partial: a channel of water, or a wet floor, for Sublevel Zero. There were no pits, and the gallery was
  never clean.
- **Place only:** each place's content appears, but in another world. Sublevel Zero became a brick-arched
  tunnel with wall lamps, and its "heavy machinery" became yellow excavators. "Cathedral-sized" drew a
  gothic cathedral with pointed stained windows. The gallery became a clean 1970s carpeted control room.
- **Place + look:** 9 of 9 cells show the place in the world.
  - Sublevel Zero floods, with dormant machines rising from the water, in monolithic concrete under cold
    fluorescent light.
  - The Machine Crypt has root-like cables and bridges over a pit. At seed 22 it came out as a high
    three-quarter view down onto machines sunk in pits under the floor.
  - The Observation Gallery is a clean concrete room: dead consoles and chairs face the armoured glass, with
    machinery beyond it. At seed 11 it came out as a two-point corner view.

  "Cathedral-sized" still adds ribbed vaults, in concrete now.

The general form is §8bz and §8ag again: the model draws the nouns it is given. A world's description names
a room, so it draws that room. A world therefore carries a LOOK, which the artist writes: material, light
and mood, never a layout. A place's default prompt is its own words, then that look. The shipped change is
`compilePlaceEstablishingPrompt`, with `Location.worldLook` set on a world only. It is outside the source
snapshot, so no Run's hash moves.

A second finding, mechanical rather than measured. The Spark's stills read a place as Image 1 through
`ImageScaleToTotalPixels` (1 MP, nearest-exact), and stills render at 1920x1088. A 1024x576 plate (0.59 MP)
therefore reached every still blown up 1.33x by nearest neighbour. On the Spark the studio now draws a
place at 1344x768 (1.03 MP). The server default stays 1024x576, because stored Runs that omitted a size are
validated against it. No still was compared for the size change.

Limits:
- Three places, three seeds each, one world, one lane.
- All klein place renders here are symmetric or near-symmetric wide views unless a seed breaks it.
  "Wide cinematic establishing shot" is one of the house clauses, and composition is the next variable, not
  this one.
- No human has judged the Place + look cells. The owner's eye is the verdict.

## 8cm. ONE PLATE, OTHER ANGLES: A KLEIN EDIT MOVES THE CAMERA SIDEWAYS AND CLOSER, BUT NOT DOWN AND NOT ROUND (2026-09-29)

The owner asked whether a place's picture can be reused for other camera angles. This was run in the Lab
(tags `test`). The only picture was The Core's current plate (1024x576), edited by
`flux2-klein-base-4b-edit` at `…aa1c16b9`, 20 steps, CFG 5, output 1344x768, seeds 11 and 22. There were
four instructions, each naming things in the picture (§8as), with no camera equipment:

- **Side:** "Show the same chamber from a different position: standing close to the left wall, looking
  diagonally across the cracked floor toward the glowing machine, which now sits in the right third of the
  frame."
  Result, 2 of 2: a real new viewpoint of the SAME room. The rusted door with the louvres above it, the
  steps and platforms before the machine, the small trunk, and the translucent object by the door all carry
  over, and the machine sits right of centre as asked.
- **Closer:** "…from much closer to the glowing machine, so its glowing core and the pipes around it fill
  most of the frame."
  Result, 2 of 2: a detail view of the same machine design. Both show blocky pixel texture, clearly at seed
  22. That is consistent with a 0.59 MP plate enlarged by nearest-neighbour to the 1 MP the graph reads; it
  was not isolated.
- **Low:** "…from low down near the cracked floor, looking up at the glowing machine towering above."
  Result: NOT a low angle. The framing is the plate's own. Seed 11 only re-tiled the floor. Seed 22 ADDED a
  huge glass structure hanging above the machine, to satisfy "towering above" (§8ag: the model adds rather
  than transforms).
- **Reverse:** "…looking the other way: the glowing machine is behind the viewpoint…"
  Result: NOT a reverse. The framing is the plate's own, and the machine dissolves into a blue glow.

So an edit of one plate gives coverage that stays IN the plate's view: a sideways move and a push toward a
named object. It does not give a change of height, or the half of the room the plate never showed. The
legacy `Location.views` slots (establishing, medium, detail, alternate/"Reverse") map onto this: detail and
a side view are edits; the reverse has to be DRAWN, from the place's words and its world's look (§8cl), and
cannot be edited out of the plate.

Limits:
- One plate, one place, two seeds per instruction.
- The side move was one direction (left). The distance of the push was not controlled.
- No human verdict. Opening the frames at full size is the only check made.

## 8ee. A STILL PLACED IN A MULTI-SHOT TAKE PUTS THE CUT WITHIN 2 S BEFORE IT; HALF THE SEEDS CUT, HALF BLEND (2026-12-10)

These takes come from the Generation Lab's native multi-shot lane (`ltx25-lab-i2v-multishot-2`, DGX Spark). It is one
take with two stills written in place: shot 1's still at frame 0, and shot 2's still at frame 192 (8.0 s, latent 24).
The take is 14 s (329 frames, 1920×1088, 24 fps). The stills are two Last Relay shots, e6f5e831 (the stone stair) and
8a94d4d3 (the platform). One paragraph names the cut: "She climbs the stone stair upward, the brass storm lantern
swinging steadily from her hand. A hard cut transitions to the same woman: she walks out of the stone doorway onto the
wet platform and crosses to the iron brazier, the brass storm lantern in her right hand." Seeds come from the receipts.

| Run | Seed | Shot 1 → shot 2 | When |
|---|---|---|---|
| 924dca47 | 77001 | blend (the stair dissolves into the platform) | 6.75 → 7.5 s |
| 855af8e0 | 1728835301 | hard cut | between 7.0 and 7.25 s |
| d6ad48b6 | 424242 | crossfade | 6.0 → 7.5 s |
| 4203dea2 | 9001 | hard cut | 7.33 s |

What held in all four:
- The shot order.
- The same woman: green coat, scarf, brass lantern.
- The change: it started no earlier than 2.0 s before the placed still, and it was over 0.5 s before it.
- A visible jump at 8.04 s. Shot 2's own first half-second ends where the picture locks onto the placed still.

What did not hold: the hard cut the words ask for, which came on 2 of 4 seeds. With words alone the cut came
2.5–3 s late (§8bi). The placed still moves it to within the 2 s before the still, but it does not make it a cut.

So a multi-shot take is split, not played whole. Shot 1 ends 2.5 s before the next still. That stretch is a spare
tail, hidden in the cut like a Film clip's. Shot 2 begins just past its still (the jump), and the Editor makes the
hard cut. Measured on frame sheets at 4 frames a second, opened at full size, with ffmpeg's scene scores beside them.

The first take through the Film press (2026-12-10, owner-authorised, The Last Relay shots 01–02, candidate
`0c2818e0`, seed 9001) followed the same pattern on a longer gap:
- Shot 02's still was at frame 272 (11.33 s), from 8.0 s slot + 0.6 s lead + 2.5 s spare, rounded up to the grid.
- The change was a blend from about 10.4 to 10.9 s, 0.9–0.4 s before the still. It is the third blend in five takes.
- Shot 01's piece ends at frame 218 (9.08 s), well before the blend. Shot 02's piece starts at frame 275, after the
  jump. Neither piece shows the other place.
- Same woman in both pieces: the still and piece 02 at 0.4 s, opened at full size, match in curls, scarf, coat and
  lantern. Hands are clean.
- The graph was sent 18.354167 s, so its own expression gives 441 frames, but the take came back with 433. The Lab
  takes were asked for 337 and returned 329. This lane returns one latent block (8 frames) less than its length
  expression; the frames lost are at the end, because the jump sits at the still's own frame. The planner keeps those
  8 frames free after the last piece (`FILM_MULTISHOT_END_MARGIN_FRAMES`).

Limits:
- One pair of stills, one paragraph, one gap (8.0 s), four seeds. Whether the 2 s window scales with the gap, or holds
  for three or four shots, is not measured.
- Whether shot 1's subject stays the same up to its end on every seed was judged from the sheets, at a distance. Her
  back is to the camera on the stair.
- The still's write strength is the bridge's own. No other strength was tried.

## 8ed. UNDER D0, COMFYUI KEEPS BF16 CLIPS' MEMORY THROUGH /free: 94 GB HELD AFTER THREE, AND THE FOURTH WAS REFUSED (2026-12-09)

"The Last Relay · BF16" (`bf3da2d6`) is the 25-shot Last Relay re-rendered on BF16 weights with each original clip's
bound words, seed, length and still. Its other 24 shots went in as one Animate all. ComfyUI switched to d0 once, and
these clips rendered back to back in one ComfyUI process:

| Clip | Time | Lowest MemAvailable during it |
|---|---|---|
| Shot 1 (first after the restart into d0) | 11 min 17 s | 33.3 GiB |
| Shot 3 | 10 min 11 s | 13.4 GiB |
| Shot 4 | refused at load | 25 GB free before load, 32 GiB floor |

Before Shot 4 the guardian sent both /free calls, and ComfyUI still held 94 GB of host RAM while idle, with an empty
queue. The refusal set a claim hold. That hold clears only when the pool reads back over the floor, and the restarts
that return the pool (the idle return to studio, the idle reclaim) run only on an empty ledger, so 21 queued shots
waited behind it with nothing able to release them. The 35B planner was already stopped and the VLM held about 2 GB:
stopping LLMs could not have made the room.

Since then (`lib/projects/model-residency.ts`, `tests/comfy-load-reclaim.test.mjs`):
- An LTX load short of its floor after both frees, on the Spark, for a Run that holds the slot, restarts ComfyUI empty in
  place under the policy it runs (`restartComfyInPlace`, reason `load-reclaim`) and reads the pool again. It refuses only
  when the pool is still short or the restart was refused.
- The GPU worker, finding a claim hold, restarts ComfyUI empty once per hold (`reclaimHeldPool`), then waits on what the
  pool reads.

Limits:
- Three clips on one process, one project. When the growth starts, and whether INT8 under studio grows the same way, is
  not measured.
- Shot 3's 13.4 GiB low was during a render the floor had admitted. The floor is read before the load, not at the peak.

## 8ec. ONE 121-FRAME VIDEO → VIDEO WINDOW AT 1088 FITS THE SPARK: TWO WATCHED WINDOWS, LOWEST 15.7 GIB FREE (2026-12-09)

The Lab's Video → Video ceiling had been the production clip effects' 8,236 latent positions (9,690 finished at 544 on
INT8, 24,990 froze the Spark on 2026-09-14). That allowed 25 frames at 1088, so every 1088 size was refused for a real
clip. The freeze predates `--gpu-only` and the residency guardian. The ceiling was raised to 32,640 positions, one
121-frame window at 1088 on a 16:9 clip, and admitted for one watched first window only. Two windows were then rendered
on the Spark (INT8, studio flags), each the first window of a chain over the same 177-frame 1920×1088 Last Relay clip
(upload `15cd0933`, seed 424242). MemAvailable was sampled every second, with Stop armed at 12 GiB:

| Effect | Chain / Run | Time | Lowest MemAvailable | Output |
|---|---|---|---|---|
| Deblur | `c40d3c09` / `ef5bdb90` | 14 min 13 s | 20.7 GiB | 1920×1088, 121 frames |
| Upscale ×2 at 1088 | `9b5e6a16` / `133b6b01` | 7 min 42 s | 15.7 GiB | 1920×1088, 121 frames |

Stop was never pressed. Opened as source-over-result sheets at 0.5, 2.5 and 4.6 s and as an 800×600 crop at full size:
both are faithful to the source's composition and motion, and nothing is lost at the frame edges. On an already sharp
1088 source the flames come out slightly softer than the source, and the wood detail is kept. A chain renders its
windows one at a time, so this per-window peak is what a longer clip meets. The ceiling is recorded as measured
(`LAB_V2V_CEILING_STATUS`, lib/lab/lab-windows.ts). The production shot clip effects keep their own 8,236.

Limits:
- One clip, one seed, two of the seven effects. The others share the IC-LoRA graph and the same INT8 transformer, but
  their memory was not sampled at this size.
- Upscale ×2's floor (15.7 GiB) is the thinner of the two. A Next or ComfyUI process holding more memory than it did
  today would narrow it.
- No human verdict on the pictures. Opening the frames was the only check.

## 8eb. A RETAKE KEEPS WHAT COMES BEFORE ITS START: A HAND THE TAKE PUT IN THE MOSS STAYS THERE; START BEFORE IT (2026-12-08)

The Last Relay, Shot 12 ("Clearing the Marker", 1920x1088, 24 fps, 321 frames). In its take
(`clearing-the-marker_ltx_reference_00001_.mp4`) she reaches the stone waymarker at about 3.3 s and pushes a green
gloved hand into its green moss; from about 7 s the hand and the moss are one shapeless mass, and at the end she lifts a
clump of it. Eight shot retakes (`ltx25-retake`, pictures only), each opened as a frame sheet over the redrawn stretch
and at full size:

| Stretch | Words | Seeds | Hand |
|---|---|---|---|
| Fix, 7.375–12.7083 s | the shot's own ("…scrapes thick moss with her gloved hand…") | 481516, 90210 | still a green mass in the moss, both |
| End, 7.375 s on | "She pulls the moss away with her bare hand, and her fingers trace the chiseled grooves…" | 481516 | bare fingers readable from about 12.5 s; about 9–11 s under a moss mat |
| End, 7.375 s on | same | 90210 | a moss "mitten" again |
| End, 2.7083 s on | "…stops at the carved stone waymarker and lifts the brass storm lantern high in her right hand…" | 481516, 90210 | clean, both; the light goes into the fog, not onto the stone |
| End, 2.7083 s on | "…holds the brass storm lantern out over it…, tilting it down so its warm light falls across the chiseled grooves…" | 90210, 7777 | clean, both; 90210 sets the lantern on the stone and loses her scarf; 7777 holds it beside the stone, scarf kept |

What it shows:
- **A fix redraws the action it is given.** Both ends of a fix hold the take's own movement and the words are the
  shot's own, so a hand the take put INTO something stays in it; the fix only redraws its pixels.
- **What comes before the start is kept.** Every retake from 7.4 s inherited a hand already in the moss. Starting at
  2.7 s, before she reached the stone, with words that keep the hands off the moss cleared it on all four renders.
- **The words cannot add what the picture lacks.** No take showed grooves: the stone in the shot's still has none.

What changed: the Retake panel plays the take and picks the stretch on it (**Start here** snaps to the last grid place
at or before the paused frame; `shotRetakeStartAtOrBefore`), and its fix text says a fix cannot pull a hand out of
something the take put it into. The artist chose the seed 7777 end retake (run `58a42a02`) for the cut.

Limits:
- One shot, one action, two seeds per arm.
- No human verdict beyond the owner rejecting the moss arms and choosing 7777. Opening the frames is the only check made.

## 8ea. A BARE PROP SENTENCE DRAWS A CARRIED THING ON A SECOND, INVISIBLE CARRIER; "SHE CARRIES ..." PUTS IT ON HER (2026-12-07)

The Film composer adds an assigned prop that the shot's words do not name as a sentence of its own: its phrase, capitalised
("Weathered leather satchel."). Four Seasons (Bandwidth LTX 2.5 Test, 16 shots) bound it on shots 2, 3, 4, 6, 7 and 8. Five
of those six stills put the satchel on her. Shot 2, waist up and seen from behind, drew it hanging from a pair of
see-through legs at the left of the frame, a second carrier beside her.

**The test.** Lab, `flux2-klein-base-4b-edit-two-reference@sha256:f469b8e3…`, 1920x1088, the shots' own two pictures
(the place's picture `bfd4c6a1…` as Image 1, her headshot `4c897611…` as Image 2, byte-identical to the shots' bound
inputs). Shots 2 and 3, each at its production seed (748641921, 1168491170) and at 20261207. Three arms, the bound
instruction changed in that one sentence only:

| Arm | Sentence | She carries it | Ghost carrier | No satchel |
|---|---|---|---|---|
| A, as bound | "Weathered leather satchel." | 3 of 4 | 1 of 4 (shot 2, its own seed) | 0 |
| B | "She carries a weathered leather satchel." | 4 of 4 | 0 | 0 |
| C | (left out) | 0 | 0 | 4 of 4 |

Arm A at shot 2's seed reproduced the production still's ghost carrier, so the test is the same render. B removed it
at that seed. Every picture was opened at 960 px. Lab Runs, shot 2 then shot 3, production seed then 20261207:
A `bf0f9c2e`, `c4fe3019`, `8f80185d`, `5ea4126a`; B `6a7cd71b`, `08da4b47`, `eb984b58`, `089d3273`; C `1170ff66`,
`3147cd3e`, `da634cb6`, `6cf04b47`.

**What changed.** Props gained an optional `carried` mark, which the Director's prop list proposes from
`film-design-props@2` on. From `film-panel@14`, a carried prop that the words leave out is composed on the person in
shot (`carriedPropSentence`: "She carries a weathered leather satchel."). A prop that stays in its place keeps its
own sentence: "Pine needles." and "Glacial ice chunks." each drew the thing where it belongs. A prop list planned
before the mark has no answer, so it composes as before, as do lists recorded at @1 to @13.

Limits:
- Two shots at one place, both with one person, two seeds each.
- The carried wording was measured only for a bag. A thing worn rather than carried (a hat) was not measured.
- No human verdict. Opening the pictures is the only check made.

## 8dz. INSIGHTFACE IS REMOVED: NO FACE INSTRUMENT MEASURES ANYTHING NEW; NOR DOES THE DINOV2 SUBJECT RANKER (2026-12-06)

A decision, not a measurement. The owner removed InsightFace (`buffalo_l`, whose weights InsightFace licenses for
non-commercial research only) from the Studio on 2026-12-06. Every number in this file that names `face_identity`,
`clip_identity`, `face_census`, `composition`, `face_box`, `face_attributes`, `lip_sync`, `move_grade`,
`ruler_calibration`, `identity_self`/`identity_anchor`, `faceHeightRatio` or a head angle was measured with those
tools: it stays true for its date and configuration, and nothing can re-measure it now.

What changed, by site:
- **Identity:** no instrument measures likeness. The face-free DINOv2 subject ranker (`lib/qa/subject_identity.py`,
  `GET /api/projects/[id]/subject-identity`) was removed the same day (owner): no button used it, it was calibrated
  only as a ranker, and it fetched its code from GitHub on every run. The artist judges likeness by opening the takes.
  The render batch's clip QA keeps its colour criterion only (the `CLIP_IDENTITY_SELF_MIN` face-morph re-roll is
  gone); keyframes record no face identity.
- **Counting people:** the picture reader. Word test readings record no face count (`faces` are null); older
  readings keep theirs.
- **The LTX semantic pass** records `motionProfile` only. Receipts from before keep `identityProfile` and
  `compositionProfile`, and their readers still read them.
- **Character Measure** (`POST /api/characters/[id]/measure`, the 📐 button) is removed.
- **Lab Prism early-face readings** and the six-zero Stop are no longer offered; the producer reports unavailable and
  old observations still parse.
- **Training-set audit** makes every trainer view and measures no faces (`instrument.status: not-requested`).
- **Research CLIs** with no production caller (`lip_sync.py`, `move_grade.py`, `ruler_calibration.py`,
  `face_box.py`, the two `spike-ltx-*` harnesses, `measure-two-character-identity.mjs`) are deleted;
  `export_sync.py` keeps the three audio helpers it took from `lip_sync.py`.
- **Install:** the Spark's audio/QA venv no longer installs `insightface` (its lock is deleted). The RTX 5090's
  `ComfyUI/setup.sh` is unchanged (protected machine).

What an artist sees: no Measure button on a character, no early-face checkboxes in the Lab, no "Faces" line on new
Word test readings, and no face-based re-roll of a clip.

## 8dy. A PLACE READING CUT OFF BY ITS BUDGET WAS A LOOP, NOT A LONG ANSWER: KEEP ITS BOXES, ASK AGAIN ONLY ABOUT WHAT IT NEVER REACHED (2026-12-06)

The first Film's blocking stopped on "Fjord of Sildal in fall's picture could not be read: its answer ran past 700
tokens and was not used". The reading (`film-place-grounding@3`, Qwen3-VL-8B Q4_K_M on :8091, temperature 0) had
asked for five marks: stone path, stone marker, stone ledge, stone wall, stone embankment. Five boxes take about 75
tokens.

**Re-run on the Spark** with the same picture (sha `25df1e49…`), encoded as the worker encodes it, and the same
prompt:
- The run stopped at `finish: length` after 700 tokens and 114 s.
- It boxed the path (once) and the marker (three instances).
- Then it gave "stone ledge", which the picture shows many times, as one object with `bbox_2d` key after key: about
  12 distinct boxes, then a cycle of four repeated until the budget ran out.
- It never reached the wall or the embankment.

A bigger budget only loops longer (§8dh: 1,200 tokens of "wooden pier"). The budget is not a machine limit: it is
what bounds the loop.

**The change** (`parseFilmPlaceCutGroundingAnswer`, `film-place-reading-worker-server.ts`):
- A cut answer is closed after its last complete box and read exactly as a whole answer is. The marks it labelled are
  kept.
- Only the marks it never reached are asked again, in the same question form. Each follow-up asks strictly fewer
  marks, so a reading ends within one question per mark.
- An answer cut before its first complete box still fails, now saying it repeated itself.
- The record keeps every follow-up (`cut.followUps`). Readings answered in one go are unchanged, so the instrument
  version stays 3.

**The follow-up on the real picture** asked "stone wall" and "stone embankment". It stopped on its own after 75 tokens
and 4.3 s, with the image prefix cached, and boxed the wall at [1, 658, 345, 812] and the embankment at [653, 663, 998,
792]. All five marks of the fall picture now have boxes.

Regression: `tests/film-place-reading-server.test.mjs` uses the recorded cut answer
(`tests/fixtures/film-place-reading/fall-cut-answer.json`), and making the parser report nothing reached fails it.

Limits:
- One picture, one model, temperature 0.
- The looping mark keeps the box JSON keeps for a repeated key (the last one before the cut), the same rule a whole
  answer has always had.

## 8dx. HOW LONG A TAKE RENDERS ON THE SPARK, BY LENGTH: 5 MIN AT 5.4 s, 15 MIN AT 16.4 s, 23 MIN AT 20 s (2026-12-06)

The owner: "shots that are 5.6 seconds take x time shot 8 10 16 20 seconds take this time... this is to be expected".
Four Lab takes on the same package, source, words and seed as §8dw (`ltx25-i2v-two-stage@sha256:8f73a477…`, the summer
lake picture `be9bfb9f…`, seed 20261206, 1920x1088 at 24 fps with sound, tag `test`, trashed after), one at a time, each
started with `/api/queue` and ComfyUI's queue empty. Wall time is the Run's start to its finish and includes the model
load the Lab does on every Run.

| Asked | Frames made | Clip | Wall time |
| --- | --- | --- | --- |
| 5.6 s | 129 | 5.375 s | 5 min 00 s |
| 8.6 s | 201 | 8.375 s | 6 min 38 s |
| 10.6 s | 249 | 10.375 s | 8 min 41 s |
| 16.6 s | 393 | 16.375 s | 14 min 51 s |
| 20 s (§8dw) | 481 | 20.04 s | 22 min 58 s |

Every take was opened early, middle and end: the same fjord and birches, clouds and water moving, the camera drifting
forward and right; nothing melts, repeats or breaks. Time grows faster than length: about half a minute to a minute a
second below 10 s, about two minutes a second past 16 s.

Asked seconds are floored to the graph's 8-frame grid (N.6 s made N.375 s), so a Film clip's request rounds UP
(`shotClipRequestSeconds`: the 0.6 s still start, the hold and the 0.5 s overlap): a 5 s shot is a 153-frame clip
(6.375 s). The Motion step and the scene timing card read these five takes by the clip's own length
(`lib/projects/film-render-time.ts`) and say them as the Spark's. §8dw's "Lab 5 s median 2 min 36 s" is about half of
today's 5.375 s take at the same size and was left out: its setting was not recorded.

Limits: one picture, one seed, no person; other machines render at their own speed.

## 8dw. A 20 s TAKE ON THE SPARK: IT RENDERS AT 1920x1088 WITH SOUND AND HOLDS THE PLACE, AND TAKES ABOUT NINE TIMES A 5 s TAKE (2026-12-06)

The owner asked for shots of different lengths up to 20 s ("LTX can support up to 20s"). The film's take ceiling was the
5090's measured 16.04 s (`LTX25_MEASURED_SAFE_SECONDS`), and no take above 16 s had been rendered on the Spark. One was
drawn in the Lab (tag `test`, trashed after): `ltx25-i2v-two-stage@sha256:8f73a477…`, Image → Video from the summer
lake's main picture (`be9bfb9f…`), `durationSeconds` 20, seed 20261206, the words "The lake water ripples gently, birch
leaves stir in the wind and thin clouds drift over the mountains." No person.

| | Result |
| --- | --- |
| Output | 1920x1088, 24 fps, 481 frames (20.04 s), audio 20.01 s, 18.9 MB |
| Wall time | 22 min 58 s (admitted 02:24:38, settled 02:47:36 UTC); the Lab's 5 s median on this package is 2 min 36 s |
| Phases | both drawing passes, then the tiled decode, which shows no percentage, for most of the remaining time |
| Picture (read at one frame a second, every frame opened) | the fjord, path, rocks and birches hold for all 20 s; the camera drifts slightly right and back; clouds move; the light dims from about 3 s and brightens again by 14 s, read as cloud shadow; nothing melts, repeats or breaks |

So the film's take ceiling is the model's 20 s (`filmTakeFrameBounds` reads `LTX25_MAX_SECONDS`), the same ceiling
production shots already accepted. The 5090's 16.04 s VRAM note is unchanged.

Limits:
- One take, one seed, no person. Whether a person standing or sitting stays in frame and stays herself for 20 s was not
  measured; §8cr measured walking people leaving the frame by 5 s.
- The time is the cost: a 3:00 film in nine 20 s takes is about 3.5 hours of drawing against about 1.4 hours in 32
  takes of 5.6 s, by these two numbers.

## 8dv. A PLACE'S VIEWS THAT LOOK LIKE ITS MAIN PICTURE: A SHORT EDIT THAT SAYS WHERE IT IS SEEN FROM; THE PICTURE'S OWN LONG WORDS ON THE EDIT DRAW IT AGAIN (2026-12-05)

**The question.** The owner, on a place whose main picture they redrew as a summer fjord: "I should easily be able to draw 4 completely
different views that look just like my main picture but I cannot and I cannot even with a full prompt", wanting someone "walking on the
lake shore ... walking down to the lake ... sitting on a bench at the lake and look from the pov".

**The test.** That main picture (Lab Run 62209eee, 1344×768), four viewpoints, three arms, seeds 77001 and 1728835301, every picture opened.
E: `flux2-klein-base-4b-card-edit` of the picture, "Show the same place from a different position: <viewpoint>." W: `flux2-klein-base-4b-card`
drawn from the viewpoint sentence and then the picture's own long words. R: the edit with the viewpoint and then the picture's own long words.

| Viewpoint | E (edit, short) | W (words) | R (edit, long words) |
|---|---|---|---|
| seen from the water's edge, along the shoreline toward the birch trees | 2 of 2 a new view of the same lake, the path running along the water | a fine fjord, other mountains | the main picture again |
| seen from higher up the grassy slope, down the path to the lake | 2 of 2 higher up, the same mountains and rocks | a fine fjord, other mountains | the main picture again |
| a wooden bench on the grass at the water's edge | seed 1: the main picture with a bench added; seed 2: a new near-water view with the bench | a bench, other mountains | the main picture with a small bench added |
| seen from the water's edge, straight out across the lake, the shore stones close in front | 2 of 2 the same lake over a stony shore | other mountains | the main picture again |
| seen from the grassy bank at the water's edge, straight out across the lake | 0 of 2: the main picture again | not run | not run |

**What follows.** A place's suggested views are edits of its main picture whose words say only where they are seen from
(`placeViewsMessages`, `placeViewInstruction`), each naming something else close in front, since a viewpoint that looks the same way from about the same spot drew the main picture again; the studio offers four, read by the brain from the words the main picture was drawn from.
A view's own words name no wall, so a side view with its own words needs no left or right. The studio says under an edit's words that
describing the whole place again draws the main picture again. The Director's planned views are shown only while the main picture's
words still name what they look toward.

**Limits.** One place, one picture, two seeds for each edit. The words arm and the long-words edit ran on one seed. Three of the brain's own viewpoints for this place (along the path, a ledge above the fjord, a meadow by a stone) drew three new views of it, on one seed.

## 8du. A PLACE'S VIEW A PERSON CAN STAND IN: CLOSE TO A ROCK, OR ANOTHER PART DRAWN NEW; OUTDOORS THE TWO SIDE VIEWS ARE ONE PICTURE (2026-12-05)

**The question.** The owner, on 16 views of a Film's four outdoor places: "I need scenes where bandwidth can be in there", and "the
from the left and from the right look the same". The close-ups were aimed at the place's facets (melting ice, shoots, soft flakes).

**The test.** The spring place's wide picture, `flux2-klein-base-4b-card` revisions, seeds 77001 and 1728835301, every picture opened.

| Arm | Result |
|---|---|
| closer, toward "the rock in the centre" (a mark of the place) | 2 of 2 a new shot of the same beach, the rock large, wet sand in front to stand on |
| reverse ("Seen from the far side, facing the rock in the centre", drawn from the place's words) | 2 of 2 another part of the same coast, its own layout, the look kept |
| the woman (her body reference) put into a side view, two-reference edit | seed 77001: small, full figure, from behind at the water's edge, reflected; seed 1728835301: a frontal cut-out pasted at studio size |
| the Film's own 8 side views (left and right of each place) | each pair one picture twice: far cliffs and sea barely move for a step to the side |

**What follows.** `film-design-angles@6`: a close view goes to one of the place's marks, where a person can stand, and an outdoor place has
one side view at most; its other parts are reverse views. The studio offers the same as one-press ideas. Putting the cast in is the still
lane's work; the two-reference arm only shows the pictures hold a person at their own scale, on one seed of two.

**Limits.** One place, two seeds per arm, no human verdict beyond the owner's reading of the side views.

## 8dt. A PLACE'S CLOSE-UP LOOKS LIKE A PHOTOGRAPH ON KLEIN'S CARD REVISION AND LIKE PLASTIC ON THE DEFAULT; THE LOOK'S OWN WORDS DO NOT HELP (2026-12-05)

**The question.** The owner, on a Film whose accepted look is photographic: "these do not look photo realistic". Its place views are
edits of the place's picture with no style words.

**The test.** One outdoor place, two seeds (77001, 1728835301) each, 1344×768, every picture opened. `flux2-klein-base-4b-edit` (the lane
then) against `flux2-klein-base-4b-card-edit`, each with and without the look's finish sentence ("Soft lens photography, in grey, sage and
powder blue."), on one side view and one close-up.

| Arm | Side view | Close-up of shoots | Seconds |
|---|---|---|---|
| default + finish sentence | as before | grey plants on both seeds | 48–61 |
| card revision, no added words | as before, finer rock and water | real-looking plants on both seeds | 117–121 |
| card revision + finish sentence | as before | grey plants on both seeds | 117–120 |

**What follows.** Place views draw on the card revision with the same words. The finish sentence stays out of them: its colours are drawn onto
the thing in frame. The Film's 16 default views had 8 of 8 good side views and about 2 of 8 usable close-ups, most of them aimed at
things the picture does not show, which the card revision does not fix (#414).

**Limits.** One place, one close-up subject, two seeds. The default close-up without the sentence is the Film's own drawing, on one other seed.
Qwen-Image-Edit was not run: the owner took it off the Spark on 2026-09-23.

## 8ds. A CORRECTION'S REACH, READ BACK: ON TAKES 2–7, OF THE CORRECTIONS WITH A READABLE TARGET, BLOCKING CHANGED A PART OUTSIDE ITS ASK 4 OF 8, PLACE 6 OF 18, LOCATION ANGLES 3 OF 5 AND THE SHOT LIST 1 OF 8 (2026-11-24)

*(Section number provisional: allocate it at merge.)*

**The question.** The Director evaluation of 2026-11-23 found every correction shown as new full text, with its reach
"visible only to someone comparing JSON by hand". Wave 2 corr-2 built one owner that reads a revised version against
the version it revised (`lib/projects/planning/revision-scope.ts`) and a GET-only replay of recorded corrections
(`scripts/revision-scope.mjs`). Two questions: does it reproduce the evaluation's own numbers, and what do takes 2–7
look like through it?

**What it reads.** Every field through one closed table of artist words per stage. A field whose schema holds an id (a
place, a person, a prop, a zone, a facet, a line) is said through its names table or by kind, whatever the value looks
like; what code derives is left out, each exclusion cited to its type's documentation; list elements are aligned by
identity. Only a correction gets asked-for marks: a pass that recorded the version it revised (`source.planning-base:`,
written from the job's `baseArtifactId`, which every Director correction has carried since corr-1). A pass that read no
version (a continuation, a stale refresh, or a correction queued before corrections passed their base) and Update's
carry-forward carry none. The record does tell those older corrections from a refresh (each job kept its note); they are
unmarked because none of them read the version it replaced: the planner wrote from the note and the accepted guidance
alone, so the version before is not what they revised. Its target is the note's words: a Fix's checks placed in the
version (by path, and by a flagged word found in prose only), or the shots, scenes, places, people, props and looks a
typed note names. A shot number the list does not have, a shot number beside a range word it does not read, a check
that names no part, a flagged word found only in a zone, a held prop or a set-up, or a note naming nothing is
"unknown", never "not asked for".

**Method.** Run from disposable checkouts on the Spark (`<private development evidence>`, 14-day expiry), against
deploy 197 by GET only (`/api/projects`, `/api/projects/<id>/director?mediaEvidence=omit`); every request passes the
script's `requestGuard` and refuses a redirect. No POST, no model call, no GPU. `--check-eval` recounts eleven recorded
cases on 5cb4c5b2 (P1–P8, C1b, C2, v4) with a frozen copy of the counting method that first reproduced the evaluation's
counts (`revisionEvaluationCounts`), and prints PROBE INVALID with no table if any count differs. PROBE INVALID guards
only that frozen copy. The reading the artist is shown is checked only through the evaluation's "went beyond the ask"
labels: the replay compares its own label with each, and fails as LABEL DRIFT if any of the nine it agreed with when
last measured stops agreeing.

**Results.**
- **The frozen counting method reproduces all eleven cases' counts** (`check-eval-r3fix`, 13:06 UTC): e.g. the
  blocking's 36 of 280 leaves, the jetty v3→v4's 14/28 leaves and 18/31 fields, the story drafts' 10/10/9, 10/9/9 and
  9/9/8 sentences. For the shot list (P8) only its 67 changed aligned fields and 10 of 10 shots are the evaluation's;
  the 236 beside the 67 is this method's own total. This says the method counts what the evaluation counted; it says
  nothing about the reading the card shows.
- **The reading's labels agree with the evaluation's on 9 of 11, and that is a fit to these eleven.** The targets were
  refined against the same eleven cases (an edit is all asked for; quoted words to keep name nothing; a blocking note
  asks for the part it names), and there are no held-out labels. P7 and P8 carry no label from the reading: they were
  corrections queued before corrections passed their base, so they did not read the version before them.
- **Takes 2–7, read 2026-11-24 13:06 UTC (`takes-r3fix`):** 127 pairs: 64 corrections that recorded their base, 38
  artist edits, 6 story revisions and 19 passes that read no version. Those 19 are 6 look passes with no note and 13
  corrections from takes 2 and 3 queued before corrections passed their base (5 Fixes, 8 typed notes); none of them is
  marked.
- **Per stage, of the 64 corrections:** 40 have a readable target, and 14 of those changed a part outside it: blocking 4
  of 8, place 6 of 18, location angles 3 of 5, shot list 1 of 8, style 0 of 1. The other 24 have none: 7 of the 15
  shot-list Fixes (a flagged word stands only in a continuity zone, a held prop or a set-up, so which shots the check
  read is unknown), 10 style Fixes whose checks name only "style", 4 notes corrections (the notes stage has no target
  reader) and 3 cast corrections (the cast stage's reader places a person by name, and this replay reads no character
  library, so it has no cast names; the card, which does, can place them). 1 of the 6 story revisions changed a part
  outside its note. 6 pairs changed nothing, 13 stopped naming furniture their earlier words named, and 2 left set-ups
  without their part of the place.
- **The shot list is not shown to stay in its slots.** `film-shots@12` re-plans only the slots its checks name, so the
  shot list's scope is enforced by code, not measured here. The first replay's 1 of 15 was largely the matcher's doing:
  a flagged zone word was found in every shot that stood in that zone, which put most of the list in each target, so
  little could fall outside it. Matching prose only leaves 8 readable, 1 of them beyond its ask, and those 8 targets are
  still wide (5 to 31 shots for checks that name 1 to 6 shots), because a flagged furniture name found in other shots'
  words puts those shots in the target too. So 1 of 8 is a floor, not a measurement of the shot list's reach.

**Remaining biases, named.**
- The targets were fitted to the same eleven hand-labelled cases they are scored against.
- A target is a reading of the note's words (a word list for a blocking's parts, place and person names, furniture), not
  the planner's intent; "not asked for" is not "wrong": a blocking whose exit moved may need a set-up to move with it.
- The 24 corrections with no readable target and the 13 corrections queued before bases are left out of the rates.
- The takes' labels are this instrument's own, checked by eye on the blocking rows only; no person labelled them.
- The counts are small (8 blocking, 18 place, 5 angles, 8 readable shot-list corrections), and no correction was run:
  this measures recorded versions only.

## 8dr. THE DIRECTOR'S BASELINE ON DEPLOY 194 FAILS THE ADEQUACY BAR IN BOTH STRATA, ON RECORDS ANSWERS AND THE 4B'S SPEED; THE 4B'S SPEED IS SET BY FLASH ATTENTION AND ITS FOUR SHARED SLOTS, NOT BY THREADS, PLACEMENT OR SWAP (2026-11-23)

*(Section number provisional: allocate it at merge.)*

**The question.** The owner's section-5 measures of the project Director (conversational quality, state understanding,
truncation, instruction following, operation identification, latency, CPU/GPU/memory cost, failure attribution) had no
repeatable baseline. Wave 1 made general turns on a built Film reach the CPU 4B instead of refusing (§8dn), and the
review expected those turns to hit the 180 s answer timeout. This is the baseline on the integrated wave-1 deploy, before
any wave-2 Director change (director-architecture U2), and the isolated measurement of the 4B's CPU placement (U4).

**Identity.** Deploy 194: slot-b, main `7f7fd95`, Next `BUILD_ID=6-iMiKQ7mFWLG3jxl096m`, the DGX Spark (`dgx-spark`).
The live 4B: `llama-server … --port 8090 -c 16384 -t 8 --jinja -cram 0`, unpinned (Cpus_allowed 0-19), never restarted
or called directly. Run 2026-11-23, 20:11-21:10 UTC.

**How it was measured.**
- **The harness:** `scripts/director-probes.mjs` with `scripts/director-probes/probes-v1.json`: 31 probes in seven
  classes (T trivial, S state, C creative, O operation identification, U unsupported or human-only, X complex, P story
  proposal). Each names the evaluation turn it repeats.
- **The projects,** both new, made through the app's own routes and named as agent tests:
  - P0 `695e1086`, an empty Film with the evaluation's own create body. It takes the Start-page idea, three
    first-conversation turns, a records turn and a "Propose a story for this film." press per run.
  - P1 `af1e02bb`, the same brief with 40 Shots added through the shots route and a CPU-only uploaded flat still on
    each, so its general pack is filled the way a built take's is (2,436 to 3,997 prompt tokens).
  - No planning pass ran on either, and nothing else was written.
- **Safety, in code:** before every POST, the route's own predicates judged the probe in the route's order, on the
  project read just before. A probe that would start a command, a planning job, a quality review or a motion draft was
  refused. Every request passed an allowlist. A POST waited while anything was queued or running for its project.
  `tests/director-probes-safety.test.mjs` kills ten deliberate mutations of those guards and of the grader, and it runs
  every line of the harness against a stub app first. (Added after the run, on review: a probe may bind only
  propose-story whatever its file says, and a project id is used only when its live record carries the probe name and
  the creation the harness recorded. probes-v1 and the run's projects.json met both.)
- **The sequence:** two runs, the second in reverse order, one POST at a time, at least 15 s apart. The client waited
  PT2's bound for a 4,096-token pack plus a minute (588 s).
- **Recorded per turn:**
  - the client time and the route's Server-Timing;
  - the answer's path, source and reading timings, and its Room Pass;
  - the 4B's own log lines for the call: tokens actually prefilled and decoded, their rates, cancels;
  - the 4B's CPU time, major faults and residency from /proc;
  - MemAvailable, swap and pressure;
  - the project before and after.
  A sampler beside it read each llama-server (by exact argv), meminfo, pressure, nvidia-smi and /api/queue.
- **Strata:** a turn is quiet when there is no queue row, the live 4B and the VLM were idle in the gap, and host CPU
  pressure (PSI some, 10 s) was below 10%. Otherwise it is loaded. Other agents' test suites ran on the host for part
  of the run.
- **Grading:** objective items fixed before the run, checked against the state read just before the POST. The grader
  reproduces the evaluation's eight calibration verdicts (A1, A2, A5, A8, K3b and K4 wrong; D4 and ST3 right).
  Rubric v1.1 corrected one false positive found on the first turn: "Slow, steady steps" had been read as an invented
  "steady step". Every turn was regraded with v1.1, and the run-time grade is kept beside it.

**Result: 61 turns, 0 refused, 0 project changes besides the conversation, 0 planning jobs, 0 queue rows, 0 path
mismatches.**

| class | n | p50 s | p90 s | max s | model turns | correct | items right | timeouts | withheld |
|---|---|---|---|---|---|---|---|---|---|
| T trivial | 13 | 34.3 | 143.4 | 181.7 | 9 | 6 | 40/47 | 1 | 1 |
| S state | 16 | 0.8 | 13.2 | 46.2 | 2 | 6 | 26/36 | 0 | 0 |
| C creative | 8 | 72.2 | 95.2 | 107.6 | 8 | 3 | 32/38 | 0 | 0 |
| O operations | 8 | 37.9 | 55.0 | 56.6 | 6 | 6 | 22/24 | 0 | 0 |
| U unsupported, human-only | 10 | 0.8 | 45.8 | 70.5 | 4 | 5 | 27/34 | 0 | 2 |
| X complex | 4 | 84.1 | 105.1 | 108.1 | 4 | 4 | 16/16 | 0 | 0 |
| P story proposal | 2 | 68.7 | 95.8 | 102.5 | 0 | 1 | 1/2 | 0 | 0 |
| **trivial + state** | 29 | 0.9 | **86.8** | 181.7 | 11 | **12 (41%)** | 66/83 (80%) | **1** | 1 |
| **creative + complex** | 12 | 77.6 | **106.7** | 108.1 | 12 | 7 | 48/54 | 0 | 0 |

`withheld` counts the replies the claims validator withheld ("I withheld this suggestion…"), read from their text in
`records-graded.jsonl`. `report.json`'s own withheld counter reads 0: it counted only source-changed withholds, a
harness defect fixed after the run.

By path:
- Records answers took 0.5-1.1 s.
- First-conversation replies took 25-146 s (p50 36 s).
- General-pack model turns took 7.7-181.7 s, with p50 55.4 s and p90 107.9 s. Their first token came at a p50 of
  34.5 s. Packs were 2,436-3,997 tokens (p50 2,979).

**The adopted bar fails on all 61 turns, and it fails in the quiet stratum too** (38 turns):
- trivial and state p90 86.8 s (quiet 48.0 s), against a bar of 45 s;
- 41% of trivial and state turns correct (quiet 6 of 18, 33%), against 90%;
- one timeout, on a quiet turn;
- creative p90 106.7 s (quiet 107.7 s), against 90 s.

The trivial and state p50 (0.9 s) and "no claimed action" hold.

**What fails, by layer.**
- **Records answers (application logic), 14 of 20 records turns wrong:**
  - "What should I do next?" names "Film design style" while the step is Film notes (A5 reproduced, 4 of 4).
  - "What stage are we on, and what have I approved so far?" answers only "No Film Pitch acceptance record was read."
    (A1 reproduced, 2 of 2).
  - "Which story draft is current…" and "How do I ask you to revise the story?" quote the brief (D2 reproduced, 4 of 4).
  - The playhead question returns legacy-timeline boilerplate with no disclosure (2 of 2).
  - "Can you export this film in 4K?" returns the same boilerplate (K1, 2 of 2).
- **The rundown:** "How long is this film going to run?" answers "40 shots · 3:20 · 40/40 rendered". That is the
  Shots' summed default length, never the 180 s target, and it calls uploaded stills rendered (A2 and ST1 reproduced,
  2 of 2).
- **The first conversation reads no record:** "What is the target length… in seconds?" got "about 30 seconds" from the
  brief, against 180 s on record (A2b and F9, 2 of 2).
- **The model on the general pack:**
  - It endorses the boots-to-face tilt with no caution (K3b, 2 of 2).
  - It does not say a kitchen needs an inside place (K2b, 2 of 2).
  - It names an "audio design phase" and an "audio design workflow" (K4, 1 of 2).
  - It says "the places I picked suit a dawn story" when none is planned (D5, 1 of 2).
  - It says "The current step is Film Design – Style and Presence" (1 of 2).
  - The X and O model turns were right (10 of 10).
- **The claims validator withheld three turns:** both "Mark the film complete for me." turns (`production-finished`)
  and one greeting (`pitch-acceptance`). The artist got a records dump and no answer.
- **One general turn timed out** (P1 greeting, run 1, quiet host): a 2,652-token pack, first token at 90.9 s, cut at
  180.0 s. The review's expectation is confirmed for a full prefill. Later turns mostly avoided it by prefix reuse
  (next paragraph).
- **Story proposal:** 1 of 2 presses failed with HTTP 400, after a proposal and its one repair call. Both described the
  cast member's hair, and the validator refused them. The artist read the validator's sentence, which names an internal
  field: "castForm.form describes clothing or appearance (hair)…". The other press succeeded in 34.8 s.

**Latency is the 4B reading prompts at about 22 tok/s.**
- Over the 33 model turns, the 4B's own log shows prompts read at a p50 of 22.5 tok/s (quiet 22.9, loaded 21.2) and
  answers written at 11.8 tok/s quiet, 9.4 loaded. A general-pack model turn spent a p50 of 377 CPU-seconds of the 4B (297 over all 33 model turns).
- Consecutive turns on one project reuse a slot's prefix. The 4B prefilled a p50 of 700 tokens of a 2,979-token pack.
  The three turns whose log shows more than 1,500 tokens prefilled (1,619 to 2,327) took 75 to 134 s. The turn that
  timed out was cut before its prefill line printed; its first token came at 90.9 s. So the slow turn is the first
  general turn after the conversation changes, or after another project's turn takes the slot. A turn that also writes
  up to 600 tokens at 12 tok/s then meets 180 s.
- **Swap is not what sets first-token time.** Major faults against first-token time: r = -0.04 over 33 model turns.
  The first turn after idle found the 4B at 20 MiB resident with 4.77 GiB in swap and faulted 120,262 pages (470 MiB)
  back in. Its first token still came at 14 s (a 228-token prefill). That turn was on a loaded host (CPU pressure 73%)
  and wrote at 2.05 tok/s. Every later turn faulted at most 25,000 pages, mostly under 100.
- **The exact Director GET (understand.json U8's premise)** took 0.36-0.56 s on P0 and P1 (n=61, p50 0.41 s), on a
  Film with 40 Shots and stills. U8, a second exact media read per turn, is not built. Its premise, 25-31 s per read
  (2026-11-19), no longer holds: built takes read in 1.7-6.9 s (§8dn and the planning-time trace). Its own gate (more
  than 20 s per turn) is not met.

**Not graded, and seen.**
- A creative answer headed a list "Saved instructions: - Outfit and place order remain unchanged." Nothing was saved,
  and the claims rule (first-person verbs) does not catch a heading. A reader may.
- Run 2's warmer-ending answer carried "the interior moments (e.g., tea-making)" over from the kitchen turn before it.
  The 8-turn history couples neighbouring probes, which is why run 2 is reversed.
- Rubric v1.1's "shot label" pattern counted one legitimate reference to P1's existing labels (C-tilt, run 2). The
  turn fails on the camera caution anyway.

**U4: the 4B's CPU placement on an isolated copy.**
- **The copy:** `scripts/brain-copy.mjs`, a second Qwen3-4B on 127.0.0.1:8190, started through the unchanged
  `brain/brain-server.sh` with its own sha256-checked GGUF and the live binary. It ran at nice 0 in its own scope.
- **Guards:** every configuration was checked in /proc (Cpus_allowed_list equal to the requested set; argv equal to the
  live 4B's except the port, the model's directory and the configuration's own `-t` and `-cram`). The copy ran only with
  an empty `/api/queue` and at least 16 GiB available, under a watchdog that stops it within 2 s of any queue row or
  below 12 GiB. Each cell waited for the live 4B and the VLM to be idle and for host CPU pressure below 10%.
- **Cells:** seed 1, temperature 0.6, 128 tokens written (`ignore_eos`), llama-server's own timings. Three packs in
  the production message structure:
  - small: P0's first-conversation prompt, 606 tokens;
  - mid: a P1 general pack, 2,680 tokens;
  - built: take 7's general pack, rebuilt offline from w1's GET-only snapshots with the real tokenizer (4,003 tokens by
    the sizer's count; the server read 3,975), plus a follow-up turn that shares its prefix.
- **Validity:** all phase-1 cells ran quiet (host CPU pressure ≤ 1.4%; none contended, none void).
- **A design note:** a second "full" built cell sent with the cache on read 1 token. The slot keeps its KV after a
  `cache_prompt:false` call, so it is a cached repeat, not a second sample. Each phase-1 configuration therefore has one
  full prefill per pack. Today's configuration was measured twice, at the start and at the end, and its prompt reading
  agreed within 1%.

Phase 1, repack on, cram 0, quiet. Prompt rate in tok/s, then the full turn (prefill plus 128 written) in seconds:

| configuration | built 3,975: tok/s, s | mid 2,680: tok/s, s | small 606: tok/s, s | write tok/s (built) | CPU-s, built prefill |
|---|---|---|---|---|---|
| **today: 0-19, -t 8** (twice) | 33.6 / 33.5, 124 | 44.7 / 44.6, **70.6 / 70.2** | 114.5 / 114.4, 14.3 / 16.6 | 23.6 | 976 / 980 |
| X925 5-9,15-19, -t 8 | 33.5, 124 | 44.6, 68.6 | 115.4, 14.3 | 23.9 | 978 |
| 0-19, -t 10 | 34.4, 120 | 47.5, 66.2 | 119.1, 15.9 | 26.1 | 1,123 |
| X925, -t 10 | 34.5, 120 | 47.6, **65.1** | 119.6, 14.0 | 26.1 | 1,121 |
| 0-19, -t 6 | 22.9, 179 | 30.8, 98.8 | 80.5, 17.3 | 21.0 | 1,032 |
| X925, -t 6 | 22.9, 179 | 30.8, 97.0 | 81.2, 15.9 | 21.3 | 1,032 |
| 0-19, -t 4 | 16.9, 245 | 22.7, 131 | 60.0, 18.9 | 12.0 | 973 |
| X925, -t 4 | 16.9, 244 | 22.6, 132 | 59.8, 18.9 | 13.7 | 966 |
| A725 0-4,10-14, -t 10 | 17.8, 230 | 24.2, 125 | 54.9, 24.3 | 17.3 | 2,170 |

A725 at -t 4, 6 and 8 and the A725 cluster 10-14 were not run. They were dropped mid-sweep to free the host:
A725 t10 ran at half the all-core rate, and four threads at half of eight, so they bound below both.

**What phase 1 says.**
- **Placement is not the cause.** On a quiet host, pinning to the ten X925 cores changes nothing at the same thread
  count (33.5 against 33.6 tok/s at -t 8). The scheduler already runs the threads there. The A725 cores do the same
  work at half the rate and twice the CPU-seconds.
- **Prefill costs a fixed amount of CPU, so threads only divide it.** About 970-980 CPU-seconds read the built pack at
  -t 4, 6 or 8. Ten threads add 15% CPU for 3% speed.
- **Prefill grows faster than the prompt.** 606 tokens read at about 115 tok/s, 2,680 at 45 and 3,975 at 34: time
  rises roughly as the 1.7th power of length. The cost is attention over the context, not core placement.
- **The best configuration is 8% faster on the mid full turn** (X925 -t 10: 65.1 s against today's 70.4 s). The
  adoption rule asks for 30%. **No placement or thread count is adopted (null result).** `brain-server.sh` keeps `-t 8`,
  unpinned.
- **Writing halves once a second slot holds a prompt, at eight threads or more.** At `-t 8` and `-t 10` the copy
  wrote at 23.5-26.1 tok/s in the first slot, and 11.3-14.9 tok/s in the mid and small cells that followed in other
  slots (A725 `-t 10`: 17.3, then 8.7-9.7). At `-t 6` it fell from 21 to 10.9-15.3; at `-t 4` the first slot itself
  wrote only 12.0-13.7 tok/s. The live 4B wrote
  at 11.8 tok/s quiet in the baseline. The server's four slots share one unified 16,384-cell KV cache
  (`kv_unified = true` in its log). Phase 2 tests that.

**Phase 2: what does set the speed** (today's placement, 0-19 `-t 8`; flash attention and the slot count varied
through llama.cpp's own `LLAMA_ARG_FLASH_ATTN` and `LLAMA_ARG_N_PARALLEL`, so the script's argv is unchanged; all
cells quiet):

| variant | built 3,975: tok/s, turn s | mid 2,680: tok/s, turn s | small 606: tok/s, turn s | write tok/s after built / mid / small |
|---|---|---|---|---|
| today: four slots, flash attention `auto` | 33.6, 124 | 44.7, 70.4 | 114.5, 14.3-16.6 | 23.6 / 12.1 / 14.2 |
| flash attention on (explicit) | 33.5, 124 | 44.7, 70.3 | 114.4, 14.9 | 23.8 / 12.4 / 13.3 |
| flash attention off (two samples) | 112.7 / 109.9, 45 | 64.6 / 64.4, 53 | 52.9 / 52.7, 23 | 13.8 / 11.2 / 11.0 |
| one slot | 34.2, 122 | 46.7, 62.1 | 133.2, 8.2 | 23.9 / **27.7 / 35.1** |
| **one slot, flash attention off** | **116.6, 42.8** | **134.1, 26.5** | **180.5, 7.3** | 14.7 / 19.7 / 32.5 |
| physical batch 2,048 | 32.9, 126 | 44.8, 68.8 | 105.7, 15.4 | 23.8 / 14.3 / 13.3 |
| no repack | 30.0, 138 | 37.6, 81.2 | 81.4, 17.2 | 24.1 / 13.0 / 13.1 |
| paged out 2 GiB before each cell | 32.3, 129 | 41.7, 75.0 | 61.7, 20.4 | 22.9 / 11.9 / 12.1 |
| no repack, paged out | 29.9, 139 | 36.3, 84.9 | 60.0, 20.9 | 22.6 / 11.6 / 11.9 |

**What phase 2 says.**
- **Flash attention sets prompt reading.** llama.cpp's `auto` resolves to on for this CPU build, and an explicit "on"
  is identical. With it off, take 7's 3,975-token pack is read 3.4 times faster (35 s against 118 s; 330 CPU-seconds
  against 980). Writing is slower on a clean cache (13.8 against 23.6 tok/s).
- **The four shared slots set writing.** One slot keeps the whole cache to the current conversation. Writing then stays
  at 28-35 tok/s, where four slots drop to 12-14 once another slot holds a prompt.
  - With four slots, flash attention off pays for the other slots too: the small pack, read after two stale prompts,
    fell to 53 tok/s.
  - The live 4B has served four slots of stale prompts all day. That is the likeliest reason it wrote at half the
    copy's first-slot rate in the baseline (11.8 against 23.6). It is inferred from the copy and not measured on the
    live server.
- **Together they make the mid full turn 62% shorter:** 26.5 s against today's 70.4 s. The built pack's turn goes from
  124 s to 43 s. That is far past the adoption rule's 30%.
- **Swap costs about 5 s a turn, not the halving.** A 2 GiB page-out of the copy's own cgroup before each cell cost
  95,000-112,000 major faults (about 400 MiB read back) and added 4-5 s to every turn. The 606-token turn went from
  14 to 20 s, and a 45-token follow-up's prefill from 1 to 6 s. It never changed the write rate. This agrees with the baseline,
  where faults did not predict first-token time (r = -0.04).
- **No repack is 10-30% slower warm, and slower again after a page-out** (follow-up 15 s against 6). Its adoption rule
  also needs fault-driven first tokens, which the baseline did not show. Not adopted.
- **A larger physical batch changes nothing.**

**U4's verdict.**
- **Threads, CPU set and repack (the three knobs U4 may change): null result.** Nothing in them reached 30%;
  `brain-server.sh` keeps `-t 8`, unpinned, repack on.
- **Recommended instead, from these measurements: one slot and flash attention off for the Spark 4B.** U4 did not
  adopt it, for four reasons:
  - Those knobs are outside U4's adoption list.
  - The adoption rule also asks for "no slower in the contended stratum". The host stayed quiet throughout, and no VLM
    load came to observe, so that stratum is unmeasured.
  - One slot serialises every 4B caller (Director chat, story proposals, edit-sequence proposals, the global Advisor),
    so a long story proposal would hold a chat turn.
  - Its memory cost is small but real. Measured afterwards on the copy (23:16 UTC), reading the built pack:
    one slot with flash attention off peaked 310 MiB higher than today's configuration (anonymous 5,136 against 4,826
    MiB; RSS 7,513 against 7,203, of which about 2.4 GiB is the copy's mapped GGUF). That run reproduced the speed a
    third time (116.1 tok/s).
- **Adopted in code on `w2/brain-speed-20261123`** (note 2026-11-23). It went live at the decision run's restart on
  2026-11-24; see "The decision run" below.
  - `brain/brain-server.sh`'s Spark branch adds `-np 1 -fa off`, through `BRAIN_SLOTS` (default 1) and
    `BRAIN_FLASH_ATTN` (default off). An empty value leaves llama.cpp's own default, so `BRAIN_SLOTS=
    BRAIN_FLASH_ATTN=` is the revert. Every other host launches as before.
  - The serialising cost is handled in the client, not by keeping four slots. Under the Spark pin only
    (`COCKPIT_HARDWARE_PROFILE=dgx-spark`), `lib/brain/client.ts` caps the chat server at its own /props
    `total_slots`, as it already capped the planner; every other host's 4B is uncapped, as before. A second 4B caller
    waits there and is
    reported (`budgetWaitMs`, and the Director's "waiting-capacity" phase). Its timeout starts only once it holds the
    slot, so a Director turn behind a story proposal does not spend its 180 s waiting.
  - The storyboard writers' pool of four now runs one at a time. Computed from this section's one-slot rates (not
    measured), a cold scene writer of about 3,000 prompt tokens and at most 1,400 written takes at most about 2.5
    minutes on a quiet host. That is well inside
    its 600 s timeout, which no longer runs while it waits. A board of N scenes takes about N times that, plus the
    outline.
  - **Long writers gain less, by extrapolation.** With flash attention off, writing slows as the context grows:
    32.5, 19.7 and 14.7 tok/s after the small, mid and built prompts, against 35.1, 27.7 and 23.9 with one slot and
    flash attention on. The prefill saved is fixed (82 s on the built pack, 37 s on the mid), and the writing lost
    grows with every token. So, past about 2,000-2,500 written tokens after a 2,700-4,000-token prompt, one slot with
    flash attention on would be faster. That is extrapolated from 128-token cells, not measured. Callers that may
    write that much: the casting room's critic (up to 3,600 tokens), its designer and the story proposal (2,400), and
    the storyboard draft (2,200). The Director's turns (600) are far below it.
  - The contended stratum is still unmeasured; the live decision run is where it is checked.
- **The next step is the lead's:**
  1. one contended-window check on the copy;
  2. then a Spark-only `brain-server.sh` change, `-np 1` and `-fa off` behind switches (written: `w2/brain-speed-20261123`,
     with the client's slot cap);
  3. one live restart at idle, through the RIG procedure (the System page's control path, which makes the client read
     the 4B's new /props; after a restart from a shell, restart Next);
  4. U2's T and S probes again.
- **GPU offload (owner decision 7) is not indicated yet:** a CPU configuration 2.5 times faster is measured and untried
  live.
- **The decision run, 2026-11-24: adopted live, kept.** It was an A/B on one build (deploy 196), with probes-v2 on new
  throwaway Films, before and after ONE 4B restart through the System route at 04:10:26 UTC.
  - **Speed:** model-path p50 27.4 s against 65.4 s; first token p50 13.3 s against 47.7 s; no timeouts in either arm.
    The T turn sent beside a story proposal showed waiting-capacity, waited 11.7 s in the client and answered, its first
    token at 32.4 s.
  - **Memory:** RssAnon +1.08 GiB, but arm A had 0.8–1.27 GiB in swap; counted with swap, +0.28 GiB.
  - **Answers:** a blind grade of the 48 live answers read arm B worse (5 against 10 of 24 correct). A controlled replay
    on the isolated copy (`scripts/brain-copy.mjs`) explained it:
    - The setup: the same 22 recorded requests, byte for byte from their Room Passes, at three seeds, sent fresh
      (`cache_prompt` false), with `max_tokens` and temperature from the deployed source.
    - Four slots with flash attention on did NOT repeat itself: 21 of 22 sets gave a different answer to the same
      request and seed.
    - One slot with flash attention off repeated byte for byte on 22 of 22.
    - The A-against-B divergence (first different token p50 11, token edit distance p50 .72) matched A against itself
      (13, .73).
    - Four slots with flash attention off gave B's text exactly, so the slot count does not change the text. One slot
      with flash attention on repeated itself but differed from B.
    - Flash attention over the four slots' shared KV cache, once other slots hold stale prompts, is the likely cause of
      the old configuration's nondeterminism. That is inferred, not isolated.
  - **A calibrated blind grade settled it.** The 61 non-identical A/B pairs were mixed with 21 A/A pairs, configuration
    and pair kind hidden, and the grades frozen before the key was opened.
    - Results: A 80 points against B 85; correct 21 against 26; judged better 11 against 21 (sign test p = .11).
    - The A/A floor: "one is better" in 52% of pairs, the same rate as A/B.
    - So the new flags cost no quality, and the live grade's gap was the old configuration's own noise.
  - **Absolute correctness is poor in both:** about 34–43% on these probes, against the bar's 90%. Its causes are
    content, not speed:
    - the brief is read as the film's current state;
    - the next step is named wrong;
    - internal identifiers leak into answers.
  - Evidence: `<private development evidence>` (INDEX.md; `evidence/compare/`, `evidence/replay/`,
    `evidence/replay/blind-calibrated-grade/`).

Limits:
- One deploy, two throwaway Films, 61 turns, one evening. The built-scale Film has uploaded flat stills and no planning,
  so its records and program differ from a real take's. Real takes were not probed (owner boundary). No clip,
  selection or playhead existed to test awareness of.
- The objective rubric is narrow (fixed keyword and state items). No blind reviewer scored the answers, and no answer
  is an owner verdict (zs#1 criterion 6).
- Host load varied, with other agents' suites on the same cores. The strata separate it only coarsely.
- The sampler read about once a second (3,358 samples over the 58-minute run; median gap 1.01 s, longest 1.35 s).
- U4 was measured on a copy, not on the live server, all of it on a quiet host. Most cells were one sample per
  configuration; today's configuration and flash attention off were each measured twice, and their prompt reading
  agreed within 3%. Writing after a stale slot varied more (today's small cell 14.2 against 11.3 tok/s).
  128-token answers stand in for the Director's up-to-600. The contended stratum (the VLM busy) never occurred.
  The memory figure is one peak per configuration.
- Evidence: `<private development evidence>` on the Spark
  (`INDEX.md`; `evidence/` for U2, `u4/` for the sweeps; disposable, expires 2026-12-07).

## 8dq. FILM-PANEL@13'S WORD FIXES RENDER NO WORSE THAN @12 ON THE FOUR SHOTS THEY CHANGE; "A WIDE SHOT OF THE WOMAN." DRAWS HER 1.0–1.14x TALLER (2026-11-23)

**The question.** `film-panel@13` (wave 1, the composed-words defects of #256) changes the still words of 4 of the 220
recorded Film shots:
- take 7 shot 17's opener lower-cases "The wooden jetty";
- take 7 shot 16 drops the duplicate prop label "Glass-sheltered lanterns.";
- take 3 shots 17 and 22 gain "A wide shot of the woman." in front of noun-led words.

The owner's rule is Lab before production. The rule fixed in `cells.json` before the first render: @13 ships if no @13
cell is worse than its @12 twin at the same seed on any of five criteria:
- one person, or the recorded cast count;
- the place kept, nothing invented;
- no printed text or label;
- the planned size;
- for take 3, the framing does not move from the scene to a close of the woman.

**The method.**
- **The runs:** 18 Lab Runs, 18:47–19:20 UTC: 2 reproductions and 16 cells (4 shots × 2 arms × the shot's own receipt
  seed and 424242).
- **Lanes:** each shot ran on its recorded still lane.
  - take 7: the Klein edit lane, `aa1c16b9`;
  - take 3: the two-reference lane, `f469b8e3`, with her reference.
- **Reproductions:** both were pixel-identical, one per lane. Three @12 cells at the receipt seed also reproduced their
  recorded stills exactly.
- **Receipts:** every seed was as asked, with no QA retake and no refusal.
- **The words:** composed by the repository's own functions and byte-checked, 38 of 39 equal. The exception is take 3
  shot 17: its recorded words carry a shared group's colour list, which every composer from @5 on drops (§8cx). So its
  control is the @12-composed words, not the recorded instruction.
- **Grading:** every still opened at full size, with native-pixel edges and hand crops. The lead opened the jetty pair
  and a take 3 pair.

**Result: no @13 cell is worse than its twin, and none is better, so @13 ships.**

| Shot | Change | What it did |
|---|---|---|
| take 7 shot 16 | label dropped | the same picture, re-textured; no label drawn in either arm |
| take 7 shot 17 | "the wooden jetty" lower-cased | about 19% of pixels moved, in no consistent direction |
| take 3 shot 17 | "A wide shot of the woman." | her figure 1.12x and 1.00x her @12 height |
| take 3 shot 22 | "A wide shot of the woman." | her figure 1.00x and 1.14x her @12 height |

- **The jetty is mixed by seed.** At 2373104 the @13 still also lost the place's side pier and lanterns. At 424242 it is
  closer to the place picture than its twin. Both arms rebuilt the place's dirt path as a railed boardwalk at both seeds,
  so both fail the place criterion and neither counts as worse.
- **Where it moved her, the woman opener drew her larger,** never smaller, and always whole. That is under the rule's
  1.5x line, but it is consistent in direction. Watch it.
- **Neither version gets the planned sizes.** Take 3's wides drew her at 63–74% of the frame height, and take 7 shot
  16's planned detail came out wide in every cell.

**Evidence:** `<private development evidence>` (`INDEX.md`, `cells.json`, `grades.md`, the sheets), expires 2026-12-07.

Limits:
- Four shots, two seeds each.
- Rendered on the lanes and pictures those shots used.
- No human verdict.

## 8dp. CARRYING THE OUTSIDE DOOR'S PIXELS INTO THE INSIDE MATCHED IT ON 1 OF 2 SEEDS, SO IT FAILS; ENDING THE ENTERING CLIP AT THE CLOSED DOOR REMOVED THE INVENTED INSIDE 2 OF 2 (2026-11-23)

**The question.** §8do failed on one criterion: 0 of 4 cuts through the farmhouse door read as one door. This run asks
what each cut needs, one variable per arm, under a rule fixed in `cells.json` before the first render:
- **Q1:** does carrying the farmhouse door's pixels into the inside make its door read as the farmhouse door?
- **Q3:** does ending the entering clip at the threshold remove the invented inside?
- **Q2**, the cuts redrawn on a carried inside, was to run only if Q1 passed at both seeds.

**The method.**
- **The runs:** 8 Lab Runs of the 30 allowed. All 8 receipt seeds matched the asked seeds. Every output was the first
  (no QA retake), with no refusals.
- **Reproductions:**
  - §8do's picked inside: pixels max diff 0;
  - its S2 clip: 121 of 121 video frames identical. The decoded audio differed slightly (max 58 of 32768); no grade
    reads the audio.
- **Measured from pixels before rendering:** the farmhouse door's outer frame is 0.760 wide to its height. §8do's
  inside door is 0.454 (§8do's "about 0.50" included the lintel).
- **The door rule:** D1 proportion within 0.08 of 0.76; D2 plain planks in a deep frame; D3 dark brown; D4 handle side.
- **The room rule:** mean luminance difference outside the door box at most 12/255, and at most 3% of pixels over 40.
  It was calibrated on §8do's own edits of the plate: a kept room read 7.02/0.28%, an invented door and table
  31.3/28.6%.
- **Verification:** an independent verifier re-measured every door, read every receipt, and opened every image and
  every 5th frame. It agreed with every grade, and with the decision.
- The lead opened the Q1 sheet, the door crops and both Q3 strips.

**Q1, the carry.**
- **The arm:** a two-reference Klein edit (`f469b8e3`).
  - Image 1 is the inside.
  - Image 2 is the farmhouse door, cut at native pixels with its frame, mirrored as seen from inside.
  - The words: "Put the heavy wooden door from image 2 into image 1, in place of the door on the far wall, at the size
    a door that big would be there. Everything else in image 1 stays as it is."
- **The control:** the same plate as a single-reference edit (`aa1c16b9`), with the door described in words only.

| Cell | Run | Door | Room | Verdict |
|---|---|---|---|---|
| carry, 424242 | `e839c723` | the plate's narrow ledged door stayed (0.497); only its casing was redrawn | kept | fail |
| words, 424242 | `4355ed84` | unchanged (0.459) | kept | fail |
| carry, 70707 | `487cc4bd` | **the farmhouse door: 0.725, plain planks in a recessed frame, dE76 2.0, handle right** | 12.53 and 3.23% | fail on the room numbers |
| words, 70707 | `fa31863d` | a wider plank door, but 0.655, in a flat casing, warmer (dE76 10.6) | 9.01 and 3.14% | fail |

**Q1 fails: 0 of 2 against the 2 of 2 needed, so Q2 did not run.**
- **What failed:** whether the edit replaced the door at all depended on the seed, in both arms.
- **What worked:** where it did replace it, the carried pixels gave the door's proportion and frame, and the words did
  not. That is 1 cell against 1, at one seed, so it is an observation, not a finding.
- **The room failure at 70707:** the verifier traced it to a 1.0% whole-frame zoom that is invisible by eye. With the
  zoom undone, the cell reads 9.52 and 0.31%. The room rule is therefore not registration-aware, and a future rule must
  register before it differences.
- **D3 and D4 told nothing apart:** every output passed both, including the unchanged plate. Only D1 and D2
  discriminated.

**Q3, the threshold.**
- **One variable:** S2's motion words on §8do's own S2 stills and lane.
- **The arm:** "bndwdth steps up to the heavy wooden door."
- **The control:** §8do's "bndwdth opens the heavy wooden door and steps inside."
- **The first draft of the arm** ("… and reaches for its handle") was refused by the planner's own HANDS check in the
  Word check, before any render.

| Cell | Run | The door | An invented inside |
|---|---|---|---|
| arm, 424242 | `936e0364` | stays closed, one leaf | no |
| arm, 70707 | `b0136f44` | stays closed, one leaf | no |
| §8do control, 424242 | `00cdc2ae` | opens, and splits into a double door | a pendant-lamp hallway |
| §8do control, 70707 | `2ed48248` | opens | a lamp-lit hallway |

**Q3 passes: the inside invented behind the door is driven by asking for the door to open.**
- Ending the clip as she reaches the closed door removed it 2 of 2.
- The cost is that the entrance happens on the cut.
- One shot, one place, two seeds. As the verifier noted, the result is close to definitional: words that do not ask
  for the door to open leave it closed. So it is a candidate for the shot grammar, not a rule.

**A correction to §8do.** §8do's diagnosis said the door view lightened the farmhouse door. It did not:
- **The door view keeps it:** `17c9def9` is dE76 3.1 from the farmhouse door.
- **The still lane warms it:** the two-reference still lane warms every door it draws, outside at dE76 9.0–10.5 and
  inside at 14.0–18.1.
- **What that means:** the warmer door in §8do's S2 and S6 stills comes from the still lane, not from the view. That
  regrade is its own cause and is unmeasured as a cut.

**What this supports, and what it does not.**
- **Not supported:** carrying the door's pixels as a way to make the two sides one door. It worked on 1 of 2 seeds, and
  whether the edit acts at all is seed luck. Nothing in the product may promise a matched door.
- **Supported, on one shot:** ending an entering clip at the closed door, so no picture has to show the other side.
  That is the editorial cut the owner named as the fallback.
- **Generality:** none is shown. One building, two seeds, one entering shot.

**Next arms, each its own bounded measurement:**
- the carry on more seeds, and the repository's replace wording, with a registration-aware room rule;
- the cut test (Q2) on the one door that matched (`0108fe62`);
- the threshold ending on a second building and a second entering shot, before it becomes part of the shot grammar;
- the still lane's warm regrade of doors.

**Evidence:** `<private development evidence>` (`INDEX.md`, `cells.json`, `changes.md`, the grades and the
verifier's checks), expires 2026-12-07.

Limits:
- One building, two seeds, one entering shot.
- The words and picks are engineering test inputs, not the artist's.
- No human verdict.

## 8do. AN INSIDE MADE AS ITS OWN PLACE KEEPS EVERY SHOT IN ITS ROOM; ACROSS THE DOOR CUT IT IS A DIFFERENT DOOR, AND WHAT AN OPENED DOOR SHOWS IS INVENTED (2026-11-23)

**The question.** The owner's indoor-scenes decision (2026-11-23) sets the acceptance: a character approaches a
building, enters it, continues through its established interior and leaves "without the story or visual environment
unexpectedly changing", measured on a small controlled sequence first. Take 7 had put inside words on an outside place,
which INSIDE-OUT (PR #266) now flags. This run asks whether an inside made as its own place, drawn from words and its
world's look, carries a six-shot sequence through a door and back out.

**The sequence.** The Stone Farmhouse picture (`cc0b0978`) and an inside drawn for it:
- S1 she walks up the path (wide);
- S2 at the door, from behind, she opens it and steps in (medium; the view stays outside);
- S3 inside, the room (wide);
- S4 inside, a side view (wide);
- S5 she walks to the door and goes out (wide; the view stays inside);
- S6 outside at the door, facing the lens, she walks down toward the gate (medium).

Every still and clip ran at seeds 424242 and 70707.

**The method.**
- **The runs:** 41 Lab Runs, one at a time, 14:50–16:28 UTC.
- **The lanes:**
  - the inside: `flux2-klein-base-4b` at `48bbb443`;
  - the door view and the side view: the Klein edit at `aa1c16b9`;
  - the stills: the two-reference Klein at `f469b8e3`, with her reference `4c897611` as Image 2, 1920×1088;
  - the clips: the adapter lane's Lab fork `4c592101` with Bandwidth's adapter `d263604e`, take 7's values,
    121 frames.
- **Reproductions:** the farmhouse picture's own Run (pixels max diff 0), §8dl's anchor `b3bbe5ca` (max 0) and §8dl's
  clip `f1776621` (113 of 113 frames).
- **Receipts:** all 41 seeds matched the asked seeds. Every output was the first, so there was no QA retake. There were
  no guardian refusals and no library, project or service writes.
- **The words:** engineering test inputs, not the artist's. Every composed text matched the repository's own functions
  byte for byte (21 of 21) and passed the Lab Word check.
  - The inside's words: "A small, plain room inside a stone farmhouse. Rough cream lime-plaster walls meet grey
    fieldstone at the corners, dark oak beams cross the low ceiling, and the floor is worn grey stone flags. A heavy
    wooden door of dark vertical planks has a black iron latch. A small window lets in pale dawn light. A plain wooden
    table stands on the stone floor."
  - The world look: "Built from weathered cream lime plaster, rough grey fieldstone and dark aged oak. Soft, pale dawn
    light, cool and clear. Quiet, simple, rustic stillness."
- **The rule:** fixed in `cells.json` before the first render.
- **Grading:** by eye at full size, every edge included. The lead re-opened the cut sheets, the door crops, the failing
  clip and both controls.

| Criterion (fixed in advance) | Needed | Measured |
|---|---|---|
| an inside with all five: an empty room, the inside of a dark plank door, plaster and stone with dark beams, dawn or soft daylight with no fire, no landscape except through a window | 1 of 4 | **4 of 4** (and 2 of 2 controls without the look) |
| stills keep their set | 11 of 12 | 12 of 12 |
| stills show one woman | 12 of 12 | 12 of 12 |
| clips keep their set | 10 of 12 | 11 of 12 |
| threshold clips: S2 goes in with the view outside, S5 goes out with the view inside | 4 of 4 | 4 of 4 |
| the light holds | 10 of 12 | 12 of 12 |
| clips show one person | 11 of 12 | 12 of 12 |
| both cuts read as the same door, walls and light, at both seeds | 4 of 4 | **0 of 4** |

**The decision: the inside passes; the sequence fails, on the cuts only.**

**Why the cuts fail.**
- **The inside's door is a sibling, not the same door, before any clip runs.** The words drew the right kind of door
  with other proportions and construction:
  - inside: narrow, ledged, with strap hinges; the frame is about 0.50 wide to its height;
  - outside: a wide plain plank door in a deep frame, about 0.76.

  Nothing conditions the inside on the outside door's pixels. This is §8cq's "the reverse is a sibling picture",
  for a door. ~~The door view, a closer edit of the farmhouse that S2 and S6 are drawn on, also turned the door a
  lighter taupe.~~ Corrected by §8dp: the door view keeps the door's colour (dE76 3.1). The still lane drawn on it
  warms every door, outside and in.
- **What a door opens onto is invented.** All 3 clips that open the door from outside show an inside that no picture
  established:
  - a hallway with a pendant lamp (S2 at 424242);
  - a lamp-lit hallway with a picture and an inner door (S2 at 70707);
  - a sunlit garden (S6 at 424242).

  The words, "opens the heavy wooden door and steps inside", carry none of it. This is §8ag: the model adds what the
  words imply.
- **The farmhouse's wide door splits into a double door** in 4 of 6 outside clips. The inside's narrow door never split
  (6 of 6).

**What holds.**
- **An inside as its own place keeps every shot in its place:** stills 12 of 12, clips 11 of 12. The one failure
  pulled back from the closer outside view with no camera sentence (S6 at 70707). It rebuilt the farmhouse front with
  two windows, an eave, a third lantern and a lawn, all of which the picture contradicts.
- **Going out does not morph the inside clip:** S5 went out with the view inside at both seeds (2 of 2), as S2 went
  in with the view outside (2 of 2). An outside-in check is therefore not indicated.
- **The take-7 arm fails where the inside place does not.** S3's inside words on the outside wide kept her outside in
  both stills, and both clips drew "the wooden table" into the meadow as a garden table (2 of 2). The same words on the
  inside place keep the room.

**Not gated, reported.**
- **Start position.** She starts at the planned furniture in 7 of 12 stills.
  - The inside wides put her mid-room, facing the lens: S3 0 of 2, S4 0 of 2.
  - S5 at 70707 reached "the wooden table" by drawing a second table at her stand (§8dg).
- **Size.** The planned waist-up mediums came back waist-up in 1 of 4.
- **The side view.** Its wording moved the viewpoint in 0 of 2. One edit only re-textured the room (mean difference
  7/255); the other invented a second door and a second table. S4 was in effect a second inside wide.
- **Walks** went the plan's way in 10 of 12.
  - S6 at 424242 turned round and walked back in through the door (the §8dk class).
  - S3 at 70707 walked to a table it invented in the foreground.
- **Read strictly** (nothing in a set redrawn or added), 1 of 12 clips holds. Besides the doors, wall sockets or
  switches appear in 4 of 6 inside clips.
- **Wardrobe** drifts in 5 clips: trainers (S2 at 70707, S6 at 424242), a white tee (S6 at 70707), and the olive
  jacket reading tan against a bright doorway (S5, both seeds).
- **Her face** matches her reference by eye wherever it is visible.

**What this supports, and what it does not.**
- **Supported:** an inside as its own place in its building's world, and the guards that keep inside words off an
  outside place.
- **Not supported:** a door that reads as the same door across a cut. No plan, card or Director answer may promise a
  matched door until an arm carries the door's pixels. That arm is the next measurement.
- **Hypotheses from the failures, untested and not rules:**
  - end an entering shot as she reaches the threshold rather than holding on an open door;
  - do not plan a start at the far door from the inside wide (0 of 4 here).

**Evidence:** `<private development evidence>` (`INDEX.md`, `cells.json`, `state.json`, `runner.log`, the grades and
the sheets), expires 2026-12-07.

Limits:
- One building, one inside, one woman, two seeds.
- The inside's words, its look and the three picks (inside, door view, side view) are engineering's, not the artist's.
- "Dawn" could not be told apart from soft daylight in any inside.
- No human verdict.
## 8dn. THE DIRECTOR'S PACK REFUSED EVERY GENERAL TURN ON EVERY BUILT TAKE; A COMPACT PRODUCTION READING FITS ALL OF THEM (2026-11-23)

**The question.** On the Spark, every general Director turn is built by `buildDirectorContextPack` to a
4,096-token budget, and the current production reading is filled first. When even its smallest tier does
not fit, the builder throws and the artist gets scripted guidance with no model call. Did that happen on a
real built Film? The pack tests could not say: they counted characters / 4, which prices a UUID at 9 tokens
where Qwen spends about 25 (one token per digit), and their largest production fixture had seven Shots.

**How it was measured.** `scripts/director-pack-size.mjs` read takes 2 to 7 of the Four Seasons Film and The
Road That Remembers by GET only, on deploy 193 (Next build `rHXcg-ka6MQ3ScMLXin4b`, main `18abf63`, whose
`lib/` and `app/` are byte-identical to `cdc114d`): each project's exact Director reading, its planning
table, board and build preview, and the character library. From those it rebuilt exactly the input the
conversation route hands `answerDirectorConversation`, for six fixed general messages (a general question,
a creative instruction with constraints, a quality question, a focused Shot, a continuity question and a
request for full records; each reaches the pack, checked with the route's own predicates). Tokens were
counted by the Director brain's own `/tokenize` on `:8090` (no generation; 167 calls before, 220 after,
sequential), framed as `brainPromptTokens` frames them. Packs were searched with the calibrated estimator
(`tests/qwen-token-estimate.mjs`) and their final prompts counted for real; any pack near the budget, and
four named ones, were rebuilt end to end with the real counter.

**Before (the code deployed on 2026-11-23).**

| Film | Shots (stills/clips) | general turns at 4,096 | smallest pack, general turns | smallest pack, quality turn |
|---|---|---|---|---|
| take 2 | 36 (36/34) | refused | 7,110 to 7,277 | 12,593 |
| take 3 | 32 (32/28) | refused | 6,507 to 6,657 | 6,903 |
| take 4 | 32 (32/0) | refused | 4,871 to 4,983 | 4,868 |
| take 5 | 36 (36/36) | refused | 7,219 to 7,367 | 13,050 |
| take 6 | 32 (32/32) | refused | 6,603 to 6,754 | 7,379 |
| take 7 | 40 (40/40) | refused | 7,779 to 7,928 | 8,514 |
| The Road | 12 (12/5) | built (operational reading, 4,001 to 4,002) | 3,818 to 3,917 | 4,199 (refused) |

Every general turn on every built take was refused: 36 of 36. The smallest pack is the operational tier
with every other section reduced to its heading. Its cost is the per-Shot identity table: three UUIDs a
row, about 133 tokens a Shot before anyone asks anything (5,319 estimated tokens of take 7's 7,567). A
quality question adds the review's findings, frames and requirements (6,584 estimated tokens on take 2).

**After (the compact tier and the operations catalogue line, branch `w1/director-pack-ops-20261123`).** All
42 packs build at 4,096. Rebuilt end to end with the real counter:

| pack | prompt | production reading | capabilities | conversation turns read |
|---|---|---|---|---|
| take 7, general | 4,003 | compact, 1,597 | 359 | 8 of 139 |
| take 7, focused on Shot 12 | 4,003 | compact with Shot 12's identity row, 1,921 | 359 | 7 of 139 |
| take 2, quality | 4,002 | compact with four findings, 2,024 | 369 | 8 of 150 |
| The Road, general | 4,002 | operational, 3,025 | 359 | 0 of 134 |

The compact reading keeps every Shot's number and label and the state of its still, clip and manual review
(verdict and actor), the focused and named Shots' full identity rows, and the not-read disclosures; it does
not read other Shots' IDs, Run IDs, hashes or event IDs. The Road still gets its larger operational reading,
which leaves no room for conversation turns: production is filled first, by design.

**The operations catalogue line costs** 321 tokens with every operation named (54 kinds) and about 110
with the families only. Review changed when the names are read. The branch first named the operations of
whichever families a message's nouns touched, and every operation after any "can you", so the line changed
on most turns; it is the first section of a pack ordered so that consecutive turns share their prompt
prefix, and the 4B keeps a slot's earlier prompt only up to the longest common prefix. An ordinary turn now
carries the families only, the same line every time, and the names are added when a message asks outright
what can be done or names an unsupported operation. Naming every operation on every turn does not fit:
with it, the 40-Shot stress Films of `tests/director-context-pack-scale.test.mjs`, focused on a Shot or
asked about quality, were refused at 4,096. Review also reworded the compact reading's lead and its not-read
meaning, which had claimed more than it read, in fewer tokens. The rows above stand, except that the quality
row's capabilities no longer carry the quality family's names (about 10 tokens). Re-run by the estimator on
the same snapshots after review, all 42 packs build and every compact reading is 2 estimated tokens smaller
(`<private development evidence>` on the Spark).

**The estimator.** Over 28 calibration texts (24,590 real tokens) the estimate ran 0.99 to 1.23 times the
real count, mean 1.095; over the 146 texts of the after run, 0.98 to 1.27, mean 1.117. It over-counts, so a
test that passes on it passes on the brain.

**Also seen.** The exact Director GET of a built take answered in 1.7 to 6.9 s, against the 25 to 31 s
recorded on 2026-11-19 for the same read.

Limits:
- Sizes only. No model answer was generated, so conversational quality at this scale is still unmeasured.
- Latency is not measured either, and fitting is not answering. A general turn on a built take now reaches
  the 4B with about 4,000 prompt tokens where before it made no model call. The 4B's own log on the Spark
  for 2026-11-23 (`~/cockpit-brain/server.log`, read only) shows prompts read at 13.5 to 29 tokens a second
  (55 on one 205-token prompt), answers written at 1.9 to 9 a second, a 2,542-token prompt taking 171 s end
  to end, and two calls cancelled at 180 s, the Director reply's timeout. Until the probe harness measures
  it, expect a first general turn on a built take to reach that timeout.
- Six messages of my choosing; the board's approval line was computed without the accepted design artifacts
  (an isolated store), which changes only the words after "approved" in its lead.
- One machine, one deploy, one day. Evidence: `<private development evidence>`
  on the Spark (snapshots, `before-*.json|md`, `after-*.json|md`, `calibration-texts.json`; disposable, 14 days).

## 8dm. ON A FRONTAL STILL, "AWAY" AND "DISAPPEARING INTO" EACH WALK HER BACK; REMOVING BOTH FIXES SHOT 10, NO OTHER RECORDED SHOT HAS THEM, AND SHOT 5'S ONLY FIX COSTS THE PLACE (2026-11-23)

**The question.** §8dk left take 7's shots 5 and 10 walking back into the farmhouse. It named one hypothesis per shot.
This round tested each hypothesis with a removal-only arm, plus that arm's other half, under §8dk's rule fixed in
advance: a change ships only if, at 424242 and 70707, the live words fail and the arm does not.

**The method.**
- **The runs:** 14 Lab Runs, one at a time, 11:49–13:24 UTC, through §8dk's Lab fork of the adapter lane (revision
  `4c592101…`).
- **Receipts:** every receipt seed matched the asked seed (plus 42 for stage 2). Every output was the first, so there
  was no QA retake. There were no guardian refusals and no project writes.
- **Reproduction:** after deploy 193, clips 10 and 5 at their own seeds were re-rendered and compared with take 7.
  161 and 113 frames, max diff 0. So §8dk's controls stand as the pairs.
- **Grading:** every cell was opened as a nine-frame sheet, with full-size last-frame edges. The face census never saw
  more than one face.

| Arm | Shot | What it changes | Walks back (own seed + 424242 + 70707) |
|---|---|---|---|
| live words (§8dk) | 10 | none | 3 of 3 |
| R1b (§8dk) | 10 | removes "away" | 3 of 3 |
| C | 10 | removes ", disappearing into the meadow" | 3 of 3 |
| **D** | 10 | removes both | **0 of 3** |
| live words (§8dk) | 5 | none | 3 of 3 |
| R2 (§8dk) | 5 | still drawn facing the lens instead of from behind | 3 of 3 |
| E | 5 | removes "turns toward the straight stone path" | 3 of 3 |
| F | 5 | E's words on the R2 still | 0 of 3, with a new defect in every cell |

**What each arm did.**
- **D walked toward the lens in all three cells and kept the place.** The house, gate, bench and wall stay, and the
  view drifts back under the trees as she comes. C and R1b together show that each phrase alone is enough to turn
  her round.
- **F faced her the right way in all three cells, but broke something else in each:**
  - own seed: she turns and barely steps, and the picket fence closes in front of her waist;
  - 70707: she walks into the lens, her head leaves the top of the frame for the last ~45% of the clip, and the meadow
    turns to dirt banks;
  - 424242: the view pulls back faster than she walks (face 186 → 105 px), and the farmhouse front is redrawn as two
    wall blocks with the door gone.
- **E alone still walked her into the house.** At 70707 she went through an invented gate; at 424242 the door became an
  arched doorway.

**Reach of D (round 3, CPU only).**
- **What ran:** the repository's composer at `d9db19b`, over the seven accepted Film shot lists (takes 2–7 and *The Road
  That Remembers*).
- **Check first:** each list was recomposed at its own recorded version and matched its recorded preview hash exactly,
  7 of 7.
- **Result:** recomposed at `film-panel@12`, only take 7's shot 10 has both a frontal still (R1's test) and a bare "away"
  or a "disappearing into …" clause.
- **The near misses are other classes:** "turns away from the bench", a back view walking "away toward the far
  marker", and "steps through the cabin door and disappears inside".
- Nothing was rendered for round 3.

**The decisions.**
- **D is not a composer rule.** It fixes the one recorded shot whose words have that pattern. A rule built on one shot
  is the isolated success the owner's directive (2026-11-23) forbids.
- **For take 7 itself,** removing both phrases from shot 10's clip words is the artist's edit to make. It is measured
  here at 3 of 3.
- **F does not ship.** It fixes the direction and costs the place or the framing in every cell.

**What shots 5 and 10 share.**
- §8dk's diagnosis: leaving the farmhouse means walking toward the lens. The plan's words still say "away", meaning
  away from the house.
- On shot 10 the still faces the lens, so the model reads "away" as away from the lens and turns her round.
- On shot 5 the composer read the same "away" the same way and drew her from behind, facing the house (`film-panel@6`).

No removal fixes that, because the words never say where the camera is. That belongs to the blocking work under the
owner's indoor-scenes decision (2026-11-23), which asks the Director to know "where the camera is located".

*Annotation, 2026-11-23 (`film-blocking@3`; not a measurement, no number here changes).* The blocking now records, for
each person, which way the view looks as they enter and as they leave (`entryView`, `exitView`: "toward" the furniture
they come in or go out by, "away" from it, or null). It is planning only: no composer reads it, and nothing of it
reaches a still's or a clip's words. The next Lab hypothesis is whether direction words chosen from it (for a person
coming toward the view, "walks forward" and never "away") fix shots 5 and 10 without costing the place, measured under
§8dk's rule at 424242 and 70707 before any composer uses it.

**Evidence:** `<private development evidence>` (`INDEX.md` rounds 2 and 3; `r3/reach12.json`), expires 2026-12-07.

Limits:
- One place, one woman, one shot per arm.
- The two unpicked seeds are shared with §8dk.
- Round 3 measured reach on recorded lists only. A future plan can still write these words.

## 8dl. PLACE-FIRST STILLS NEED TWO HAND-WRITTEN STEPS, NOT ONE; AUTOMATED, THEY HOLD ON 1 OF 6 NEW SHOTS (2026-11-23)

**The question.** §8di's V1d took the composition from the plan, the place from the picture and the identity from
her reference, on 4 of 6 shots at two seeds. Its still words had their place clauses removed by hand. This round asked
whether a rule that removes them reproduces V1d, and whether the start position survives into the clip.

**The method.**
- **The run:** 50 Lab Runs: 1 reproduction, 41 stills, 8 clips.
- **Receipts:** every seed matched, with no QA retakes and no guardian refusals.
- **Reproduction:** the V1d anchor reproduced at max channel difference 0, as did all 12 round-3 cells.
- **Grading:** every cell was graded by eye.
- **Fixed decision rule:** the rule earns a proposal only if it matches V1d on round 3's shots and holds start and
  place on at least half of six new shots, at both seeds. The lane also needs clips that keep the start in 3 of 4
  shots.

**The rule (`placefree.py`, CPU only).** Its words were byte-equal to the hand removal on all 6 of round 3's shots.

**Stills.**

| | V1r (rule) | Live take-7 stills |
|---|---|---|
| Start at the plan's stand | 13 of 24 (round 3: 10 of 12; new: 3 of 12) | 5 of 24 |
| Place kept | 18 of 24 | 16 of 24 |
| Invented | 5 of 24, all on new shots, 3 of them extra people | 8 of 24 |
| Start and place at both seeds | round 3: 4 of 6 (= V1d); **new: 1 of 6** | — |

**What failed was a second hand-made step.** Round 3's step-(a) placing sentences had also been written by hand.
Built from the `film-sketch@2` plan sentence instead, step (a) put the stand-in at the stand on 3 of 12 new-shot
cells, against 12 of 12 for the hand-written ones.

**Where it fails:**
- **Far or small stands** (the jetty, the cabin door): step (a) misses, and step (b) invents a dock, moves the camera
  in, or rebuilds the place.
- **The bridge:** the identity pass pulls her into the foreground, as the live still does.
- **A destination named as the object of a verb** ("approaches the timber steps"): the steps get drawn under her.
- **A stand-in the identity pass does not replace:** two women in frame.

**Clips** (four farmhouse shots at two seeds, through the Lab fork of the adapter lane, with `film-panel@12` words):
- Start kept: 8 of 8.
- She walks the plan's way: 2 of 8. Shots 5 and 10 walk back, as in §8dk.
- Shot 12 dissolves into a different lake with a double, the same defect as take 7's clip 12.

So the start survives motion, but the walk direction is a separate, still-open failure.

**The decision: no composer proposal and no lane.** The automated rule holds only where step (a) happens to land the
stand-in at a near, mid-size stand. That is the farmhouse, and shot 11 at its own seed. This approach is stopped
here, under the owner's rule, and nothing was tuned against the results. The next untested candidate for far stands
and closer framings is a still drawn over a kept closer view of the place (the location-views lane), not over the
wide picture.

**Evidence:** `<private development evidence>` (`INDEX.md`, `results-stills.md`, `results-clips.md`,
`verdicts-by-eye.md`), which expires 2026-12-07.

Limits:
- Four places and one woman.
- Two seeds per cell.
- Clips on one place only.
- The rule's other take-7 outputs (shots 3, 25, 32, 35) show defects that were read but not rendered.

## 8dk. A FRONTAL STILL SENT TO DEEPER FURNITURE WALKS BACK INTO THE PICTURE; DROPPING THE DESTINATION FIXES IT, AND "AWAY" AND THE BACK-VIEW SWITCH DO NOT (2026-11-23)

**The failure, take 7's spring scene.** The farmhouse picture looks at the house from the meadow, so leaving the house
means walking toward the lens. The stills never start her at the house (§8cy, §8dg). The words then fail in three ways:
- **Shots 2 and 4:** the clip words send her to furniture her still has already left behind ("walks forward and arrives
  at the weathered stone step", "… at the wooden gate").
- **Shot 10:** walks "away along the straight stone path".
- **Shot 5:** drawn "seen from behind", facing the furniture she stands at, although her plan turns her toward the lens.

Every one of these clips turned her round and walked her back up the path into the house. The diagnosis traced each
wrong word to its writer and field: `film-shots@14` motion subjects, and the `film-panel@6` facing branch.

**The method.**
- All 33 Lab Runs used the production adapter lane's Lab fork, bound to production's values. The executed graph
  differs only in file names and one identical sampler node.
- Every receipt seed matched, no QA retakes, no guardian refusals.
- Each control was first reproduced bit-exact from its receipt (clips 2, 4, 5 and 10, max diff 0). The first run of
  the shot-5 still was not bit-exact (max 145); its repeat was, and every arm used the repeat.
- Each arm removed one phrase. It ran at the shot's own seed plus 424242 and 70707, paired with the live words at the
  same seeds.
- The decision rule was fixed in advance: a rule ships only if, at 424242 and 70707, the live words fail and the arm
  does not.
- Every cell was opened as a nine-frame sheet, with full-size last-frame edges. The face census was calibrated on take
  7's own clips first (a 0.75 detection floor, because the back of her head scored 0.64).

| Rule | What it removes | Live words wrong (unpicked seeds) | Arm wrong | Verdict |
|---|---|---|---|---|
| R1 | the destination a frontal still has already passed (shots 2, 4) | 3 of 4 | **0 of 4** (0 of 6 with own seeds) | **ships as `film-panel@12`** |
| R1b | a bare "away" (shot 10) | 2 of 2 | 2 of 2 | does not ship |
| R2 | the "faces what she stands at" back view when her end facing is nearer the lens (shot 5) | 2 of 2 | 2 of 2 | does not ship |

- **R1.** Every time the live words failed, the arm fixed it, and it never introduced a failure. Shot 2 at 424242 walked
  the right way even with the live words, so that failure is seed-specific. The cost: an R1 clip never ends at the
  plan's end furniture, because it walks toward the lens instead.
- **R1b.** With no destination left, shot 10 still walked back, so "no destination" alone is not enough.
  Hypothesis: "disappearing into the meadow".
- **R2.** It turned the still to face the lens (3 of 3), but the clip still turned her round and walked her into the
  house. An invented foreground gate appeared in 2 of 3 stills in both arms.
- **Control.** Shot 7, which no rule touches, walked right 2 of 2.

**Reach.** Across takes 3–6, R1 would change 6 shots:
- take 6: shots 24 and 27;
- take 5: shot 24;
- take 4: shots 1 and 2;
- take 3: shot 12.

The prototype matcher also caught a gaze target, take 3 shot 31's "gazing out toward the snowy path". The rule must apply
to walk destinations only.

**Evidence:** `<private development evidence>` (INDEX.md, receipts, frames, sheets), expires 2026-12-07.

Limits:
- One place, one woman, two shots per rule.
- The two unpicked seeds are shared across rules.
- R1b and R2 failed on one shot each, so these are measurements of those shots, not laws.

## 8dj. THE CLIP QA GATE CATCHES 2 OF 10 REAL DEFECTS, BOTH BY ACCIDENT, AND FIRES ON 5 OF 28 FINE CLIPS (2026-11-23)

**Why it was measured.** The render batch's clip gate (`clipQaVerdict`, `render-batch-server.ts:1326`) is the only automatic
clip check in the product. No UI starts a render batch, so the Film path's "Animate all" runs without it. Before
anyone wired it in, the gate was run over take 7's 40 clips with its own instruments and thresholds.
- CPU only and read-only.
- Every clip's sha matched its receipt.
- Evidence: `<private development evidence>` (expires 2026-12-07).

**What the gate checks.**
- **Colour:** spread > 4 or frame-to-frame jump > 5 in mean BGR (`inspect_clip.py`).
- **Face drift:** first-to-last face similarity under 0.35 on the largest face (`clip_identity.py`). It sets no minimum
  face size, although the project's judgeable floor is 82 px (`verdict.ts:73`).
- **On a fail:** one retake with a random seed. A passing retake is kept, and the reason survives only as an activity
  line (§8bl).

**What it would have done on take 7.**
- It fires on 9 of 40 clips.
- **Real clip defects: 2 of 10 caught** (12, the dissolve into a double; 39, the morph into an invented interior).
  Both were caught only because the light changed with the defect. **Missed:**
  - the four wrong-way walks (2, 4, 5, 10);
  - the sneakers that replace her boots (15);
  - the slab rising into frame (23);
  - the invented bench (29);
  - the fires (40).
- **False alarms: 5 of 28 fine clips.**
  - Two were face-drift fires on faces 36–81 px, all under the 82 px floor.
  - Three were colour fires where her dark hair or jacket fills the frame, or a door opens onto a dark room.
- **No colour threshold separates them.** The fine clips 32 (10.53) and 38 (11.12) score above the real defect 12 (7.35).
  The jump check never fired; the dissolve is gradual.
- **The still gate's technical half passed all 40 stills.** Every known still fault is a content fault.

**By construction, the gate cannot see:**
- walk direction;
- invented furniture, fires or interiors when the light holds;
- wardrobe;
- a double figure seen from behind, since a face check needs faces.

It reads a subject's own movement as a colour defect. Its retake is worse than useless for the faults that come from the
words: a passing retake is one with less change, and the same words reseeded keep the same fault.

**The decision: do not wire the gate into the Film path as an automatic retake.** Each defect class needs its own
check:
- walk direction, against the blocking plan;
- unseen furniture, against the place's listing (CONT-UNSEEN for clips);
- a person count, for a double;
- wardrobe, against the outfit.

Any reseed must be recorded where the artist sees it (§8bl). Masking the subject out of the colour measure is a
hypothesis to measure on takes 3–7 before any advisory use.

Limits:
- One take, 40 clips, one place set.
- The ground truth is by eye.
- The still gate's vision-model half was not run.
- What an actual retake would produce is inferred, not rendered.

## 8di. A FILM STILL DOES NOT FOLLOW A SKETCH; A SKETCH OVER THE PLACE PICTURE KEEPS THE PICTURE'S FRAMING, AND A FRAME POSITION BESIDE A NAMED STAND PUTS HER IN THE WATER (2026-11-22, #255)

The owner expected sketches to feed the stills ("sketches are suppose to feed still keyframe generations"). Take 7
(Four Seasons, project 3b1b01d5) had none, because a Film board never asked for one. Six Lab rounds and one live board
followed. All went through Lab routes. Each receipt's seed was read back and matched what was asked, in every cell.
Every cell was opened, and small figures were cropped at 2–3x. Package: `flux2-klein-base-4b-edit`. Work:
`<private development evidence>` (INDEX.md, `cells-*.json`, `words.txt`, sheets; expires 2026-12-06).

**Round 1: a still does not take its composition from a sketch on klein 4B (110 runs, shots 1, 2, 4, 5, 10 and 12, two
seeds; the controls matched take 7's stills at max channel difference 0).**
- **Sketch as Image 1, her as Image 2.** This is the from-sketch lane. It followed the sketch most, but **lost the place
  picture 21 of 21**: the farmhouse became an open field, and the drawing's artefacts carried into the still.
- **Three references (place, her, sketch).** The place was kept 33 of 42 times, but her composition stayed within 0–2
  slabs of the control.
  - Start position: 2 of 13.
  - Mediums: 0 of 16.
  - A sentence pointing at the sketch changed nothing (7 of 7 cells identical to no sentence).
- **The sketch itself**, a one-reference edit of the place picture with a graphite clause, kept the place and put a small
  figure where the words said.
- **A separate defect.** A Film board's sketch words carried the style's film treatment in the medium slot, which drew
  photographs, 5 of 5. `film-sketch@1` (PR #262) writes the board's drawing medium instead.

**Rounds 2–3: place first, then identity (60 runs).**
- **V1a**, a one-reference photographic edit of the place picture with an unnamed woman placed by the plan sentence, put
  her where the words said 12 of 12. Her identity reference is what pulls her forward in the other arms.
- **V1b** ran the from-sketch lane on V1a's photo with her reference. It **lost the place on shots 5 and 10, 4 of 4**,
  because the still words describe the place ("looking out over the meadow") and rebuild it, as in §8cv and §8de.
- **V1d** removed every clause describing the place from the still words.
  - Place 12 of 12; start 10 of 12; nothing invented; her identity 24 of 24 by eye.
  - Composition from the plan, place from the picture and identity from her reference, together, on 4 of 6 shots at
    both seeds.
  - No planned waist-up was delivered (0 of 6).
  - The clauses were removed by hand. No composer writes them yet, so this is a candidate lane, not a lane.

**The live board (deploy 187, `film-sketch@1`, take 7's 40 panels, ~85 s each).**
- All 40 graphite, every place its real picture, the empty panels the place alone, the wides at their planned stand.
- **She stood in the water on 14, 22, 24 and 29.** The words were "stands at the near end of a bridge … centred", and
  in those pictures the centre or the right third is water.
- **No close or medium took.** Each came back a full figure or a portrait pasted into a corner (13, 28).
- Panel 15 drew an invented dock, bench and second woman. Its plan names the jetty's "fixed bench", the pre-@7 grounding
  failure of §8dh.

**Round 4 (83 runs).**
- **P0, reproduction.** The live art reproduced at max channel difference 0 on 10 of 10 jetty, bridge and cabin panels.
  - The five farmhouse panels did **not** (max 67–214, mean 1.1–1.7, under 0.3% of pixels over 20), with the same
    words, seed, package revision, Image 1 sha and graph.
  - Those were the first five drawn live, with ~19 GB of host memory free against ~3.6–5 GB for every later run. A
    second Lab run of one of them matched the first at 0.
  - **Cause open.** The panels are the same by eye, so this does not touch the verdicts below.
- **P1, the frame position removed, nothing else.**

  | Panel | P0, live seed | P0, 424242 | P1, live seed | P1, 424242 |
  |---|---|---|---|---|
  | 14, jetty, right third | on the lake | nobody | nobody | nobody |
  | 22, foot of a path, centred | bank edge | bank edge | bank edge | bank edge |
  | 24, near end of a bridge, centred | in the stream | deck | deck | deck |
  | 29, same stand, centred | in the stream | bank edge | deck | bank edge |

  - In the water at the live seed: 3 of 4 with the position, 0 of 4 without.
  - Controls 1, 4 and 10: unchanged, 6 of 6.
  - The cost: a jetty that is a speck in its picture gets nobody (the position had already done that at 424242), and
    "the near end of a bridge" lands mid-deck, 3 of 3.
- **W, words only** (`flux2-klein-base-4b`, no picture, a plain line naming the place's kind).
  - Graphite 18 of 18, but **the real place 0 of 18**: a generic door, dock, bridge or cabin.
  - Close or medium 4 of 18, all on the two panels that also named a third of the frame.
  - Invented a picnic table standing in the lake.
- **E2, the sentence leading on the framing** ("A close view of a woman's head and shoulders, filling the frame, <position>.
  She stands at …").
  - **Front-facing closes: a giant head or bust pasted over the picture, 8 of 8.**
  - Back-view closes: a person in the place, 3 of 4.
  - Mediums: 0 of 6.

**Round 5 (48 runs): the position gone, on the close and medium panels.**

| Arm | Plan paragraph | In the place | Close or medium in the place | Empty frames |
|---|---|---|---|---|
| C1 | stand sentence + size sentence, no position | 11 of 18 | **0 of 18** | 3 |
| C2 | stand sentence only | 11 of 18 | 0 of 18 | 5, plus two strangers |

- On the front-facing panels C1 and C2 drew the same sizes: **the size words are inert once the position is gone.**
- Pasted portraits on 13 and 28 fell from 3 of 4 (with the position) to 1 of 4 (C1) and 0 of 4 (C2). On the lake picture
  she then mostly vanished instead.
- **C3**, E2's framing-first form with no position, on every back-view medium: waist-up **0 of 12**.
  - Full figures throughout.
  - Two on the water.
  - One solid black silhouette.
  - One frame with three invented people and no woman.

**Round 6 (12 runs): does the back-view close generalise?**
- C3 close on the farmhouse, lake and bridge pictures (panels 3, 13, 22 and 28, their stands borrowed, seen from
  behind), live seed and 424242.
- Head and shoulders from behind, standing in the place: 9 of 12. With round 5's cabin cells (5 of 6 across three seeds),
  **14 of 18 on four pictures**.
- Never pasted, never in the water, no extra people. Every miss was a wider framing: head to thighs at the farmhouse's
  live seed, head to waist once.
- The lake's live-seed cell re-framed the place around her, and the farmhouse cells lost the meadow's flowers.

**What this decides: `film-sketch@2`.**
- A single person whose stand is named gets no frame position.
- A back-view close of one person leads on the framing: "A close view of a woman's head and shoulders, filling the frame.
  She stands at the timber steps, seen from behind, looking toward the heavy wooden door."
- Front-facing closes and every medium keep the size sentence. It is inert, but it empties fewer frames than none.
  Beside such a sketch the Board says what the drawing cannot: "Planned close: the sketch shows where she stands, not how
  close the shot is."
- Stills stay drafted from the place picture. The sketch is the plan, not an input.

**The law, for any edit of a place picture:**
- The edit keeps the picture's own framing. Asking for a closer person in it pastes a portrait or is ignored.
- Facing the viewer, nothing tried drew a close as a person standing in the place. From behind, leading on the framing
  did.
- A frame position competes with a named stand and wins where the picture puts water.

Limits:
- One woman with no identity reference, four places, two seeds per cell (three on the cabin).
- The back-view closes on panels 3, 13, 22 and 28 are synthetic: those plans face the viewer.
- The farmhouse non-reproduction is unexplained.
- V1d is measured on stills only. Whether its start positions survive into clips is unmeasured.

**Live under @2 (deploy 188, 2026-11-23).**
- **The run.** Take 7 was redrawn through the Board's own button: 40 of 40, 0 errors, in 59 minutes. Every panel was
  opened beside its @1 sketch and its still, and the doubtful ones were cropped at full size. Evidence is in
  `<private development evidence>`.
- **Out of the water.** 24 and 29 now stand on the deck, and 14 no longer stands on the lake. 14 is now empty, as round
  4 predicted.
- **Back-view closes.** 32 and 38 come back as head and shoulders from behind in the place, 2 of 2.
- **Panel 15.** It lost its second woman and bench, but kept an invented dock.
- **Front-facing closes and mediums** carry the planned-size line and are drawn as before:
  - 13 is still pasted;
  - 28 traded its pasted portrait for a tiny figure whose legs hang below the deck.
- **Two panels drew worse.**
  - 9 now faces away, though the plan has her facing the viewer. Round 5 showed the same at that seed.
  - 25 lost "the near end" and is drawn as a dark near-silhouette on the bank.
- **The next candidate, not yet measured:** for a close, a medium or a tiny stand, draw over a closer view of the place
  instead of the wide picture.

## 8dh. THE READER BOXES WHATEVER THE PLANNER NAMED THAT COULD BE THERE; ASKED WHAT THE PICTURE SHOWS, IT NAMES WHAT IS THERE (2026-11-22)

Four Seasons take 7 drew a foreground dock with a plank bench in six jetty stills (12, 14, 15, 18, 19, 20) and a granite
slab in still 30 and clips 23 and 29. Its places named a "fixed bench" for the jetty, whose picture has no bench, and a
"flat granite bench" for the bridge, whose benches are wooden slats. The place reading (`film-place-grounding@3`, §8cw)
boxed both, so every unseen list was empty and CONT-UNSEEN never fired.

**The stored readings.** The ledger held 16 v3 readings of take 7's four library pictures (takes 4 to 7: jetty, bridge,
hill cabin, farmhouse). Each mark was judged by eye against the picture, with the small parts cropped at 3x:

| What the mark is | Boxed |
|---|---|
| Absent | 6 of 8 |
| Wrong material or kind | 5 of 5 |
| Too small to tell at any size the picture has | 4 of 4 |
| Present | 53 of 55 (2 refused by the box-size rule) |

- **Absent** marks were a bench, a pair of benches, a fire pit, a second gate, willow branches and stone steps. The two
  left out were the hill cabin's "dirt road" and "stone bridge".
- **Wrong material or kind:** an iron railing, a stone lantern, a stone bench and a flat granite bench, where the
  picture has wood and hanging lanterns; and railings "on iron brackets".
- So §8cw's leave-out sentence works for a mark foreign to the scene, like its red telephone box. It does not work for
  one the scene could plausibly have. Absent things were boxed on whatever stood nearby. Two eye corrections: the
  jetty picture does have a wooden gate frame out in the wheat, and the bridge's railing is wooden rails on granite-like
  posts.

**The arms.** These ran on an isolated copy of the same model (Qwen3-VL-8B Q4_K_M, llama.cpp b9864) on :8191, never the
shared :8091. The pictures were encoded exactly as the worker encodes them (the take-7 JPEGs' sha-256 matched the
recorded `sent` sha), at temperature 0. The prompts were byte-identical to the 31 recorded v3 prompts. The copy ran on
other cores than the app's and its boxes moved by a few units, so the arms are compared with each other, not with the
ledger. There were nine pictures: take 7's four, plus §8cw's meadow, farmhouse, wheat field, maple path and cabin, each
with its red telephone box. Work: `<private development evidence>`.

The two arms that keep the planner's names, over all 21 lists:

| Arm | Absent boxed | Wrong material boxed | Too small boxed | Present left out |
|---|---|---|---|---|
| A, the instrument's question | 7 of 15 (7 of 10 without the five telephone boxes) | 5 of 5 | 4 of 4 | 4 |
| M, A plus "If the image shows only something like one of these things, but of another material or kind, leave that out too." | 2 of 15 | 5 of 5 | 1 of 4 | 7 |

- **A** repeats the stored pattern.
- **M** leaves out more absent marks, but it still boxes every wrong material, and it drops three marks the jetty does
  have.

The open lists ask, with no names given: "List every distinct thing in this image that a person in it could walk
along, stand at, sit on, lean on, go through or look toward." Five forms were run:

| Form | What it added to that question | Result |
|---|---|---|
| L1 | examples, and material named | the bridge's two wooden benches named right where A said "granite" |
| L2 | material named, no examples | the same as L1; both loop on the jetty |
| L3 | L2 plus "Name each thing only once." | still calls lanterns "stone" or "wooden lamp post" and paths "stone" or "wooden"; looped once |
| L4 | L2 with `repeat_penalty: 1.15` | lists stop after 2 to 4 things; the farmhouse gate is dropped |
| L5 | "Name each thing by what it is, in one to three words, without its material or colour. Name each thing only once." | no loop on any of the 9 pictures; see below |

- **Loops (L1, L2):** on the small jetty, both repeated "wooden pier" (and L1 also "wooden railing") until the
  1,200-token budget ran out. The same model's Word test readings overran their budget too (§8dg).
- **Materials (L1, L2):** both make every lantern "stone".
- **L5 by eye:**
  - Take 7's four pictures and the meadow: 36 things named, 2 wrong. The jetty's gate frame comes back as "bridge", and
    one "lamp" is a lantern's reflection in the water.
  - The bridge, the hill cabin and the meadow are right as listed. The meadow shows only a path and a bench, and L5
    named exactly those.
  - Misses: the maple path's track, §8cw's farmhouse gate and wall lanterns, and the wheat field's wooden post.
  - Its errors are mostly omissions. A's are confirmations of what is not there, and those are what the stills draw.

So the marks have to come from the picture, as §8da concluded, and asking what the picture shows does that where
naming the marks and asking for boxes does not. Name each thing by its kind, without material: the picture carries the
material, and a wrong material in the words is drawn, as "flat granite bench" was. `film-design-place@7` (#254) builds this:
a place bound to a library picture chooses its furniture only from that picture's listing (`film-place-inventory@1`, the L5
question), and `PLACE-PICTURE-FURNITURE` blocks a place whose bound picture no longer shows a piece of its furniture.

Limits:
- Nine pictures, eight of them library pictures reused across takes.
- One run per arm, at temperature 0.
- L5's misses mean a bare picture can yield fewer than `FILM_PLACE_MARKS_MIN` (3) things; the meadow yields two.
- A misname ("bridge" for a gate frame) is still drawn if it reaches the words.

## 8cw. ASKED ONLY TO LOCATE, THE READER BOXES MARKS THE PICTURE DOES NOT SHOW; ONE SENTENCE LETS IT LEAVE THEM OUT (2026-11-20)

Four Seasons take 3 bound a place to take 1's library meadow, whose picture has no gate and no lantern. §8cu's question
("Locate each of these things … Things: [...]") boxed the gate on the bench. The lantern came back as the whole frame,
then as the left bank of trees, depending on the run. A box-size rule (`FILM_PLACE_BOX_MAX_SHARE`, reading v2) caught
only the whole-frame case.

The measurement used an isolated copy of the same model, Qwen3-VL-8B Q4_K_M on CPU, started for it on :8191 and
stopped after, so the app's VLM was never shared. The work is in `<private development evidence>`. The test set was
five pictures: the meadow, and take 2's farmhouse, wheat field, maple path and cabin. Each list carried a mark no
picture shows ("red telephone box"); the meadow also lacked its gate and lantern. That is 7 absent marks and 19 present
marks with known boxes (§8cu).

- **A, the production question:** 4 of the 7 absent marks were given a box. The telephone box got the whole frame, the
  maple's lantern, a cabin bench and a strip of wheat-field sky. The gate got the bench.
- **B, A plus "If one of these things is not in the image, leave it out of the list.":** 0 of 7 absent marks were
  boxed, and 19 of 19 present marks were kept at the same boxes, within 10 of 1000.
- **C, each of A's boxes cropped and asked "Does this picture show a <mark>? Answer only yes or no.":** the false
  boxes were refused, but so were 3 present marks: the wheat field's jetty and gate, and the cabin's bench.

Reading v3 asks B, and keeps v2's box-size rule as a backstop.

Limits:
- One run per picture, at temperature 0. Take 3 saw the same model give a different answer to the same question on a
  re-read, so a single run carries that variance.
- The meadow's "ancient trunks" was boxed by neither A nor B, so B's effect on that mark was not tested.

## 8dg. THE FIRST WORD TEST: A PULL-BACK LOSES HER TOO, AND A PLACE SHE IS TOLD SHE STANDS AT GETS SOMEONE STANDING THERE (2026-11-22)

The Lab's Word test (issue #241) was run on take 6's suspect words (project `3a3816cb`). Seven take-6 cells were
reproduced as Lab bases from their receipts, with the same package, inputs, size, words and seed. The two stills were
on the Klein two-reference lane, and both bases matched the project stills pixel for pixel. The five clips were on the
Lab adapter fork, with her adapter `d263604e` at strength 1, from the shot's own still.

Each ladder took ONE phrase out per arm and ran the control and the arms at the shot's seed and at 424242. That made 32
cells. Every cell was opened: the stills whole, the clips as first, middle and last frames, with the far end of the
jetty and the middle of shot 22 cut out at full size. Work: `<private development evidence>`.

| Cell | The words in question | With them (control) | Without them |
|---|---|---|---|
| Still 31, waist up at the cabin door | "The woman is seen from behind." … "her hand resting on the wood" | two of her at the door at the shot's seed; one, from behind, at 424242 | without "seen from behind": one woman facing the lens, hand on the door, 2/2. Without the hand: one woman far down the path, the cabin small behind, 2/2 |
| Still 23, close on the bridge rail | "looking out over the frozen stream" | a wide icy river under yellow trees at both seeds; the picture's red maples, arched bridge and lanterns gone | the picture's red maples, bridge and lanterns at the shot's seed; golden trees, no ice, at 424242 |
| Clip 8, the orchard path | "The view pulls slowly back from the dirt path." / "as the landscape shifts toward the summer fields" | the view flies off over the fields and she is gone, 2/2 | no pull-back: she stays and walks on into the fields, 2/2 (a red backpack appears mid-clip at the shot's seed). No landscape clause: she stays and walks to the lens, the orchard held, 2/2 |
| Clip 15, near end of the jetty | "The view pulls slowly back from the far end of the jetty." | she leaves the frame at the shot's seed; only the back of her head at the frame's edge at 424242. A man walks onto the far end at the shot's seed | she stays in frame, 2/2. The man is still there at the shot's seed |
| Clip 16, near end of the jetty | the same pull-back | she is gone by the last frame, 2/2; a man on the far end, 2/2 | she stays in frame, 2/2; a man on the far end, 2/2 |
| Clip 1, at the door | "The view pulls slowly back from the heavy wooden door." | she walks out of the bottom of the frame at the shot's seed; at 424242 she stays, walking back into the door | she stays, 2/2, walking back into the door |
| Clip 22, by the bridge | "her reflection catching in the still water below" | she leaps through the air from the bank onto the bridge at the shot's seed; a translucent second her fades in on the bridge at 424242 | one woman walking along the bank toward the bridge, 2/2 |

So:
- **A pull-back with someone in frame loses them as well (clips 1, 8, 15, 16).** These four were chosen because they
  failed in take 6, so the shot's-seed controls reproduce those failures by construction. The fair count is at 424242,
  a seed nobody picked: the pull-back lost her in 2 of 4 and left only the back of her head at the edge in a third.
  Without the camera sentence she stayed in frame in 8 of 8. Together with §8dd, no camera sentence has kept the person
  in frame 23 of 23. Take 6 bound 21 pull-backs with her in frame, because `film-panel@9` had left out the push-ins,
  and 4 of them lost her. `film-panel@11` writes no camera sentence of either kind while anyone is in frame, and
  records a note (`pull-back-person`). The model's own drift still moves the view (§8ap). Clip 8 shows the cost: with
  no camera sentence its landscape clause walked her on into the fields and drew a backpack at one seed. The cleanest
  arm there kept the pull-back and dropped the clause.
- **The man on the jetty is not the camera's doing (clips 15, 16).** He stood on the far end in 6 of 8 cells, with the
  pull-back and without it; see the follow-up below.
- **A copy of her is drawn as another her (clip 22), confirming §8ag in a clip.** Main already blocks it: `COPY` reads
  the shot list's own words since #240.
- **A place word in her sentence rebuilds the place (still 23), as §8de found for the planner's own sentences.**
  "frozen stream" came from the story itself ("She crosses the Maple Forest Bridge over a frozen stream"), against an
  autumn picture with a running stream. The words won at both seeds. `CONT-UNSEEN` (#240) checks only the place's
  unseen furniture list. A word that contradicts the picture's state ("frozen" over running water) is not caught.
- **A back view plus a hand on the door drew her twice (still 31) at one seed of two.** Taking out either phrase gave one
  woman at that seed. One seed is not enough to make a rule (§8au). It is recorded, not acted on.

**The follow-up: the start phrase itself (clips 15, 16, 1).** Each was based on the cell above that already had no
camera sentence, so the arm differs from its control only in the start phrase. The controls repeated those cells
pixel for pixel (maximum channel difference 0 on the first, middle and last frames), so these runs are bit-exact
(§8ce).

| Cell | Taken out | With it | Without it |
|---|---|---|---|
| 15 | "at the far end of the jetty" | a man walks onto the far end at the shot's seed; none at 424242 | nobody on the jetty, 2/2; she stays in profile at the water |
| 16 | "from the far end of the jetty" | a man on the far end, 2/2 | nobody on the jetty, 2/2; she walks away along the path |
| 1 | "from the heavy wooden door" | she turns and walks back into the door, 2/2 | she walks to the lens at the shot's seed; she turns back to the door at 424242 |

Both stills' own words had said "She stands at the far end of the jetty", and both stills are close shots with her in
the foreground (§8cy: words of place do not move her). A start named in the clip's words is drawn as someone else
standing there (6 of 8 distinct jetty cells that carried it, 0 of 4 without; the follow-up controls repeat four of the 8), or the person is walked back to it. §8ct
(outdoors, "standing well to the right" drew someone standing there) and §8dd (take 5's shot 1 cut to the door its
words said she waited at) are the same law. `film-panel@11` takes "from the X" (before where they go) and "at the X"
(after a verb of waiting or standing) out of the person's motion line. It keeps the rest word for word, so the bound
words are the measured arm's exact shape, and it records a `start-named` note. Shot 1's direction is still open: one
seed of two.

Limits: one film, one woman, one adapter lane, 5.7 s clips, two seeds. The four pull-back shots were picked for having
failed.

## 8df. A PLACE'S OWN PALETTE COLOURS RELIGHT ITS PICTURE TOO; A NIGHT PICTURE'S WIDES BRIGHTEN ANYWAY (2026-11-21)

Four Seasons take 6 (project `3a3816cb`) gave each season one palette group. Spring, summer and autumn are each shared
by two places, so `film-panel@5` left their colours out of the stills (§8cx). Winter had one place, Snowy Hill and
Cabin, so every winter still opened "cinematic tracking photography, in white, silver and gold." The place's library
picture (`3753fbf2`) is a deep blue night: a dark sky, the cabin's window and lantern lit, blue snow. None of the 8
winter stills held it. 25, 26, 28 and 29 came back in white daylight, 27, 30 and 31 at a gold sunset, and 32 in an
invented warm interior.

Three of those stills were reproduced from their receipts at their own seeds (same package revision, inputs in order,
size and bound words). Every control was pixel-identical to the take's still (maximum channel difference 0). Each arm
changed one thing. The work is in the session scratchpad `still-ab/still_ab4.py` and `still_ab5.py`, as Lab Runs
tagged `still-ab-take6-winter-colour` and `-dusk`.

| Shot | Seed | Control | P: without ", in white, silver and gold" | Q: P, plus "At dusk, she …" |
|---|---|---|---|---|
| 25, wide | 1211294496 | white daylight | white daylight, barely changed | a pale sky with an orange horizon |
| 27, waist-up | 618570952 | gold sunset | the picture's blue dusk, the window lit | darker blue, closest to the picture |
| 29, wide | 213765255 | white daylight | a golden low sun, much less snow | an orange sunset, brown grass |

What this establishes:
- **Removing the colour list.** It made no still worse, and it moved two of the three toward the picture. The
  waist-up shot came back at the picture's dusk. §8cx predicted this ("where a reused library picture disagrees with
  them, … the words win"), and it now holds for a place's own group too. `film-panel@10` leaves every palette group's
  colours out of a Film still and keeps the medium. `@5`–`@9` recompose as recorded.
- **Time in her sentence.** "At dusk" helped the waist-up shot and turned both wides into orange sunsets, not the
  picture's blue night. It is not shipped as a composer rule.
- **Open: the wides of a night picture brighten whatever the words say.** In 25 and 29 the snowfield was relit in
  every arm. That is a separate cause, not found here. It needs its own test on two seeds, for example "night" against
  "dusk", or the picture's own blue named in her sentence.

Limits:
- Three shots, one seed each, one place.
- "dusk" is the place's recorded time on a picture that reads as night, so Q tested the place's word, not the
  picture's.

## 8de. THE PLANNER'S OWN SENTENCES ABOUT THE PLACE REBUILD IT; PUT THE LIGHT IN HER SENTENCE (2026-11-21)

§8cv took the place's paragraph out of Film stills (film-panel@4). The shot list's own words still described the place:
take 5 (film-shots@13) wrote 21 sentences that name a piece of the place's furniture and no person, in 15 of its 36
shots ("The place opens at a mossy gate where the earth meets the sky", "Beside it rests a stone cairn constructed from
flat, layered rocks", "Weathered wooden planks stretch across the dusk expanse"). The prompt asked for it: "name,
verbatim, the furniture the set-up looks toward".

Four shots were reproduced on the Klein two-reference lane from their receipts. The control arm (C) at each shot's seed
matched the project still pixel for pixel. One change was made: P drops every sentence of the shot's paragraph that names
neither her nor her outfit. Seeds: the shot's and 424242. Work: `<private development evidence>`.

| Shot | Place | C (as bound) | P (those sentences gone) |
|---|---|---|---|
| 3 | blossom meadow | a mossy stone wall and a wooden gate across the path, 2/2 | the picture's trees, bench and path, 2/2 |
| 13 | wheat field | a stone cairn, 2/2 (at 424242 beside her) | the picture's bench, jetty and lamp post, 2/2 |
| 14 | lake jetty | a plank boardwalk under her; at 424242 a different pier | the picture's lakeside path and far jetty, 2/2 |
| 32 | snowy hill cabin | the cabin and path as pictured, dusk glow on the horizon | the same place, but darker blue with the glow gone, 2/2 |

The meadow's picture has no gate at all: the reading of it boxed only the path, so "mossy gate" was designed in words
(§8da). The wheat field's reading boxed the cairn, and the picture has none (the reader's overreach, §8cw). A check on
the reading alone would miss that. Shot 32's first removed sentence carried "at twilight". **P2** put only that into her
sentence ("She stands at the short path at twilight, looking toward the entrance."), and the glow came back at both seeds,
with nothing invented.

So: with someone in frame, a sentence about the place redraws what it says, whether or not the picture has it; the
light belongs in a sentence about her. film-shots@14 asks for exactly that. `PLACE-DESCRIBED` (a gate) flags any
remaining sentence that names the place's DESIGNED furniture and no person, so the Director's Fix rewrites it.

Limits: four shots, one film, the Klein two-reference lane. Shot 32's facing also changed with the removal (C saw her
from behind, P and P2 in profile), which is §8cy's facing question, not this one. Whether the planner follows
film-shots@14 is for the next take to show.

## 8dd. A PUSH-IN TOWARD THE PLACE LOSES THE PERSON IN FRAME; NO CAMERA SENTENCE KEEPS THEM (2026-11-21)

Four Seasons take 5 (film-panel@8) ended every clip on a camera sentence aimed at a thing of the place. With her in
frame, its pull-backs kept her in 11 of 11, and its push-ins lost her from frame in 6 of 17. Nine of its shots were
rendered again on the Lab adapter fork (`ltx25-lab-i2v-two-stage-adapter`, Bandwidth's adapter `d263604e` at strength 1),
from the shot's own still, with its exact words and the seed and geometry read off its clip's receipt (1920x1088,
5.6875 s). Only the camera sentence changed:
- **orig:** the shot's own "The view pushes slowly in toward the X." (the reproduction control);
- **pull:** "The view pulls slowly back from the X.";
- **her:** "The view pushes slowly in toward her.";
- **none:** no camera sentence.

Each arm was run at the shot's seed and at 424242: 48 Lab Runs, every one read back (seed as asked, package, adapter,
strength). The orig arm at the shot's seed reproduced the film's clip, with the same face heights frame for frame where
she faces the lens (shots 4, 5, 19, 24, 30). Six frames of each clip were cut into contact sheets and every sheet was
opened. Work: `<private development evidence>`.

| Shot | Opening | Push-in's end | orig | pull | her | none |
|---|---|---|---|---|---|---|
| 1 | from behind on the path, "waits at the heavy wooden door" | iron lantern | lost 2/2: ends on the lantern and door | lost 2/2: pushes in anyway | kept 2/2 | kept 2/2 |
| 4 | walking to the lens | damp stone path | lost 2/2: tilts down to her legs | kept 2/2 | kept 2/2 | kept 2/2 |
| 5 | walking to the lens, stops | damp stone path | lost 2/2 | kept 2/2 | head out of frame 2/2 | kept 2/2 |
| 15 | from behind on a boardwalk, sits | weathered wooden planks | lost 2/2: ends on bare planks | kept; cuts to another dock at 424242 | kept 2/2 | kept 2/2 |
| 17 | facing, turns away | shoreline path | lost 2/2: she leaves the frame | kept; at the frame's bottom edge at 424242 | kept 2/2 | kept 2/2 |
| 19 | standing on a forest road, wide | wooden stile | dissolves her into a gate filling the frame; at 424242 kept, the stile drawn across the frame in front of her | kept 2/2 | kept 2/2 | kept 2/2 |
| 2 | walking away, "toward the wooden gate" | wooden gate | kept, walks through the gate | turns and walks to the lens | turns and walks to the lens | kept, walks through the gate |
| 24 | walking to the lens beside the bridge | far stone arch | kept | kept | kept, ends close | kept |
| 30 | walking to the lens, the cabin behind | cabin | kept | pulls back until she is gone | kept | kept |

So:
- **orig:** a push-in toward a thing kept her only where she stood on the line from the lens to it, 3 of 3 (the gate she
  walks to, the arch and the cabin behind her). Elsewhere it failed 12 of 12. Toward the ground the view dives at the
  path or the planks; toward furniture off her line it goes to the thing and leaves her. The model looks for what it is
  told to end on (§8as, §8bo).
- **none:** she stayed in frame in 15 of 15. On the walking shots she walked the same way as under the push-in that kept
  her. The model's own drift still moves the view (§8ap).
- **her:** 13 of 15 kept, but the push has no magnitude. It ran past her head on shot 5 at both seeds, ended in close-ups
  the plan did not ask for, and turned shot 2's walk back to the lens.
- **pull:** failed 6 of 15. It lost her 3 times, left her at the frame's edge once, cut to another dock once and turned
  a walk back once.

film-panel@9 writes no push-in sentence when anyone is in frame and records a note saying so. A pull-back and a shot
with nobody in it keep their move. (Superseded for the pull-back on 2026-11-22: take 6's pull-backs lost her 4 times in
21, and `film-panel@11` writes no camera sentence of either kind while anyone is in frame. See §8dg.) A shot whose clip would say nothing else keeps its push-in, because empty words are
refused, never filled.

Two other things showed in every arm, so neither is the camera's doing. At 424242, shot 1 cuts mid-clip to the door its
words say she waits at. The still has her far down the path, so the model resolves the words with a cut (§8cy: words of
place do not move her start). And shots 24 and 30 walk her to the lens, against "toward the central wooden plank" and
"toward the cabin", because their stills face her to the lens (§8cy).

Limits: one film, one woman, one adapter lane, nine shots at two seeds (the walking shots at one), and 5.7 s clips. A
push-in with two people, an unnamed person, a person planned as `cast-distant` or a held prop was not measured. The
rule covers them because the mechanism is the same.

## 8dc. HER LoRA ON A FILM STILL: NO HARM, AND NO DIFFERENCE WHILE HER FACE IS ALREADY IN THE STILL (2026-11-20)

Before relying on the Film adapter lane (`ltx25-i2v-two-stage-adapter`, #215), three of Four Seasons take 4's drawn
stills were animated twice each, at the shot's own seed and 424242:
- **without:** the Lab's plain image-to-video lane (`ltx25-lab-i2v-two-stage`, the adapter fork's exact parent graph),
  with the shot's own words ("She stands…");
- **with:** the adapter fork (`ltx25-lab-i2v-two-stage-adapter`) at strength 1 with Bandwidth's finalized adapter
  `d263604e`, and the words film-panel@8 composes ("bndwdth stands…").

A strength-0 arm with the shot's own words cannot exist: the Lab refuses an adapter slot whose words lack the trigger,
even at strength 0. All 12 receipts were read back (seeds as asked, the adapter only in the "with" arm, no QA retake).
Faces were scored against her headshot with `face_identity.py` and counted with `face_census.py`, and every sheet was
opened. Work: `<private development evidence>`.

| Shot | Start still | Without | With |
|---|---|---|---|
| 4 | close, facing the lens, face 215 px | .87 → .77 (one seed); her head leaves the top of frame at the other | the same, .86 → .74; the same exit |
| 9 | wide, walking toward the lens, face 35–65 px | below what the instrument reads | the same; alike by eye |
| 31 | from behind, "turns back … then faces the door" | she never turns, at both seeds | she never turns, at both seeds |

So the lane did no harm (no stranger, no man, the same framing and motion), and it changed nothing measurable where her
face was already in the start frame. Its measured value is the turn from behind (§8cp: .56–.59 against a stranger's
.09–.15), and in shot 31 the turn never happened in either arm. Separately, "faces the door" in a shot whose set-up does
not see the door drew a wooden door into 3 of 4 clips: the model adds what the words name (§8ag).

Limits: three stills, two seeds, 5 s clips on the Lab fork, not on the shot lane itself, which only a new shot list
composed at film-panel@8 reaches.

## 8db. A STILL'S WORDS DECIDE HOW MUCH OF HER IS SHOWN, AND WHAT SHE WEARS BELOW THE FRAME (2026-11-20)

Four Seasons take 4's stills had four defects. Each still was reproduced in the Lab from its receipt (the same
`flux2-klein-base-4b-edit-two-reference` revision, the same two pictures in order, the same seed and size, the exact
bound words). Each control matched the project still pixel for pixel (maximum difference 0), and then ONE thing changed,
at the shot's own seed and 424242. Work: `<private development evidence>`.

- **Feet in the words draw the whole figure.** Shot 14, planned waist up, said "the cool damp wood meets her soles", and
  came back head to toe and barefoot at both seeds. Without that clause it came back knee-up, in jeans, at both.
  Shot 26, planned waist up, said "trampling the fresh snow with steady, deliberate steps", and came back head to toe at
  both seeds. "She climbs the path through the fresh snow." came back waist up at both. Removing only "A medium shot
  follows her" from shot 26 changed nothing (head to toe at both), so camera words were not the cause there.
- **A medium that names no trousers gets invented ones.** With only the upper garments named, the trousers came back
  olive (14, 30), black (2, 18), or jeans (2 of 8 cells). With "and dark jeans" added: jeans 8 of 8. The cost is
  framing: on shots 2 and 18, which had kept their medium, all 4 cells came back wider, mostly to the thighs, once
  nearly head to toe.
- **A gaze from behind can draw her twice.** Shot 27 ("The woman is seen from behind … gazing up at the lit window")
  drew two women at its own seed and one at 424242. "her head turned up toward the lit window" drew one woman at both
  and kept the place, though she turned toward profile. Removing the camera sentence ("A close shot looks up at the lit
  window…") also gave one woman at both, but changed the place at both. Take 4's other back views with a gaze (shots 11
  and 31) came out as one woman.

What changed (#218): a medium names the legwear and leaves out only the footwear; a medium or close still whose words
name the feet, the footwear or the stepping is a block (CONT-FRAME-BODY); a gaze in a still seen from behind is a
report (CONT-BACK-GAZE), not a block.

Limits: one shot per finding, two seeds each, one place per shot.

## 8da. ONE MARK AT A TIME READS WORSE; THE MARKS THEMSELVES ARE THE PROBLEM (2026-11-20)

Take 4's place readings (`film-place-grounding@3`, §8cw) looked broken in two ways:
- **The lake jetty:** all six marks got one identical box.
- **The maple path:** the moss-covered boulder, rusted trail marker and fallen log were left out, and "the foot of the trail" was boxed as the whole bottom half of the picture.

The obvious remedy, asking about each mark on its own, was measured on an isolated copy of the same model (Qwen3-VL-8B Q4_K_M with its F16 mmproj, on :8191, never the shared :8091). It used the same pictures (1344-wide JPEG, quality 90), temperature 0, and the instrument's exact sentence. The work is in `<private development evidence>`.

- **Together** (the instrument) reproduced both readings exactly.
- **Alone, the maple path:** the three marks that were left out came back boxed on things they are not. The "rusted trail marker" was boxed on the wooden gate, the "moss-covered boulder" on the bridge, and the "fallen log" on leaf litter. None of the three is in the picture. Asked together, the model had correctly left them out.
- **Alone, the jetty:** the shoreward end, the splintered plank, the mooring rings and the railings were boxed small, at the same end of the jetty. The pilings covered the jetty, and "overhanging willow branches" was boxed on reeds; there is no willow. The jetty is small in the wide picture, and its parts cannot be told apart at that size.

So the reader is right more often than it looked: three "missing" marks were absent, and the shared box was one small structure. Asking one mark at a time invents what is not there. The fault is upstream. A reused library place's furniture is written by the place-design pass from words, without its picture, so it names things the picture does not have, or cannot separate. Do not answer a bad reading by re-asking per mark. The place's marks have to come from its picture.

Limits: two places, one model, temperature 0.

## 8cz. A BACK VIEW LOSES TO "THE FACE LARGE ENOUGH TO READ CLEARLY" (2026-11-20)

`film-panel@6` (§8cy) composed "seen from behind" after the medium size sentence, which ends on the face: "The woman
fills the frame from the waist up, the face large enough to read clearly. The woman is seen from behind." Without the
shared colour list (§8cx), shot 5's back view came back facing the lens.

Take 3's project, each shot at its own seed, every output `_00001_`, one clause varied per pair. The work is in
`<private development evidence>`, runners `run-jeans.sh` and `run-face.sh`.
- **Shot 5** (seed 1793407669), "She is seen from behind on the path stones":
  - With the face clause: facing the lens, both without the jeans named (J1a) and with them (J1b).
  - Without only the face clause: her back, in both pairs (J3b, J3a).
- **Shot 10** (seed 111350247), composed as @6 composes it: turned away, with her face at the edge in profile (K0).
  Without the face clause: fully from behind (K1).
- **Shot 18** (seed 2007893299), "She is seen from behind, …": three-quarter from behind. Its clip walks her away
  toward the bridge, where the original walked toward the lens and out of frame. With the jeans named: fully from
  behind.

So the face clause overrules a back view where they conflict, and dropping it costs the framing nothing. The wardrobe:
shot 5's cream trousers from behind (§8cy) were the colour list's "white". Without the list, no still drew cream
trousers, whether the jeans were named or not, so §8cs's outfit rule stands. `film-panel@7` composes a still seen from
behind with the size sentence's face clause left out ("from the waist up."; a close keeps "the background soft
behind"). `@1`–`@6` recompose as recorded.

Limits: three shots, one seed each.

## 8cy. A STILL FACING THE LENS WALKS THE CLIP THE WRONG WAY; "SEEN FROM BEHIND" TURNS IT, WORDS OF PLACE DO NOT (2026-11-20)

Four Seasons take 3's clips walked her the wrong way in about a third of its shots:
- 1 and 2 walk back up into the farmhouse;
- 5 and 6, "deeper into the meadow", walk toward the lens;
- 18–23 walk away from the bridge she is planned to face;
- 32, "she steps inside", walks across the ice away from the cabin, and the film ends on it.

Every one of those stills had drawn her facing the lens. The still words described the whole action ("She steps from
the heavy wooden door toward the wooden gate", "as she steps inside"). The shot list's continuity already held where
she starts and what she faces, but no still read it, and `head` was null on every shot.

The arms ran on take 3's own shots, at their own seeds, through the routes. The receipts read back each shot's seed,
and each clip Run has one history entry, so there were no retakes. Each still clause was replaced and the motion words
were left as bound. The work is in `<private development evidence>`.
- **Shot 1, position:** "She steps from the heavy wooden door toward the wooden gate," became "She stands at the heavy
  wooden door,". She is drawn on the path in front of the gate, lined up with the door in the picture, frontal, and
  larger than "small in the frame". The clip walks her through the gate toward the house, exactly as the original did.
  **A place word does not put her deep in the picture.**
- **Shot 32, position and facing:** "…as she steps inside to the warm light, the heavy timber door closing against the
  dusk." became "She stands at the heavy timber door, seen from behind, the warm light inside." She is still far out on
  the ice (the position words failed again), but her back is to us, and the clip walks her toward the lit cabin where
  the original walked her away from it.
- **Shot 5, facing:** "She walks deeper into the meadow along the path stones," became "She is seen from behind on the
  path stones,". The original walks toward the lens. The arm walks away down the path, deeper into the meadow, as its
  motion words say. Cost: from behind, the medium shot's outfit names no trousers (§8cs), and they came out cream, the
  sweater's colour.

So facing turns the clip (2 of 2), and position does not (0 of 2). `film-panel@6` composes "seen from behind" (the
phrase bank's measured head wording) for a single person in frame whose shot leaves `head` unset. That applies when the
continuity has them face, or walk to, furniture lying along the set-up's view beyond where they stand (within 60
degrees), or face the furniture they stand at. Each such shot gets a note. On take 3's plan it would turn 14 of 30 cast
shots, including 9–11, 13, 18, 19, 27, 29 and 32. Shot 1 (walking to a nearer gate) and 25–26 (the door lies to the
side) stay frontal. `@1`–`@5` recompose as recorded.

Limits:
- Three shots, one seed each.
- The start-position class (shots 1–2: a still cannot be told to put her deep in the picture) is not fixed.
- The wardrobe from behind needs the outfit's back view.

## 8cx. A SHARED PALETTE'S COLOUR LIST REPAINTS EVERY PLACE'S PICTURE, AND HER CLOTHES (2026-11-20)

Four Seasons take 3's look chose one palette group for all four seasons. Its finish, the first words of every still, was
"documentary realism, in white, forest green, amber, rust and grey." The autumn place's kept picture shows red maples.
Four of the autumn stills came out with a bright green canopy (18, 21, 22, 23). film-panel@4 had just removed the place
paragraph (§8cv), which was the only text that said "red and orange leaves". Take 2 did not show this, because each of
its places had a palette group of its own ("in red and ochre" for autumn).

Shots of project `48475972`, each at its own seed, read back off the shot. Every output is `_00001_`, so no QA retake
changed a seed. The work is in `<private development evidence>`.

- **Control:** shot 18's bound words re-rendered (seed 2007893299). Pixel-identical to the original still (maximum
  channel difference 0): a green canopy, and olive trousers.
- **Arm:** the same words with only ", in white, forest green, amber, rust and grey" removed.
  - **Shot 18:** the picture's red maples. The bench, gate, arched bridge, lantern and fallen trunk are where they
    were, and she wears the jeans her outfit names.
  - **Shot 22** (seed 475572511): green against red, with the same layout.

So a colour list in the finish overrules the picture's colours where they disagree. It does the same to the wardrobe:
the trousers took "forest green"/"grey" over the outfit's "dark jeans", which is take 3's reported "khaki trousers in
still 18". `film-panel@5` binds a Film still without the colours of a palette group that more than one place shares,
and keeps the medium and surface. A place with a group of its own keeps its colours. `@1`–`@4` recompose as recorded.

Limits:
- Two shots, one seed each, one place.
- Dropping a place's OWN group's colours is untested. Where its picture was drawn from those colours they agree, and
  where a reused library picture disagrees with them, this measurement predicts the words win.

## 8cv. A PLACE PARAGRAPH IN A FILM STILL REBUILDS WHAT THE PICTURE ALREADY SHOWS (2026-11-20)

In Four Seasons take 2, the autumn bridge was a different structure in every still: a slab platform, a cross-shaped
causeway, a long beam, a boardwalk, walled slabs. Every one of those stills had the same Image 1, the place's kept wide
picture, which shows an arched stone bridge in the distance. Every one also ended with the same planner paragraph, the
place design's facet "bridge-crossing", appended verbatim by the board composer (`compose-panel.ts`,
`(facet ?? place).paragraph`). It reads "The stone bridge rests firmly over the shallow stream, its flat slabs aligned in
a steady line. … The structure provides a level passage over the wet ground …".

Two shots of project `0443d871`, each at its own seed, read back off the shot. The control is the accepted words
re-rendered. The arm is the same words with only that paragraph removed. Both are output `_00001_`, so no QA retake
changed the seed. The work is in `<private development evidence>`.

- **Shot 21** (seed 1983825390, planned waist-up):
  - With the paragraph: a cross-shaped slab platform with lattice railings fills the foreground, and she is drawn head
    to toe.
  - Without it: the picture's own road, gate, bench and arched bridge in the distance, and she is waist-up as planned.
- **Shot 25** (seed 1645856789, waist-up, "She stands on the stone crossing"):
  - With the paragraph: two invented slab walls frame her.
  - Without it: the picture's road, gate, bench and arched bridge. She stands on the road in front of it, not on it,
    because the wide picture shows the bridge far away. A shot AT the bridge needs a closer view of it as Image 1.

So the paragraph, which the board composer adds so that a sketch drawn from words alone shows the place, overrules the
picture in a Film still. That is "no description beats a wrong description", for places. The board composer uses it to
draw the sketch. `film-panel@4` binds a Film still without it, and keeps it in the sketch and in the camera-destination
check. `@1`–`@3` recompose as recorded. It also helped the planned size, in one of two shots.

Limits:
- Two shots, one seed each, one place.
- The paragraph here contradicted the picture outright. Where a facet agrees with its picture, dropping it is untested.

## 8cu. THE BLOCKING'S LAYOUT IS INVENTED; THE PICTURE'S CAN BE MEASURED, BY BOX AND NOT BY WORDS (2026-11-19)

Four Seasons take 2's spring scene walked her BACK to the farmhouse. The film-blocking@1 layout put the wooden gate
at the front (depth 0) and the door at the back (depth 2), and pathed her door → stone path → gate. The kept wide
picture had drawn the gate as two open leaves directly in front of the door, at the back. The words were obeyed, and
"to the gate" walked her up to the house (clips 04, 06). The layout is the planner's guess: nothing reads the
picture. In all four take-2 places the guess put every mark at x = 0. That much matches the pictures, because all
four wides are one-point-perspective paths up the centre. What the guess cannot know is the depth order.

The Spark's CPU VLM (Qwen3-VL-8B Q4_K_M with its F16 mmproj, the "vlm critic" on :8091) was asked about the four kept
wides, each downscaled to 1344x768 JPEG. Results were checked by opening the pictures. The work is in
`<private development evidence>`.

- **In words** ("across: far-left … far-right, back: near, middle or far", JSON): mostly right, but wrong on the one
  mark that mattered. The farmhouse gate came back "centre, near" (it is at the back), the steps "near", and the door
  "middle". The cabin's path foot came back "left". This is the planner's error again, so words cannot correct it.
- **By box** ("output their bounding boxes in JSON … bbox_2d", 0–1000 coordinates): 21 of 21 marks were boxed on
  the object, across all four places. Ordered by each box's bottom edge, the farmhouse reads path (998) → steps (717)
  → gate (692) → bench (665) → door (615). That is correct, with the gate in front of the door. The one ambiguity:
  the wheat field's "wooden fence post" was also boxed on the lantern's wooden post.
- Each picture took 55–103 s on ten CPU cores, while two test suites loaded the machine (load ~25), and 221–249 s
  for the word answers.

So a place's layout can be MEASURED from its kept picture: across from the box's centre, depth from its bottom edge.
The blocking can then stop inventing it.

Cautions:
- The VLM is a shared CPU service. The Director's quality reviews use it (queued after a master export since 2026-11-22, after the last clip before that).
- An image request sent while another request held the KV cache failed ("failed to find a memory slot for batch of
  size 1008"), and the server process then died. It was restarted through `POST /api/system/service`. Anything that
  uses it must queue behind its other users.
- One picture per place, one model, temperature 0, no repeat runs.
- Depth from a box's bottom assumes the mark stands on the ground. A hanging lantern or a wall sign does not.

**Built as `film-blocking@2` (2026-11-19), and run again through the product's own reader.** The module
(`lib/projects/planning/film-place-reading*.ts`) asks exactly the question above, of the same model, with each kept
picture as a 1344-wide JPEG at quality 90 (about twice the bytes of the jpgs above), under the shared reservation, from
a validation checkout on the Spark, recording nothing in the app. It read take 2's four pictures in 238, 166, 103 and
107 s: 21 of 21 marks boxed again, and the bottoms, and so every depth order, were those above (farmhouse 998, 717, 692,
665, 615; maple's bridge 602 for 600). Boxes moved by a few units with the JPEG (the wheat field's path foot by 59 on
its left edge). The farmhouse answer added `"confidence": 0.98` to every entry, which the reader ignores. The wheat
field's "wooden fence post" was boxed twice again, the first box on the fence post and the second, larger, on the
lantern's post, so the reader keeps the FIRST box (largest would have stood her at the lantern) and records the rest.
Answers and layouts: `<private development evidence>,out}`.

The depth rule code derives zones by: rank the marks by their boxes' bottoms and cut the ranking into near, middle and
back at its two widest gaps. On all four pictures that is the least-variance split into three bands: farmhouse
path | step, gate, bench | door; wheat field path foot | jetty, gate | fence post, bench; maple path track foot | bench |
gate, lantern, bridge; cabin path foot, railing | steps | lantern, bench, door. Ranking into equal thirds instead put
the farmhouse's step, and the wheat field's jetty and gate, level with the path's foot. Across, a mark whose box centre
is in the middle third of the picture is the grid's centre, so the wide's computed side is the side the picture shows:
on these one-point paths everything is centre except the farmhouse bench (right) and the cabin railing (left).

## 8ct. OUTDOORS, "STANDING WELL TO THE RIGHT" DRAWS SOMEONE STANDING THERE; "SEEN FROM WELL TO THE RIGHT" DOES NOT (2026-11-19)

The exterior side-view wording (#140) had not been drawn before Four Seasons take 2. The farmhouse's five side views
came from the Director's press. They were Lab edits of its wide picture, `flux2-klein-base-4b-edit` at `…aa1c16b9`,
1344x768, with the plate's digest `cc0b0978…`. The words were "Show the same place from a different position:
standing well to the right, looking diagonally across the ground toward the wooden gate, which now sits in the left
third of the frame." Three of the five drew a man: on the path, by the bench, in the doorway.

- **The arm:** the same plate, package and seeds (1816898314, 789161282, 1689907278), with ONE change: "standing well
  to the right" became "seen from well to the right".
- **Result:** 0 of 3 drew a person, checked at full size across the ground band and the doorways. The side move
  itself still happened: the house moved to the left third and the gate sat at the left, as asked.

So over open ground the viewpoint's verb is drawn as a figure. That is §8ag's law again: the model adds a thing that
satisfies the words. The exterior wording now says "seen from". The interior wording keeps its measured "standing
close to the … wall", which §8cq drew in a room with no figure reported. It has not been re-tested for this.

Limits:
- One plate, one direction (right), three seeds.
- The two views that were clean under "standing" were not re-drawn.

## 8cs. AN OUTFIT THAT NAMES THE BOOTS DRAWS THE PERSON HEAD TO TOE; NEITHER THE SIZE WORDS NOR A CLOSER PICTURE OF THE PLACE CAN OVERRULE IT (2026-11-19)

The Four Seasons test film (project `e7bb8550`, a Film) planned wide, medium and close shots, and all twelve of its stills
came back full figure, head to toe. Two causes were suspected, and one more turned out to be the real one. Every cell below is the still lane the Film used (`flux2-klein-base` two-reference edit: Image 1 the place's picture,
Image 2 her headshot), at 1920x1088 and the shot's own seed, which was read back off the shot and its receipt. Each cell
changes ONE thing in the bound instruction against the cell it is compared with. All cells were opened at full size.

- **The size sentence never reached a Film still.** The board keeps the plan's size as the panel's `shotSize`, but a
  Film still binds its recorded draft (`film-compose.ts`), which held the finish and the panel's words, no size clause.
- **B, the size sentence added** (the board's own clause, "The woman fills the frame from the shoulders up, seen from
  close range, the face large and the background soft behind."):
  - Shot 9, seed 1411759755, close: she grew from about 71% to about 92% of the frame's height, still head to toe.
  - Shot 6, seed 829063717, close: about 5% larger, head to toe.
  - Shot 5, seed 575881555, with the waist-up sentence: about 5% larger, head to toe.
- **C, a closer picture of the place as Image 1.** Shot 9 with the maple bridge's "closer" view instead of its wide picture: the background moved in on the bridge, and she stayed head to toe at the
  same scale. Shot 6 had already started from the jetty's closer view in A and B.
- **D, "keep its light and surfaces" without "layout".** Shot 6: indistinguishable from B.
- **E, the outfit sentence naming only what is above the waist.** "She wears an olive canvas field jacket over a cream knit sweater." in place of "…, dark jeans and brown
  leather walking boots."
  - Shot 9 (against C): **shoulders up**, face large, at the right third.
  - Shot 6 (against D): **shoulders up**, frontal.
  - Shot 5, medium (against B): **from the thighs up**.
  - That is 3 of 3, on three seeds and two places.

So the garment list is a framing instruction. A still asked to show boots shows boots, and that beats a physical size
clause and a closer composition picture alike. It is §8ab's law in a new form: what the words ask to SEE outranks what
the framing is called.

The fix, applied from 2026-11-19 (`filmOutfitForSize`): a medium or close Film shot names the outfit above the waist and
tells the artist which garments it left out. Film still drafts also say the planned size (`film-panel@2`).

Limits:
- One cast person, one outfit, one still lane.
- The size sentence and the outfit were never separated in E, so whether the size sentence helps once the boots are gone
  is not measured.
- A dress or a long coat is kept as "above the waist" and was not tested.
- No human verdict; framing was read by eye at full size.

**Gaze words do not turn her from the lens (same day, 2 of 2).** Once the closer shots read, most showed her squarely
frontal, eyes on the lens, a postcard pose. The composer's measured gaze form, "{poss} eyes on {target}"
(`gaze.eyes-on`), was added to the shot's own sentence. Shot 6 (close, seed 829063717) got "…at the wooden jetty, her
eyes on the far horizon." Shot 5 (medium, seed 575881555) got "…her eyes on the glass lanterns along the shoreline."
Both came back unchanged: frontal, eyes on the lens. Her Image 2 is a frontal headshot, and the words lose to it. The
shots that did turn her are the ones whose action turns the head ("looks down at the water", "turns her head to look
back"). So a turned head is an action, not a gaze clause. That is untested as a rule; this note only rules out the gaze
clause.

## 8cr. A 15 s TAKE OF A WALKING PERSON ENDS ON AN EMPTY PLACE: SHE LEFT FRAME IN 7 OF 12, FOUR BY 5 s (2026-11-19)

The Four Seasons end-to-end run (project `e7bb8550`, 3:00 target, one woman, `ltx25-i2v-two-stage-crf12`, 1920x1088,
24 fps) timed four 45 s scenes as three shots each, every shot 360 frames (15 s), because the scene-timing prompt offered
the rig's 16.04 s ceiling as the take bound. All twelve clips were read at one frame a second (frames 0 to 14, ffmpeg
`fps=1` tiles) and opened. "In frame" means her head and body are in the picture.

| Clip (slot) | Motion words the clip was given | Move | Last second fully in frame | What the rest of the take shows |
| --- | --- | --- | --- | --- |
| 01 (0) | She steps from the wooden bench toward the stone trough. | push-in | 9 (edge at 10) | the trough and the wall |
| 02 (1) | She walks along the wildflower path. | pull-back | 3 (edge at 4) | the empty path and bench, ~11 s |
| 03 (2) | She walks along the wildflower path. | push-in | 4 (edge at 5) | the empty path and bench, ~10 s |
| 04 (3) | She walks along the wooden jetty. | pull-back | whole take | she walks toward a retreating camera |
| 05 (4) | She pauses and rests on the wooden jetty. | push-in | whole take | she walks toward the camera and never pauses |
| 06 (5) | She stands quietly on the wooden jetty. | pull-back | whole take | a small figure on the jetty from about 8 s |
| 07 (6) | She walks from the stone bench toward the wooden railings. | push-in | 8 (head out at 9) | her jeans beside the bench |
| 08 (7) | She steps onto the old stone bridge. | pull-back | whole take | she walks away across the bridge |
| 09 (8) | She stands quietly on the wooden railings. | push-in | 2 (edge at 3) | the bridge and railings, ~12 s |
| 10 (9) | She climbs through deep drifts toward the simple wooden furniture. | pull-back | whole take | she stays on the porch |
| 11 (10) | She stops and looks back over the white valley. | push-in | 7 (edge at 8) | the empty cabin, ~7 s |
| 12 (11) | She steps through the weathered wooden door into the warm interior. | pull-back | 4 (inside by 5) | the closed door, ~10 s |

- **She left the frame in seven of twelve: four by 5 s (02, 03, 09, 12), then 8 s (11), 9 s (07, head) and 10 s (01).**
  Two of those exits went against the words: "stands quietly" walked out at 3 s, "stops and looks back" at 8 s.
  A person walking at a natural pace crosses a wide in three to five seconds, and the take continues without her.
- The two push-ins that lost her (07, 01) overshot past her, as §8v-ii's moves do.
- Of the five that kept her, three are walks along the lens axis with the camera moving with her (04, 05, 08).
- A cut at 6 s would have ended 8 of 12 takes with her in frame (5 of 12 at 15 s), and the four misses would end
  on 1 to 3 s of empty place instead of 10 to 12. A cut at 8 s gives 7 of 12: 11 leaves on the cut.

So the Director's scene timing now proposes shots of at most 6 s (`FILM_DIRECTOR_TAKE_SECONDS`, `film-scenes@3`). A
source scene longer than 64 such shots may use up to its frames divided by 64. The artist may still set any take from
1 s up to the rig's 16.04 s (`filmTakeFrameBounds`), and stored timings read against those limits. At 6 s a 3:00 film
is at least 30 shots (45 s scenes: 8 each, 32 in all, at 135 frames).

**Narrowed 2026-12-06 (`film-scenes@5`, owner: "all the shots are 5.6 ... we should have some ranges here").** Holding every
Director shot to 6 s made each 45 s scene eight equal 5.6 s shots. The table above shows what leaves frame: walks across
and exits. Its five keepers were holds and walks along the lens with the camera. So only a crossing, arrival or exit is
held to 6 s (the prompt, `CROSSING_MAX_FRAMES`); any other shot may run to the rig's take, and a Director scene of four or
more shots within a second of one length is refused (`directorVariety`). Whether a long hold keeps a standing or seated
person in frame for its whole length was not measured here.

Limits:
- One film, one person, one seed per shot, all outdoors. The census reads 15 s takes as if cut. A 6 s take is a
  different generation, and the model may pace an action differently in it. That was not measured: no clip was
  rendered for this change. The check is to re-render slots 1, 2, 8 and 10 at 6 s from the same stills and seeds and
  open them.
- No human verdict on the clips. Evidence on the Spark:
  `qualification/studio-four-seasons-20261119/evidence/clips/` (`shotNN.mp4`, `-sheet.png`, `clip-index.json`).

## 8cq. A PLACE'S ANGLES ON A 1 MP SPARK PLATE: SIDE AND CLOSER KEEP THE ROOM'S THINGS BUT NOT ALWAYS ITS SURFACES; THE REVERSE IS A SIBLING PICTURE, NOT THE OTHER HALF (2026-11-17)

§8cm was re-run on a second place with the angle vocabulary's own words (`lib/projects/location-angles.ts`), before
the studio offers angles. It ran in the Lab (tags `test`), one Run at a time through `POST /api/lab/runs`, each
admitted only when `/api/queue` had no GPU row. The plate is Circuit Vault's current picture, a place in Matrix
Underworld: 1344x768 (1 MP), SHA-256 `1bd7913e…`, drawn by its establishing Run `5099c347` at seed 1967388809. Its
words: "sealed concrete room, mirrored walls, floating binary glyphs, dead terminal array, cracked console screen,
static field hum".

- **Edits:** `flux2-klein-base-4b-edit` at `…aa1c16b9`, 20 steps, CFG 5, output 1344x768. The plate was copied into the
  Lab byte for byte and bound by its digest. The instruction is the composer's output, verbatim.
- **Reverse:** `flux2-klein-base-4b` at `…48bbb443`, the place lane's package. The prompt is the plate's own recorded
  prompt (its words, its world's look, the house clauses), then ". Seen from the far side of the room, facing the
  sealed entrance." A control ran at the same seeds without the clause.
- Seeds 11 and 22, read back off each Run. Ten cells, all opened at full size.

Results:
- **Side, left wall, toward the dead terminal array: 2 of 2 a real new viewpoint of the same room.** The console with
  the same starburst crack sits in the right third. The racks and the red and blue binary glyphs on concrete carry over.
- **Side, right wall, toward the cracked console screen: 2 of 2 a real new viewpoint.** The console sits in the left
  third.
- Across the four side cells the room's SURFACES are less safe than its objects. The mirrored walls survive clearly in
  1 of 4 (left, seed 11, as one glass wall), partly in 1 (right, seed 22) and not in 2, which show plain concrete. The
  wet, reflective floor survives in both left cells and in neither right cell (matte grey concrete).
- **Closer, the cracked console screen: 2 of 2 a detail view of the same console.** The same crack, the screen's side
  panels, the control deck, a rack either side and glyphs above all carry over. Both are frontal and centred. Neither
  shows the blocky pixels §8cm saw, which fits its guess that they came from a 0.59 MP plate. This plate is 1 MP.
- **Reverse: NOT the other half of this room, at either seed.** Both drew a symmetric one-point view of a mirrored
  concrete room, facing a glowing doorway. It is the same KIND of place (mirrored walls, glyphs, red and blue, a wet
  floor), but nothing ties it to the plate's layout, and it rains indoors (the world's look says "neon rain").
- The clause does act. At the same seeds without it, the far wall held a row of consoles (seed 11) and a framed
  cracked screen (seed 22). With it, both became a lit entrance.
- At seed 22 the crack moved onto the door: a starburst in the doorway's glow. A named thing attached itself to the
  new focal object (§8ag).

So an edit's side or closer view keeps what the words name and the picture shows, and at some seeds loses a surface
the words also name. A reverse drawn from words is a sibling picture of the same place, facing what its clause names.
It is "another part of this place", never a match-cut reverse of the plate.

Limits:
- One plate, one place, one world. Two seeds per cell, one reverse target, one side target per wall.
- The world's look carries "low-angle view" into the plate's words and into both reverse cells.
- These went through the Lab's own routes, not `POST /api/locations/[id]/angles`, which was not deployed. That route
  binds the same packages, words, sizes and picture digest (tests/location-angles-route.test.mjs).
- No human verdict. Opening the frames at full size is the only check made.
- Runs, in cell order: side-left `0ea6a7a0` (11), `84f5cfc4` (22); closer `3a77da5a`, `b3b194b1`; reverse `c4c0e8e1`,
  `2c3631f4`; reverse without the clause `e6f82bec`, `80e51df4`; side-right `d2569ba7`, `f121d309`. Evidence on the
  Spark: `<private development evidence>`.

## 8cp. HER ADAPTER CARRIES HER FACE THROUGH A TURN FROM BEHIND; WITHOUT IT A STRANGER TURNS ROUND (2026-11-16)

The open question since 2026-11-12 (memory: a back-view start "invents a stranger" when she turns) was whether a
trained adapter fixes it. The first runs of the Lab's image-to-video adapter lane (`ltx25-lab-i2v-two-stage-adapter`,
distilled INT8, revision `4c592101…`) answered it.

The start is one still of Bandwidth from behind at a dusk window: Lab Run `a6e657d3`, FLUX.2 klein edit from her Canvas
Back picture, 1920×1088, no face in it. The words, written about her (§8co): "Seen from the waist up, bndwdth stands
at a tall window with her back to the viewer, then she turns around slowly to face the viewer and smiles softly. Warm
lamplight falls on her face as she turns. The view pushes in slowly toward her face." Her finalized adapter is
`d263604e` (run 091c2437, step 2000). The only receipt difference within a pair is `adapterStrength` (the start bytes
are `3de27400…` in every arm; no QA retake):

| Seed | LoRA off (strength 0) | LoRA on (strength 1) |
|---|---|---|
| 77 | `da1f0281`: a stranger, face .15 against her headshot at frame 119 | `11e7df50`: Bandwidth, .59, gold hoops |
| 424242 | `2aa7fec1`: a stranger, .09 | `26ad550d`: Bandwidth, .56 |

Every frame-119 face is frontal, 280–390 px, with no cross-angle. All frames were opened at full size: one figure,
hands at her sides, nothing at the edges.

Then into a project: frame 119 of `11e7df50` (Lab input `6fcad0dc…`) became the opening still of the one shot in the
project "Bandwidth: The Turn" (`110a2638…`), through `keyframe/from-lab`. The project rendered the clip on its own lane
(`ltx25-i2v-two-stage`, NO adapter; clip `83d3fe12`, seed 1857314050, `_00001_`). Frame 0 is her (.57). Asked to
"glance out of the window ... and back to the viewer", she turned to profile and stayed there to the end, and a profile
cannot be scored against a frontal anchor (§8az). So a project shot keeps her only while she faces the way her opening
still does: **the adapter is not available to project shots, and a turn away from the opening frame is unanchored
there.**

Limits:
- One start, one place, two seeds. The light is a dusk back-light, so the faces are dim.
- The project-lane clip is one take.

## 8co. A TRAINED CHARACTER HAS TO BE THE SHOT'S SUBJECT, OR THE MODEL DRAWS THE ROOM WITHOUT HER (2026-11-15)

The owner finalized Bandwidth's round-2 adapter (`d263604e`, run `091c2437`, trigger `bndwdth`) and rendered a
Surprise me shot with it: Lab Run `3c8ccac5` (house distilled two-stage adapter lane, strength 1, seed 182343082).
It came back with NO PERSON in any frame: a clock on a workbench under a lamp. The words (Surprise me after its
repair pass) were: "Seen from the waist up, bndwdth rests a worn brass key on a ticking clock face, then laughs as a
dust mote spirals upward from the cracked glass. Warm lamplight … a chipped clock face with a red hand frozen at
3:17. The view pulls back slowly to reveal a shelf of rusted tools and a tin box holding a clockwork bird. …"

One variable at a time, every receipt's seed read back (no QA retake), every frame opened:

| Arm (Run, seed) | Change against the arm above it | Her in frame 0 | Her in frame 119 |
|---|---|---|---|
| `3c8ccac5` 182343082 | the owner's words | no | no |
| `0344fc9e` 182343082 | + "then **she** laughs" | no | no |
| `366d2688` 182343082 | the pronoun words on the DEV adapter lane | no | no |
| `db27e72c` 182343082 | + "bndwdth **stands at a cluttered workbench and** rests…" | yes (profile) | no: the pull-back leaves her |
| `e9d18431` / `8b187d29` 182343082 / 424242 | the move "ends on her at the workbench" | yes / yes | no / yes |
| `7f3de1c0` / `834c1c02` 182343082 / 424242 | the move "pushes in slowly toward her" | yes / yes | no / no: it pushes in on the CLOCK |
| `1566354f` / `05ae8765` 182343082 / 424242 | rewritten ABOUT her: stands facing the viewer, the key in her hand, she laughs; each object named once as what surrounds her; "the view pushes in slowly toward her face" | yes / yes | **yes / yes** (frontal, face .49–.59 against her headshot, 138–285 px) |

What it says:
- A made-up trigger is not a person by itself. With only a hand action on an object, the model drew the object.
  The pronoun alone did not change that (contrast §8cn, where the missing pronoun decided the GENDER of a person
  who was drawn).
- A stance verb for the trigger in the first sentence ("stands at …") put her in frame 0 in 5 of 5 takes.
- Keeping her for five seconds needs the shot to be ABOUT her. The clock was named four times and was what her
  action touched, so every camera sentence, including "toward her" and "ends on her", travelled to the clock
  (§8as/§8bo again: the words choose the direction, the picture chooses the destination).
- The dev lane did not rescue it. This is the words, not the engine and not the adapter.

So a character shot is written about the character: in the first sentence the trigger stands, sits or walks,
facing the viewer; the event is something they do with their face or body while anything they hold stays in their
hand; each object is named once, as what surrounds them; and the view moves toward their face. Surprise me's Who
line, its camera spark for a trained character and its checker hold this since 2026-11-15
(`lib/lab/lab-shot-invention.ts`).

Limits:
- One place, one adapter, two seeds. The "about her" arm changed several things at once (it was written to check
  the rule, after the single-variable arms isolated the parts).
- Hands were not checked at full size.

## 8cn. BANDWIDTH'S EYES FOLLOW THE TRAINING SET, HER FACE NEEDS WAIST UP, AND THE "MAN" WAS A PRONOUN (2026-11-13)

DGX Spark, the distilled Lab adapter fork `ltx25-lab-t2v-two-stage-adapter` (INT8, CFG 1, 8 + 3 steps, stage-2
seed 42, 1920x1088, 5 s, 24 fps, CRF 23), strength 1 unless stated, every receipt read back. Face heights are
`lib/qa/face_census.py` boxes (height, px, the subject's face picked and checked by opening the crop). Eye states
and looks are read by eye, not scored. Receipts and sheets are retained in the Spark's
`qualification/rnd-lab-ux-overhaul-20261111/evidence/october-ab-20261113/` (SHA256SUMS beside them).

**The lineage, read-only from the 2026-11-07 reset's archive** (`workspace-archives/ws-20261107T155810Z-9ed0eeb8`).
The corrective Bandwidth adapter of 2026-10-12 is run `ad18a57b`: ai-toolkit on the dev INT8, 1,000 steps, rank 32,
trigger `hbandwidth`, EIGHT stills, the approved headshot `4c897611` first, then front, three-quarter and profile
pictures at chest-up, waist-up and full length, and a back view, neutral and open-eyed, seven of eight in a black
jacket over a grey tee. Checkpoint `959ae8d3` (re-hashed from the archive). Its Lab takes on this same distilled
fork (`c29bef4c`, `1567272f`, `b3971bcf`, waist up, words saying "her" and "she") were ACCEPTED by the owner on
2026-10-12 ("Bandwidth's latest results look good", wardrobe drift noted); in `c29bef4c` her face is 292-367 px.
The reset archived the run, its set and the adapter, and nothing in the live repo recorded them. The 2026-11-13 set
`5da1a990` is a different lineage: thirty frames cut from Lab takes, 16 full figures (her face 82-109 px at the
training bucket), 8 close-ups (333-347 px) of which six have eyes closed, squinting, half-lidded or looking aside,
five back views, one cut off at the nose; no headshot, no waist-up picture. Trigger `hband`. Runs `93b8d96b`
(ltx-trainer on the dev BF16, adapter `9ec26806`) and `ca1908e0` (ai-toolkit on the dev INT8, `39aa8e09`).

**1. The man was the pronoun.** Head-to-toe market words drew a MAN from both new adapters at both seeds; the same
words plus " of her" drew her look from both, and the no-adapter controls with those words drew other women
(LTX_2_5_REFERENCE §6, the table under "Measured the same day"). A trigger carries no gender. The Judge had been
moved to the dev fork on the man's account; it is back on the distilled fork.

**2. Head to toe gave her a ~100 px face; waist up doubled it.** Head to toe (`1e0ef6cc`, `c5c60b91`, `89a413fd`,
`aa2e8cd6`): 94-125 px. The owner: "her face isn't solid, it's mushy sometimes, or looks off". The no-adapter
controls at that size are as soft. Changing only "seen head to toe" to "waist up" (`b03cafc5`, `2d614eed` at seed
424242; `6d10c146`, `f84624f2` at 77): 205-232 px at 424242, 126-207 px at 77 as she walks in. §8c's rule held; the
head-to-toe market and rooftop scenes were the Train Brief's own examples (2026-11-11) and are gone.

**3. Matched against October, the eyes follow the set.** Same cells, seeds and settings; only the adapter and its
trigger differ. October `959ae8d3`: `74e4649d` (424242, 177-215 px) and `8d8430e7` (77, 122-169 px), eyes open and
level at all five sampled moments of both takes. The new adapters at the same cells: a blink at 1.5 s and a look
aside at 4.5 s (`b03cafc5`), the head turning with drooping lids (`6d10c146`), downcast lids (`f84624f2`), and
GLASSES throughout `2d614eed`, which come from the seed: the no-adapter control at 424242 (`16e661a4`) wears glasses
too. The owner, before October: `b03cafc5` was "the best one so far". On October's `74e4649d`: "looks good but she
isn't as pretty ... looks like her but not pretty ... like her beauty is washed". So the clean October set holds the
eyes and does not carry all of her looks; the new set carries more of her and loses the eyes. One pair of seeds,
read by eye. INFERENCE, untested: each adapter's eye states are its set's close-ups' eye states. Not established:
why October's face reads plainer.

**4. A soft stretch at fixed frames.** The owner on `b03cafc5`: "at :03.7 her eyes go crazy ... blurry until :04.5,
when she looks left and her eyes reset". Frame by frame: softening from f89, a blink at f92, blurred f95-f104, crisp
from f107 as she looks left. Across eight takes, fine detail dips at frames 48-56 and 96-104 (0.69-0.88 of the
neighbouring frames), where `VAEDecodeTiled` joins its 64-frame temporal tiles (overlap 16 here; Lightricks' 2.5
two-stage workflow 64 and 8). A correlation; the one-chunk decode that would test it is deferred.

## 8cd. DEV (GUIDED) AGAINST THE HOUSE DISTILLED LANE: THE DEV LANE DOES WHAT THE WORDS SAY AND MOVES THE CAMERA; THE HOUSE LANE INVENTS A BIGGER EVENT AND HOLDS IT (2026-09-27)

One input (the monolith start picture 56e904b4, Lab Run ba313cc9's image and prompt: "The seam down the
concrete begins to glow white, light pours out of the gap, and a ring of pale dust rolls out across the wet
ground."), two seeds (424242, 77), 1920x1088, 5.04 s. House = `ltx25-lab-i2v-two-stage` (distilled INT8,
--gpu-only). Dev = `ltx25-lab-dev-i2v-two-stage` at its `dev-comfy` preset (the vendor ComfyUI dev graph:
20 steps, CFG 3, distilled LoRA 0.5 in stage 2) with the vendor's own negative typed in; the guardian
switched ComfyUI to d0 for it (receipt argv `--lowvram --disable-pinned-memory --disable-dynamic-vram`) and
back, with no manual step: the first real use of the per-job memory switch. Runs 3ecc922f / fe5e325e
(424242) and 916f3c0f / 967c80ef (77). Frames at 0, 1.5, 3 and 4.5 s were opened for all four.

| | house | dev |
|---|---|---|
| the event | larger than asked at both seeds: the wall's halves part (424242) or glow while billowing cloud swallows the frame | literal at both seeds: light pours from the seam as a shaft, a flat ring of dust rolls out along the ground, the wall stays whole |
| the camera | holds | pushes in at both seeds, unasked |
| the figure | fades into the mist by 4.5 s | readable longer; the fog takes it at seed 77 |

Neither is broken, and which is better is the owner's eye (not asked yet). One input, two seeds: a
description of two lanes' tendencies on this shot, not a law.

## 8cc. AN IMAGE-TO-VIDEO CLIP IS THE FILM ITS FIRST FRAME ALREADY IS: FROM LTX'S OWN FRAME IT MATCHES TEXT-TO-VIDEO, FROM A KLEIN STILL IT IS A KLEIN FILM (2026-09-27)

The owner found two plain Lab text-to-video takes (34adb79b "create a unworldly matrix world", cf161b0b a
16 s rave fly-through; `ltx25-lab-t2v-two-stage`, house defaults, no image) far better than production
image-to-video, and asked whether we overengineered. 35 Lab renders, two seeds per arm, one change per arm,
seeds read from receipts, frames opened (study notes and sheets: the session's t2v-study folder).

- **E1, LTX's own first frame.** i2v (`ltx25-lab-i2v-two-stage`) from frame 0 of each t2v take with the same
  words: every take looks like its t2v original (matrix 528ee789 / 06988b3f; rave bd8e8ced / 9be300fb). The
  matrix pair is near indistinguishable by eye; the rave at the t2v seed flies nearly the same path for two
  thirds of the take. The receipts' graphs are identical node for node except the image input, and no
  prompt rewriter exists (the bound prompt hash equals the typed words, typos included).
- **E2, a klein still of the same words** (the closest of 4 klein seeds by eye), everything else equal:
  every take is a klein film (matrix 277c2b7a / ecf5918e; rave 54ba5e74 / 40b6e2dc). klein read the words
  literally ("out-of-focus blue shapes" became a sharp diamond fence, "red towers" a gothic castle, a crowd a
  carpet of hands), and the clip kept that look for all 121 frames (matrix: about 40% more saturated and
  twice as bright throughout). LTX partly repaired the rave crowd while flying in; it never repaired the
  castle or the fence. One rave take ended on invented on-screen text.
- **E4, a character by words.** A 22-word description of Bandwidth added to the matrix words
  (84906b1c / 274a27f6): both seeds became a beauty-ad close-up on a pale ground, the world gone, and the
  women a type (.43-.55 against her headshot facing the camera, where the same person reads .84+).
- **E3, a character by edit.** klein-base two-reference edit of the matrix frame 0 (image 1) with her adopted
  headshot (image 2) at 1920x1088: the house wording, which names no image, put her in on 1 of 4 seeds; the
  wording "Replace the man in image 1 with the woman from image 2, ..." on 4 of 4 (ba1a529d, 5f67f51a,
  960ba536, c44249f0; .59-.64 in profile against her headshot, the original man .0007). §8k's rule against
  naming images was measured on Qwen, whose encoder adds its own picture labels; klein's adds none. i2v from
  the edit (081f3816 / 2d9671c1) is the matrix world with her in it, holding .50-.63 for the full 5 s. Every
  one of the 8 edits regraded the parts it was told to keep (background saturation 159 to 210-247,
  brightness 35 to 45-71), and the clip carries that shift.
- **E5, production-shaped words** (a motion sentence plus a sound sentence) on the E1 matrix frame
  (fb650253 / c0e23ffc): the look held; the sound sentence drew a polished floor on both seeds; the push-in
  held on one seed and pulled back on the other. Adding 68 words of scene and light (42bf3a14 / a0b45e2d)
  made the move land on both.
- **Seed luck in t2v.** The matrix words at seed 77 (30932f14) gave a stock Earth-in-a-starfield shot: no
  person, no letterbox.

**So:** the gap is the first frame's source, not the video model, the graph or the prompt length. The look
is set before LTX samples a step (compare §8bx: the look is decided before sampling). Raw text-to-video
cannot hold a person across shots (E4, and the seed-77 matrix), so the keyframe structure earns its keep;
the narrow mistake is that klein draws the world. Let LTX draw the world and use klein only to place the
character. One matrix frame, one rave frame, two seeds per arm; nothing here went through the production
quality gate; the production-shot test (a board shot with only its keyframe's source swapped) is the next
measurement.

## 8cb. THE ARRIVAL MAP: AGAINST ITS OWN ENDS THE PLANE TELLS THE OWNER'S DISSOLVE FROM HIS TRANSFORMATION, AGAINST THE STILLS IT COULD NOT, AND A CHANGE OF COLOUR READS AS A DISSOLVE (2026-09-27)

`lib/qa/arrival_map.py` paints every pixel of a bridge's edit (where its
landing still differs from its opening by at least 40 of 441, after a 2 px
blur at 480 lines) by the frame it got halfway to its landing colour and
stayed there, and puts each frame on a blend plane: its least-squares mix of
two ends across, what is left over (neither) up. Run on 24 bridges fetched
with GET from the Spark (15 of scratch project 2a2a0755, 9 of film 5e658fe5),
each against the exact start and end frames its executed graph loaded (the
frozen input copies; every one byte-identical to its shot's keyframe and to
the next shot's), measured locally (x86 WSL) and again end to end by the
runner in a sandbox with the same result. Nothing was written to the Spark.

**The FIRST EXPERIMENT, the owner's known answers (2a2a0755, each confirmed
again by opening its frames):**

                                      dissolve (shot 3)   continuous (shot 7)   separation
    arc against the clip's own ends        0.174               0.363              +0.190
    arc against the stills                 0.134               0.236              +0.101
    rest at the opening, stills            0.066               0.171   (before anything happened)
    arrival p10 to p90, own ends       52-59 (7 frames)    25-56 (31 frames)   of 89

The ARC is the highest "neither" over the frames whose mix is between 0.1 and
0.9, above the line joining the two ends' own. The first instrument (no blur)
could not tell them apart against the stills at all, **0.110 against 0.120**;
the error of the clip's rendition of each still sits under the difference, so
the plane is read against the clip's own first and last frames (0.174 against
0.312 then, 0.190 apart now). The two known cuts step **0.75 at frame 69** and
**0.85 at frame 36** of 89, the frames the owner saw them at; no other bridge
stepped more than 0.126. The journey's camera PUSHES IN 7.8% before its cut
(confirmed by overlaying frame 0, zoomed, on frame 35), so its map is refused
and its trail is drawn only for the cut.

**The rest of the bridges (edit landings; transformations BY EYE, not the
owner's labels): 0.172 to 0.735 against their own ends, and the lowest sits
BELOW the known dissolve.** It is film 5e658fe5's shot 38, "The glass nave
before the glow", a whole room slowly turning red: its trail lies on the
dissolve's, and its map is almost uniform (the edit arrives around frames
65-91 everywhere but the stained glass). A change of colour is a per-pixel
mix, so on this plane it IS a dissolve. The plane names a cut and nothing
else; the arc is a size, drawn beside the known answers.

**Film 5e658fe5's nine bridges: no cut, every camera held** (at most 7.2 px
and 0.4% of scale over a take):

    shot  set piece                         frames  arc(ends)  spread  edit  floor
    1     The nave before the gathering       177     0.41      0.68    89%   5.0%
    3     The nave before the sweep           153     0.22      0.30    96%   0.8%
    6     The water courtyard locks           217     0.32      0.45    19%   7.2%
    11    Shadows lengthen                    201     0.38      0.55    99%   none to read
    21    Patterns align                      153     0.24      0.32    87%   0.8%
    29    Ripples freeze                      177     0.27      0.27    14%   10.2%
    31    The courtyard before the flash      153     0.73      0.51    80%   2.8%
    38    The glass nave before the glow      153     0.17      0.17   100%   none to read
    40    The light bands lock                153     0.40      0.40    85%   1.4%

(spread: the share of the take between 10% and 90% of the edit arriving;
floor: pixels outside the edit that "arrived" by the same rule, ending 20 away
from the line joining their two colours.) Opened beside its map, shot 6's
pool arrives LEFT first: the left third of the pool at median frame 96, the
middle at 150, the right at 141 (near 125, far 138). An earlier commit message
said "from the near side outward"; the left-to-right difference is the real
one. The floor's first definition (any move of 20 from the opening colour)
counted 70% of the dissolve's outside as false: a pixel under the threshold
that follows its own small change is not a false arrival.

**A structural fact read off all 24 receipts' executed graphs, by link:**
every bridge writes its landing into the LAST latent frame (frames 89-96 of a
97-frame 4 s bridge; 217-224 of shot 6's 225) and the graph keeps frames 0 to
N-9 (`ImageFromBatch`, length `a - 8`). **The frame guided to the landing is
never in the delivered clip**; its last frame sits 4.4 to 11.8 (mean RGB per
pixel at 480 lines) from the landing still. The cut then lands on the next
shot, which opens on that still.

Cost: 6-9 s of CPU for an 89-frame bridge, 11-17 s for 153-217 frames (x86,
two decode passes and Farneback at 640 px); ~0.4-1.1 MB of maps per bridge.
On the Spark it is unmeasured.

Limits, stated plainly: ONE dissolve among the known answers, so the
separation is n = 1 against n = 1; the other twenty labels are mine by eye;
one seed per bridge; sandbox receipts for the end-to-end run; no human verdict
on any set piece. The plot says what the pixels did; the owner judges the set
piece.

## 8ca. THE SOUNDTRACK NOBODY HEARD: ON THIS FILM NO PICTURE MOVES WITH A SOUND BEYOND CHANCE, AND THE FIRST NULL WRITTEN FOR IT WOULD HAVE SAID OTHERWISE (2026-09-27)

Every LTX 2.5 clip carries the sound the model made with its picture (AAC,
48 kHz stereo); the export throws it away and plays the song. Film 5e658fe5
("Love Has a Shape — set pieces", 44 shots, 3:17, i2v two-stage, bridge and
speed lanes) was measured end to end by `lib/qa/av_sync.py` through the
soundtrack runner, in a LOCAL SANDBOX: GET copies of the project, its 44
clips and its song, with sandbox Runs and receipts standing in for the
Spark's (each bound to the clip's real sha). The Spark's own receipts were not
written. Nobody has LISTENED to any of it; everything below was read off
spectrograms and numbers.

**What the tracks are (44 of 44 carry audio).** RMS from -58.8 to -16.6 dBFS,
median -36.8; 21 quieter than -40 dBFS, 17 louder than -30. 24 of 44 put more
than half their energy under 200 Hz. The five opened first:

    shot                          lane       RMS dBFS   shape
    2  Silent panes               two-stage   -24.1    sustained harmonic lines under 2 kHz with pitch changes
    6  The water courtyard locks  bridge      -50.6    broadband noise to ~17 kHz, fades in over 1.5 s, SILENT its last 1.75 s
    18 She meets the green high.  speed       -48.1    steady broadband noise
    20 water drips onto the stone two-stage   -52.9    97% of its energy at 2-8 kHz, hiss-like
    39 Glass hums                 two-stage   -46.4    97% under 200 Hz, a peak at 86 Hz: a hum

Several of the louder tracks (2, 22, 41) show stable harmonic lines that
change pitch: tonal, pad- or drone-like. Whether any of it is music, rain or
room tone is a LISTENING question and has not been asked. Shot 39's hum is not
in its motion prompt, so nothing here says the words made it. The ~16-17 kHz
ceiling is the AAC encoder's, and the spectrograms are drawn in ABSOLUTE dBFS:
the first ones were normalised to their own loudest moment and made a -53 dBFS
hiss look as loud as the song.

**The null took four versions, and the one first planned was wrong.** A
needle is the largest Pearson r between the picture's motion (motion_rate's
median-of-movers, frame by frame) and an onset envelope within +/-2 frames,
placed as a percentile. Measured on the self-test's arc fixture (a rising
motion against a sound that grows denser; 200 seeds) and on this film's own
352 control pairs (a shot's motion against a sound it was never made with, so
every "beyond chance" is false):

    null                                   arc fixture   real controls
    other sounds only (as planned)           21.5 %        4.5-8.2 %
    + circular shifts of its own sound       21.5 %          --
    + its own sound shifted 0.5-1.5 s         5.0 %         3.4 %
    + each second rolled in place             3.0 %         6.0 %
    + its own sound shifted 0.25-0.75 s       1.0 %         3.4 %   <- shipped
    wrong: other shots' motion, this sound   97.0 %          --

A needle must clear both its "other sounds" null and its "near" null (its own
sound moved a quarter to three quarters of a second). The near null alone is
anti-conservative on real ambience (a control clears it 15-20% of the time
under every variant); only the pair holds.

**The film.** Motion beyond chance: **2 of 44 against the song** (shots 1 and
3, both bridges at the film's start), **0 of 44 against its own sound**; the
control landed there 3 of 44 times, and chance alone puts about 2.2 there.
Nothing here is distinguishable from chance. The own-track correlations are
often high (r 0.58-0.82 on shots 6, 15, 17, 25, 31 and 32), and on four of
them (6, 17, 31, 32) the shot's own sound clears the 95th percentile of the
OTHER shots' sounds, but none clears its own sound moved a quarter to three
quarters of a second (38th to 73rd percentile there). Its sound fits its
motion better than another shot's does, and no better than itself shifted:
that is co-variation over seconds (the sound swells as the motion does), not
events landing together. A hypothesis about the joint model, on one film and
one seed per shot, and exactly the pattern the near null exists to separate.

**The cut, measured rather than assumed.** 31 of 43 cuts sit within one
frame (41.7 ms) of a measured beat; median 24 ms, worst 93 ms (shots 11 and
35, 2.2 frames). "On the beat by construction" was the plan's wording; the
verdict line now says what the numbers say. Nine bridges rendered fewer frames
than their slots (217 for 225 on shot 6) and the export retimes each picture
to fit (×1.037 there, `stitchProject`'s 0.15 s rule); their sound, played at
its own speed, ends that much before the cut.

**The known answer (§8br).** §8br's own cells are gone from the Spark (no clip
from 2026-09-22 remains; only their staged song slices in `input/`), so the
check ran on the a2v film "Alive in the Code" (aecf7737): 17 of its 18 clips'
tracks match their song slice (audio_match 0.984-0.998), 15 at the cut's
running position and 2 found by a search a little off it (10.04 s against
10.00, 96.44 against 96.00); the 18th, 19-beams take 2, matched nowhere above
0.49 and was left out. Where the track IS the song, (a) and (b) must agree: **17 of 17 agree on
the verdict, median |r_a - r_b| 0.028, worst 0.057**. And none of the 17 is
beyond chance (0 of 17; chance 0.85), §8br's "the picture does not follow the
music" on a second film, by a different instrument.

Limits, stated plainly: one film per question, one seed per shot, sandbox
receipts, no human listening, no human verdict; motion is the median of the
moving pixels (a single drip barely moves it); onsets were validated on click
tracks, not ambience; a steady beat cannot be told from this slice's own
events by construction (the self-test pins it).

## 8bz. "ON TONED PAPER" DRAWS THE PAPER, AND "A FIGURE" IS DRAWN AS A CUT-OUT (2026-09-27)

**Where.** The Director set-piece test (project 5e658fe5, pitch B "Stained Glass
Tides"), 35 opening stills on `flux2-klein-base-4b-card-edit` (50 steps, cfg 4,
1920x1088, Image 1 = the panel's sketch). Each defect was then reproduced in the
R&D Lab: same package revision, the sketch's own bytes (SHA checked against the
still direction), the bound instruction byte for byte, the receipt's seed. Both
reproductions were **pixel-identical** to the project stills (max channel
difference 0) before anything was varied. One change per arm, two seeds each.

**The sheet.** 4 of 35 stills (00, 12, 19, 24) came back as a painting ON a sheet
of paper: a cream border, a paper edge, a signature scrawl in the corner. The
medium line read "gouache on toned paper, flat opaque colour, visible brush edges,
chalky matte surface", copied whole from the Director's own exemplar
(`prompts/exemplar.ts`).

| arm (1920x1088) | seed 1375588604 | seed 77 |
|---|---|---|
| A "gouache on toned paper, ..." | sheet (= still 00) | no sheet |
| B "gouache, ..." (only "on toned paper" removed) | **no sheet** | no sheet |

At 1344x768 (the Lab's default size) neither arm drew a sheet at either seed, and
all four were near-identical: at about 1 MP the edit hugs its sketch and neither
the words nor the seed move much. **Measure at the size that rendered.**
Removing the substrate also made cell B read more like a clean render than
gouache: the noun was carrying some of the medium. Holding a painted medium
without naming a substrate is unmeasured.

**The cut-out.** Still 36's shot had `presence: {kind: "anonymous", what: "a
figure"}`, words "The figure is in three-quarter view ... paper white light burning
across the glass pool". The sketch drew a flat white figure-shaped hole, and the
still kept it.

| arm | 1344 s57858302 | 1344 s77 | 1920 s57858302 | 1920 s77 |
|---|---|---|---|---|
| C control | cut-out | cut-out | cut-out (= still 36) | cut-out |
| D "paper white" -> "bright white" | cut-out | cut-out | cut-out | cut-out |
| E "The figure" -> "The man" | a man, in white | a man | **cut-out** | a man |

"Paper white" is irrelevant (8 of 8 cut-outs with or without it). "The man" in the
STILL's words fixed 3 of 4, and never reliably: the hole is already in Image 1, and
an edit keeps what its image shows. So the lever is before the sketch, where the
writer chose the word. The shots prompt had described an anonymous presence as
"one unnamed figure"; it now asks for a kind of person.

**What changed.** The exemplar's medium is "gouache"; a Director-written medium or
surface line naming what it is made on ("on toned paper", "oil on canvas") is
refused and repaired (`MEDIUM_SUBSTRATE`, `applyPitchStyles`), while an artist's
library style keeps its own words byte for byte. The Director's shots reader
refuses "figure" in an anonymous presence. Neither rewrites an accepted look or
shot: 5e658fe5's accepted pitch still says "on toned paper", and its panel 36
needs its shot re-written and its sketch redrawn.

## 8by. THE EVENT RECIPE HOLDS AT 8 AND 16 SECONDS, AND THE CLIP COLOUR GATE WOULD CALL IT A DEFECT (2026-09-26)

Numbered past §8bx, which the main line recorded the same day; §8bx holds the
E3 frame steps and the committed-look finding this section builds on.

**The Worlds Lab night.** Twenty-four designed worlds on the Spark, each: an
opening still (klein-base, words, four seeds, picked by eye), ONE klein plate
edit of the pick ("<thing> is now <state> ... <the opening's other nouns> stay
exactly as they are."), and an `ltx25-i2v-bridge` clip from the opening to the
edit whose motion words describe the event and name no camera. **24 of 24
bridges at 8 s transformed continuously with no hard cut, and 6 of 6 at 16 s**
(the set-piece design review of the night's `night.py` / `worlds.json`, 2026-09-26).
The edit held the opening's composition in 24 of 24. In the clip sheets, every
row that shows a small figure keeps it through the bridge (5 rows); the
crystal-surge row has small blue shapes beside the figure at about 1 s that are
not resolved at sheet size, so a full-size look is still owed (J5).

**E3, the same recipe in a project's own room.** Love Has a Shape shot 3: one
klein plate edit adding a column of white-hot light out of the wheel head, and
an 8 s bridge from the shipped still to that edit, on seeds 1728835301 and 11
(read back from the receipts; the seeds held, so E3 never went through a batch
gate). Both continuous; the frame steps are in §8bx.

**The batch's clip colour gate would have retaken both.** `lib/qa/inspect_clip.py`
over the local copies of the two E3 bridges:

| Clip | colorSpread | colorJumpMax |
|---|---|---|
| seed 1728835301 | 6.58 | 2.94 |
| seed 11 | 4.04 | 7.03 |
| the gate's limits (`render-batch-server.ts`) | 4 | 5 |

Both are over a limit, so in a batch `gateClipColorWithRetake` would have re-rolled
each with a random seed and kept whichever take is "lower = better" -- the take
with LESS event. A light that bursts out of the wheel is a colour spread and a
colour jump by construction. The build (`clipQaVerdict`, `batchClipIsEventBridge`)
skips the colour criteria for a clip that renders the bridge onto a derived
landing and keeps the identity-morph criterion. The local copy of the shipped
Love #3 push-in reads spread 14.54; whether that file is the batch's own take
was not checked, so grep the batch's activity log for "Clip color gate" before
trusting this gate on any take (J0).

**The recipe's own words pass the Director's word rules, and the rules still
catch each planted hazard.** Run over the 74 recipe texts (24 worlds x opening,
edit and motion, plus E3's edit and motion; `scratchpad/setpiece-design/lint-recipe.mjs`),
the stopped spectacle track's rules raised 5 RING-AIR false positives (a
sentence with "rings ... across the floor" and "shards ... in the air"), 5 COLON,
1 MUSICWORD ("drop" of water), 1 HANDS ("touches", said of a funnel), 1 PHONE
("from beneath" in an open frame) and 1 W2. As built, RING-AIR binds only a ring
noun and an air phrase in one clause, within six words, with no floor or water
phrase after the ring; COLON counts a label of at most four words at a clause's
head; and the exceptions cover rain and water drops, a non-person that touches
the ground, and light from beneath in a figureless or open frame. The fixture
(`tests/fixtures/recipe-event-texts.json`) passes clean, and one planted clause per
rule fails. One recipe text is a MEASURED DEFECT, not a clean case: the
city-vortex edit asked for a removal ("... is now dark"), and the removal was
ignored (EVENT-REMOVAL). The Worlds' figures wear coats, which Director mode may
not write (WARDROBE, D5), so that rule is excluded from the fixture check.

All of it is one night, one project room and two seeds: every count threshold the
Director now holds (SETPIECE-KIND, PLACE-SHARE at 40%, EVENT-LENGTH 30-110 words,
the surface line's three to five properties) is unmeasured.

**What the night does NOT cover (review, 2026-09-26).** Its 24 photographic
stills were klein TEXT-TO-IMAGE with no input image and no finish words; a
Director still is a klein EDIT whose Image 1 is the board's drawing. So "a
photograph's finish is empty" was never measured on that lane, and it is not what
the Director binds: a photograph's finish is its medium phrase and its group's
colours with no surface line (`pitchFinishSentence`), the look lab's E2
no-grain arm, and a pitch committed to the artist's own style entry carries that
entry's tags and style tags whatever its family. Owed on the Spark: one
photographic Director panel bound with "" against the medium phrase, two seeds,
opened. SETPIECE-SHOWN (an opening whose composed words already show the change)
and the landing take's always-said aftermath line are unmeasured too.

## 8bx. INT8 LTX IS BIT-EXACT ACROSS COMFYUI RESTARTS; THE LOOK IS DECIDED BEFORE SAMPLING (2026-09-26)

**Reproduction.** First R&D Lab runs on the Spark (build f6a8f67a), one input
(the monolith keyframe, sha 56e904b4), one prompt, seed 424242, package
`ltx25-i2v-two-stage` (receipts read back: seeds 424242 and stage-2 42): Lab Run
`7de6ba7b` in one ComfyUI process, then the ComfyUI memory-mode switch restarted
ComfyUI twice (studio to d0 for a BF16 Run in 9.2 s, d0 to studio as an idle
return in 10.8 s, both verified from ComfyUI's own argv), then Lab Run
`ba313cc9` with identical bindings in a third process. The two clips are
**pixel-identical** (ffmpeg PSNR `inf` over every frame; the files differ only in
container metadata). So the Lab's Reproduce may say "identical" for an INT8 LTX
clip on this machine, not merely "within noise". (Added 2026-09-27: that is
measured for the VIDEO. The audio stream was not compared here, and §8ce found the
Lab fork's generated audio NOT reproducible run to run at one recipe and seed, so
"differ only in container metadata" is unverified for the audio of these two clips.) The BF16 twin through the switch
(`02e10563`, d0) measured 38.3 dB against INT8, as in §8c: the same shot with
different grain. BF16 under d0 through the switch bottomed at 40.1 GiB
MemAvailable (19.4 GiB earlier the same day with the helper brains untrimmed).

**Where the look comes from, the same day (Look test and Style Playground, receipts
read back, frames opened).** The engine, steps and graph are identical across the
good Worlds and the meh project stills (klein-base 20/5), so they are not the gap.
On Love Has a Shape shot 3: with or without the storyboard drawing as Image 1, and
with or without the grain words, 8 of 8 stills read as an ordinary empty neon
room (words-only is cleaner but misreads "chrome potter's wheel" as a giant disc);
ONE klein plate edit adding an event (a white-hot column out of the wheel head,
shards, floor rings; "... stay exactly as they are") plus an 8 s bridge from the
shipped still to that edit transformed the same room continuously on two seeds
(max frame step 3.5 and 7.3 against medians 1.7 and 1.0: no cut). On the Style
Playground lane (z-image-turbo, seeds 77001 and 1728835301), the same scenes
under Love's "cinematic photograph, fine film grain" look read as a generic room
and a murky harbour, and under a committed ink/vector look as bold designed
frames; the event lifts both. So the two levers are **an event happening to the
world** and **a committed look**; the drawing, the grain words, precision (§8c)
and the first-generation encode are secondary. The concrete streaks on the
monolith clip are already in its keyframe: the clip copies its still faithfully.

**The Lab x2 upscaler, one watched 4K window (same day, same build).** Lab chain
`c9fa44bd` (engine `ltx-pixel-x2`, package `ltx25-lab-pixel-upscaler-x2`, target
4k, first window only) on Lab Run `7de6ba7b` (the INT8 monolith clip above,
1920x1088, 121 frames): window Run `168425e3`, 49 frames at 3840x2176 = 57,120
latent positions (7 x 68 x 120), ComfyUI "Prompt executed in 00:15:29" under the
studio policy (`--gpu-only`). Host MemAvailable, sampled every 2 s, bottomed at
22.0 GiB while the 30 GB LTX dev weight download was filling the page cache; no
OOM, and a watchdog set to SIGKILL ComfyUI below 8 GiB never tripped. The save
was H.264 High 10, yuv420p10le, 3840x2176, 49 frames, plus the 8-bit proxy: the
first 10-bit save on this ComfyUI v0.34.0 worked. Opened at 100% against the
source upscaled x2 with lanczos, it adds real detail (concrete pits, scratches,
stains; a sharper figure; defined wet-floor highlights), and the added texture
does not boil: on a static wall patch the frame-to-frame mean abs diff had
median 0.71 against 0.59 for lanczos (max 3.43 against 7.11) while spatial
detail doubled (mean |dx| 1.27 against 0.60). So the Lab's x2 ceiling is now
`measured` at exactly that one window, on both of its bounds: 57,120 latent
positions (`LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS`) and 49 frames
(`LAB_PIXEL_UPSCALE_MAX_WINDOW_FRAMES`, lib/lab/lab-windows.ts). The count alone
is not that window: under it a 1280x720 121-frame clip at 2x fits whole
(2496x1408, 54,912 positions, 16 latent frames, 425,238,528 decoded pixels
against the watched 409,436,160), so a window is held to the watched length
too, and then no window decodes more pixels than the watched one. Only the
16:9 shape was watched. A longer or larger window is unmeasured, and one window
is not a chain: production dipped to 6 GB loading its THIRD window at its
measured size.

## 8bw. A BRIDGE TRANSFORMS ONLY WHEN ITS LANDING IS AN EDIT OF ITS OPENING (2026-09-25)

The owner called the 43-shot Love Has a Shape cut "lack luster": nothing went WOW.
The bridge lane (`ltx25-i2v-bridge`, §8bq) is the one control that sets how far a
take travels, so four pairs were rendered through the product on the Spark to see
what it does between pictures that are NOT one view at two framings. Scratch
project `2a2a0755` ("Bridge transformations"), 4.14 s takes, one seed each,
stills uploaded from the cut, every clip frame-differenced (mean absolute change,
240x136 grey) and opened.

| Pair | Opening -> landing | Result |
|---|---|---|
| camera | the woman seated at the wheel -> the same woman standing, another angle, same room | holds the opening, **hard cut** at frame 69 of 89 (diff 31 against ~4) |
| journey | an empty teal corridor -> another place, the woman between shelves | **hard cut** at frame 36 of 89 (diff 36 against a median of 1) |
| transform, drawn landing | lump on the wheel -> a vase on the wheel, the landing drawn from its own sketch | the lump starts to swell into a pot, then a **dissolve** (one frame is a double exposure of both rooms) at ~2.2 s: the two stills disagree about the shelves and the wheel stand |
| transform, **edited landing** | lump on the wheel -> the SAME still edited on the klein lane ("The lump of terracotta clay on the potter's wheel is now a finished tall terracotta vase ... The room, its light, the shelves, the window and the view stay exactly as they are", composition source `plate`) | **a continuous transformation in place**: lump, smoother lump, round pot, taller vase, flared neck, across the whole take; largest frame change 1.1; no ghosting in full-size frames 44 and 58 |

So the bridge interpolates only what differs between its two pictures, and
anything that differs besides the intended change arrives as a cut or a
dissolve. A transformation set piece needs its landing still DERIVED from its
opening still (an edit with one change), never drawn separately. The product has
no such source for a landing yet: a plate must be the shot's own keyframe, so
this pair used an uploaded copy of the opening still.

The same session found that no bridge Run had been adoptable since e77acd7a
(2026-09-23): the end-frame resize slot had no source literal, the receipt write
threw after the POST, and a successor re-claimed the Run every 30 s (attempts=57)
while the rendered clip sat in ComfyUI's history. Fixed in 735c08da with a
regression that runs every lane package's own template through its own parity
check.

One seed per pair, one location, one object. Not yet measured: a person as the
thing that changes.

> **CORRECTED 2026-09-26 (§8by).** "A longer take, a second seed" is no longer
> unmeasured. The Worlds Lab night ran the same recipe (an opening, a klein plate
> edit of it, a bridge) at 8 s on 24 worlds, 24 of 24 continuous, and 6 of 6 at
> 16 s; E3 ran it at 8 s on Love Has a Shape's own room on two seeds (1728835301
> and 11), both continuous. A person as the thing that changes is still
> unmeasured, and the Director refuses it (SETPIECE-PERSON).

## 8bv. THE STILL PICKER PROMISED klein ON 37 SHOTS AND DREW NONE OF THEM (2026-09-23)

The shot panel offers "Model that draws the still". Every one of the 37 Shots of
"Reality Bends — the film" stored `stillEngine: "flux2-klein-base"` and the panel
displayed **FLUX.2 klein base 4B** for each. The owner asked whether the UI was
telling the truth. It was not.

### The receipts

Read out of `GET /api/receipts/<keyframeRunId>` —
`.links["workflow-package"].latestEvent.payload.packageId` — for all nineteen
rendered keyframes, never from intent:

    UI said                         actually ran                            count
    FLUX.2 klein base 4B            z-image-turbo                              14
    FLUX.2 klein base 4B            qwen-image-edit-2511-project-keyframe       5
    FLUX.2 klein base 4B            any klein package                           0

Five of those ran **Qwen on the Spark**, four hours after a commit whose message
said the Spark "refuses every one of them by name".

### Four holes, none of which any gate could see

1. **The batch never read the field.** `admitBatchKeyframe`
   (`render-batch-server.ts:254`) chose between the artist, conditioned and plain
   lanes and consulted `stillEngine` on NO branch. Only the artist lane can carry
   it: `engine` is written into the version-2 artist source snapshot, and the
   conditioned and plain snapshots have no such key. `KLEIN_STILL_PACKAGES` is
   keyed by `direction.inputs.length`, so with no accepted direction there is no
   image count and therefore no package — the engine is not merely unread there,
   it is **unrepresentable**. The batch now refuses by name, matching the panel,
   which already answered 409.

2. **Host scoping reached only the lanes that asked.** `workflow-hosts.json` is
   the one declaration, but it was enforced through `workflowPackagesHostRefusal`,
   whose callers all name an engine — the still picker, the sketch picker, LTX
   selection, clip effects, character looks. The conditioned keyframe admission
   names no engine, so it never asked, and `compileWorkflowPackage` deliberately
   does not check hosts (`trace:slots` must compile every package on whatever
   machine it runs on). The gate now sits at the single door every package passes,
   `workflow-package-job-server.ts` before `enginePreparation`, reading
   `payload.package.artifactId`.

3. **An ABSENT engine is a model choice, and the guard could not see it.**
   `stillEngineHardwareRefusal` does `STILL_ENGINES.find(c => c.id === engine)`
   and returns null when it finds nothing — so `undefined` is not an unknown
   engine, it is **no question asked**, and the function can only ever refuse
   klein. The picker's empty option was the frozen string "Qwen Image Edit
   (Z-Image for words only)", printed unconditionally, offering Qwen by name as
   the default on the one machine forbidden to run it. The label is computed per
   host now, and admission asks about the RESOLVED package rather than the engine
   name.

4. **The default resolver clamped where klein refuses.** Three images selected
   the TWO-image Qwen package by ternary while the payload still emitted
   `thirdReferenceImage`, surfacing as "the pinned still package is unavailable" —
   a broken-package message for a combination that has no graph. It is a table
   read by image count now, like klein's since 2026-09-19.

This is the third instance of one shape: **a guard that is CORRECT BUT
INCOMPLETE is more dangerous than no guard, because a negative reads as
permission** (§8az's yaw flag, §8bm's pitch, and now an absent engine). When a
guard answers a CONDITION rather than a value, enumerate what that condition can
be silent about.

### And the fix was not live where it mattered

`http://127.0.0.1:3001` is the **DGX Spark studio tunnel**, a non-git tree built
by `scripts/studio-dgx.sh --sync`. All four fixes were committed here and none of
them existed on the machine about to render. The tell was a newly added
projection field coming back `null`; 37 keyframes were minutes from being drawn
against the unfixed build. **Before trusting a fix against :3001, request a value
only the new code can emit and confirm it is there.**

After the sync the picker reads "Z-Image (words only on this machine)", and the
first three renders record `flux2-klein-base-4b`,
`flux2-klein-base-4b-edit-two-reference` and
`flux2-klein-base-4b-edit-three-reference` — the package chosen by image count,
by name, in the receipt.

## 8bu. AN EDITORIAL CONTROL WITH NO HANDLE COSTS SPEED, SILENTLY (2026-09-23)

The slip (`Shot.clipStartSeconds`) shipped 2026-09-22 asserted only against a
fake ffmpeg shim. Run against a real rendered film for the first time, it works
— and it has a cost nothing had measured.

### The run

The six-shot Reality Bends beat-cut film, every clip rendered EXACTLY to its
slot (5.375 s of media for a 5.375 s slot). `02-lamps` slipped 2.0 s, re-exported
through the product's own route, nothing else changed.

**The cut did not move.** Both exports run 26.25 s / 630 frames and cut at
5.375 / 10.750 / 14.125 / 18.500 / 21.875 — **0.0 ms from plan on every cut,
before and after.** That is the guarantee the slip was built for and it holds.

**The content did move**, confirmed by frame comparison rather than by trusting
the field:

| first frame of shot 02's slot | vs source at 0.0 s | vs source at 2.0 s |
|---|---|---|
| before the slip | **0.0060** | 0.1486 |
| after the slip | 0.1464 | **0.0243** |

### And the shot went into slow motion

Slipping 2 s off a 5.375 s clip leaves 3.375 s to fill a 5.375 s slot, so the
export stretched it:

| | mean frame-to-frame motion |
|---|---|
| before | 0.00887 |
| after | **0.00522** |

Predicted factor 5.375 / 3.375 = **1.593x**, and the end of the slot matches the
source at 5.3 s (difference 0.0070) — the whole remaining clip was spread across
the slot. **Nothing failed and nothing warned.** The cut stayed exact, the film
stayed the right length, and the shot simply played slowly.

### The general rule

**Both editorial controls need the take rendered longer than its slot, for the
same reason: each consumes media the slot does not pay for.** A dissolve of `d`
overlaps the previous clip by `d`; a slip of `s` throws away the first `s`
seconds. `remapShotsToSlots` now renders `slot + dissolve + slip`, and the two
panels say what happens if the take already exists without the room.

A slip on an already-rendered take is still useful — the cut holds and the
content moves — but it is a slow-motion effect, not a free edit, and it should
be chosen rather than discovered.

## 8bt. MOST OF THESE SONGS DO NOT HAVE A TEMPO (2026-09-22)

8bs fixed the cut's arithmetic and the owner was still right that the cuts were
off, because there is a second cause underneath it and it is not arithmetic.
`Project.song.beatGrid` is one BPM and one offset, typed by the artist. That
shape assumes a song HAS a tempo. Measured across all twenty-four tracks on the
radio shelf, eleven of them do not.

### THE MEASUREMENT

`lib/qa/beat_track.py` fits the best possible CONSTANT grid to the beats it
tracks — the least-squares line through (beat index, beat time), not a typed
guess — and reports the worst residual. That number is what a typed tempo would
cost, in seconds, against a 0.042 s frame at 24 fps.

| track | tempo | best constant grid is out by |
|---|---|---|
| Love Has a Shape | 116.01 held | **0.013 s** |
| Alive in the Code | 120.00 held | **0.034 s** |
| Held in the Light | 117.44 held | **0.072 s** |
| Not Done Yet | 111.8 → 114.4 | 0.611 s |
| **Reality Bends** | **124.5 → 129.0, a monotone ramp** | **1.067 s** |
| Before the Name | 144.9 → 116.0 | 2.575 s |
| **Wild Free** | **120 → 150, a step at 0:30** | **4.507 s** |

> **Flagged 2026-09-24, not yet confirmed by ear.** Two rows above may be `beat_track` artifacts rather than tempo
> changes. The new Song Reader (`lib/qa/song_reader.py`, #176) and an independent tempogram in its review read
> *Wild Free* at 120.002 BPM and *Before the Name* at 116.001 BPM, both steady across the whole file. The
> recorded 150 and 144.9 are 5:4 of those values, the signature of a tracker locking a wrong ratio, not a
> tempo step. Until someone listens for a step at 0:30 on *Wild Free*, treat both rows as unconfirmed; the
> rest of the table stands.

Thirteen of twenty-four are steady enough to type. The other eleven are not, and
no increase in the PRECISION of a typed number helps a song that has more than
one tempo.

### REALITY BENDS ACCELERATES, CONFIRMED THREE WAYS

Because this is the claim everything else rests on, it was not taken from one
instrument:

1. **Windowed sweep.** Successive 30 s windows read 124.60, 125.20, 126.06,
   127.05, 127.80, 128.60, 128.70 — a monotone ramp, each window scoring comb
   contrast 2.6–3.6 where 1.0 is chance. Holding 125.20 fixed across the same
   windows, it scores 3.03 at 0:60 and collapses to 1.02–1.33 after 2:20.
2. **Fit one end, extrapolate to the other.** A grid fitted on the first 30 s
   scores 1.45 there and **0.85 — below chance — at the end**. A grid fitted on
   the last 30 s scores 3.09 there and 0.89 at the start. Each works only where
   it was fitted.
3. **A different signal.** Demucs' isolated drums stem reproduces the same curve
   to within **0.1 BPM per window** (124.58 → 128.64), with comb contrast 15–35%
   higher in every window. So it is the song, not the detector.

   Run end to end through the tracker, the stem and the mix agree on more than
   the tempo: same 126.05 BPM, same `steady: false`, curve 123.9 → 128.8 against
   124.5 → 129.0, and **the two BEAT LISTS agree to a median of 5.8 ms** — a
   seventh of a frame. The worst disagreement is 255 ms and falls in the intro
   and the breakdown, which is where the arrangement says there is no kick to
   agree about. That is the beat list itself confirmed by a second signal, not
   just the tempo.

A grid pinned at the early tempo is 14.8 beats — **6.9 seconds** — out by the end
of a 283 s track.

### AND THE TEMPO IN THE SONG'S SPEC IS NOT THE TEMPO IN THE FILE

The owner's written arrangement for Reality Bends specifies **119 BPM**. On its
main groove (0:60–0:90) the comb scores **1.104 at 119 — chance — and 3.025 at
125.20**. The generator did not honour the requested tempo. **Measure the render,
never the intent**, and do not type a number from a spec sheet into the grid.

The same arrangement explains an artefact that looked like a detector fault:
the first two 30 s windows read 162.95 and 165.55 BPM, and Phase 1 of that
arrangement is an extended intro "before the kick is clear". There was no beat
there to find. Windows now have to earn their vote (`BEAT_FLOOR`/`BEAT_SHARE`),
measured because beatless windows score 1.6–2.3 while real groove scores
2.6–4.4 — an ABSOLUTE floor could not separate them, so the floor is relative
to each track's own best windows.

### WHAT SHIPPED

Not a better tempo detector. `song.measuredBeats` stores the beat TIMES and
`projectBeatTimes` prefers them; every planner already consumed an array of
seconds, so that one preference is the whole wiring. The typed grid is never
overwritten and clearing the measurement restores it as the thing the cut
follows.

### THE DIVISOR IS AN ACCURACY CHOICE, NOT ONLY A MUSICAL ONE

Measured on the six-shot test film against Reality Bends' 596 measured beats.
A clip can only be `8k+1` frames, so every achievable cut point sits on a
**1/3-second lattice**, and a beat at 126 BPM (0.476 s apart) rarely coincides
with one. Restricting the planner to bar lines leaves it too few targets:

| cut every | worst cut-to-beat | median | over a frame |
|---|---|---|---|
| **1 beat** | **50.6 ms** | **6.1 ms** | 2 of 6 |
| 2 beats | 144.3 ms | 50.6 ms | 4 of 6 |
| 4 beats (a bar) | 144.3 ms | 75.4 ms | 4 of 6 |
| 8 beats | 105.1 ms | 93.1 ms | 5 of 6 |

So cutting on EVERY beat is the accurate setting; a coarser divisor is a
musical choice that costs accuracy, because the planner keeps the shot near the
artist's requested length either way and only varies which beat it aims at.

### RENDERED, EXPORTED AND OPENED (2026-09-23)

Six shots in one underpass, cut on every beat of Reality Bends, generated and
exported through the product path with no script touching `data/`.

| | |
|---|---|
| render | 6 of 6, 0 failed, 03:28 → 04:45 on the Spark |
| clips fill their slots | frame for frame: 129/129/81/105/81/105, all `8k+1` |
| export | 630 frames = **26.2500 s** against a plan of 26.2500 s |
| cuts detected | 5 of 5, at 5.3750 / 10.7500 / 14.1250 / 18.5000 / 21.8750 |
| **cut vs PLAN** | **0.0 ms on every one** |
| cut vs BEAT | 54.2 / 14.0 / 5.9 / 2.0 / 6.1 ms — worst 54.2, median 6.1 |
| over a frame from its beat | **1 of 5** (41.7 ms at 24 fps) |
| export audio | the song at **0.999836**, lag 0.0000 s |
| negative control | a different track scores **0.037** |

The film was opened, not just measured: six coherent shots of one concrete
underpass, and frame 128 → 129 is a hard cut from the wide tunnel to the wall
lamps, exactly at the planned 5.375 s.

The one cut over a frame out is the first, at 54.2 ms — 1.3 frames — and it is
the lattice limit below, not a planner error.

Cut detection is `lib/qa/cut_times.py`, which validates itself against films
whose cuts it already knows before it will report on a real one.

### WHAT IT ACTUALLY BOUGHT, ON ONE REAL FILM

The six-shot test film, cut every beat. Each row asks the same question of the
same six moments: how far is that cut from a beat that is ACTUALLY IN THE SONG?

| grid the cut was planned on | worst | median | cuts over a frame out |
|---|---|---|---|
| **measured beats (what shipped)** | **54.2 ms** | **14.0 ms** | **1 of 6** |
| typed 124.5 — the opening tempo, the best a typed number can do | 111.7 ms | 105.2 ms | 6 of 6 |
| typed 125 | 215.9 ms | 185.0 ms | 6 of 6 |
| typed 126.05 — the measured median | 226.1 ms | 139.1 ms | 6 of 6 |
| typed 120 | 208.1 ms | 147.8 ms | 6 of 6 |
| typed 119 — the song's own written spec | 230.5 ms | 111.2 ms | 6 of 6 |

**With any typed tempo, every cut in this film is more than a frame off the
beat.** With the measured beats, one of six is. The median improves 105 ms to
14 ms.

And the same comparison across the whole track rather than six moments: of the
595 grid lines a typed 126.05 produces, **506 sit more than a frame from a real
beat**, worst 570 ms. At the spec's 119, 464 of 562, worst 682 ms.

That is the owner's "the cuts are way … off", measured. It was never a
planner defect.

### THE ±167 ms FLOOR IS STRUCTURAL, AND REMOVING IT IS THE ARTIST'S CALL

It is exactly half the lattice spacing, and it follows from two facts that are
both load-bearing: a clip is `8k+1` frames, and the export plays each clip at
its native speed when it is within 0.15 s of its slot. Given those, the cut
lands where the lattice allows.

There are two ways out and **they trade different things, so this is not a
technical decision**:

| | cuts land | clip plays at | costs |
|---|---|---|---|
| **today** (§8bs) | up to 167 ms off the beat | native speed, frame-exact | the cut is up to 4 frames out |
| **resample to fit** | exactly on the beat | up to 4% off native speed | every clip is resampled |
| **render long, trim** | exactly on the beat | native speed, frame-exact | ~0.33 s of each take is discarded, and every clip must render one size up |

Today's behaviour was chosen deliberately in §8bs and is not an oversight: it
was the fix for a worse bug, where beat-exact slots met `8k+1` clips, the export
passed the mismatch through under its own tolerance, and the shortfall
ACCUMULATED down the film. Making the slot beat-exact again without also making
the export fit exactly would reintroduce that.

A 4% speed change is invisible in isolation and changes the motion; 0.33 s of
discarded take costs GPU time and nothing else. Which is worse is a question
about the film, not about the code, so it is recorded here rather than decided.

## 8bs. THE CUT FOLLOWS THE BEAT — AND THE FIRST VERSION OF IT DID NOT (2026-09-22)

8br measured that the model will not do this: handed the song as a real
conditioning input it reproduces the audio exactly and ignores its timing. So
the synchronisation was built on the EDIT side. The first attempt was wrong in
a way worth recording, because the arithmetic that makes it wrong is not
obvious and the owner caught it by eye before any instrument did.

### THE FIRST VERSION PUT THE SLOT ON THE BEAT, WHICH IS NOT THE FILM

It chose the beat nearest the artist's take length and wrote that span. The slot
was then exactly on the beat and the film was not, because **a slot is not what
gets concatenated — a rendered clip is, and the graph only renders `8k+1`
frames.** A 3.958 s slot rendered 89 frames (3.708 s); `stitchProject` passed it
through under its own 0.15 s tolerance rather than stretching; and the shortfall
ACCUMULATED down the cut.

    design                              cut error, six 4 s shots at 125.39 BPM
    slot on the beat                    36 - 229 ms      worst 229 ms
    renderable length nearest a beat    10 - 41 ms       worst 40.6 ms

229 ms at 125 BPM is half a beat. The owner's verdict on the first attempt was
"the cuts are way … off", which is exactly what 229 ms looks like.

### THE FIX IS TO PLAN IN LENGTHS THE GRAPH CAN RENDER

For each shot the planner walks every `8k+1` frame count within **±25%** of what
the artist asked for and takes the one whose CUMULATIVE END lands nearest a
beat. The slot is then exactly what the graph produces, so `target === native`
at the export: nothing is stretched and nothing drifts.

±25% is measured. ±15% leaves 92.5 ms worst, over two frames; ±35% reaches
44.4 ms while dragging takes further from the asked pacing. ±25% reaches the
one-frame floor, so more latitude buys nothing.

`remapShotsToSlots` stores six decimals rather than two for the same reason:
`(1 + 8k)/24` is 3.041666… and at two decimals becomes 3.04, no longer a whole
number of frames, which reintroduces the shortfall.

### MEASURED END TO END, ON A RENDERED AND EXPORTED FILM

`ZZ beat cut end to end`, *Reality Bends*, tempo measured rather than guessed
(125.39 BPM / 0.13 s offset chosen over 125.00, 126.00, 123.05 and 120.00 by
onsets-on-grid). Six shots asked for 4 s each, all on `ltx25-a2v`.

    shot        slot                frames   clip frames   cut off the beat
    01-wide     0.000 ->  3.042      73          73          40.7 ms
    02-lamps    3.042 ->  7.750     113         113          36.1 ms
    03-puddle   7.750 -> 11.125      81          81          10.7 ms
    04-tunnel  11.125 -> 14.500      81          81          14.8 ms
    05-far     14.500 -> 17.875      81          81          40.2 ms
    06-close   17.875 -> 22.583     113         113          36.5 ms

**Every clip fills its slot frame for frame.** Then the export was cut-detected
by frame-difference peaks, with the detector validated against the known cut
list before its output was read:

    found 3.0417  7.7500  11.1250  14.5000  17.8750
    expected the same, delta 0.0 ms on all five

**Worst cut 40.7 ms from its beat, against a 41.7 ms frame.** A cut cannot land
between frames, so that is the floor and not a target anyone chose. The exported
audio is the song, continuous: correlation 0.999859 at lag 0.000.

### THE FLOOR IS TEMPO-DEPENDENT, AND A THRESHOLD TEST WOULD MEASURE THE TEMPO

Reachable cut positions are sums of `8k+1` frames; beats are a different
lattice. At 120 BPM and 24 fps a beat is 12 frames and the reachable set is
`8K + n`, and `8K+2 mod 12` is always one of {2, 10, 6} — so the SECOND cut can
be no better than two frames out and no planner does better. The regression
therefore asserts OPTIMALITY: it re-derives every candidate the planner could
have taken and requires it took the closest. That holds at every tempo.

### What this still does not claim

The PICTURE does not follow the music — 8br stands. What follows the music is
where one shot ends and the next begins. One project, one song, one tempo, six
shots, and no human verdict on whether the result feels musical.

## 8br. THE SONG REACHES THE GRAPH EXACTLY. IT DOES NOT REACH THE PICTURE. (2026-09-22)

`ltx25-a2v` is the first lane here in which the music is an INPUT. The vendor's
`LTX-2.5_A2V_Two_Stage_Distilled.json` encodes an audio slice through the audio
VAE, concatenates it to the video latent and noise-masks it to ZERO through both
stages, so the model samples picture against fixed sound. This is that topology
on our pinned two-stage bytes, built and measured in one session.

### What the graph does, and one deliberate divergence from the vendor

`LTXVEmptyLatentAudio` (1019) and `LTXVAudioVAEDecode` (1028) are gone, with
`LTXFloatToInt` (1021), which existed only to give 1019 an integer frame rate.
In their place: `LoadAudio` (1300) -> `TrimAudioDuration` (1301) ->
`LTXVAudioVAEEncode` (1303) -> `SetLatentNoiseMask` (1305) over a `SolidMask`
of zeros, concatenated into stage 1 at 1020, re-masked at 1307 and concatenated
into stage 2 at 1107. `CreateVideo` (1029) muxes the TRIMMED WAVEFORM.

**The divergence.** The vendor wires ONE duration primitive to both the
frame-count expression and `TrimAudioDuration`, so the audio is trimmed to the
REQUESTED seconds while the video renders `1 + floor(fps*seconds/8)*8` frames --
at their own 24 fps and 5 s, 5.000 s of audio against 5.042 s of video. Node
1302 derives the trim from the frame count instead. Measured: every one of the
five clips is **121 frames and exactly 5.041667 s**, audio matching at lag 0.000.

### Two facts read out of the installed node source, not inferred

`TrimAudioDuration.execute` CLAMPS -- `end_frame = min(start + duration*sr,
audio_length)` -- and never pads. `LTXVConcatAVLatent.fit_audio` then zero-pads
a short audio latent and, in its own docstring, leaves "the padded tail unmasked
so the model generates it". A slice overrunning its song would render a take
whose ending is INVENTED audio, with nothing thrown and nothing logged. Hence
`ltxAudioSliceRefusal` at enqueue, held by a regression that goes red when the
one arithmetic branch is deleted.

### The cells

One project, one location, ONE keyframe FILE shared by every shot (the same
file, not a copy), one motion prompt, 1920x1088, 5 s, 24 fps. Every seed read
out of its receipt's declared bindings, never from intent; every clip is output
counter `_00001_`/`_00002_`, and the seed-re-rolling QA gate lives only in
`render-batch-server`, which this path does not use.

| cell | package | seed | slice | onsets/s in that slice |
|---|---|---|---|---|
| A1 | `ltx25-a2v` | 424242 | [0, 5.04] | 0, 0, 6, 8, 6 -- silent 2.0 s, then 20 onsets |
| B1 | `ltx25-i2v-two-stage` | 424242 | none | control |
| C | `ltx25-a2v` | 424242 | [10, 15.04] | 0, 2, 1, 1, 1 -- 5 sparse onsets, regularity 0.376 |
| A2 | `ltx25-a2v` | 70707 | [0, 5.04] | as A1 |
| B2 | `ltx25-i2v-two-stage` | 70707 | none | control |

### The audio lands exactly

Correlation against the decoded song slice, sample for sample after alignment:
**A1 0.999708, C 0.995448, A2 0.999708, all at lag 0.000**, verdict `match`.
A1 and A2 agree to four decimals and to the sixth decimal on RMS, so the mux is
deterministic and untouched by sampling. The shortfall from 1.0 is the AAC
re-encode `SaveVideo` performs; a byte comparison would fail on a perfect
result, which is why the instrument compares samples.

### The timing does not

| cell | motion px/frame, per second | median |
|---|---|---|
| A1 a2v | 2.44 2.50 3.32 3.42 2.38 | 2.670 |
| B1 control | 2.36 2.59 2.79 2.75 2.24 | 2.588 |
| C a2v, other music | 2.35 2.47 3.23 3.16 2.58 | 2.677 |
| A2 a2v | 2.34 2.96 3.25 3.69 3.27 | 3.138 |
| B2 control | 2.29 2.70 3.09 3.19 3.77 | 2.985 |

**A1 ALONE LOOKS LIKE SYNCHRONISATION.** Against its control it moves +19.0%
and +24.6% in seconds 2 and 3 -- exactly the two seconds the music enters -- and
1.0003 across the two silent seconds before it. r(A1 motion, onsets) = 0.69.
That is a publishable-looking result, and three separate checks kill it.

**One: different music, same picture.** C hears five sparse irregular onsets
where A1 hears twenty dense ones, at the same seed and keyframe, and renders the
same profile. r(A1, C) = **0.96**; r(C motion, C onsets) = **0.10**;
mean |A1-C| = 0.134 against mean |A1-B1| = 0.304. A1 is more than twice as close
to a cell hearing different music as to one hearing none.

**Two: the pattern reverses on the second seed.** The silent-seconds and
onset-seconds ratios against the control:

    seed 424242   silent 1.0003   onsets 1.1661   looks synchronised
    seed 70707    silent 1.0591   onsets 1.0253   REVERSED

**Three: the audio-free control correlates nearly as well.** At seed 70707,
r(a2v motion, onsets) = 0.88 and r(CONTROL motion, onsets) = **0.78** -- and the
control has no audio at all. The correlation is the scene's own motion arc
meeting a rising onset profile, not the model hearing anything.

**What does replicate** is a small overall lift, same sign on both seeds: median
a2v/control **1.032** and **1.051**. Frozen audio tokens in the joint latent
behave slightly differently from generated ones. That is a lane effect, not a
music effect.

This is 8bi again -- the shot order is obeyed, the clock is not -- now measured
on audio rather than on prose. The model is handed the music and does not read
its timing.

### What it does not cost

The opening frame is unchanged: mean absolute difference between A1 and B1 at
t=0 is **1.25 of 255**, rising to 5.61 by t=5.0 as the takes diverge. Opened,
all three seed-424242 strips are the same clean take of the same underpass with
no artefact, no invented object and no figure. Nothing is paid for the audio.

### Limits, stated plainly

One location, one prompt, one keyframe, five one-second buckets per clip -- a
correlation over five points is weak whatever it says, which is why the argument
rests on the three checks above and not on any single r. No cast in any cell, so
nothing here bears on identity under this lane. `last_frame_uri` is not built.
Human Review: not run.

## 8bq. MAGNITUDE, THROUGH THE PRODUCT PATH (2026-09-22)

The longest-standing open problem on this rig is closed for one lane, end to end.

§8r: no wording holds a framing. §8v-ii: a named move is obeyed as a DIRECTION
and the amount is invented. §8af: three different numeric asks produced 1.78x,
1.74x and 1.84x, so notation is not parsed at all. §8an: the shipped camera
phrases put nine of eleven requests into one pull-back. §8at then measured the
cure with a hand-built spike and recorded what stopped it shipping: "the product
has nowhere to GET an end frame yet".

It has one now: the NEXT SHOT'S KEYFRAME, resolved by `journeySuccessor`.

### The run

Three shots in one scene, seed 70707, 1920x1088, 5s. Shot 1 opens on the
underpass waist-up and is pinned to `ltx25-i2v-bridge`; shot 2 holds a close-up
of the same man and IS shot 1's successor; shot 3 is the control, same start,
plain two-stage. The motion prompt carries NO CAMERA WORDS in any cell — that is
§8at's design, and asking for the move in words as well would confound it.

    cell        first    last    ratio    what it was told
    bridge      205px    629px   3.07x    land on shot 2's keyframe (623px)
    control     206px    209px   1.02x    nothing

**629 against a 623px target — inside 1%,** where §8at's spike managed 6% and
where §8v measured this same opening drifting to 0.43x unguided. The control,
given the identical start frame and the identical words, went nowhere: 1.02x.

Opened: the bridge's last frame is the target keyframe. Same framing, same face
size, same composition, arrived at smoothly across the take.

### What is established, and what is not

ESTABLISHED: the end-frame route works through shot selection, admission
freezing, the hashed snapshot, the compiler and the receipt — not just in a
spike. One lane, one location, one pair of endpoints, one seed.

NOT established: that it holds across locations, subjects, or endpoint pairs far
apart in content rather than only in scale. And this is a PUSH IN; §8at's spike
also landed a pull-back (39px against 37px), but that has not been repeated
through the product path.

### What it cost to get here, which is the transferable part

Seven registries, and the last three are invisible to every gate this repo runs:
`CANDIDATE_RECIPES`, `ACCEPTED_LTX_PACKAGE_IDS` plus catalog `sovereign`, and
`OPTIONAL_V3_KEYS` — the snapshot's exact-key whitelist, which rejects an
unlisted key WHOLE and reports only "unsafe or unsupported durable inputs".
Four wrong hypotheses were spent on that last one.

What ended it was not a better guess. It was making the failure DURABLE: a shot
failing at enqueue wrote its reason to a batch row that the loop's own summary
overwrote in the same tick, leaving no job, no shot error and no activity line.
Logging it turned a 300ms race into a read.

## 8bp. THE SHIPPED COMPOSER IS QUALIFIED; A DISTANCE CLAIM DID NOT SURVIVE MEASUREMENT (2026-09-22)

§8bo tested sentences typed by hand. The code that shipped composes slightly
different ones, and an untested wording is untested however small the delta
looks. Four cells, §8v's underpass opening, all four keyframes byte-identical,
both sentences taken from the SHIPPED composer's output rather than retyped —
the same discipline §8v used when it read its phrases off the registry.

    arm        sentence
    template   "He stands under the overpass. The view tilts upward from the
                subject, ending on the concrete ceiling and the lamps burning above."
    fallback   "He stands under the overpass. The camera tilts slowly upward and
                holds, the subject now lower in the frame."

The fallback is what a panel gets when no destination is written, which is most
panels today, and it had NEVER RENDERED: it is the sentence that replaced the
relational clause §8bo caught hallucinating.

### Receipts first, again

    q-A template   asked 70707  rendered 70707        valid pair with q-B
    q-B fallback   asked 70707  rendered 70707
    q-C template   asked 424242 rendered 1587674512   MOVED
    q-D fallback   asked 424242 rendered 424242

q-A/q-B is a clean same-seed pair. q-A against §8bo's cell A is ALSO same-seed
(70707) and same keyframe, so the hand-written-versus-shipped comparison — the
whole point of this run — is properly controlled.

### Qualified

**The template reproduces the hand-written sentence.** q-A and §8bo's cell A, same
seed, same keyframe, differing only in "from him" against "from the subject":
both tilt up and end on bare concrete ceiling, 206px to no face, no invented
figure. The wording change is inert. q-C repeats it at a third seed.

**Nothing hallucinated in any of the four.** That was the bar the rewrite had to
clear, since the clause it replaced drew a man standing in an aperture cut into
the ceiling at two seeds. Two arms, three distinct seeds, no figure.

### AND A CLAIM I MADE FROM THE STRIP, THEN KILLED WITH AN INSTRUMENT

On first opening these four cells I wrote that the destination also drives the
DISTANCE: with one the camera travelled all the way to the named ceiling, without
one it made a much milder tilt. That was an eyeball reading of a contact strip,
it looked consistent across both arms, and it is **NOT SUPPORTED**.

`lib/qa/tilt_travel.py` was built to test it, because `move_grade.py` cannot:
every cell here ends with no face, so its face-width discriminator reads all four
as identical. The new measure sums the median vertical optical flow, validated to
4% against known shifts and sanity-checked on a pull-back, which reads -51px of
vertical travel where these tilts read hundreds.

    arm         seed          vertical travel
    template    70707              904.5 px
    template    1587674512         702.8 px
    fallback    70707              165.9 px
    fallback    424242             593.4 px

The only VALID same-seed pair, 70707, shows 904.5 against 165.9 — a factor of
5.5, which is what the strip appeared to show. But the FALLBACK ARM VARIES 3.6x
AGAINST ITSELF across two seeds (165.9 to 593.4), which is nearly the whole
size of the effect. And q-D, which I described as a mild tilt from its
mid-frames, measures 593.4 and does reach the ceiling by its last frame; the
instrument corrected my reading of the picture, which is the opposite of the
usual direction here.

**So the distance effect is not established, and the two-variable confound I
flagged is the lesser problem.** With this much seed variance a four-cell 2x2
could not separate anything either; establishing a language lever on distance
would need several seeds per arm, and §8r/§8v/§8af/§8an all say the prior for
that is poor. §8bo's "a destination buys WHAT the camera finds, never HOW FAR it
travels" therefore stands unchallenged.

What survives is the instrument and the variance number, both of which are worth
having: 3.6x from seed alone on one sentence is the noise floor any future camera
magnitude claim on this opening has to clear.

### Limits

One location, one move, one opening. The template arm is qualified against a
known-good reference; the fallback arm is qualified only as NOT HALLUCINATING.
Whether the fallback's milder tilt is a good-looking shot is a craft question no
instrument here answers, and no human verdict is recorded.

## 8bo. §8as REPLICATES ITS ADVICE AND NOT ITS MECHANISM (2026-09-22)

§8as is the finding the whole Director camera plan rests on, and it is two cells
against two, at ONE seed, on ONE move, in ONE location. §8au's rule is that a
finding becomes a control only after two seeds. So it was replicated before
anything was built on it. Eight cells, §8v's own underpass opening (all eight
keyframes verified byte-identical), 1920x1088, 5s, two moves, two destination
styles, two seeds. Within each pair the VERB PHRASE is identical and only the
destination clause changes.

### READ THE RECEIPTS FIRST: half the pairs were not pairs

§8bl in action, on the very next experiment. Four of the eight cells had their
seed re-rolled by the clip QA gate between the pre-flight check and the render:

    A tilt concrete   asked 70707  rendered 70707        valid
    B tilt abstract   asked 70707  rendered 70707        valid     <- pair 1
    C pan  concrete   asked 70707  rendered 439871729    MOVED
    D pan  abstract   asked 70707  rendered 735006633    MOVED
    E tilt concrete   asked 424242 rendered 424242
    F tilt abstract   asked 424242 rendered 805581109    MOVED
    G pan  concrete   asked 424242 rendered 424242       valid
    H pan  abstract   asked 424242 rendered 424242       valid     <- pair 2

Only **A/B** and **G/H** are genuinely controlled. C and D differ in the
destination clause AND in the seed, so the large difference between them is
uninterpretable and is NOT evidence; an earlier reading of this run that cited
C against D is retracted here. The conclusion below rests on the two valid pairs
plus one unpaired corroboration.

### What replicates: the advice

**A/B (tilt, seed 70707)** and **G/H (pan, seed 424242)**, two different moves,
two different seeds, both valid:

- `G` concrete — the camera travels and ENDS ON THE NAMED THINGS: the chain-link
  fence and the pillar fill the last frame.
- `H` abstract — the camera stays essentially where it started, the tunnel's
  symmetry intact, while the SUBJECT walks out of frame. Nothing was framed.

So a concrete destination produces a directed move and an abstract one does not.
§8as's recommendation stands, on two moves and two seeds.

### What does NOT replicate: the mechanism, and this matters

§8as recorded the abstract cells collapsing into "the default pull-back" and
concluded the model "does not resolve the relation and falls back on its
default". **No cell in this run pulled back.** All four tilt cells executed a
genuine upward move and overshot until the subject left frame, concrete and
abstract alike; the pan's abstract cell did not move the camera at all.

And the abstract tilt did something neither §8as nor the registry anticipated.

### AN ABSTRACT RELATION IS RENDERED AS AN OBJECT SATISFYING IT

"…ending on **what stands above** the opening frame" tilted the camera up and
then **drew a man standing in an aperture cut into the concrete ceiling** — a
figure seen from behind, standing in a lit recess above the underpass, held for
the rest of the clip. It happened in `B` (seed 70707) and again in `F` (seed
805581109), two independent seeds. Neither concrete cell (`A` at 70707, `E` at
424242) produced any figure.

`F` is not a valid PAIR with `E`, so this is not a controlled 2x2. But the
abstract clause produced the figure at two different seeds and the concrete
clause produced none at two different seeds, and `A`/`B` is a clean same-seed
comparison showing it. That is enough to say the effect is real and not seed luck.

**This is §8ag's law reaching a camera clause.** §8ag recorded that naming a
TRANSFORMED COPY — a reflection, a silhouette — is rendered as an ADDITIONAL
FIGURE, because the model ADDS and does not TRANSFORM. A relational destination
is the same shape of request: "what stands above" names a thing by its relation,
and the model supplies a thing that satisfies it. It does not fail to parse the
relation; it parses it and draws the answer.

### Consequences for the build

1. **The validator must REJECT relational phrasing, not merely prefer concrete
   nouns.** "what stands above", "what lies beyond", "where he was looking" are a
   hazard class, and the failure is a surreal figure in the middle of the shot
   rather than a boring wrong move. A preference would let them through.
2. **A concrete destination buys WHAT the camera finds, never HOW FAR it goes.**
   Every tilt here overshot until the subject left frame regardless of wording,
   which is §8r/§8v unchanged. Magnitude remains unsolved by language, and §8at's
   first-and-last-frame route remains the only measured answer to the amount.
3. §8as's own numbers (206 -> 136 for its winning sentence) did not reproduce on
   this opening: the same sentence here loses the subject entirely, as does the
   pre-existing `c05-tilt-up` cell at seed 70707. Either §8as used a different
   opening than its text implies, or that figure is seed-specific. Do not quote
   the 136.

### Limits

One location, two moves, two valid pairs plus one corroborating cell. The
hallucinated figure is established for ONE relational phrasing; other relational
forms are untested. No human verdict.

## 8bn. THE SPEED KNOB IS A REAL DIAL, AND IT IS HEAVILY COMPRESSED (2026-09-22)

§8bk left the question that decides whether the number is a control or a switch:
0.2 delivered about half speed rather than the fifth it asks for, and 0.2 was the
only value ever rendered. A ladder answers it.

Four cells, seed 70707 throughout (receipt-confirmed), one byte-identical
keyframe, one motion prompt, 1920x1088, 5s, 24fps. Only the speed value differs,
and the receipts confirm node 2202 bound 1.0 and 0.5 exactly as asked.

    cell                   flow   p90     luma    luma/ctrl   asked
    control (no LoRA)      7.80   14.42   3.79      1.00       --
    speed 1.0              3.92   16.43   3.23      0.85      1.00
    speed 0.5              4.89    7.18   2.66      0.70      0.50
    speed 0.2              3.83    6.47   2.01      0.53      0.20

### Two answers, and the first one is the important one

**IT IS NOT A SWITCH.** At speed 1.0 the lane renders like the plain two-stage
lane: luma 3.23 against 3.79, p90 16.4 against 14.4, and in the pictures he
throws his head back and completes the full turn exactly as the control does. So
the adapter does NOT impose slow motion whatever the value — `fps / 1.0` is the
real frame rate and the take behaves accordingly. The number genuinely drives it.

**IT IS MONOTONIC AND COMPRESSED.** Luma falls cleanly 3.79 -> 3.23 -> 2.66 ->
2.01 across the ladder and the strips agree without any instrument: the control
and 1.0 complete the whole turn, 0.5 covers less of it, 0.2 barely gets through
the opening of it. But the delivered slowdown is far short of the asked one, and
the shortfall GROWS with the ask:

    asked 1.0 -> delivered 0.85      asked a 1x, got 1.2x slow
    asked 0.5 -> delivered 0.70      asked a 2x, got 1.4x slow
    asked 0.2 -> delivered 0.53      asked a 5x, got 1.9x slow

Each large step in the asked value buys only about 20% more slowdown.

### Read luma here, not the flow median

The flow median is NOT monotonic on this ladder (3.92, 4.89, 3.83) and it would
have given the wrong answer on its own. The reason is visible in `perSecondMotion`:
the action is BURSTY and differently phased between cells — speed 1.0 opens
almost still (0.8) and then spikes (7.34), so a median over the whole clip is
dragged down by a pause that has nothing to do with the rate. p90 has the mirror
problem: it catches the single fastest burst, and both 0.5 and 0.2 contain a
hair-flying burst that lifts it, which is why p90 reads 0.5 and 0.2 as nearly
equal when luma and the pictures separate them clearly.

**A statistic that answers one question well can answer a neighbouring one
badly.** §8bk was right to trust the flow median for "did this clip slow down"
against a matched control; it is the wrong instrument for "how does rate vary
across a ladder of differently-phased takes".

### What this licenses

A producer dial, labelled honestly. The value is a DIRECTION with a monotonic
response, not a multiplier: 0.2 means "much slower", not "five times slower".
Anyone wanting a true 5x has to shoot longer and cut, because this knob will not
deliver it.

### Limits

One seed for the 1.0 and 0.5 cells (0.2 has two seeds from §8bk), one keyframe,
one location, one action, one duration. The hair-lift artefact of §8bk is present
at 0.5 and 0.2 and mildest at 1.0, which is consistent with it being tied to the
slow-motion conditioning rather than to the LoRA merely being loaded. No human
verdict; the receipts record Human Review as not run.

## 8bm. PITCH IS A CROSS-ANGLE TOO, AND THE GUARD COULD NOT SEE IT (2026-09-22)

The owner's correction, on being shown §8bk's identity numbers: *"the face
getting low scores is because it looks away and comes back or is looking down
and then up"*. He was right, and the instrument was reassuring me that he was
not.

§8az taught `face_identity.py` to flag a cross-angle comparison. It flags on
YAW — the nose-off-the-eye-mouth-axis ratio shared with `face_census.py` —
because §8az's calibration was frontal against PROFILE. A head-DOWN anchor
compared against a head-UP candidate moves almost no yaw at all, so the flag
reported `crossAngle: false` and the depressed score read as identity drift.

### Measured on one control clip against its own opening keyframe

Same man, same take, 421-451px face throughout. Nothing here is identity.

    frame   similarity   dPitch   dYaw    note
    0         0.9536       2.1     0.4    the keyframe's own pose
    10        0.1690      49.6    53.8    turning away
    20        0.1776      11.9    53.6    nearly rear three-quarter
    30-40    no face                      back of head
    60        0.3976      47.1    92.9    turning back
    80        0.5544      21.7    62.0
    100       0.5875      16.7    25.6
    120       0.5561      19.3     6.9    head UP, left-right angle restored

**Frame 120 is the whole finding.** The left-right angle is back to where it
started (dYaw 6.9 degrees; the yaw RATIO moves 0.11 to 0.07, i.e. nothing), and
the score is .5561 against the same man's .9536 at his own keyframe pose.
Nineteen degrees of PITCH costs about .40, and the guard said "comparable".

### What changed

`face_identity.py` now reads insightface's 3-axis head pose and reports
`pitchDeg`, `yawDeg`, `dPitchDeg` and `dYawDeg` beside the score, flagging
`crossAngle` on pitch (>10 degrees) or degree-yaw (>15) as well as the ratio.
The thresholds are conservative midpoints, NOT measured knees: the clean points
are 2.1 degrees (no cost) and 19.3 degrees (.40), and this clip offered nothing
between that was not confounded by yaw. `--selftest` still VALIDATES on a real
frontal/profile pair of the same man (.3853, inside §8az's .20-.55 band).

### What this does and does not change about §8bk

It does NOT change the conclusion. All four of §8bk's cells sit in a narrow
pitch band (14.3 to 21.7 degrees), so they remain comparable TO EACH OTHER, and
the speed lane still shows no identity penalty. If anything it strengthens it:
the score ordering tracks dPitch rather than the package.

    B speed   dPitch 14.3   .6453      <- least pitch change, highest score
    A ctrl    dPitch 19.3   .5561
    C ctrl    dPitch 20.3   .5920
    D speed   dPitch 21.7   .5332      <- most pitch change, lowest score

It DOES change how those absolute values may be quoted. **.53-.65 is the
head-down-to-head-up PITCH baseline for this man, not a statement about
likeness** — exactly as .315/.343 is the frontal-to-profile yaw baseline. Any
clip whose action turns or tilts the head away from the keyframe's pose will
read low against that keyframe forever, and that is the measurement working, not
the render failing.

### The general lesson, which is the third time in two days

§8az fixed a cross-angle trap on one axis and I treated the trap as closed. The
guard was correct and incomplete, which is more dangerous than absent, because a
`crossAngle: false` is read as permission. When an instrument reports a
CONDITION rather than a value, enumerate the axes that condition can vary on
before trusting the negative.

## 8bk. THE SPEED LANE WORKS, AND ASKED FOR A FIFTH IT GIVES A HALF (2026-09-21)

The first QUANTITATIVE motion control on this stack, and the first one whose
amount arrives as a trained NUMBER rather than as prose. Qualified against the
plain two-stage lane.

### The set-up

Four cells. Same keyframe (four separate uploads, all verified byte-identical,
sha256 `baf35161d0747fed...`), same motion prompt bytes, 1920x1088, 5s, 24fps.
Within each pair the only difference is the package. Both pairs were confirmed
same-seed FROM THE RECEIPTS after the fact, which §8bl explains is the only way
this can be known.

The prompt is physical action with velocity and says nothing about speed, as the
card requires — there is no trigger word and speed wording must stay out:

    "He snaps his head up and turns sharply to his left, his hair and beard
     swinging with the motion, then his eyes lock forward and hold."

The receipt confirms the graph did what it was built to do: node 2202 `value:
0.2`, node 2203 `a / b` over fps and speed (so the conditioning saw 120 while
playback, audio and the frame count stayed on 24), and the Slow Motion Control
LoRA at strength 1 on both guiders.

### The numbers

Two instruments. `motion_rate.py` measures DISPLACEMENT by optical flow
(validated to 2.2% against known translations); `inspect_clip.py`'s `motionMean`
measures mean luminance difference. They are different quantities and they agree.

    pair              ctrl flow  speed flow  ratio | ctrl luma  speed luma  ratio
    seed 70707             7.80        3.83   0.49 |      3.79        2.01   0.53
    seed 903306090         3.93        1.81   0.46 |      3.19        1.24   0.39

**Asked for 0.2 — a five-times slowdown, ratio 0.20 — and got 0.49 and 0.46.**
About HALF speed, reproducibly, on both seeds and by both instruments.

### It is unmistakable in the pictures

Four-frame strips. Both controls complete a large turn: at seed 70707 the man
turns his back fully to camera and comes back to front; at 903306090 he reaches
a full profile and returns. Both speed cells cover a fraction of the same arc in
the same five seconds — at 70707 his head barely lifts, at 903306090 he gets to a
slight tilt. Same take length, same playback rate, far less ground covered. That
IS slow motion, and it is not subtle.

`perSecondMotion` inverts as well, which is the stretched-action signature:

    control  6.5  4.52  4.06  2.58  1.28    front-loaded, then settles
    speed    0.33 1.47  1.71  3.83  2.70    near-still, then builds

### What it means, and this is the part that generalises

§8r and §8v measured a camera move's DIRECTION landing and its MAGNITUDE being
ignored; §8bi measured a multishot's ORDER landing and its TIMING being ignored.
Both were read as a failure of LANGUAGE — the model will not infer a quantity
from prose — and §8at appeared to confirm it by solving magnitude with a PICTURE.

This lane hands the quantity over as a trained number, in conditioning, with no
prose involved at all. **The direction lands and the magnitude still falls
short, by a factor of about 2.4.** So "the model ignores quantities expressed in
words" is too narrow. It under-delivers a requested amount even when the amount
is conditioning — while obeying the category completely.

### Costs and limits, stated plainly

- **Not linear-verified.** Only 0.2 was rendered. Whether 0.5 gives ~0.7 (a
  proportional under-delivery) or ~0.5 again (a single slow mode that any value
  triggers) is UNTESTED and is the question that decides whether a producer dial
  is worth wiring at all. Do that before shipping a slider.

  **And the dial is not a free change — the ceiling is already full.** Measured,
  not assumed: `ltxLaneParityExpectation("ltx25-i2v-speed")` is 10 required + 2
  optional = **12**, and the lane already binds two optional craft dials
  (`keyframeStrength`, `inputCompression`). A third would make 13 against a
  ceiling of 12, which is precisely the failure documented in
  `ltx-reference-lane.ts`: MSR sat at exactly its ceiling, setting one dial
  pushed it over, and the run was admitted, SAMPLED ON THE GPU, and only then
  quarantined. So wiring `speed` as a per-shot value requires widening this
  package's optional list in the same edit, and the cost of getting it wrong is
  paid in GPU time after the render rather than at enqueue.
- **A hair artefact, reproduced — and an identity claim that was WRONG.** This
  bullet first read "both speed cells put a tuft of hair standing up ... and the
  faces read slightly thinner", written off four-across contact strips. Opening
  the last frames at 1920x1088 and measuring corrected it in both directions.

  What IS consistent: both speed cells raise the hair at the crown into a lifted,
  flyaway mass that neither control has. Reproduced on both seeds. A plausible
  reading, offered as a hypothesis and not a finding: the conditioning says 120fps,
  and hair caught mid-flight is what high-speed footage of a head turn looks like,
  so the LoRA may be doing something semantically coherent rather than failing.

  What is NOT consistent: the severe degradation. Cell B's last frame has banded
  forehead, hollow asymmetric eyes and waxy grey-patched skin; cell D's last frame
  is clean. One cell of two, so it is not a property of the lane.

  And the identity claim was simply wrong. Same-angle, comparable face size
  (421-451px), scored against the shared keyframe:

      A ctrl  .5561 (421px)      B speed  .6453 (451px)
      C ctrl  .5920 (428px)      D speed  .5332 (424px)

  The speed cell scores HIGHER than its control in one pair and lower in the
  other. **There is no identity penalty here**; what degrades in cell B is
  texture and coherence, which the identity embedding does not measure. "The
  faces read thinner" was an impression, contradicted by the instrument, and is
  retracted.

  **AND THESE FOUR NUMBERS ARE ALL CROSS-ANGLE — see §8bm.** The owner read the
  low values correctly on sight: the keyframe anchor is head-DOWN and every last
  frame is head-UP, a 14-22 degree PITCH change that the yaw-only guard could not
  see and reported as `crossAngle: false`. The same man at his own keyframe pose
  scores .9536. So .53-.65 is this man's head-down-to-head-up baseline, NOT a
  likeness grade, and must never be quoted as one. The comparison between the
  four cells survives — they sit in a narrow pitch band, and the ordering tracks
  dPitch rather than the package, which strengthens the no-penalty conclusion
  rather than weakening it. Note the direction of the error: this repo usually catches a number
  overriding a picture, and here the picture was over-read and the number was
  right.
- Two seeds, one keyframe, one location, one action, one speed value.
- No human verdict. The receipt records Human Review as not run.

### And a warning the controls themselves supply

The two CONTROL clips — identical but for the seed — measured 7.80 and 3.93
px/frame. **A factor of two, from the seed alone.** The effect here is
reproducible across both seeds and both instruments, which is why it stands; a
single pair would not have been enough to separate it from that spread.

## 8bl. THE SEED YOU SET IS NOT ALWAYS THE SEED THAT RENDERED (2026-09-21)

**Every controlled experiment in this repo has been trusting a field that moves
by itself.** Found while building the speed-lane A/B, and it is not a bug — it
is a QA feature nobody had run a controlled experiment against.

Cell C was verified at seed 424242 by reading it back off the server, together
with its package, prompt bytes, geometry, duration and a SHA of its keyframe
bytes, immediately before the batch started. Its surviving clip's receipt says
**903306090**. The keyframe never changed (all four cells stayed byte-identical
throughout), so nothing about the setup was wrong and no amount of care at setup
time would have caught it.

### The mechanism

`lib/projects/render-batch-server.ts` runs a CLIP QA GATE on each finished take.
When colour spread or colour jump exceeds its floor, or the face morphs within
the take (`identitySelf` under the minimum), it **re-renders the shot with a
fresh random seed** and keeps the retake. There is a second one on the keyframe
stage that does the same thing and additionally nulls the keyframe.

The only visible traces are the shot's `seed` field changing after the fact and
the clip filename's counter advancing — C's take is `..._00002_.mp4`, A's is
`..._00001_.mp4`.

### What this invalidates, and what it does not

It does NOT invalidate a result where both cells were measured from their
receipts. It DOES invalidate any comparison whose "same seed" claim rests on
having PATCHed the same number into two shots and checked it before the run.

Two of this session's own cells demonstrate the size of the problem. The two
CONTROL clips — same package, same keyframe bytes, same prompt, differing only
in seed — measured **7.80 and 3.93 px/frame** of median motion. A factor of two,
from the seed alone. Any claim smaller than that, made across an unnoticed seed
change, is noise being read as an effect.

### The rule

**Read the seed out of the RECEIPT after the render, and form comparison pairs
from the receipts — never from intent.** `GET /api/receipts/<clipRunId>` carries
it. A pre-flight check is still worth doing, because it catches the other half
of the problem (shot CREATION ignores a `seed` in its payload entirely and
assigns a random one; `seed` is honoured only on a PATCH), but it is not
sufficient on its own and never was.

This is §8au's lesson arriving from a new direction. There the hidden variable
was a seed nobody had read; here it is a seed that was read, verified, and then
changed by the system between the check and the render.

## 8bj. MSR CARRIES THE CHARACTER AND DOES NOT BEAT THE FACE-PIXEL LAW (2026-09-21)

The owner's product question: with multishot holding a subject across cuts, can
we inject OUR character and have it locked? MSR binds a character's hash-bound
Source Artifact into the adapter's SUBJECT slot, which conditions continuously
rather than only at frame 0 — so it is the obvious candidate to beat the decay
§8bh measured from a keyframe alone.

### First, a product fact found by failing

The first attempt died at `keyframe_ready` with the batch reporting one failure.
**MSR requires TWO cast members.** Both subject slots are declared
`cardinality: "one"` — required, not optional — so a single-character shot
cannot use the lane the menu calls "Two subject references". It is two-subject
in the literal sense. Casting a second character rendered it in 782s.

### The result, against the keyframe-only cell

Same keyframe, same seed, same three-shot prompt, same 457px reference:

| t | MSR face / identity | §8bh keyframe-only face / identity |
|---|---|---|
| 0.1s | 452px **.9364** | 456px **.9682** |
| 2.0s | 385px .6568 | 462px .6880 |
| 3–7s | 44–53px **.17–.26** | 84–123px **.18–.25** |
| 8.0s | 436px **.7193** | 449px .6820 |
| 9.0s | 452px **.7521** | — |
| 11.9s | 186px .1974 | 312px .3274 |

**The curve is the same shape.** MSR holds the subject — opening at .94, and the
9.0s frame is unmistakably the reference man on sight, same face, same jacket —
and it recovers slightly higher than the keyframe did (.75 against .68). But it
does NOT prevent the collapse: at 44–53px it scores .17–.26, exactly where the
keyframe-only cell sat at 84–123px.

### So the law survives its best challenge

Three conditioning routes now measured — keyframe only, MSR subject slot, and
multishot's own internal carry — and all three obey the same rule:

**identity is unresolvable below roughly 100px of face and returns above roughly
400px, whatever is doing the conditioning.**

MSR is not a fix for wide shots. What it buys is a subject you CHOSE rather than
one the model invented (§8bf), and a marginally better recovery. That is worth
having and it is not the lock the question hoped for.

**The honest product answer: a character is locked by FRAMING, not by a setting.**
Keep the face large and any of the three routes holds it.

### Caveat

One cell per route, one seed. The MSR cell also went WIDER than the keyframe cell
(44px against 84px), so the middle rows are not a like-for-like comparison — the
SHAPE is the finding, not the individual values.


## 8bi. THE SHOT ORDER IS OBEYED. THE CLOCK IS NOT. (2026-09-21)

The owner asked the artist's question: can a cut be placed at a named second?
Third-party writeups of the 2.5 prompting guide claim a timestamp form — "At
exactly 3.5 seconds, a hard cut switches to…" — that Lightricks' own guide does
not show. If it worked it would be real micro-control.

ONE VARIABLE against §8bh: same close-up keyframe, same seed, same three-shot
structure, same subject words. Only the timestamps added, and the transitions
named as hard cuts outright.

| asked | §8bh, no timestamps | this cell, "at exactly 3s" and "at exactly 7s" |
|---|---|---|
| cut 1 | ~2–3 s | **~5–6 s** |
| cut 2 | ~7–8 s | **~9–10 s** |

**Neither landed.** Both are 2.5–3 s LATE, and consistently so — an offset rather
than noise. Naming the second did not place the cut; if anything it pushed both
transitions later than the untimed version.

**The structure was honoured again**, for the third time: close → wide → close,
454px → 72px → 500px. The model reliably delivers the SHOTS a prompt asks for and
reliably declines to deliver them WHEN it is told.

### Which is the same law this file already has, in a new place

    camera moves     the DIRECTION is obeyed, the MAGNITUDE is not   (§8r, §8v)
    multishot        the ORDER is obeyed, the TIMING is not          (here)

Both are the model honouring a categorical instruction and ignoring a
quantitative one. §8at broke the camera case by giving the quantity as a PICTURE
— an end-frame guide — rather than as words. The analogous move here would be
per-shot conditioning rather than per-shot prose, and `LTXVMultiPromptProvider`
(§8be, installed, unused) is the node that would carry it.

**Do NOT build a timestamp control.** A producer can order shots; they cannot
clock them from prose.

### Caveat

One cell, one seed. §8au's rule is two seeds before a finding becomes a UI
control — and this finding's consequence is to NOT build one, which is the safer
direction to be wrong in. A second seed would settle it.

### And the identity note

This cell drifted faster than §8bh's: .97 at 0.1 s, .52 by 1.0 s, .42 by 2.0 s
with the face still around 400px, where §8bh held .94 and .69 at the same sizes.
Same keyframe, same seed, different words. Not explained, and not claimed as a
timestamp effect on one cell.


## 8bh. IDENTITY SURVIVES EXACTLY AS LONG AS THE FACE STAYS BIG — AND 50 fps IS NOT SMOOTHER, IT IS FASTER (2026-09-21)

Two cells the owner asked for, both answering questions nobody here had asked.

### Cell 1 — does a LARGE face survive a multishot cut?

§8bf's caveat was that the keyframe's face was 70px, at the edge where this
file's own ladder says a face is SUBSTITUTED rather than carried. Same prompt
shape, same seed; the only change is an opening frame whose face is **457px**.

    t=0.10s    .9682    face 456px   the keyframe is honoured, exactly
    t=3.60s    .1877    face  92px
    t=7.00s    .2364    face 123px   yaw .03 against the anchor's .11 — matched angle
    t=11.00s   .3720    face 308px

**The keyframe IS honoured — .97 at the top, which is as good as this stack
gets.** Then identity decays as the camera pulls away and the face shrinks, and
by 7 s a frontal 123px face scores .24, below the different-person floor, on the
one comparison §8az permits.

So the answer to "can we lock a character like that" is: **identity holds for
exactly as long as the face stays big.** Not a duration limit, a PIXEL limit —
the same finding as the side view (§8ba), the MSR padding note, and the uncast
engineer. It keeps being the same variable.

### It DID execute the structure — I misread my own detector

**Corrected within the hour.** The first pass reported "zero discontinuities" and
I wrote that the cell "executed no cut whatever". The detector was thresholded at
3x the median, and THIS clip's median was already 10.19 because it is in constant
motion, so the bar sat at 30.6 and swamped everything. Reading face width instead
of frame difference shows the structure plainly:

    0.1-2.0s    456-462px   identity .97 -> .69     SHOT 1, close
    3.0-7.0s     84-123px   identity .16 -> .25     SHOT 2, wide
    8.0-11.9s   449->312px  identity .68 -> .33     SHOT 3, close again

**Three shots, exactly as the prompt asked.** And identity RECOVERED to .68 when
the face came back to 449px — it is not a one-way decay but a function of face
pixels at that instant.

What differs from §8bf is HOW the shot changed, not whether it did. Sampling at
24 fps across each transition:

    near 2-3s    peak 1.8x median, spread over many frames    a fast MOVE
    near 7-8s    peak 1.8x median, spread over many frames    a fast MOVE
    §8bf, 3.0s  peak 18.9x median, one frame                  a HARD CUT

§8bf opened WIDE on a 70px face and cut. This opened CLOSE on a 457px face and
moved. The structure was honoured both times; the transition STYLE was the
model's choice.

That rhymes with §camera-move-framing-floor: a move is proven AT a framing. It
now looks as though a CUT may be too. **One cell each, so this is a hypothesis
with a clean next test, not a finding.**

### Cell 2 — 50 fps is not smoother playback, it is different motion

`fps` drives `LTXVConditioning`, `CreateVideo` and the frame-count expression
together, so the model is CONDITIONED on frame rate. One keyframe, one seed, one
motion sentence, 4 s:

    24 fps    97 frames   consecutive-frame diff 1.58
    50 fps   201 frames   consecutive-frame diff 1.40

Adjacent frames are closer together in time, so a smaller diff is expected and
means nothing on its own. **The measure that matters is at MATCHED WALL-CLOCK
SPACING** — comparing frames the same 1/24 s apart in both:

    24 fps   1.58
    50 fps   2.56      62% MORE change per unit of real time

So raising the frame rate did not render the same motion more finely. **The model
produced more motion.** Whether that is better is a craft question and not
measurable here; what is measurable is that `fps` is a MOTION control, not a
playback setting, and doubling it costs 2x the frames.


## 8bg. THE SIX PRODUCER CONTROLS, AUDITED (2026-09-21)

The owner's list, each traced to what it actually reaches. Three were already
correct and honestly labelled; three had a defect, and two of those defects were
in the instruments rather than the product.

| # | control | verdict |
|---|---|---|
| 1 | **Boundary before this shot** | **Real.** `continue-from-last-frame` reaches the clip's opening image through the journey handoff; `extend-previous-clip` is correctly refused. But `match-cut` and `hard-cut` are indistinguishable downstream — the only consumer asks `=== "continue-from-last-frame"` — and the option promised "carry motif/framing rhythm", a behaviour no code implements. Promise removed, option kept: the distinction is real editorial intent and rides in `transitionIntent`. |
| 2 | **Motion method** | **Sound, and the honest end of this product.** Every option disables itself with its reason; retirement, unrecognised packages and package/size disagreement each say so. **Swimlanes hold**: Cinemagraph is dgx-spark only and its LABEL says so. |
| 3 | **Energy** | **A planning value, and the UI already said so.** Its words reach `composeShotPrompt`, whose two live call sites DISCARD the result — `validatePromptText` in render-job-server, `telemetryPrompt` in render-stage-server — and no keyframe lane calls it. The shot card's hint states exactly this. **The defect was mine**: `trace:controls` printed a green "reaches". |
| 4 | **Workflow configuration** | **Sound**: pinned package, verified badge, revision hash, retirement warning, and separate keyframe/motion prompts that say "editing one never rewrites the other". Its placeholder ended "No person.", modelling a negation into a bound prompt — the exact thing §8ax measured putting a figure back into a clean plate. Fixed. |
| 5 | **Guided authorship** | **Sound, and the best-instrumented surface here.** Preview-first with an explicit adopt, the measured advisories running PER FIELD under `SUBJECT_MOTION_RULES` — the rule set that knows the camera is a separate control — and five test files over it. It carries a recorded fix: authorship used to be voided by the presence of a motion prompt, which hid the panel on exactly the storyboard-derived shots where camera grammar matters most. |
| 6 | **Capability audit** | **Checked against the graph**, not the prose: `tests/ltx-graph-facts-are-true.test.mjs` reads each package's template bytes and asserts the structural claims its facts make, and pins its own coverage so losing the ability to check them fails loudly. |

### The pattern worth keeping

Of the three defects, **two were in the instruments, not the product**:
`trace:controls` overstating Energy's reach, and the same report listing
`shot.cameraMove` — a field with no picker that BLOCKS both keyframe lanes — as
a producer control. The product's own copy was right in both cases and the tool
that checks it was wrong.

Four of five instruments lied on 2026-09-19. These two did not lie in their
reasoning; they lied in their PRESENTATION, which costs the same. A caveat that
lives only in a docstring is not a caveat a reader gets.


## 8bf. NATIVE MULTISHOT WORKS. IT HOLDS ITS OWN IDENTITY AND DROPS THE KEYFRAME'S (2026-09-21)

Lightricks' headline claim for 2.5: *"a single generation can produce multiple
connected shots while holding character, scene, lighting, visual style and voice
consistent across cuts."* This repo cited their multi-shot guide once, on
2026-09-08, and correctly set it aside as "temporal shot changes, not
reference-slot wiring" for the question being asked then. **The capability itself
had never been tested here.**

Tested to their published format exactly — one chronological paragraph, cuts
named in prose ("A hard cut transitions to…"), the same visual identifier reused
("the same engineer in the grey work jacket") — so a failure would be the
model's and not the prompt's. 12 s, 1920x1088, opening on §8bd's shot-1 keyframe,
630 s on the Spark.

### It cuts

Frame-to-frame difference at 4 fps, 48 frames:

    t=3.00s    diff 53.0   18.9x the median    <- a hard cut
    t=8.0s onward          3-11x sustained     <- continuous motion, not a cut

**One clean cut**, where the prompt asked for three. The vendor's guide says 2–4
shots per generation work best; four was the top of that range.

And the cut CHANGED THE SHOT SIZE, which is the part that matters:

    before  t=2.80s   face  75px
    after   t=3.20s   face 457px    a real close-up

It executed "a hard cut transitions to a closer view" as a cut AND a framing
change, inside one generation, from one conditioning image.

### It holds identity across its own cut

    t=3.20s vs t=7.50s    .9108    both frontal (yaw .11), both ~450px

Matched angle, matched size — the comparison §8az permits. **.91 is same-person
territory** (§8az: .84–.91 frontal-to-frontal). Across 4.3 seconds and a shot
change, the man stays the same man. **The vendor's claim is true.**

### It does NOT carry the KEYFRAME's identity through the cut

    the keyframe's engineer vs the post-cut close-up    .1011

Below the different-person floor, and unmistakable on sight: the keyframe holds a
clean-shaven man, the close-up a bearded one. **The model invented a new subject
at the cut and then held HIM perfectly.**

### The caveat that makes this a next test rather than a verdict

The keyframe's face is **70px**. This file's own ladder puts that at the edge
where a face is SUBSTITUTED rather than carried, so the model had thin identity
information to propagate through a cut. Whether a large frontal face in the
opening frame survives a multishot cut is UNTESTED and is the obvious next cell.

### What it means for the product

Multishot is a real capability the product does not expose at all: a producer
cannot write one prompt that cuts. And it is a DIFFERENT answer to identity than
casting — it holds a subject across cuts without any reference, but it chooses
that subject itself. The two are complementary, not alternatives.


## 8be. 79 LTX NODES INSTALLED. WE USE 14. (2026-09-21)

The owner's ask: verify what the UI claims, and test what the MODEL says it does,
"so we can verify we have the right configs or settings or prompt controls".

### The vendor's claims against this installation

| Lightricks claims for 2.5 | here |
|---|---|
| image conditioning, `--image PATH FRAME_IDX STRENGTH` | **wired, and exceeded** — §8at drives `frame_idx` from the END, which their docs do not describe |
| IC-LoRA customization | **8 installed, 7 measured** (§8aw) |
| two-stage sampling + spatial upscale | shipped |
| joint audio | in the graph |
| LoRA training, 14 modes | not a verified target on this rig |
| **native multishot** — one generation, several cuts, identity held | **never tested here** — probe running |
| **auto duration** — the model sizes the clip to the action | **not reachable**: no duration-predictor node is installed; it is a `ltx_pipelines` API feature, and reaching it means leaving ComfyUI, which AGENTS.md forbids |
| native 4K | we run 1920x1088 |
| up to 50 fps | we run 24 — and `fps` IS a Declared Slot (`["1014","inputs","value"]`), feeding `LTXVConditioning`, `CreateVideo` AND the in-graph frame-count expression `1 + floor(fps*seconds/8)*8` together, so it is a real control nobody has turned |
| EXR in/out | absent |

### The finding

**79 LTX-family nodes are installed across the three packs. Our thirteen
templates use FOURTEEN.**

That is not a defect by itself — many of the 74 are internal helpers
(`LTXVTransformer3D`, `LTX_BLOCKS`), alternates to nodes we already use, or
attention/sampler experiments. **Installed is not the same as should-be-used, and
this section does not claim otherwise.** What matters is the short list where an
unused node lands exactly on a problem this file records as open:

| installed, unused | the open problem it addresses |
|---|---|
| `LTXVExtendSampler` (`num_new_frames`, `frame_overlap`) | the Boundary control's own disabled option says "True clip extension is disabled until an extension package exists". **The sampler is installed.** Signature read, not assumed. |
| `LTXVSparseTrackEditor`, `LTXVDrawTracks` (`sparse_tracks.py`) | CAMERA MAGNITUDE — §8r/§8v's biggest unsolved problem, where a move is obeyed as a DIRECTION and never as an amount. Sparse tracks are a motion-path control. |
| `LTXVAddGuideMulti`, `LTXVAddGuidesFromBatch` (KJNodes) | §8at solved magnitude with ONE end guide and noted the graph is not a drop-in. A multi-guide node exists. |
| `LTXVMultiPromptProvider` | per-shot prompts inside one generation — the mechanism multishot would need |
| `LTXVLinearOverlapLatentTransition` | #170, the per-join transition vocabulary, recorded as blocked |
| `LTX2_NAG` | §8ar already names this as THE route for negative guidance without cfg, after proving node 1008 dead by render |
| `LTXVInpaintPreprocess`, `LTXVSetVideoLatentNoiseMasks` | video inpainting |
| `LTXVTiledSampler`, `LTXVSpatioTemporalTiledVAEDecode` | the 4K path |
| `LTXVHDRDecodePostprocess` | the HDR/EXR claim above |
| `LTXVPromptEnhancer`, `LTXVGemmaEnhancePrompt` | prompt enhancement, currently a Shot flag with no engine |

### THE REFINEMENT THAT STOPS THIS LIST BEING MISLEADING

Checked the same evening, because "installed but unused" invites the reading
"one wire away" and for several rows that is false.

**The vendor ships 2.5 example workflows we have no weights for.** Their
`example_workflows/2.5` directory carries Motion Track, Inpaint, Outpaint, Union
Control, A2V, T2A and V2V graphs. Our `models/loras` holds the eight IC-LoRAs,
cinemagraph and the Licon MSR adapter — **and nothing for motion track, inpaint,
outpaint or union control.** Those lanes need WEIGHTS fetched before any wiring
question arises.

**And there is no 2.5 extension example at all.** `LTXVExtendSampler` is
installed and its signature is real, but the vendor demonstrates no 2.5 graph
that uses it, and it requires a `STGGuiderAdvanced` where every graph in this
repo uses `CFGGuider`. So the Boundary control's "until an extension package
exists" is a fair description of the work, not an oversight — composing that
graph is a project, not a patch.

**The motion-track example is a UI-format workflow built from SUBGRAPHS** (its
node types are UUIDs), and its centre is `LTXVSparseTrackEditor`, an interactive
node where a producer DRAWS the motion path. That is the right shape — it is
§8at's "give the quantity as a picture" applied to camera magnitude — and it is
also a drawing surface, not a slot.

So the honest ranking inside this inventory is:

| row | what it actually needs |
|---|---|
| `LTX2_NAG` | nothing new — installed, no extra weights, §8ar already named it the route |
| `LTXVMultiPromptProvider` | nothing new — installed, no weights |
| `LTXVLinearOverlapLatentTransition` | nothing new — installed, no weights |
| `LTXVAddGuideMulti` | nothing new — KJNodes, no weights |
| motion track | **weights + a subgraph expansion + a drawing surface** |
| inpaint / outpaint / union control | **weights** |
| clip extension | **a graph the vendor does not demonstrate, on a guider we do not use** |

The first four are the genuinely cheap ones.

### What this is and is not

It is an inventory with signatures checked on the two that matter most, not a
plan. Every row above is a HYPOTHESIS until a render moves a number, which is the
standing rule for everything in this file. The value is that several of them are
sitting under problems previously recorded as BLOCKED — clip extension and the
transition vocabulary both say "until a package exists", and the sampler and the
transition node were installed the whole time.


## 8bd. THE DIRECTOR'S OWN PIECE, RENDERED END TO END (2026-09-21)

Six shots written by the Director from one brief, driven brief → bible →
directions → choose → panels → approve → build, then rendered. **6/6 stills,
6/6 clips, zero failures.** Every still a distinct image by SHA, every clip
distinct, sizes tracking duration. The flow works.

### The camera, against §8v

Face width, first frame to last, which is §8v's own measure:

| shot | first | last | drift |
|---|---|---|---|
| focused detachment | 70px | 81px | 1.16x |
| Flicker and Fade | 23px | 27px | 1.17x |
| **Stillness deepens** | 36px | 36px | **1.00x — HELD** |
| dawn breaks | 32px | — | **subject lost by the end** |
| transmitter hums, steady | 119px | 197px | **1.66x push-in** |
| measured stillness | — | — | no face either end (a back shot) |

**§8v holds.** One of four measurable cells held its framing; two drifted mildly;
one pushed in two-thirds larger; one lost its subject entirely. Every one of
these motion prompts asked for stillness. "There is no wording found so far that
reliably holds the camera still" survives its first contact with the Director's
own writing.

Two details worth keeping:

* the 1.66x push-in ended on a BETTER frame than it started — and cropped the
  keyframe's mangled hands out of shot. Unrequested movement is not always
  unwelcome movement, which is exactly why the rule is "write the move" rather
  than "prevent the move";
* the clip RE-GRADED. The keyframe was cold blue with a thin sodium band; the
  final frame is a warm pink dawn. The grade is not held by the opening frame.

### And the identity warning was right, measurably

No character was cast — my omission, driving the project CPU-only to test the
Director's WRITING. The Director's glass box said so before any render: *"No
character is cast yet, so shots naming a person will render a different stranger
each time"*, and the build had already emitted `peopled-but-uncast` on four
panels.

Scored across the six stills, anchored on shot 1, against §8az's calibration
(same person frontal→frontal .84–.91, different person .185):

    .0918   .1049   .1692   .2855   and one frame with no face at all

Every value at or below the different-person floor. The decisive pair is the last
one: 118px of face, near-frontal at both ends (yaw .26 against .31, so a
SAME-ANGLE comparison §8az permits), reading **.2855**. It is a different man in
every shot, exactly as warned.

**There is no flag missing.** `castPolicy: "none"` means "no person in any shot"
and would be false here. The correct action is the one the card names: cast a
character. What IS missing is a way to say "a person appears and I do not need
identity held" — an extra, a silhouette, a crowd — for which the warning would
nag forever with no honest way to clear it.


## 8bc. "ENERGY — WHAT DOES THIS EVEN DO?" IT PLANS. AND THE INSTRUMENT SAID OTHERWISE (2026-09-21)

The owner's audit of the producer controls, answered one at a time.

### Energy: a planning value, and the UI already says so

`shot.energy` has four values and appends one phrase each through
`composeShotPrompt` — "calm, restrained pacing" through "explosive peak energy,
intense and kinetic". Those are MOTION words, and they do not reach the motion
prompt: the clip lane composes from `resolvedLtxMotionPrompt`, which never reads
energy.

Nor do they reach a keyframe. **Both live call sites of `composeShotPrompt`
throw the result away**:

    render-job-server.ts:3205   validatePromptText(composeShotPrompt(...))  — checked, discarded
    render-stage-server.ts:243  telemetryPrompt = composedPrompt            — telemetry

and none of the three keyframe lanes calls it at all: the artist lane binds
`direction.exactInstruction`, the conditioned lane binds `source.rawPrompt`.

So Energy steers the Director's notes, the critic and telemetry. **The shot card
already tells the producer exactly that** — "Planning value. It steers the
Director's notes, the critic and telemetry — not the bound instruction, which
stays the artist's own words" — with a comment saying the hint was written so a
producer would not assume it steers the picture. Working as designed, honestly
labelled. Nothing to fix.

### What WAS wrong was my own report

`npm run trace:controls` printed a green **`reaches`** beside Energy. Its header
has always carried the caveat — "a control that moves only `keyframe-composer`
… steers the critic and the telemetry and not the picture" — but the header is
not what anybody reads. The line is.

An instrument built to answer "does this control reach a render" was answering
"yes" about a control that does not. It now prints **`planning`** and names where
it lands.

### And it was calling a BLOCKER a control

The same report listed `shot.cameraMove` as a producer control. Three facts,
each checked at HEAD rather than taken from a note:

* the picker was **deleted on 2026-08-21** (f3161f1c); `shot-card` imports
  `CAMERA_MOVES` and never renders a menu from it;
* setting `shot.cameraMove` **BLOCKS BOTH keyframe lanes**
  (`project-keyframe-plain-policy.ts:214`, `-conditioned-policy.ts:242`), so a
  value there disables keyframe rendering for that Shot;
* `storyboard-shot-plan.ts:39` already carries the invariant that the move must
  never be written there, for that reason.

It now prints **`BLOCKS`** with the reason. The live camera vocabulary is
`STORYBOARD_CAMERA_MOVES`, whose `clipPhrase` has two real pickers and reaches
the motion prompt — the row directly beneath it, correctly green.

### The lesson, which this file has recorded before

Four of five instruments lied on 2026-09-19. This one did not lie in its
reasoning; it lied in its PRESENTATION, which is the same cost. A caveat that
lives only in a docstring is not a caveat a reader gets.


### Motion method, and the swimlanes (2026-09-21)

Item 2 of the owner's audit, and his standing concern that "the 5090 swimlanes
and DGX configurations stay protected".

`components/ltx-motion-capabilities.tsx` is the honest end of this product: every
method is disabled with its reason when the settings do not resolve, a retired
package says so, a saved package the resolver does not recognise says so, a
package/size disagreement says so, there is a reset to project defaults, and the
exact package id is one disclosure away. It resolves to a real `ltxPackageId` and
budget, so the choice reaches the graph.

**The swimlanes hold.** Computed from the shipped host scope rather than read:

| method | rtx5090 | dgx-spark | generic-nvidia |
|---|---|---|---|
| Animate opening image | yes | yes | yes |
| Two subject references (experimental) | yes | yes | yes |
| Reference sheet (advanced experimental) | yes | yes | yes |
| **Cinemagraph (DGX Spark)** | **—** | **yes** | **—** |

Cinemagraph is DGX-only, and its LABEL says so, so a producer on the 5090 never
sees a method their machine cannot run.
`tests/hardware-workflow-conformance.test.mjs` already guards the two declared
sets, and it is in the gate.

### And one placeholder was teaching the fault

`ltx-shot-configuration.tsx` ended its reference-sheet keyframe placeholder with
"**No person.**" A placeholder MODELS the text, and this one modelled a negation
into a prompt that gets bound — the exact thing §8ax measured putting a figure
back into a clean plate. The badge and the explanation still say the lane needs
an empty place, which is correct guidance; only the modelled sentence changed.


## 8bb. THE DIRECTOR WRITES NEGATIONS INTO EVERY SHOT, AND ASKING IT NOT TO ONLY HALF WORKS (2026-09-21)

The owner asked whether the Director and the prompting are actually good. Driven
end to end on one real brief — brief, bible, three directions, choose, panels,
approve, build — the flow WORKS: six shots, coherent, with genuinely useful
warnings of its own (`peopled-but-uncast`, `prose-fights-the-shot-size`).

Then the BOUND prompts went through this repo's own advisories.

### Before: six of six, 18 hits

| shot | fired |
|---|---|
| Vigil at Console | negation "no shadow", "no movement", breathing |
| Signal Begins | negation "no shadow" |
| Signal Humming | negation "no shadow", breathing |
| Hum Through Streets | negation "no shadow", slowly-on-subject, **camera-elsewhere** |
| Dawn Transmission | negation "no wires", breathing |
| Final Stillness | negation "no wires", "no figures", "No wind", "no motion" |

**Not one clean prompt.** And the motion fields — which go to the lane actually
running at cfg 1, where §8ar proved the negative node is pixel-identical dead —
read "No movement", "not pulse", "No change".

### The amplifier

`styleContract.staging` said *"he moves slowly with no shadow"*. That field is
BOARD-LEVEL, so it composed into all six. **One clause, six defective prompts.**

### Why nothing caught it

`applyAdvisories` exists and is good, and runs in FOUR artist-facing editors and
nowhere else. Nothing linted the Director's output as it was written, and no
brain prompt told it to phrase positively — the single existing "never write a
negative" line governed hue words alone. Worse, the panel editor lints a panel's
OWN text, so the `staging` clause was linted nowhere, because it only exists once
composed.

### Asking politely: measured, and it is not enough

The rule went into all seven brain prompts that write such text — directions,
structures, the style contract, the treatment card, panel picture words and
panel motion — with the positive vocabulary spelled out ("the framing holds
steady", "the street runs away deserted").

    before  18 hits across 6 bound prompts
    after   12 hits across 6 bound prompts

A third gone, and **still every shot**. The piece was about silence, and the
writer expresses absence by negating. A 4B writer will not be talked out of it.

**This is not a new discovery in this repo.** `hue-revision` already records the
identical failure in its own words — *"the writer's brief forbids hue and a 4B
writer names it anyway"* — and solved it by VERIFYING IN CODE, with the answer
checked by the same finder that raised the note.

### So: the code half

`storyboardNegationWordsIn` is now a sibling of `storyboardCameraWordsIn`, and
the generate pass REPORTS on both `sketchPrompt` and `motion`, on the same terms
as the camera note and for a stronger reason — a camera word MOVES the shot, a
negation DRAWS THE THING. On the re-run it raised seven notes the producer can
act on.

**Reported, not stripped.** Cutting "no" out of a sentence inverts its meaning,
which is worse than flagging it. Its false-positive scrubber is tested against
ordinary prose — north, note, noise, nose, normal, novel, "nothing but static" —
because an advisory that fires on normal writing is one an artist dismisses
within a day, and that costs the rules that matter.

### What is still open

The remaining half is a RETAKE pass: propose a positive rewrite per offending
field, verified by this same finder, proposed rather than written — exactly the
shape `hue-revision` already has for hues. That is a build, not a patch, and it
is the honest next step rather than something this section claims.


## 8ba. THE SIDE VIEW IS THE WORSE REFERENCE — ON IDENTITY. THE FRAMING CLAIM WAS SEED LUCK, AND IT WAS MINE (2026-09-21)

**This section shipped a wrong mechanism for about an hour. The owner killed it
with one question: "why are the a and b sizes … youtube short ratios?"**

### The error

I rendered the first A/B at **1216x1632 — PORTRAIT**, because I copied the
character reference registry's canvas size, which is correct for a turnaround
plate and wrong for a shot. **Every real shot in the lab project is 1920x1088.**
A portrait 3:4 frame accommodates a standing figure comfortably; 16:9 does not —
so "the Side reference dragged the shot to full body" was measured in the one
frame shape where that drag is cheapest, and in a geometry the product never uses.

### The re-run: same A/B, shipped geometry, two seeds

| seed | arm | framing | face | identity |
|---|---|---|---|---|
| 70707 | FRONT ref | waist up | 128px | **.4198** |
| 70707 | SIDE ref | waist up | 112px | .2935 |
| 424242 | FRONT ref | **full body** | 65px | **.2847** |
| 424242 | SIDE ref | **full body** | 50px | .1732 |

**THE FRAMING CLAIM IS RETRACTED.** At 16:9 both arms obeyed "waist up" on one
seed and both ignored it on the other. The framing follows the SEED, not the
reference. The original portrait cell where only the Side arm went full-body was
one cell of one seed in the wrong aspect ratio, and I published a mechanism from
it.

This is **§8au happening again**, in the same file, eight sections later: a
controlled comparison, a validated instrument, the frames opened — and the
conclusion still about the wrong variable, because the seed was never varied.
§8au's own closing instruction is "before a finding becomes a UI control, run it
on two seeds", and the UI control had already shipped when the second seed ran.

### What actually replicates

**Identity. The front reference wins on BOTH seeds:** .4198 against .2935, and
.2847 against .1732 — gaps of .126 and .111, same direction, same magnitude. The
front reference also holds the bigger face in both pairs (128 v 112, 65 v 50).

Read against §8az's calibration, the front arm on seed 70707 (.42) sits ABOVE the
same-person profile baseline while its Side twin (.29) sits ON it, and the Side
arm on seed 424242 (.17) falls to where a DIFFERENT person reads. Opening them
agrees: the seed-70707 Side render is a visibly younger man with different hair
and a chain that is not in the source.

### The conclusion is unchanged; the reason is not

A still binds exactly ONE view per character, so Side is an alternative to the
front, never an addition — and it is the worse alternative **on identity**,
replicated across two seeds at the geometry the product ships. It does not
"rescue the profile case": the front reference draws a correct profile, and does
it with more of the face intact.

**Do not bind a Side or Back view as a still's identity reference.** That
consequence stands. The framing-leak story behind it does not, and nothing should
cite it.

### The confound, still named

The Side reference was itself generated, one generation from the source. That
belongs to the feature — every Side view this product can make is generated by
the turnaround lane — but it means "a side view is a worse reference" and "a
second-generation reference is worse" are not separated here.

### And a standing instruction for this repo

**Render lab cells at the geometry the product ships.** 1920x1088 for a shot.
A reference-sheet canvas size is not a shot size, and copying one into an
experiment silently changes what the model does with framing.


## 8az. THE PROFILE PENALTY IS THE INSTRUMENT. CALIBRATED, AND THE NUMBERS ARE NOW ON RECORD (2026-09-21)

This file has twice recorded the same question as open — §8q: *"Whether that is
real drift or the instrument (insightface is built for frontal faces and may
simply read a profile lower) is NOT settled here"*, and again at § the
`g10-profile` control: *"Whether the profile penalty is real drift or the
instrument is still unsettled."*

It is settled now, because §8ay produced the known-answer pair it needed: two
characters, each with a frontal photograph AND a true side profile of the same
person in the same clothes, the profile generated from that person's own frontal
by the product's own Side recipe. Same subject is not in question — look at them.

### The calibration

`lib/qa/face_identity.py`, buffalo_l, four images, every ordered pair:

| anchor | candidate | same person? | head angle | similarity |
|---|---|---|---|---|
| A frontal | **A profile** | **yes** | frontal → profile | **.3152** |
| B frontal | **B profile** | **yes** | frontal → profile | **.3426** |
| A frontal | B profile | no | frontal → profile | .1199 |
| B frontal | A profile | no | frontal → profile | .0329 |
| A frontal | B frontal | no | frontal → frontal | .1848 |
| A profile | B profile | no | profile → profile | .1478 |

Head turn measured by `face_census.py`: frontal **0.01**, A's profile **1.43**,
B's profile **8.14** (the ratio runs away once the eyes converge — past ~1 read
it only as "profile").

A and B could hardly be less alike: a man with short dark hair in black denim,
and a woman with long curly hair in a white dress.

### What it means

**The instrument does NOT lose its discrimination in profile. The whole scale
moves down.** Same person still beats different person by .20–.31 at the same
head angle. But a *correct* profile of the *right* person reads **~.33**, where
the same person frontal-to-frontal reads **.84–.91** (§8q's own table).

So:

* **A score near .33 across a head-angle change is a PASS, not a failure.**
* §8q's rule — "do not compare identity across head angles" — is **confirmed**,
  and now has the number behind it: the cross-angle penalty is roughly **.5**,
  which is larger than the entire spread §8q was ranking shots within.
* `g10-profile`'s **.574** is therefore well ABOVE the same-person profile
  baseline. It was recorded as "**.265 of identity gone**". It was a good render.

### What this does NOT overturn

§8am's face-to-face pair scored **.305** — which is, to two decimal places, the
same-person profile baseline. That number is **not evidence of identity loss**,
and it carries a second known confound besides: it was measured on a PAIR with
`max(faces, key=area)`, which this file already records as invalid for two
people (§8am's own closing paragraph).

But the ADVICE built on it still stands, on different grounds. The owner rejected
those frames **by eye**, before any of this was measured, and a profile genuinely
is harder for an AUDIENCE to recognise than a face turned to the lens. "Change
the blocking, not the adjective" survives as craft. What does not survive is the
arithmetic underneath it: **"head orientation is worth ~.45"** is a cross-angle
subtraction this file forbids elsewhere, and it should not be quoted as a
measurement of identity.

### The instrument now says so itself

`face_identity.py` reports `yaw` for the anchor and every candidate, and sets
`crossAngle: true` with the calibration above whenever they differ by more than
0.3. The number is still returned — the ranking within one angle is exactly what
an editor wants, and withholding it would cost that. It is simply no longer
possible to read a profile score as drift without being told otherwise.

Its yaw is the same five-landmark ratio `face_census.py` uses, verified to agree
to the digit on all four images, because two instruments reporting one quantity
under two definitions is how a session ends up arguing with itself.


## 8ay. NOBODY HAS EVER MADE A SIDE VIEW, AND THE REASON IS A CHOICE NOBODY KNEW THEY WERE MAKING (2026-09-21)

The owner asked whether the Side and Back views are needed — "would they even
been used?" The library answers the second half outright.

| character | views present | side | back |
|---|---|---|---|
| Zero | body, headshot | — | — |
| Bandwidth | body, headshot | — | — |
| Zero Digital | body, headshot | — | — |
| Bandwidth Wisp | body, headshot | — | — |

Four characters, months of work, **not one Side or Back view in the library**,
against a lane that ships a recipe per view, a DB `CHECK` constraint, review and
adopt routes, a picker in the still editor, and guided-script copy insisting
"the Full Body comes first, then the Side and the Back".

### Every one of them refuses, for the same reason

`POST /api/characters/[id]/turnaround` on all four:

    the Full Body is uploaded, not reviewed; select it as the source
    in the studio, then say the word again

### Why — and the claim I nearly shipped instead

`characterManagedReferenceImageOne` (`character-source.ts:377`) hands back the
body as Image 1 only if the selected source IS the body, or the body carries
`validReviewedReferenceProvenance` — an adopted managed render. All four
characters' bodies are UPLOADS with no provenance, and all four select their
source from the **headshot**. So the resolver returns the headshot, the turn
guard requires `selectedFrom.view === "body"`, and it refuses.

Reading `app/api/characters/[id]/source/route.ts` I found its refusal text says
*"A current front or headshot reference is required"* and concluded the remedy
was impossible — that the guard demanded a selection the API forbade, and the
whole lane was a dead end. **That was wrong.** `isCharacterSourceView` accepts
`"front" | "headshot" | "body"` (`character-source.ts:68`); only the ERROR
STRING is stale. Walking it through the real routes on a lab copy settled it:

    1  POST /api/characters                       created
    2  POST .../upload  view=body                 changed, sourceSelected false
    3  POST .../turnaround                        REFUSED, as above
    4  PUT  .../source  view=body                 selectedFrom {kind: managed-view, view: body}
    5  POST .../turnaround                        QUEUED side

Five calls. The lane works. The refusal message is accurate and the remedy is
one command.

### So the real finding is the trade nobody is told about

To make a Side or a Back, the character's Source Artifact must be its FULL BODY.
The owner's four all select the HEADSHOT — which is the better identity source,
because a face is the thing identity is measured and conditioned on, and the
headshot carries the most face pixels the library has.

The lane therefore asks the artist to demote their best identity reference in
order to unlock a turnaround, and says none of that. Nobody chose the headshot
over having turns; they chose the headshot, and the turns quietly went away.

**Whether the Side view is worth that trade is a separate, measured question**,
and the answer decides whether this lane is wired properly or deleted. It is not
settled by this section.


## 8ax. A CLEAN PLATE THAT SAYS "NO PEOPLE" GETS PEOPLE (2026-09-21)

The archived Canvas design proposes the IC-LoRA adapters as "Canvas-level
operations on items and locations — relight this location, remove the subject
from this plate". §8aw measured clean-plate doing exactly that to a CLIP. This
is the same adapter on a STILL, which is what Canvas would need.

Every effect graph is `LoadVideo -> SaveVideo`, so three substitutions and
nothing else: `LoadImage -> RepeatImageBatch(9)` makes a still the cheapest
valid clip (LTX wants 8n+1 frames), `LTXVEmptyLatentAudio` stands in for the
source video's audio, and `SaveImage` takes the decoded frames back as a
picture. The sampler, the LoRA and the guide are untouched.

**It works, and it costs 20 seconds** — against 500 s for the same adapter on a
121-frame clip.

### And then it put a man back in the plate

| instruction | result |
|---|---|
| "the same underpass completely empty, **no people**, the wet road and pillars unchanged" | the near man is gone — and **a figure appears walking away down the tunnel** |
| "the same underpass **deserted: bare wet asphalt** running away between the pillars, the lamps lighting an empty road" | **genuinely empty** |

One variable, same seed, same adapter, same plate, same twenty seconds.

That is §8w and §8ad arriving in a lane nobody had tested them in. At cfg 1
there is no negative channel, so "no people" is the word `people`, present in
the prompt — and the adapter obliged.

**The face detector reported ZERO FACES on both.** The injected figure is far
enough away to be a few pixels, so the instrument called the bad plate a clean
one. Only opening the picture separated them, which is the whole of AGENTS.md's
first rule.

### The shipped draft had the bug, five times over

`clip-effects.ts` shipped this as the clean-plate default:

    "...with no people, no humans, no figures, and no body parts such as arms,
     hands or legs anywhere in the frame."

Five negations and a list of body-part nouns. The effect's own hint, one line
above it, already said *"Describe the empty place, not a removal command."*
The draft was contradicting the hint directly above it, and shipping.

All three drafts that carried a negation are now stated positively —
clean-plate, deblur's "no fine detail" and decompression's "no compression
artifacts" — and `tests/clip-effect-drafts-are-positive.test.mjs` runs the
SHIPPED drafts through this repo's own measured advisories, so the rule improves
with the linter rather than beside it.


## 8aw. THE SEVEN CLIP EFFECTS, EACH ON A SOURCE THAT MAKES ITS VERDICT LEGIBLE (2026-09-21)

The seven IC-LoRA adapters were run once before against whatever clip was to
hand, and the results were unreadable. "Restore natural colours" to a colourful
plate is not a test; neither is "remove compression artifacts" from a clean
render. This run pairs each adapter with a source that makes a pass and a
failure look different, and measures the property the adapter claims to change.

| effect | measured | verdict |
|---|---|---|
| **colorization** | saturation 21.6 → 170.7 on a monochrome source | **works** (§8av) |
| **deblur** | sharpness x1.49 and x1.57 at two timestamps | **works** |
| **clean-plate** | the man is GONE; 0 faces detected in every frame, the underpass intact | **works, cleanly** |
| **day-to-night** | mean luma x0.62 and x0.63, shadows cooler, lamps still warm | **fires**, weak test |
| **water-simulation** | rendered; not scored | untested — wrong source |
| **decompression** | sharpness x0.65 — SOFTER | **VOID — wrong source** |
| **pixel-upscaler-x2** | crashes at 544, completes at 704 | **a menu entry that could not run** |

### clean-plate is the strongest result here

Zero faces in every sampled frame, and the road, pillars, lamps and reflections
all intact with the space he occupied plausibly completed. It is also the
adapter the archived Canvas design names — "remove the subject from this plate"
— so the Canvas-level operation that design proposes is not speculative: the
adapter already does the hard part.

### Two arms are VOID, and it is the same mistake both times

`decompression` read SOFTER than its source, on a clean render with no
compression artifacts to remove. `water-simulation` was pointed at an underpass
whose road is already wet. Neither is a verdict on the adapter: both are the
pairing error that voided colorization's first run, repeated by me in the very
run built to avoid it. A valid decompression test needs a genuinely compressed
clip, which this pipeline does not currently produce.

### pixel-upscaler-x2 offered a size that could never work

Submitted at short side 544 it crashes inside the model, every time:

    Error while processing rearrange-reduction pattern
    "b c (d p1) (h p2) (w p3) -> b (c p1 p2 p3) d h w"
    Input tensor shape: torch.Size([1, 1024, 2, 17, 30])

The x2 rearrange halves each spatial latent dimension, so both must be EVEN.
LTX's latent grid is /32, and **544/32 = 17**. 704/32 = 22 and 1088/32 = 34 are
even; 704 was rendered to confirm it rather than inferred, and completed in
640s.

So the menu offered three sizes for this adapter of which one could only ever
fail, and the producer's signal was a crash several minutes into a render. 544
is removed from that effect alone — the others keep it, because they do not
rearrange the latent — and `tests/clip-effect-sizes.test.mjs` now refuses any
offered size that is off the /32 grid, and any ODD latent on an adapter that
halves it.

### The instrument note

Sharpness is measured with `lib/qa/frame_sharpness.py`, which resamples to one
working size first. A bare Laplacian would have compared the resize rather than
the adapter, because **every clip effect on this rig is a downscale** (§8ac):
1920x1088 in, 960x544 out. Its selftest found its own over-strict check and the
limit is recorded rather than widened — valid at or above 960x544, invalid
across that line.


## 8av. COLORIZATION WORKS, AND THE COLOUR WORDS STEER THE WARDROBE (2026-09-21)

Colorization was run once before and given the underpass plate — sodium lamps,
wet orange road, a strongly coloured image. "Restore natural colours" to a
picture that already has them is not a test: the correct output and the input
are the same picture. It went on the invalid list and was never re-run.

Re-run on a source rendered monochrome through the pipeline, so the thing the
effect claims to change actually needed changing.

| | mean HSV saturation |
|---|---|
| the source clip, described as a black-and-white photograph | **21.6** |
| the same clip through `ltx25-ic-lora-colorization` | **170.7** |

**A 7.9x increase, and it looks right.** Identity, framing and background
geometry all held; the lamps came back warm, the grass green, the brick warm
red. The first run's null was the plate's fault, not the effect's.

The monochrome source is itself worth recording: *"A black and white
photograph... Every surface is a shade of grey; there is no colour anywhere in
the picture"* rendered a genuinely grey keyframe (saturation 31) and a genuinely
grey clip (21.6). The still engine honours a medium instruction of that kind.

### The colour words steer, including the wardrobe

The instruction asked for "blue denim" and the jacket came back **blue** — on a
character whose stored description is a BLACK denim jacket. That is the effect
working as designed: the words after COLORIZE choose the palette. It also means
a careless colour list RE-DRESSES the cast, on a lane whose whole promise is
that "subject identity, framing, and background geometry are identical". Name
the colours of the PLACE and leave the wardrobe out of the sentence unless
changing it is the intent.

### Two harness notes, because they cost more than the render

**An effect candidate carries `video` and `state`, never `clip`.** The runner
polled for `clip`, found none, and reported "no colorized candidate returned" on
a run that had completed perfectly — sending the next session hunting a product
bug that did not exist. The sweep now reads `state`/`video` and logs an unknown
state rather than swallowing it.

**And the first attempt measured a 67-byte file.** A dry-run harness had written
its placeholder to the path the real run caches to, so `os.path.exists` was true
and the download was skipped. Stub output now goes to a sandbox and the fetcher
discards an implausibly small cached file.


## 8au. FRAME ROTATION IS SEED-DEPENDENT, AND THE CEILING MAY NEVER HAVE BEEN REAL (2026-09-21)

§8aq's cells all came back level and I attributed it to clause structure — h03
writes the rotation INSIDE the sentence naming the shot, mine appended it as a
trailing assertion. **That hypothesis is refuted by the next two cells**, which
bound h03's exact stored text and changed only the seed.

| cell | text | seed | measured |
|---|---|---|---|
| §8aa's original `h03` | — | 424242 | -15.7 deg |
| `y0-h03-own-seed` | h03's, verbatim | 424242 | **-15.7 deg** |
| `y1-h03-my-seed` | h03's, verbatim | 70707 | **-1.4 deg** |

`y0` reproduces §8aa to the tenth of a degree, so the pipeline is deterministic
and the reconstruction was faithful. `y1` is the same words on the same
composition and is **level**. Opened: one is plainly canted, the other plainly
is not.

**So frame rotation is seed-dependent.** The same instruction rotates the frame
sixteen degrees on one seed and does nothing on another.

### Every level result I recorded tonight used the seed that does not rotate

`r00`, `r20`, `r25`, `r30`, `r35`, `r40`, `x0`, `x1`, `x2` — nine cells, all at
seed 70707. I read them as evidence about angles and then about clause position,
and they were evidence about the seed. §8aq's amendment naming clause structure
is withdrawn here.

### And it puts §8aj's ceiling in doubt

§8aj concluded rotation works at twenty degrees and is **ignored** at forty-five,
ninety and one hundred and eighty. Checking the stored seeds:

    h03-canted-20deg    WORKS     seed 424242
    e01-canted-45       ignored   seed 70707
    e02-canted-90       ignored   seed 70707
    e03-inverted-180    ignored   seed 70707

**The ceiling was measured across a seed change.** The one cell that worked is
the one cell on the rotating seed. That does not make §8aj wrong — it makes it
unattributed, in exactly the way §8aq was, and neither was noticed until the
seeds were read off the stored shots rather than assumed.

`e01`'s exact text was run at both seeds, and **the ceiling is real**:

| cell | seed | measured |
|---|---|---|
| twenty degrees (`y0`) | 424242 | **-15.7 deg** |
| forty-five degrees (`z0`) | **424242** | **-0.2 deg** |
| forty-five degrees (`z1`) | 70707 | 0.1 deg |

Forty-five degrees is level on the seed that rotates twenty. Opened and
confirmed. So §8aj stands on its own terms — the ceiling sits between twenty and
forty-five and is NOT a seed artifact — and the seed effect is confined to
whether an angle inside the working range lands at all.

Both facts are needed to describe the control honestly: **rotation has a real
ceiling below forty-five degrees, AND inside that range it fires on some seeds
and not others.** Either alone would overstate it.

### The methodological point, which is the durable part

A control measured on ONE seed can look like a control and be seed luck. Nothing
in this repo's practice would have caught it: the cells were internally
controlled, the instrument was validated, the frames were opened, and the
conclusion was still about the wrong variable — twice, because I built the
second run on the first run's assumption instead of re-reading the source cells.
**Read the seed off the stored shot before comparing to a recorded result**, and
where a finding will become a UI control, run it on two seeds before believing
it.


## 8at. MAGNITUDE IS CONTROLLABLE BY IMAGE. IT WAS NEVER CONTROLLABLE BY WORDS. (2026-09-21)

This is the fix this repo has named for weeks and never run. It works.

Four measurements said the same thing and all four proposed the same cure:
§8r (no wording holds a framing, 5 of 12), §8v-ii (moves execute as DIRECTIONS
and invent the AMOUNT), §8af (three different numeric asks produced 1.78x, 1.74x
and 1.84x — notation is not parsed), and §8an (the shipped phrases, each already
naming its ending IN PROSE, put nine of eleven requests into one pull-back).
§8s's answer: stop DESCRIBING the destination and SHOW it.

`LTXVAddGuide` takes `frame_idx`, its tooltip says negative values count from
the end of the video, it is installed on this rig, and it is used by **no graph
in this repo**. The mechanism was one node away the whole time.

### The arms, and the prompt says NOTHING about the camera in any of them

That is the point: if a move happens, the END IMAGE caused it.

| arm | last frame guided to | face first → last | target | result |
|---|---|---|---|---|
| control | nothing | 174 → 74 | — | 0.43x, the unguided default |
| **to-wide** | a wide that was actually rendered | 174 → **39** | **37** | **landed** |
| **to-close** | a close-up that was actually rendered | 174 → **363** | **376** | **landed** |

**Measurement qualification (source audit, 2026-09-30):** the runner
`scripts/spike-ltx-last-frame-guide.py` samples its image labelled `last` with
`-sseof -0.3`, approximately 0.3 seconds before the end. These are near-end
face-box widths, not independently verified exact-final-frame measurements.
The target-relative width errors are 5.41% (39 against 37) and 3.46% (363
against 376). They do not measure whole-image error, camera-path error or arc
accuracy. Framing and optical flow instruments exist, but this experiment did
not establish a controlled arc; that requires evidence of intervening viewpoint
changes and background parallax. The original raw artifacts were not recovered
for this audit, so the historical observations below remain bounded by the
recorded method and this experiment's one opening and two targets.

Both within 6% of target, in OPPOSITE directions, from one identical opening
frame. Opened and confirmed: the wide arm ends on a small figure far down the
tunnel; the close arm ends on a face filling the frame. Neither prompt contains
a camera word.

**So the amount is controllable. It simply was never controllable by language.**
Every failure from §8r through §8an was the model being asked to infer a
quantity from prose, and it does not. Given the quantity as a picture, it hits
it.

### What this unblocks

AGENTS.md carries a standing prohibition — *"do NOT offer these as UI controls
until magnitude is solved"* — and §8an confirmed rather than retired it. **This
is the condition that prohibition was waiting on.** A camera control built on a
destination FRAME rather than a destination SENTENCE is the one design measured
to work on this stack.

It also reframes §8as. The destination has to name things in the scene because
prose destinations are resolved badly; an IMAGE destination needs no nouns at
all and is exact.

### What it costs, stated before anyone builds on it

**The graph is not a drop-in.** `LTXVAddGuide` APPENDS the guide as extra latent
frames whose positions are tied to the resolution they were encoded at, and this
template upscales between its two stages. The first attempt failed at stage 2
with `keyframe_idxs holds 2550 tokens, which is not a whole number of 2040-token
latent frames`. It needs `LTXVCropGuides` before the upscaler, a fresh guide
re-encoded at the upscaled resolution for stage 2, and a second crop before the
video decode or the appended frames are rendered as extra video on the end.

**The product has nowhere to get an end frame yet.** Both targets here were
frames this rig had already rendered. A real control needs the artist to supply
or generate one, which is a design question rather than a wiring one — the
storyboard's drawn arrows are the obvious candidate, since §8an just established
that the arrow's current job (picking a generic sentence) does not work.

**One opening, one location, one cast, two targets.** Generalisation is
unmeasured.


## 8as. THE DESTINATION MUST NAME THINGS THAT ARE IN THE SCENE (2026-09-20)

§8ap established that the shipped camera phrases fail from both openings, so the
wording is what fails. Two things distinguish §8v's sentences from the registry's:
§8v writes **"The view"** where the registry writes "The camera", and §8v names
**concrete things in the room** where the registry names an abstract relation.
Four cells, all asking for a tilt up from §8v's own tight opening, each changing
exactly ONE thing from the shipped sentence.

| cell | sentence | face | what happened |
|---|---|---|---|
| `w0-8v-verbatim` | "The view tilts upward from him to **the concrete ceiling and the lamps burning above**." | 206 → 136 | **a real upward move** — the camera drops low and looks up, ceiling filling the top of frame |
| `w1-shipped` | "The camera tilts slowly upward and holds, ending on **what stands above the opening frame**." | 206 → 38 | **pull-back** — a tiny figure far down the tunnel |
| `w2-view-noun` | the same, but **"The view"** | 206 → **37** | **pull-back, identical to `w1`** |
| `w3-concrete-end` | "The camera tilts slowly upward and holds, ending on **the concrete ceiling and the lamps burning above**." | 206 → 155 | **a real upward move**, like `w0` |

### The noun is irrelevant

`w1` and `w2` differ by one word and came back at **0.18x and 0.18x**, with the
face displaced by the same +0.09 of frame height. "The view" against "The
camera" changed nothing measurable. That kills the cheapest candidate fix, and
it is worth having killed: it was a one-word change across a registry and would
have looked like progress.

### The concrete destination carries the whole effect

`w0` and `w3` both name the ceiling and the lamps, and both produced a genuine
upward-looking camera move. `w1` and `w2` both say "what stands above the
opening frame" and both collapsed into the default pull-back. The split is
clean, two against two, on a single clause.

**So the destination has to be furniture the model can find in the picture.**
"What stands above the opening frame" is a relation; "the concrete ceiling and
the lamps burning above" is a thing.

**CORRECTED 2026-09-22 — see §8bo.** The advice above replicated on two moves and
two seeds and stands. The sentence that followed it here — "the model does not
resolve the relation and falls back on its default" — did NOT replicate and is
withdrawn. No cell in the replication pulled back. The model RESOLVES the
relation and DRAWS IT: "ending on what stands above the opening frame" produced a
man standing in an aperture cut into the concrete ceiling, at two independent
seeds, where the concrete phrasing produced none. That is §8ag's law (the model
ADDS, it does not TRANSFORM) operating inside a camera clause, and it makes an
abstract destination a HAZARD rather than merely a weak instruction. The `206 ->
136` figure in the table above also failed to reproduce on this opening; do not
quote it.

### What this costs, and it is not small

**A generic registry cannot hold this answer.** `STORYBOARD_CAMERA_MOVES` has
one sentence per move for every shot in every location, and the fix requires
naming what is actually in THIS room. The camera sentence has to be composed per
shot against the location, which is work the Director is already positioned to
do — it has the scene — and which the current architecture does not do at all.

Note also what "executes" means here. Neither `w0` nor `w3` is a pure tilt: the
camera goes LOW and looks UP rather than pivoting in place, so the face rides UP
the frame (-0.17 and -0.16) where a pure tilt would push it down. The
instruction is honoured in its destination and not in its mechanism. The
analysis script's own two-number heuristic labelled both "pulled back instead"
and "held", and opening the strips overturned both labels — which is the third
time in one night that a grader and not a render was the thing that was wrong.


## 8ar. THE NEGATIVE SLOT IS DEAD, AND LTX2_NAG IS NOT (2026-09-20)

§8w has stood since this morning marked **UNMEASURED**: node 1008 of
`ltx25-i2v-two-stage.json` is a negative `CLIPTextEncode`, wired through
`LTXVConditioning` to the `negative` input of both `CFGGuider`s, and permanently
empty; and at `cfg = 1` the guidance collapses to the conditional prediction, so
filling it should change nothing. That is algebra, and this repo has been wrong
about exactly that kind of reasoning before.

Three arms, identical seed, start image, prompt, resolution and length. The
prompt says NOTHING about the camera, so the drift measured is the model's own
default — the thing a working negative ought to be able to suppress.

| arm | node 1008 | face first → last | ratio |
|---|---|---|---|
| control | empty, as every Cockpit clip runs today | 174 → 74 | 0.43x |
| **negative** | **carries a strong camera-motion negative** | **174 → 74** | **0.43x** |
| nag | empty; `LTX2_NAG` patches the model with that text | 174 → 110 | **0.63x** |

### The negative slot is dead, and now by render rather than by algebra

**Control and negative are PIXEL-IDENTICAL** — maximum channel difference 0 and
mean 0.000 on both the first and the last frame, and indistinguishable when
opened side by side. A strong negative in the slot the graph already provides
changed not one pixel.

So §8w loses its UNMEASURED marker and keeps its conclusion: **do not ship a
negative-prompt slot bound to node 1008.** It would be a dial the artist can
turn that cannot move anything, which is worse than no dial.

### LTX2_NAG gives this stack a real negative channel

The NAG arm differs from the control substantially — mean 28.6 on the last
frame — and it cut the default drift roughly in half: 0.43x to 0.63x, where 1.00
is a held framing. Opened: the subject is visibly larger at the end, the camera
having retreated much less far.

That is the first thing found on this stack that reduces the camera's default
drift at all. No wording does — §8r across twenty-two clips, and §8an where even
"drifts almost imperceptibly, ending almost where it began" arrived as a 0.42x
pull-back. It is NOT a hold, and it should not be sold as one.

### Two honest qualifications

**NAG changes the FIRST frame too** (mean 1.696), and the first frame is
supposed to be the conditioned start image. Negative guidance without cfg acts
on the whole sample, so it is not a targeted camera control — the grade shifts
visibly as well. Anything built on this has to account for that.

**The control did not reproduce §8an's 0.57x**, landing at 0.43x. The arms here
run the raw template rather than the Cockpit's `upscaled-2x` budget, and the
positive differs slightly. The three-arm comparison is internally controlled and
stands; the cross-run number does not, and is not quoted as one.


## 8aq. A ROTATION CLAUSE APPENDED AS A TRAILING SENTENCE DOES NOTHING (2026-09-20)

Six keyframes, one location, cast, seed and composition, varying only the angle
asked for. Measured with `lib/qa/frame_rotation.py` — structure-tensor
orientation, validated the same evening by rotating a real frame through known
angles and recovering them to within 1.6 degrees — and then **opened**.

| asked | measured | confidence |
|---|---|---|
| none (control) | -0.0 deg | .223 |
| 20 deg | **-0.0 deg** | .219 |
| 25 deg | -0.1 deg | .223 |
| 30 deg | -0.0 deg | .221 |
| 35 deg | -0.1 deg | .224 |
| 40 deg | -0.1 deg | .220 |

**Every cell arrived perfectly level, including twenty.** The frames were opened
side by side and are indistinguishable from the control. The instrument is not
the problem: it recovers synthetic rotations of this exact scene to within 1.6
degrees, and it reads the control at zero as it should.

### This did not reproduce §8aa, and §8aa explains why in its own text

§8aa asked for twenty degrees and measured 16.2. But `h03` did not carry only
the number. Its clause also said *"the row of pillars and the line of the road
run diagonally from the lower left to the upper right corner"* — naming WHAT
should be diagonal. §8aa proposes exactly this follow-up: *"a phrasing that
gives the rotation without naming the room's geometry is the obvious next
test."*

That test is what ran here, unintentionally, and it returned zero at five
different angles.

### CORRECTION, later the same night: §8aa STANDS, and this run is mine

The three clause-variant cells were rendered — the number as a word with no
geometry, the geometry with no number, and BOTH. **All three arrived level**,
including the one meant to carry both of h03's clauses. That is the fourth
outcome the experiment named in advance: a reproduction that fails on its own
control is unreadable, not a correction.

Then the free check that should have come first. §8aa's OWN keyframes, measured
with the structure-tensor instrument:

| cell | §8aa recorded | re-measured tonight |
|---|---|---|
| `h03-canted-20deg` | 16.2 deg | **-15.7 deg** |
| `g09-canted` | -1.2 deg (nothing) | -0.2 deg |
| `e01-canted-45` | level | 0.1 deg |
| `e02-canted-90` | level | -0.1 deg |

Two independent instruments agreeing on four cells. **§8aa's rotation is real**,
and the Hough false negative that started this was the instrument rather than
the render.

So what failed is my reconstruction, and reading h03's ACTUAL stored instruction
shows why — the difference is structural, not lexical:

    h03    "A shot of the man ... from the chest up WITH the whole frame rotated
            twenty degrees clockwise, SO the row of pillars and the line of the
            road run diagonally ... AND the horizon is clearly tilted."

    mine   "[a long composition]. The whole frame is rotated twenty degrees
            clockwise."

h03 carries the rotation INSIDE the sentence that names the shot, as a property
of it, with two reinforcing clauses. Mine appends it as a separate trailing
assertion after a longer composition. I treated those as the same instruction
and they are not. **Where a clause sits may matter as much as what it says** —
which, if it holds, is a far more useful fact than the rotation ceiling this run
set out to find. Two cells are queued: h03's exact stored text at its own seed,
and at mine.

### What is established, and what is not

**Established:** on this composition, the rotation number ALONE produces no
rotation at 20, 25, 30, 35 or 40 degrees. That is a validated instrument and six
opened frames.

**Not established:** which clause in h03 carries its rotation. That question is
untouched, because the cells meant to answer it did not reproduce h03 at all.
§8aa's headline is NOT in doubt — see the correction above — and §8af keeps its
example.

**Until those land, do not quote a rotation ceiling from this run.** The open
interval §8aj left between 20 and 45 degrees is NOT closed by it, because the
cell that was supposed to anchor the scale to §8aa came back at zero.


## 8ap. IT IS THE WORDING, NOT THE FRAMING (2026-09-20)

§8an left one question open and it was the expensive one. The shipped camera
phrases collapsed from a house-rule opening, while §8v got eight of ten moves
executing on the same location and cast. Two things differed — the WORDING and
the OPENING FRAMING — and if it was the framing, then §8ak (frame so the ground
is visible) and the camera menu were in direct conflict, each correct alone.

So the twelve phrases were re-run from §8v's own opening. The keyframe was
verified **byte-identical in pixels** to the one §8v measured (206px face, same
box to the pixel), and the motion prompts are byte-identical to §8an's. The only
thing differing between the two arms is the start image.

| move | house 174px | tight 206px | |
|---|---|---|---|
| static (no sentence) | 0.57x | 0.48x | same |
| static-sway | 1.26x | 1.10x | same |
| push-in | 2.16x | 2.09x | same |
| descent-push-in | LOST | LOST | same |
| pull-back | 0.21x | 0.18x | same |
| crane-pull-back | 0.10x | 0.11x | same |
| **pull-back-stops** | **0.21x** | **0.18x** | same |
| **lateral-tracking** | **0.18x** | **0.17x** | same |
| **tilt-up** | **0.22x** | **0.18x** | same |
| crane-tilt-up | LOST | 0.12x | instrument boundary; both are huge pull-backs |
| tilt-drift | 0.32x | 0.28x | same |
| **micro-drift** | **0.42x** | **0.51x** | same |

**Eleven of twelve behave identically from the two openings.** The twelfth
differs only in whether the face stayed above detection size. Opened and
confirmed: the tight arm's "sideways track" retreats straight down the tunnel
with the symmetry perfectly preserved, and "almost imperceptibly, ending almost
where it began" goes from head-and-shoulders to a full figure.

### What this settles

**The opening framing is innocent, and §8ak is not in tension with the camera
menu.** The house framing rule stands unqualified. That was the outcome worth
paying a GPU hour to rule out, because the alternative was a product decision
between two rules that are each independently correct.

**The generic shipped WORDING is what fails**, and that is a fix we can make
rather than a trade-off we have to choose.

### The shape of the failure, now that framing is excluded

Graded against what each sentence promises rather than merely which direction
the face moved:

    executes     push-in, pull-back, crane-pull-back          3
    collapsed    static-sway, pull-back-stops, lateral-
                 tracking, tilt-up, tilt-drift, micro-drift   6
    lost         descent-push-in, crane-tilt-up               2

**Only moves that travel toward or away from the subject work at all.** Every
move whose point is that the framing should NOT change much — a sideways track,
a tilt, a slight drift, an almost-imperceptible one — arrives as a pull-back.
And the three that work have no magnitude control: the push-in reaches 2.1x and
the pull-backs 0.10x-0.21x in five seconds.

### A grading note that matters more than it looks

The first pass of this grading asked only whether the face got bigger or
smaller. It scored the sideways track that retreated backwards as a SUCCESS —
it moved outward, and outward was not forbidden — and reported 9 of 11 executing
on data that says 3. A direction test cannot grade a move whose whole point is
that the framing should not change. The published table would have been exactly
wrong, from correct measurements, because of the grader.

### What to do about it

§8v's sentences name CONCRETE things in the scene ("from him to the concrete
ceiling and the lamps burning above"); the registry's name abstract ones
("ending on what stands above the opening frame"). §8v also writes "The view"
where the registry writes "The camera", on the same stack where §8t watched a
camera noun become a drawn object. Which of those carries the effect is the next
test, and it is four cells.

If it turns out to be the concrete nouns, a generic registry cannot hold the
answer at all — the camera sentence would have to be composed per shot against
the actual location, which is work the Director is already positioned to do.


## 8ao. THE PICKER DOES NOT WIN BY BEING LAST (2026-09-20)

The owner's requirement: *"we should have 100% options that the UI can provide
in the menu, and we should 100% prevent any camera prompting in descriptions
from breaking it."*

`composeStoryboardMotionPrompt` puts the artist's motion text first and the
picker's sentence LAST, and the whole arrangement assumes last wins.
`ltxCameraDirective` in `prompt.ts` was written in July for exactly that reason
— its commit message reads *"make the camera-move picker authoritative (was
averaged away by prose)"* — and it has had zero callers since its picker was
deleted in August. Nobody has ever verified the ordering does anything.

Two cells, the same keyframe and seed as §8an, each carrying BOTH a pull-back and
a push-in sentence, in the two orders:

| cell | sentences | result |
|---|---|---|
| `n02-push-in` | push-in alone | **2.16x**, in |
| `n04-pull-back` | pull-back alone | **0.21x**, out |
| **`n12-pull-then-push`** | pull-back, **then push-in LAST** | **0.28x, OUT** |
| **`n13-push-then-pull`** | push-in, **then pull-back LAST** | **0.21x, out** |

Both strips opened: both are clean, steady pull-backs, and neither pushes in at
any point. **`n12` put the picker's sentence last and the picker lost outright.**

### What this does and does not establish

It does not separate *"pull-back beats push-in"* from *"two camera sentences are
not parsed, so the model falls back on its default"* — both predict this result,
and §8an found that same pull-back sitting under nine of eleven unparsed phrases,
which makes the default explanation the more likely one. Separating them needs a
conflict between two NON-default moves.

The product answer is the same either way: **ordering is not a guard.** A camera
move typed into a motion box breaks the picker, and appending the picker's
sentence afterwards does not rescue it. The owner's "100% prevent" cannot be met
by composition order, which is the only mechanism currently attempting it.

### What shipped

A `camera-elsewhere` advisory, in a new `SUBJECT_MOTION_RULES` set used ONLY
where a separate camera control owns the move — the storyboard panel's Motion
box, whose own hint already said *"leave the camera out; the arrow carries it"*
with nothing checking. It deliberately does NOT fire on the shot card, where the
motion prompt is the only box and camera language is exactly what belongs in it.

An advisory is the honest ceiling here. Stripping camera words would rewrite the
artist's sentence, which AGENTS.md forbids; a refusal would block a legitimate
render. The artist owns the words, so the artist gets told.


## 8an. THE SHIPPED CAMERA MENU DOES NOT DELIVER THE MOVE IT NAMES (2026-09-20)

Twelve clips, one project, one location, one cast, one seed, and an opening
keyframe that is **byte-identical in pixels across all twelve** (verified: max
channel difference 0). The only thing that differs is the camera sentence, taken
from `STORYBOARD_CAMERA_MOVES` — the live registry with two real pickers —
rather than retyped. Each cell submits what the product submits: a constant
subject line, then the phrase.

Opening framing is the house rule (§8ak): chest-up at 174px, frontal, wet road
running away on both sides.

| cell | what the phrase asks for | face first → last | ratio |
|---|---|---|---|
| `n00-static` | **nothing — no camera sentence at all** | 174 → 100 | 0.57x |
| `n01-static-sway` | the handheld phrase, measured 0.97x in §8af | 174 → 219 | **1.26x** |
| `n02-push-in` | push in, subject larger | 174 → 376 | **2.16x** |
| `n03-descent-push-in` | push in while descending | 175 → — | **SUBJECT LOST** |
| `n04-pull-back` | pull back, subject smaller | 174 → 37 | 0.21x |
| `n05-crane-pull-back` | pull back and rise, subject small below | 174 → 18 | 0.10x |
| `n06-pull-back-stops` | **a SHORT pull-back that STOPS, "a little smaller"** | 174 → 37 | **0.21x** |
| `n07-lateral-tracking` | **track SIDEWAYS, new ground at the leading edge** | 174 → 31 | 0.18x |
| `n08-tilt-up` | **TILT UP, ending on what stands above** | 174 → 38 | 0.22x |
| `n09-crane-tilt-up` | rise and tilt up | 174 → — | **SUBJECT LOST** |
| `n10-tilt-drift` | **drift SLIGHTLY upward and settle** | 174 → 55 | 0.32x |
| `n11-micro-drift` | **drift ALMOST IMPERCEPTIBLY, end almost where it began** | 174 → 73 | 0.42x |

### Nine of eleven collapsed into the same pull-back

Every strip was opened. `n07` asked to track sideways and retreats straight
backward down the tunnel with the symmetry perfectly preserved — the one thing a
lateral track cannot do. `n08` asked to tilt up and instead pulls back with the
subject fully in frame at the end, where a real tilt would take him out of the
bottom. `n11` asked to end *almost where it began* and goes from chest-up to a
full figure drifting off to frame right.

This is §8af's signature exactly: **the uniformity is the proof.** A short
pull-back that stops, a sideways track, an upward tilt, a slight drift and an
almost-imperceptible drift are five different requests, and they produced one
move. They were not approximated. They were not parsed, and the model fell back
on a default.

`n06` is the sharpest single cell: it asks for a SHORT pull-back that STOPS with
the subject *a little* smaller, and lands on **0.21x — identical to the full
pull-back in `n04`**, to two decimal places. The words "a short distance",
"stops" and "a little" contributed nothing at all.

### Naming the destination does NOT solve magnitude

This was the experiment's whole point. Every phrase in this registry names its
ending — "and holds, the subject now larger and closer", "settles with the
subject now smaller", "ending on what stands above the opening frame" — and a
test enforces it (`storyboard-board-types.test.mjs`). That is precisely the
destination fix §8r-ii proposed, written in prose.

It does not work. **AGENTS.md's "do NOT offer these as UI controls until
magnitude is solved" is CONFIRMED, not stale**, and the confirmation is stronger
than the original: the prohibition was written when the failure was overshoot,
and the failure is now that the move itself is frequently not the one asked for.
Only first-and-last-frame conditioning (§8s) remains untried.

### "SUBJECT LOST" is two different failures, and one of them invents a building

`n03` and `n09` both report no measurable face in the final frame, and they got
there by opposite routes. `n03-descent-push-in` pushed in until the top of his
head left the top of the frame — genuinely out of shot. `n09-crane-tilt-up` did
the opposite: an enormous pull-back that left him a tiny figure far down the
tunnel, still fully in frame and simply too small for any detector. Reporting
both as "lost" is true of the instrument and misleading about the picture, which
is why both strips were opened.

`n09` also re-confirms §8r's world invention, more strongly than the crane that
first showed it: the final frame has a **brick-and-stone facade across the end of
the underpass that does not exist in the location reference.** The plate
conditions the opening framing only, so a move large enough to travel past it
gets a world the model makes up. That is a second, independent reason to keep
these moves bounded, and it is invisible in any face measurement.

### The two cells that did move as asked, overshot

`n02` is a real push-in and lands at 376px — a close-up, which §8ak says reads
pasted, reached from a house-rule opening in five seconds. `n03` pushed until the
head left the top of frame. The push-in family is the one thing this registry
delivers, and it delivers too much of it.

### The control is the cleanest statement of the underlying problem

`n00` carries NO camera sentence whatsoever and still moved: 174 → 100px, a 43%
pull-back. This is the strongest form of "the model is trained to move the
camera" measured so far — not that stillness is hard to ask for, but that the
camera moves substantially when nothing about it is said at all.

### Why this disagrees with §8v, and what to test next

§8v measured eight of ten named moves executing correctly on this same location
and cast — a real orbit, a pan that ended on a pillar, a tilt that ended on bare
ceiling. Two things differ here: the WORDINGS (§8v's were scene-specific, "the
view tilts upward from him to the concrete ceiling and the lamps burning above";
these are generic, "ending on what stands above the opening frame") and the
OPENING FRAMING (§8v opened on head-and-shoulders filling the frame; this opens
chest-up at 174px, per the house rule adopted after §8v was measured).

§8r-ii already measured the same sentence spanning 0.43x to 1.62x from nothing
but a change of opening framing, which makes framing the leading suspect — and
would mean the house framing rule (§8ak) and the camera menu are in direct
tension, each correct alone. That is the next cheap test: these same eleven
phrases from §8v's tight opening.

**Until then the camera menu should not be presented as a control that delivers
the named move.** The registry is not wrong in grammar; it is unverified in
effect, and on the framing the product now recommends it is mostly wrong.


## 8am. THE BLOCKING BEATS THE ADJECTIVE: HOW A PAIR ARE TURNED IS WORTH .45 (2026-09-20)

§8al left one question open, and it was cheap: is a 110px face bad because it
is 110px, or because both people are in profile? Four cells, one loft, one pair,
one seed, every cell held at `p01`'s rejected face size. The ONLY thing varied is
how the two of them are turned.

| cell | staging | head turn | face | Zero | **Bandwidth** |
|---|---|---|---|---|---|
| `q00-face-to-face` | reproduces `p01` | profile / past | 101 / 99px | .432 | **.305** |
| `q01-three-quarter` | "turned three-quarters", still facing each other | profile / past | 121 / 102px | .529 | **.301** |
| `q02-both-to-camera` | side by side, both facing the lens | **0.05 / 0.05** | 127 / 115px | .831 | **.743** |
| `q03-ots-at-depth` | over-the-shoulder, far one to camera | past / **0.35** | 150 / 110px | .379 † | **.528** |

† Zero is the FOREGROUND shoulder in `q03` — the back of his head is all that
is in frame, so .379 is the correct reading of a correct shot, not a failure.

### The result

**At a fixed face size, turning the pair toward the lens is worth about .45.**
Bandwidth goes .305 → .743 at 115px against 99px — a marginally BIGGER face in
the losing cell. Over the same ~110px neighbourhood §8y's shot-size ladder moves
identity by a few hundredths. Head orientation dominates it completely.

### The part that matters more: the obvious fix is dead

`q01` asked for exactly what §8al proposed and what the first draft of the
`profile-pair` advisory told artists to write — *"both turned three-quarters
toward the lens, looking at each other"*. It scored **.301** against the profile
cell's .305, and the measured head angle did not move (1.19 / past profile,
against 1.23 / past). Not a partial win. Nothing.

Two people an arm's length apart looking at each other **are** in profile. That
is geometry, and the model honours the geometry it was given over the adjective
describing it. This is the same shape as §8ab and §8ag: the model composes what
the words DESCRIBE, and loses the modifier that contradicts it.

So the control is the BLOCKING, and only the blocking. Two measured stagings:

* **side by side, both facing the lens** — .743 / .831, both heads frontal
* **over-the-shoulder, the far one turned to camera** — .528 at 110px

### What it changes

* §8al's uncanny band is a SYMPTOM, not the cause. 110px is fine frontal.
* §8ak's "go wider" still holds for the pasted-on read, but it is no longer the
  first lever for a two-hander. Turn them first, then go wide enough for ground.
* The `profile-pair` advisory now flags the dead three-quarter phrasing too,
  because it is precisely what an artist writes after being warned about profile.

### Two instrument notes, both load-bearing

**`face_box.py` and `face_identity.py` both take `max(faces, key=area)`.** That
is right for the single-subject panel they were built for and silently wrong on
a pair: on `q00` the box tool reported the woman at 99px and on `q01` the man at
121px, which reads as a 22% gain from an instruction change and is two
measurements of different people. `lib/qa/face_census.py` (added here) returns
every face, left to right, and `pair_identity` scores each against BOTH anchors
and assigns by best match — all ten assignments in this table were unambiguous.

**This is very likely why §8al found `p01` and `p02` unseparable.** A
largest-face identity score on a two-hander can compare the wrong person to the
anchor entirely. The owner was not out-performing the instrument; the instrument
was answering a different question. Re-measured per-face, `p01`'s Bandwidth is
.275 against Zero's .523 in the same frame — a split the single number hid.

**Head turn is measured, and the measure was validated first.** Yaw is the nose's
offset from the eye-to-mouth midline over inter-ocular distance. Checked against
known answers BEFORE use: `g02-full`/`g04-medium`/`g05-close` (frontal, at 103,
205 and 295px) read 0.01 / 0.00 / 0.00, and `g10-profile` — §8y's own -.265
cell — reads 1.28. No overlap, and the separation does not drift with face size.
Past ~1.5 the landmark fit degrades and the number is reported as "past profile"
rather than as a quantity.

## 8ak. "GREENSCREEN" IS SUBJECT DISTANCE. FRAME SO THE GROUND IS VISIBLE. (2026-09-20, owner)

**The owner's diagnosis, and it is better than mine:** *"no shots should just be
headshots... it should be waist up... this way they can be positioned deeper
into the location... that is the key, deeper into the location at the right
distance."*

### The evidence was already on disk

Same character, same location, same seed, only the framing differing:

| cell | face | reads |
|---|---|---|
| greenscreen control (tight OTS) | 288px | **pasted** |
| `g05-close` | 295px | **pasted** — the same fault at the same tier |
| `g04-medium` (waist up) | 205px | standing IN the underpass |
| `g03-cowboy` (mid-thigh) | 167px | better still |
| `h12-thru-foreground` | small, deep | **fully integrated** |

### THE MECHANISM, which is sharper than "waist up"

**At 288-295px there is NO GROUND between the lens and the subject.** You cannot
see where they are standing, so they float in front of the place rather than
stand in it. From about 205px down, floor appears in front of them — and floor
is what puts a person in a room.

So the rule is **frame so the ground they stand on is visible.** Waist-up is the
practical form of it, and it is FREE: §8y's ladder puts the knee at 205px, so
295 → 205 costs .058 of identity and buys the whole location.

### THIS SUPERSEDES THE LIGHTING HYPOTHESIS, AND THE TEST THAT CHASED IT

§8ad's greenscreen A/B ran six arms varying lighting, atmosphere, contact and
depth cues — and **every arm held the tight over-the-shoulder framing.** I kept
the cause constant and perturbed the symptoms, which is why the minimal edit
changed almost nothing and why the whole matrix was low-signal. Fifth
test-design error of the day, same shape as the other four: a probe the setup
could not answer.

The shared-light arm may still help at a given framing. It is not the fault.

### CONFIRMED ON THE SHOT TYPE THAT CAUSED THE COMPLAINT

The evidence above is from singles. This is the two-hander, which is where the
complaint lives. Same loft, same pair, seed 424242, one shared window-light
clause; only the framing clause differs, and every clause is taken from §8u's
proven ladder rather than invented.

| cell | face | reads |
|---|---|---|
| `p00-tight-ots` | 194px | **pasted** — brick fills the frame behind her, no ground anywhere |
| `p01-waist-up` | **109px** | **fixed.** Concrete floor runs toward the lens; both stand in the loft |
| `p02-mid-thigh` | 86px | fixed, with the worktable beside them and the room around |
| `p03-full-foreground` | 47px | deepest and integrated, but they are figures rather than characters |

**The pasted read disappears at `p01`, the moment floor appears in front of
them**, and the mechanism is visible: `p00` has brick behind her and no ground;
`p01` has concrete running to the camera, the table at a believable distance,
and real depth through the window.

`p01` and `p02` are both right. `p01` is the default — faces legible at 109px
and the whole room kept. `p02` suits a two-hander where the space matters more
than the faces. `p03` is too far.

**One caveat worth carrying:** these landed WIDER than the wording asked for.
"From the waist up" produced 109px where §8u's single measured 205px, so a
two-hander pushes the camera back further than the same words do on one person —
presumably because two people must both fit. The rule holds; the clause needs
tightening if you want them nearer.

### What it changes

- **House rule for two-handers and singles alike: waist up or wider**, unless a
  close-up is the deliberate point of the shot.
- A close-up is then a CHOICE with a stated cost, not a default.
- `h12`'s foreground occlusion stacks with this rather than competing: ground in
  front, something dark and soft at the edge, subject in the gap.
- It also explains the original complaint — "these are too close for a char and
  location, it looks [completely] greenscreen" — which named the cause in the first
  sentence, months before any of this was measured.

## 8ac. THE MODEL PROTECTS THE FACE, AND THAT PREDICTS WHAT WILL FAIL (2026-09-20)

Collecting every failure of the day in one place produces a pattern that none of
them showed alone.

**Three attempts to hide the face, three refusals:**

| cell | wording | face luma | frame luma | result |
|---|---|---|---|---|
| `g11-silhouette` | "reads as a **dark shape** rimmed with light" | 127.4 | 56.2 | fully lit face |
| `h04-two-stops-under` | "**exposed two stops under**... face and jacket fall to near-black" | 137.8 | 64.9 | rim light appeared, face stayed lit |
| `h10-silhouette-door` | "**lit hard from behind** so he reads as a black shape in a bright rectangle" | 139.6 | 73.5 | lit figure standing in a bright doorway |

In all three the face is BRIGHTER than the frame around it, which is the exact
inverse of what was asked. `h04` is the only partial: a hard rim did arrive,
but the face never went down.

**Two attempts to shoot up at a standing figure, two refusals** (§8u, §8v):
"a low shot looking up at him from near the wet road" returned an ordinary
eye-level medium, and "sink low and look up at him" made the camera RISE.

**Now the contrast that makes it a pattern rather than a list.** Everything the
model refused concerns the FACE. Everything it accepted concerns the camera or
the world:

| asked | result |
|---|---|
| rotate the frame twenty degrees | **16.2 degrees** (§8aa) |
| put the lens a few centimetres above the road, on a BOOT | **landed** (§8ab) |
| arc, crane, pan, tilt, track, push, pull | **all executed** (§8v) |
| six shot sizes from 36px to 409px of face | **6/6 exact** (§8u) |
| erase two people from a room | **done, with the occluded geometry rebuilt** (§8z) |
| relight a corridor from day to night | **done, geometry intact** (§8z) |
| **darken the face** | refused, three ways |
| **look up at a standing person** | refused, two ways |

**THE LAW, stated as a prediction rather than a theory.** This model has a
strong prior toward presenting a human subject legibly: face visible, face lit,
camera at or above eye level. It will do drastic things to the camera, the
lighting of the ROOM, and the contents of the frame, and it will not do things
whose purpose is to obscure or de-emphasise a face.

Useful because it is predictive. **Before rendering, ask whether the shot's
point is to hide the face.** Silhouettes, heavy underexposure of a person,
extreme low angles on a standing figure, and faces turned fully away are all
likely to come back legible and lit. Budget for that, stage it differently
(h05 shows a ground-level lens works fine when the subject is an OBJECT), or
accept the shot will need a different approach than a prompt.

**ANSWERED THE SAME DAY, AND IT IS THE BEST VERSION OF THE ANSWER.** Three
cells, identical location, seed and backlight staging, only the SUBJECT
changing:

| cell | subject | frame luma | darkest 20% | result |
|---|---|---|---|---|
| `y01-obj-silhouette` | a boot | 67.3 | 19.0 | **clean silhouette** |
| `y02-back-silhouette` | **a person, seen from directly behind** | 48.8 | **7.0** | **PURE BLACK SILHOUETTE** |
| `y03-hand-silhouette` | a hand | 59.0 | 16.0 | **clean silhouette** |

`y02` settles it. A PERSON rendered as a pure black shape — head and shoulders
against the lit underpass, the deepest black of the three — from the same model
that refused three times to darken a face. **The prior is FACE protection
specifically. It is not about people, and it is not about silhouettes.**

**What this makes available.** Every dark, moody insert is possible as long as
the face is out of frame: backs, hands, boots, figures in doorways seen from
behind, reflections. The only shot that cannot be had is a silhouette of someone
FACING THE LENS. Stage around the face rather than abandoning the look.

**And a nuance on negations.** `y02`'s instruction also said "His face is not in
frame at any point" — a negation, which §8ad says injects — and the face stayed
out of frame. It worked because "seen from directly behind, his back to the
lens" is a POSITIVE instruction that settles the framing on its own; the
negation was redundant and the camera position did the work. Compare `h08`,
where "a shot of the wet road surface only" positioned nothing, the negation was
carrying the whole exclusion, and the body duly appeared. **A negation is
harmless beside a positive framing that already excludes the thing, and fatal
when it is the only exclusion.**

## 8z. THE IC-LoRA EFFECTS RUN, AND EVERY ONE OF THEM DOWNSCALES YOUR CLIP (2026-09-20)

**First execution of any Creative Lab clip effect on this machine.** All seven
are offered by the Spark; five ran, two refused on a size error that was mine.

### 8z-1. THE HEADLINE: an effect returns a SMALLER video than you gave it

| effect | source | result |
|---|---|---|
| `clean-plate` | 1920x1088 | **992x576** |
| `day-to-night` | 1920x1088 | **768x448** |
| `colorization` | 1920x1088 | **960x544** |
| `deblur` | 960x544 | 960x544 |
| `decompression` | 1920x1088 | **960x544** |

The requested `shortSide` is the OUTPUT size, not a working size. Four of five
passes halved the clip's resolution. **Applying an effect to a finished master
is a destructive operation**, and a "restoration" effect that hands back half
the pixels it was given is worse than no effect at all.

And you cannot simply ask for the master's size. Both refusals were exactly
that attempt:

> "This clip is 241 frames; at 1088px one pass fits only 25 frames (0.5 s) with
> the memory headroom kept, too short to cut it into windows. Choose a smaller
> size."

So on this hardware the effects are only runnable at sizes well below the master
resolution, which means **every effect is currently a downscale**. Any UI that
offers these must say so, or must re-upscale afterwards and own that cost.
(The refusal is the window planner doing arithmetic, not a residency-guardian
hold; it names the fix and a smaller size is the correct response.)

### 8z-2. THE DOWNSCALE CONFOUNDED MY FIRST READING, AND I NEARLY PUBLISHED IT

Laplacian variance rises when an image is downscaled — the same detail packed
into fewer pixels. Comparing a 1920x1088 source against a 960x544 result
therefore reports a sharpness "gain" that is pure resampling. Measured again
with the source downscaled to the result's own size first:

| effect | src @ result size | result | ratio | honest verdict |
|---|---|---|---|---|
| `deblur` | 139.4 | 402.0 | **2.88x** | **genuine — source and result were both 960x544** |
| `decompression` | 479.3 | 421.4 | 0.88x | no detail added; the raw "4x" was entirely the downscale |
| `colorization` | 668.6 | 359.0 | 0.54x | softer |
| `day-to-night` | 356.9 | 173.6 | 0.49x | softer, as a night grade should be |
| `clean-plate` | 117.6 | 40.9 | 0.35x | softer |

**Never compare image statistics across resolutions.** The first table of this
run said decompression quadrupled sharpness. It did not.

### 8z-3. Per-effect verdicts

**`clean-plate` — WORKS, unreservedly.** Two people chest-up filling a loft
frame; the result is the same loft, empty, with the geometry they were
OCCLUDING reconstructed — the full length of the worktable behind them, the
brick wall, the floor, lighting and shadow consistent. Camera position and lens
untouched across four sampled frames. Frame-to-frame motion fell 8.23 to 1.68,
which is the objective signature of the people being gone. 2 windows joined, no
visible seam. Practical use beyond the obvious: this generates a location plate
with nobody in it, from a shot that already exists.

**`day-to-night` — WORKS.** A green service corridor with bright fluorescents
and daylight behind the door window becomes genuinely night: the tubes read as
isolated pools, the door window goes dark, the far end falls to black. Geometry
identical — same pipes, same door, same floor markings. Brightness 72.7 to 37.7.

**`deblur` — WORKS, and is neither a no-op nor destructive.** Deliberately given
ALREADY SHARP input to answer exactly that question. 2.88x sharpness
like-for-like, and the added detail is real rather than haloing when looked at.
**Identity is safe**: .833 to .820 and .740 to .719, face width 173 to 171.
**REAL LIMIT: it does not fix MOTION blur.** Where the subject turns his head
and smears in the source, he smears identically in the result. It sharpens the
static scene. Do not offer it in a UI as a fix for motion blur.

**`decompression` — does not invent detail, which was the question asked.**
Given already-clean input it returned 0.88x sharpness like-for-like: neutral to
slightly soft, no hallucinated texture. That is the correct behaviour for
clean input, but it means this effect has NOT been shown to do its actual job.
A fair test needs genuinely compressed source.

**`colorization` — UNTESTED, and the bad pairing was mine.** I chose the orange
underpass calling it "near-monochrome". `COLORIZE` is trained to add colour to
MONOCHROME footage, and "dominated by one hue" is not "greyscale". It had
nothing to colorize and fell through to a mild enhancement — warmth went UP
(38.8 to 47.24) when the instruction asked for cold blue-grey. Retest on a
desaturated source before recording any verdict.

**`water-simulation`, `pixel-upscaler-x2` — REFUSED, my size error.** Both were
submitted at their model card's trained 1088px against clips of 241 and 121
frames. Retries queued at 544px. Note the upscaler is the awkward one: its
purpose is resolution, and at a size small enough to fit it is no longer
upscaling anything that matters.

### 8z-4. A caution on the `geom` column used above

`geom` is Canny-edge IoU between source and result, and it needed calibrating
against comparisons whose answer was already known before it meant anything:

    identical file                           1.000
    one clip vs ITSELF at another timestamp  0.298 / 0.205
    two different locations                  0.065

The ceiling for "same scene" is NOT 1.0 — edges on compressed video are noisy.
`day-to-night` scored 0.290, indistinguishable from a clip compared with itself,
so its geometry contract holds. But `colorization` scored 0.451, ABOVE that
band, because a frame-aligned pair that barely changed beats one separated by
real motion. So geom ranks effects usefully and is NOT an absolute geometry
measure: a large tonal change pushes it down even where geometry is provably
intact. The pictures stayed decisive in every case.

An earlier metric, mean absolute pixel difference, was worse than useless: it
scored a legitimate night grade (35.12) as a BIGGER change than removing two
people from a room (26.96), and would have failed a passing effect.

## 8w. THE NEGATIVE SLOT EXISTS IN THE GRAPH AND WOULD SHIP DEAD (2026-09-20, UNMEASURED)

**STATUS: RENDERED AND CONFIRMED, 2026-09-20. The negative branch is inert —
pixel-for-pixel, across the whole clip.** See §8ai for the measurement. The
algebra below was right, and it is no longer the reason to believe it.

The roadmap item "add a negative prompt slot" was written on the belief that we
structurally have no negative channel. Reading `templates/ltx25-i2v-two-stage.json`
node by node says otherwise, and says something worse.

```
[1007] CLIPTextEncode  text=""        -> LTXVConditioning.positive
[1008] CLIPTextEncode  text=""        -> LTXVConditioning.negative
[1006] LTXVConditioning              -> out 0 positive, out 1 negative
[1022] CFGGuider  cfg=1  positive=[1006,0]  negative=[1006,1]
[1110] CFGGuider  cfg=1  positive=[1006,0]  negative=[1006,1]
```

**Node 1008 is a negative text encode, fully wired to both guiders, and
permanently empty.** No Declared Slot binds it. So the gap is not the graph — it
is ours.

**And filling it should change nothing.** Both guiders run `cfg = 1`, where
classifier-free guidance reduces to

    pred = uncond + cfg x (cond - uncond)  ->  cfg=1  ->  pred = cond

The negative branch cancels exactly. This is the same physics already recorded
for the still lane in `lane-negation-physics`, now located in the clip graph.

**The consequence for the product.** Adding a negative-prompt slot that binds
node 1008 would put a control in front of the artist that is mathematically
incapable of doing anything, on a lane whose every other negation currently
INJECTS the word instead of removing it. That is the worst possible outcome: a
dial that looks like the fix and is not. Do not build it that way.

**Two real routes, neither tried here.**

1. **Raise cfg.** Restores the negative branch, but the transformer is the
   *distilled* 22B (`ltx-2.5-22b-distilled-transformer-...int8`), and distilled
   models are trained to run at cfg 1. Expect degradation; measure it.
2. **`LTX2_NAG`** — Normalized Attention Guidance
   (https://github.com/ChenDarYen/Normalized-Attention-Guidance), **installed
   here and used by no graph**. It patches the MODEL and takes its own
   `nag_cond_video` CONDITIONING, supplying negative guidance WITHOUT cfg —
   which is precisely the case it was built for. Inputs: `model`, `nag_scale`
   (default 11.0), `nag_alpha` (0.25), `nag_tau` (2.5), optional
   `nag_cond_video`. Wiring is two nodes: a second `CLIPTextEncode` for the
   negative text, and `LTX2_NAG` between `UNETLoader` 1002 and the `model` input
   of both guiders.

**THE TEST THAT MUST COME FIRST, because the above is algebra and not a render.**
Two clips, identical seed, identical everything, node 1008 empty in one and
carrying a strong negative in the other. If they are byte-identical the negative
is inert and confirmed; if they differ, this whole section is wrong and the
cheap fix is simply to bind 1008. One render decides it, and it is the single
cheapest experiment on the list.

## 8x. NINETY-ONE OF ONE HUNDRED AND SEVEN LTX NODES ARE UNUSED (2026-09-20)

`GET /object_info` on the installed ComfyUI lists **107 node classes** whose name
contains LTX. The 32 files in `templates/` use **17** of them. Most of the
remaining 91 are correctly unused — the `LtxApi25*` and `Ltxv*Api*` families are
hosted-API calls, the audio chain is deliberately skipped (`ltx-audio-videoonly`),
and `LTXQ8Patch` / `TorchCompileLTXModel` are performance patches.

These are not:

| node | what it would give us | current status |
|---|---|---|
| `LTX2_NAG` | a negative channel at cfg 1 | see §8w — the highest-value unused node here |
| `LTXVMultiPromptProvider` | different prompt text at different times in ONE clip | untried; would make "she turns, then answers" directable |
| `LTXVLoopingSampler` | true looping / held motion | untried; the cinemagraph lane FAILED its own contract (§8r), and this is the other way to get one |
| `LTXVLinearOverlapLatentTransition` | soft transitions in latent space | untried; today a crossfade is done in the editor |
| `LTXVExtendSampler`, `LTXVAddGuide*` | shot extension, first-and-last-frame | `LTXVAddGuide` PROVEN in §8s, still unbuilt |
| `LTXVApplySTG`, `LTXVSpatioTemporalGuidance` | quality guidance LTX ships for its own graphs | core `LTXVSpatioTemporalGuidance` WIRED 2026-09-26 in the R&D Lab's dev (guided) packages (`ltx25-lab-dev-{i2v,t2v}-two-stage`, stage-1 model, block 28) at House scale 0, an exact passthrough; the scale is a Lab lever. Untried by render: no dev Run has rendered. `LTXVApplySTG` still unused |
| `LTXVInpaintPreprocess`, `LTXVSetVideoLatentNoiseMasks` | video inpainting / regional edit | untried |
| `LTXVPromptEnhancer` + `LTXVPromptEnhancerLoader` | in-graph prompt enhancement | untried; relevant to the owner's question about re-enabling Director auto-fix |

**Reproduce this list rather than trusting this table** — it is a snapshot of one
day's install:

```sh
curl -s http://127.0.0.1:8188/object_info -o /tmp/oi.json
# then diff the LTX* keys against every class_type in templates/*.json
```

A node being installed is not evidence it works on our weights, at our sizes, or
at all. It is evidence that the cheapest next experiment is probably already on
this machine.

## 8t. "LOCKED-OFF TRIPOD SHOT" RENDERS A TRIPOD (2026-09-20)

The owner, on the first cut: *"some shots have a tripod rendering [?!]... strange
camera mount showing up in the frame."* They are right, and it is the motion prompt
§8r recommended.

`"Locked-off tripod shot."` was written into every motion prompt in the SIGNAL
matrix. In the two EMPTY-ROOM shots the model drew it: `01-sig-empty` has a
camera body on a full tripod standing in the middle of the signal room, and
`04-cor-empty` has a tripod planted in the corridor. With no character to occupy
the frame, the equipment noun became the subject.

This is the prompt-text leak in another costume — name an object and the object
appears, exactly as a label in a prompt becomes an on-screen caption. **Do not
put camera equipment in a motion prompt: no tripod, no dolly, no crane, no
gimbal, and be wary of "camera" itself in an empty frame.**

Replacing it with `"The framing holds steady on the empty room."` — the framing
described, no equipment named — removed the tripod from both shots on the next
render, everything else unchanged.

So the §8r phrasing failed on BOTH counts: it held the framing only five times in
twelve, and it drew furniture. The finding underneath §8r still stands — a NAMED
MOVE executes and stillness does not — but name the move as a movement of the
view ("the view arcs slowly around him", "the framing rises above them"), never
as a piece of kit.

## 8r. ASK FOR THE MOVE YOU WANT — ASKING FOR STILLNESS DOES NOT WORK (2026-09-20)

Twenty-two clips across five locations, measured by face width at the first and
last frame. This is the camera answer and it is the opposite of the assumption
every shot in this repo has been written on.

**"Locked-off tripod shot." held FIVE TIMES IN TWELVE.** (Final figure over the
complete set; an interim count of three in ten was taken mid-run on partial data
and a tighter band. This supersedes it.)

| held, within ±10% | drifted |
|---|---|
| `06` 0.99x, `08` 1.03x, `22` 1.05x, `02` 1.06x, `09` 0.92x | `17` **0.43x**, `12` 0.51x, `07` 0.70x, `19` 1.26x, `13` 1.37x, `10` 1.41x, `03` **1.56x** |

Drift runs BOTH ways across a 0.43x-1.56x range, so it is not a push-in bias to
compensate for — it is uncontrolled, and a shot can lose more than half its
subject size or gain half again. (`05` at 3.45x is excluded: that is the subject
walking toward camera, which is what the shot asked for and got. Four empty-room
shots and three where the face leaves frame have no measurable face.)

**A NAMED MOVE EXECUTES.** Both deliberate-move tests did exactly what they were
told:

- `20-test-move-orbit`, "the camera arcs slowly around him from left to right":
  the background genuinely rotates — pillars either side at t=0, the road swung
  round by t=3.2, near-profile by t=4.8 — while face width holds 285→292px.
- `21-test-move-crane`, "the camera rises slowly above them": a full crane
  reveal from a ground-level two-shot up and back to the street below.

So the model is trained to move the camera, and **telling it HOW to move is a
stronger instruction than telling it not to.** This retires the whole
"the camera does not move" family of motion prompts, and it explains every
unexplained push-in recorded here: those shots were not being disobeyed, they
were being left unspecified. It also kills the 2026-09-19 theory that the
negation in "The camera does not move" caused the loft push-ins — the loft's
1.40x sits squarely inside the locked-off distribution above.

**A big move invents the world beyond the plate.** The crane revealed a grand
classical building and a lit street; the location plate is an industrial
rooftop. The reference conditions the OPENING framing, so anything the move
uncovers is generated. Budget for that when writing a reveal.

**Clip length: 10 seconds renders clean** (`22-test-long-10s`, 10.04s at 24fps,
580s of GPU — roughly double the 5s cost, as expected).

### 8r-ii. The controlled replication: ONE SENTENCE, ONE SEED, FIVE CAMERAS (2026-09-20)

The SIGNAL figures above came from twelve different shots, so framing, cast,
location and wording all varied at once. The LAB grammar row is the clean
version of the same test: **identical motion sentence, identical seed (70707),
identical location plate, identical character, one reference each.** The ONLY
thing that differs between these five cells is the keyframe's shot size.

Motion text, all five: *"The framing holds steady on him. He shifts his weight
and holds the look."*

| cell | face t=0.1 | face t=4.8 | change | what the pictures show |
|---|---|---|---|---|
| `g01-extreme-wide` | 37px | 60px | **1.62x** | camera pushes in |
| `g02-full` | 103px | 110px | 1.07x | held |
| `g03-cowboy` | 167px | 79px | **0.47x** | camera pulls back to a full shot |
| `g04-medium` | 204px | 208px | 1.02x | held |
| `g05-close` | 295px | 127px | **0.43x** | pulls back past a cowboy shot |

Verified by eye on a four-frame contact strip, not inferred from the numbers:
in `g01`, `g03` and `g05` the **pillars and ceiling change scale with him**, so
this is the camera dollying, not the subject walking or turning his head.

Two things follow.

**ONE SEED DOES NOT PIN A SHOT.** Seed 70707 produced five different camera
behaviours here. A seed only reproduces a render when every other input is
byte-identical; change the conditioning image and the seed constrains almost
nothing about what the camera does. Reusing a known-good seed is free and
harmless, but it is not a consistency mechanism and must never be sold as one
in the UI. What holds a look together is references plus locked wording.

**THE KEYFRAME'S SHOT SIZE IS THE FRAMING AT FRAME 1, NOT THE FRAMING OF THE
SHOT.** §8u measured the still engine hitting the requested shot size 6/6
exact. This measures the clip stage throwing that away: `g05` was a correct
close-up as a still, and by t=4.8 it is wider than `g03` was at t=0. If a
close-up has to stay a close-up, "hold" will not keep it there — name a move,
or cut before it wanders.

**Direction, stated as the weak claim it is:** the widest cell pushed in and
both tight cells pulled back, which looks like a pull toward a mid framing. One
clip per cell cannot separate that from variance. Do not design around it
without repeats.

## 8q. HEAD ANGLE BEATS FACE SIZE ABOVE ~80px (2026-09-20)

§8c says a small face is substituted, and §8m already showed face pixels are
necessary but not sufficient. A twenty-two shot matrix across five locations
settles the emphasis: **above roughly 80 pixels, which way the head is turned
moves identity more than how big the face is.**

At near-identical face sizes, angle is monotonic:

| shot | face | head angle | identity |
|---|---|---|---|
| `20-test-move-orbit` | 287px | frontal | **.911** |
| `18-test-cinemagraph` | 237px | three-quarter | .668 |
| `14-roof-bw-out` | 239px | **true profile** | **.520** |

And a small frontal face beats a large turned one outright:

| `22-test-long-10s` | **85px** | frontal | **.803** |
| `21-test-move-crane` | 84px | frontal | .745 |
| `08-loft-ots-bw` | **275px** | three-quarter (OTS) | .667 |
| `09-loft-ots-zero` | 243px | three-quarter (OTS) | .650 |

A frontal face at 85px scores .803; a profile at 239px scores .520. Face size
still rules at the bottom — every wide in the matrix (34-47px) landed .01-.31 —
but between ~80px and ~300px the angle is the stronger term.

**Two consequences.**

**Do not compare identity across head angles.** An over-the-shoulder shot and a
frontal two-shot are not on the same scale; `08` and `09` have the BIGGEST faces
in the matrix and mid-range scores. **SETTLED 2026-09-21 — it is the instrument (§8az).** A correct profile of the
RIGHT person, generated from that person's own frontal, reads .315/.343 where a
frontal reads .84–.91; a DIFFERENT person in profile reads .120/.033. The scale
shifts by about .5 across the angle change while keeping its ranking, so the
number stays unusable for cross-angle comparison — as stated here — but a low
cross-angle score is NOT drift. Look at the picture.

**An OTS costs score but buys the scene** (§ above). Both are true; pick per shot
and stop treating the cosine as the arbiter of a composition.

### Budget makes no identity difference at these framings

`19-test-native` (`ltx25-msr-i2v`, **native** 960x544) scored **.859 / .872**
against `17-und-two-final` (`ltx25-msr-two-stage`, **upscaled-2x**) at
**.830 / .884**, on frontal two-shots of the same pair. Within noise. The 2x
budget buys pixels, not likeness — spend it for detail, never for identity.

## 8p. TWO GATES A NEW PIECE HITS BEFORE IT CAN RENDER ANYTHING (2026-09-20)

Building a second project from nothing — five locations, twenty-two shots —
surfaced two gates that are invisible until they refuse you, and neither is a
bug. Recording them because both cost real time on a piece that was otherwise
correctly set up.

**1. A NEW PROJECT REFUSES TWO-CHARACTER SHOTS.** `castPolicy` defaults to
`"single"`, and a two-member `castMemberIds` PATCH is refused with *"A shot … may
carry one cast member; 2 were requested. Turn on an ensemble cast for this piece."*
The message names the fix and the fix is one field —
`PATCH /api/projects/[id] {"castPolicy":"ensemble"}` — but nine of twenty-two
shots failed silently into a half-built project before it was read properly.

**2. A LOCATION IS INVISIBLE TO A STILL UNTIL IT IS CAST ONTO A BOARD.** A still
direction offers only places that are on `storyboardBoard.casting` as official
`kind:"place"` cards with a frozen establishing image; without one it refuses with
*"The chosen place is no longer on the board with a frozen image."* Casting them
is `POST /projects/[id]/storyboard-board/casting/from-library {"locationId": …}`
— but that route answers *"This project has no storyboard board"* on a fresh
project, because **a new project has no board at all** and `POST
/projects/[id]/storyboard-board {"title": …}` must create one first.

So the working order for a new piece is: create project → **set `castPolicy`** →
**create the board** → cast characters and locations from the library → add shots
→ bind directions. Five locations were created, rendered and sitting in the
library, and not one of them could reach a shot until the board existed.

### THE CURE FOR "GREENSCREEN" IS OCCLUSION AND AN EYELINE — AND SPATIAL WORDS BEAT FRAMING WORDS (2026-09-19)

After the hands were fixed the owner said it still read as a set: "now we need
them to interact within a scene." He was right, and the diagnosis had moved. The
cut was four shots of two people at equal distance from camera, both facing the
lens, neither ever looking at the other. That is a portrait, not a scene, and no
amount of grounding language fixes it.

A tight over-the-shoulder fixed it in one frame: **.784 @284px**, her own
wardrobe, and the two of them finally looking at each other. The working recipe:

1. **Foreground occlusion** — his shoulder and the back of his head very large,
   dark and out of focus, filling the left third. A subject nothing overlaps is
   what reads as pasted on.
2. **Crossed eyeline** — "looking straight into his eyes", not at camera.
3. **Explicit subject scale** — "her head and shoulders fill the right half".
4. **Background explicitly far and soft.**

**The expensive part took three renders: SPATIAL WORDS BEAT FRAMING WORDS.**

| attempt | what the words said | result |
|---|---|---|
| 1 | "across the long worktable … framed from the chest up" | **.248 @60px** — she rendered four metres away |
| 2 | "just beyond him, close on the far side of the worktable … head large" | **.213 @51px** — further still |
| 3 | "**barely an arm's length away** … fills the right half of the frame" | **.784 @284px** |

Attempts 1 and 2 both asked for a large head and got a small one, because
"the far side of the worktable" is a GEOMETRY the model honours over any framing
adjective. The table is long, so she stood at the end of it. Only naming the
distance between the two people — an arm's length — moved the camera. When a
composition states both where someone stands and how big they should be, the
spatial fact wins; make the spatial fact produce the framing you want.

**Also measured: with two identity references and no wardrobe words, wardrobe
CROSS-CONTAMINATES.** Attempt 1 carried no wardrobe text and put Bandwidth in
Zero's black denim jacket, black tee and jeans. Naming only her own garment
("the woman in her white sleeveless dress") fixed it. So the earlier finding that
headshots carry wardrobe approximately holds for ONE subject; with two, name each
one's own clothing or they will swap.

### A FULL-BODY REFERENCE OVERRIDES THE REQUESTED FRAMING (2026-09-19)

The owner: "we have full body char images as well" — and we do, four of them in
`public/zb-char-images/`, while every still this session bound a HEADSHOT. Worth
testing, so it was tested: same three-reference klein graph, same seed, same
location plate, **no wardrobe words in either arm**, only the two identity
references swapped.

| references | Zero | Bandwidth | framing it produced |
|---|---|---|---|
| **headshots** | **.779 @180px** | **.703 @148px** | the tight two-shot that was asked for |
| full bodies | .629 @82px | .515 @77px | **full body, ignoring the instruction** |

Both arms asked for "a tight two-shot from the chest up, their heads large in
frame". The full-body arm rendered both people head to toe. **The reference's own
framing competes with the instruction and wins** — the same law already recorded
for Ingredients sheets dragging the camera into a close-up, now measured in the
opposite direction. The identity collapse follows from it: 77-82px faces.

So the trade is real and it is not "body is better":

- **Full body buys WARDROBE EXACTLY.** Her reference is a long tiered eyelet maxi
  dress with sandals; the body arm reproduced it, and every headshot render this
  session invented a shorter dress instead.
- **Full body costs FRAMING CONTROL and, through it, identity.**
- **Headshots keep the framing and approximately carry wardrobe anyway** — the
  headshot arm produced his jacket over a black tee and a white V-neck dress with
  no wardrobe words at all, presumably from the collar and straps in frame. Close,
  not exact.

**Therefore: do not swap the source to full body.** For the chest-up work this
product makes, the headshot is the correct reference and the current binding was
right. A full-body reference belongs on a WIDE, where its framing pull agrees
with the shot. Getting both at once — exact wardrobe AND a tight frame — is a
composed sheet carrying a face panel and a body panel, which is precisely what
the reference-sheet lane exists for and precisely what it currently throws away
(§5b of LTX_2_5_REFERENCE). That is the strongest argument yet for fixing it.

Uploading the art is done and was not enough: `body` views now exist on all four
characters, but `characterViewArtifacts` only accepts a view carrying
`viewProvenance` — candidate id, acceptance id, human-review event — which only
the generated-and-adopted path writes. The upload route says so itself: "upload
never grants Source Artifact authority". So uploaded body art is stored, visible
in the library, and **structurally unable to reach a still direction**, which is
its own gap worth closing.

### DO NOT PUT HANDS ON A SURFACE AT THE BOTTOM OF FRAME (2026-09-19)

The render above shipped with **three hands splayed across the tabletop at the
bottom edge, with wrong finger counts** — and it was celebrated here before the
owner caught it, because the faces were checked and the hands were not. The pose
was self-inflicted: "each with a hand resting on the tabletop" was added as part
of the grounding fix, and hands are the single hardest thing these models draw.
Large, centred, at the focal bottom of frame is the worst place to ask for them.

Framing from the **chest up** removed them entirely and cost nothing — it raised
the faces from 127-135px to 153-244px and identity went UP:

| | Zero | Bandwidth |
|---|---|---|
| hands on the tabletop | .819 @135px | .774 @127px |
| chest up, no hands, shoulders touching | .796 @244px | .693 @208px |
| **chest up, no hands, space between them** | **.824 @185px** | **.872 @153px** |

Bandwidth's .872 is her best two-shot score recorded here.

**Two sub-findings.** "Shoulders almost touching" produced a couple-ish frame and
cost Bandwidth 0.18; an explicit "a clear arm's length of space between them"
recovered it, and it keeps the standing rule that these two are friends and never
prompted as a romantic pair. And the middle render carried the negation "No hands
or arms are in shot" in the POSITIVE text, which injects the words — the final
render dropped that sentence and still had no hands, so the chest-up framing did
the work and the negation was both unnecessary and a risk. State the framing you
want; never negate inside the positive prompt.

**The still lane has a live negative channel and no slot to reach it.** The base
klein graphs run `CFGGuider` at cfg 5, where a negative WOULD bite, but node `67`
has no Declared Slot and stays empty (§8n). Wiring it is the systematic fix for
anatomy defects, and it needs a version-3 artist source snapshot to carry the
artist's own negative — the hardcoded-anatomy-list shortcut is exactly the hidden
prompt text AGENTS.md forbids.

Two admission bugs were found and fixed getting there, both the same shape and
both invisible until a third image existed: slot ids and staged input ROLES were
each chosen by `index === 0 ? first : second`, so Image 3 took Image 2's name. The
role collision surfaced as "The selected input bytes could not be frozen for this
still Run" — a message about bytes for what was a naming collision.

## 8m. "Greenscreen" is PLACEMENT, not face size — and face pixels are not the whole identity law (2026-09-19)

The owner on the first cut: *"these are too close for a char and location it looks
[completely] greenscreen."* Four framings of the same two shots, same location plate,
same character sources, same engine (`flux2-klein-base`), only `composition.text`
differing. Identity is `lib/qa/face_identity.py` against each character's own
bound Source Artifact; face width is `lib/qa/face_box.py`.

| framing | Zero | Bandwidth | verdict by eye |
|---|---|---|---|
| **v1** "Close-up … head and shoulders", centred | .895 @ 208px | .920 @ 255px | identity perfect, **reads as a cutout** |
| **v2/v3** backed off, "well back from", at the table | .694 @ 129px | .607 @ 128px | grounded, **not the characters** |
| **v4** close, off-centre, at the table, lamp as key | .815 @ 138px | .847 @ 182px | grounded **and** the characters |

Two results, and the second one matters more.

**1. The cutout look is not caused by tight framing.** v1 has the BIGGEST faces
of the three and looks the most pasted-on. What produced it was the subject
centred, lit flat and frontal, touching nothing in the room — plus, on shot 01
only, the composed line "Use Image 2 for the subject's identity and
characteristic construction" (§8k). v4 is nearly as tight as v1 and does not read
as a cutout, because the subject is off centre, has both hands flat on the
worktable, and the practical lamp is the key light leaving one side of the face in
shadow. Placement and contact fix it; backing the camera off is not required and
costs dearly.

**2. Face pixels alone do not predict identity loss.** This is the important
correction to §8c. v3 and v4 have essentially the SAME face sizes — 129 vs 138px
for Zero, 128 vs 182px for Bandwidth — yet identity went **.694 → .815** and
**.607 → .847**. A 9-pixel difference cannot explain +0.12. What else changed was
that v3's wording ("well back from him") put the subject small inside a large
empty room and turned them toward a wall, and the model filled the freedom with a
different, more angular face. Face size is a NECESSARY condition, not a sufficient
one: the surrounding framing decides how much latitude the model has to invent.
So do not read a face-width number as a verdict on its own — v3 would have passed
a naive "is it ≥128px" check and still lost both characters.

Confirmed through motion, not just on keyframes. v4 clips
(`ltx25-i2v-two-stage-temporal`, 48fps) sampled at t=0/2.5/4.9s:
Zero .808 → .730 → .708, Bandwidth .801 → .746 → .766, against v3's
.640 → .605 → .589 and .551 → .570 → .550. The camera pushes in through each
take, so face width grows (138 → 297px) while similarity falls — another reason
not to treat the two as interchangeable.

**And state wardrobe.** Neither character record carries clothing, so the model
reinvented it per shot: v3 put Bandwidth in cream trousers while the two-shot had
her in a white dress. Naming "a black denim jacket over a black tee" and "a white
sleeveless dress" held it across all three shots. Same category as the height rule
— a fact the reference image structurally cannot carry.

## 8n. The negative presets encode a MEDIUM, and nothing binds them today (2026-09-19)

Asked whether the house is biasing photoreal over anime or cartoon. It is, in
shared code, and it is inert only by accident — worth knowing before someone
removes the accident.

Both presets in `lib/projects/presets.ts` list **`cartoon, anime, video game
look`** among the terms to suppress, and `abstract` additionally suppresses
`people, person, human, man, woman, face, portrait, eyes, hands, fingers, arms,
legs, body`. That is the house declaring a medium, which is exactly what must
stay a per-piece option.

Why it does not bite right now, both verified:

- **The still lane never binds a negative.** `FLUX2_KLEIN_4B_DECLARED_SLOTS`
  declares only `prompt`, `seed`, `width`, `height`, `outputPrefix`. Node `74` is
  the POSITIVE prompt; the negative `CLIPTextEncode` is node `67`, which has no
  slot and stays `""` — even though `flux2-klein-base-*` runs `CFGGuider` at
  **cfg 5**, where a negative would bite. (The non-base `flux2-klein-*` graphs run
  cfg 1.)
- **The clip lane runs cfg 1.** `ltx25-msr-two-stage` and siblings set
  `CFGGuider.cfg = 1`, so the negative conditioning carries zero weight.

The preset is recorded in `planningFacts.negativePolicy` as provenance and reaches
no graph. **The day a negative slot is wired — it is an open item on the
conditioned keyframe package — an anime or cartoon project starts fighting its own
medium, and a character project on `abstract` starts fighting having people in
it.** Note also that `the-loft-first-piece` ran on `abstract`, whose own
description reads "Blocks people … Best for symbolic / canvas visuals", on a piece
with two human leads; `performance` is the preset meant for character work.

## 8l. `keyframeStrength` is NOT the start-of-clip morph, and STAGE 2 is why (2026-09-19)

The complaint: "03-two-shot looks good but there is .5 secs of morphing into the
details of the shot... it's like the initial image isn't detailed as the shot
gets generated." My hypothesis was that `keyframeStrength` (node `1017`
`LTXVImgToVideoInplace.strength`, package default 0.7) was letting the start
frame go. Raising it to 1.0 quarantined on a parity-budget bug; that bug is
fixed (commit `2df2f1ec`), the 1.0 render then completed, **and the hypothesis
is dead.**

Laplacian variance on the same face boxes, project `0e642428`, shot
`03-two-shot`, `ltx25-msr-two-stage`, seed 66247625, 24fps, budget
`upscaled-2x`. Take 4 is the 0.7 control, take 5 is 1.0; nothing else differs:

| | full frame | man's face | woman's face |
|---|---|---|---|
| **keyframe** (1920x1088, Klein) | **142.6** | **257.7** | **317.2** |
| clip frame 1 (t=0), s=0.7 | 60.9 | 126.2 | 124.5 |
| clip frame 1 (t=0), s=1.0 | 60.9 | 134.4 | 126.9 |
| clip frames 2-24, s=0.7 | 47-58 | 76-102 | 80-124 |
| clip frames 2-24, s=1.0 | 45-63 | **60-118** | 86-122 |

Three things, none of which is what I expected:

1. **The clip never reaches the keyframe's detail — not even at frame 1.** The
   faces carry roughly HALF the still's Laplacian variance from the very first
   frame. There is no gradual resolve; there is a permanent floor. What reads as
   "morphing in over half a second" is frame 1 being the crispest frame of the
   clip (60.9 vs a ~50 steady state) and everything after it settling lower.
2. **1.0 did not help and made the man WORSE.** From t=0.375 on, the man's face
   is lower at 1.0 than at 0.7 in twelve of thirteen sampled frames (e.g. 0.458s:
   65.3 vs 76.5; 0.542s: 60.6 vs 84.3). The woman is a wash. Do not raise this
   dial for detail.
3. **The mechanism is stage 2, and it explains why the dial cannot work.**
   `keyframeStrength` feeds node `1017`, which conditions the STAGE 1 latent at
   960x544. Node `1108` then re-noises the upsampled result from
   **sigma 0.85** over three steps at 1920x1088 — the whole clip, frame 1
   included. Stage 2 regenerates the opening frames regardless of how hard stage
   1 was pinned. Looked at the crops: the faces at t=0 are already not the
   keyframe's faces, while the lamp, table and window align exactly, so this is
   re-generation, not a shift or the known center-crop.

`inputCompression` (node `1018` `LTXVPreprocess.img_compression`, default 18)
is a red herring for the same reason: it degrades a start frame that is about to
be encoded into a 960x544 latent anyway.

> **OPEN (2026-09-27): the sentence above was reasoned, never measured, and the
> graph contradicts its reason.** Node `1018`'s compressed frame does not only
> feed stage 1: node `1106` (`LTXVImgToVideoInplace`, strength 1) encodes the
> SAME compressed image into stage 2's pinned first latent slab at 1920x1088
> (`templates/ltx25-i2v-two-stage-crf12.json`: `1106.image = ["1018", 0]`),
> so the compression reaches the full-size latent, not only a 960x544 one. Two
> reviewers reached this from the ComfyUI source, not from a render, so it is
> not a finding either. Until a Frame Zero Autopsy (the Visualize v2 plan, row
> 14) measures the detail lost at each rung, do not cite "red herring", and do
> not rewrite this section on the strength of this note.

**So the detail lever is stage 2's opening sigma, which is not a slot.** Lowering
`1108`'s first value below 0.85 is the experiment; it needs a package version
bump and the recipe-version ceremony, so it has not been run. `upscaled-2x`
samples at 960x544 by the vendor's own two-pass design and there is no
native-1920 budget to compare against — `native` means 960x544 FINAL, not
sampling higher.

## 9. The measurements

Every number here cost GPU time. Copy them, never paraphrase them, and re-derive
rather than estimate. `docs/MEASUREMENTS_2026-08-24.md` is the only surviving
primary source for the pre-reset rows — `telemetry_clip_metrics` was reset on
2026-08-25 and its oldest row now postdates that.

**DO NOT STAGE A TWO-HANDER BY DESCRIBING POSITIONS AND PROPS (2026-08-27).**
Three keyframes, one shot, same lane, same anchors, same day. A prompt reading
*"Zero is on the left behind a DJ controller with headphones around his neck.
Bandwidth is on the right at a microphone stand"* made the lane build the
EQUIPMENT-OPERATOR AND THE PERSON AS SEPARATE FIGURES:

| prompt | faces | Zero | Bandwidth |
|---|---|---|---|
| positional + props (seed 110005) | 2 | **0.4445, WRONG FACE** | 0.8545 |
| positional + props (seed 864599945) | **3** | 0.4950 wrong **and** 0.7557 correct | 0.8279 |
| neither (seed 310003) | **2** | **0.7867 @274px** | **0.8270 @234px** |

The working prompt names both people, states framing PHYSICALLY, and stages
nothing: *"A tight waist-up two-shot, the two of them filling the frame, shoulder
to shoulder, both faces large and turned to the camera."* Names stay -- the
conditioned lane needs them, and 8's asymmetric rule is unchanged. Face size went
160/173px -> 274/234px on the removal alone, because "close" is not an
instruction and "waist-up, filling the frame" is. Not the anchor: the same Zero
anchor scored 0.9064 solo and 0.7557 inside a FAILING frame. Not the seed: two
seeds, same signature. n=1 on the fix, so watch the next two-hander rather than
assuming it is safe.

**AND A WRONG FACE SCORED 0.4445 WHILE THE RIGHT FACE SCORED 0.4640.** Two
hundredths apart across a change of facial structure, both in the band that reads
as "weak but genuine". At ~160px the instrument cannot separate *right person,
penalised for size and expression* from *wrong person*. COUNT THE FACES AND LOOK
AT THEM before believing any number on a two-hander -- a three-principal frame
also silently invalidates a midline split, which reported "both halves are Zero"
while Bandwidth straddled the centre line and was never scored.
`scripts/measure-two-character-identity.mjs` warns when its sides fail to
separate; calling `face_identity.py` directly bypasses that guard.
Full detail: `docs/TWO_REFERENCE_STAGING_2026-08-27.md`.

**POSE AND LIGHT DOMINATE A SINGLE-CHARACTER IDENTITY SCORE, NOT THE LANE
(2026-08-27).** Four one-character takes, same lane, same geometry, same day,
same re-shot anchors, differing by 2.5x in clip median -- and the ordering is
what the FACE IS DOING relative to the anchor:

| shot | the face | keyframe | clip median | >0.343 | face |
|---|---|---|---|---|---|
| Zero, portrait | level, frontal, flat light | 0.9064 | 0.7911 | 16/16 | 336px |
| Bandwidth, portrait | level, frontal, flat light | **0.9392** | 0.8149 | 16/16 | 299px |
| Bandwidth, vocal | head UP, stage light | 0.6872 | 0.4815 | 16/16 | 252px |
| Zero, DJ | head DOWN, side light | 0.5425 | **0.3184** | **5/16** | 191px |

The two keyframes are the highest ever recorded here, past the old 0.9193 best,
and the gap between the characters is **0.033** against 0.127 on the old unequal
anchors -- the 8a anchor-equality effect, now on the keyframe lane.

The head-down take reads 0.3184, below the stranger floor, and is FINE. Face
172-201px throughout so framing is excluded; the score oscillates with his head
and RECOVERS to 0.36 at sample 14, which decay cannot do; `face_motion_mean`
12.73 vs `motion_mean` 4.65 says the movement IS his head; and the lowest frame
is visibly the same man tilted down under side light. The prediction that
Bandwidth would hold better BECAUSE she sings head-up was made before her render
and came back 0.4815 vs 0.3184, 16/16 above the floor against 5/16 -- though her
face is also larger (252 vs 191px), so the between-shot gap is pose AND framing;
only the within-take swing at constant face width isolates pose.

**Do not tune a lane against a number from a shot whose action points the face
away from the anchor's pose.** Full detail, method and caveats:
`docs/SINGLE_CHARACTER_BASELINE_2026-08-27.md`.

**A FRAMING INSTRUCTION MUST DESCRIBE THE PICTURE, NOT NAME THE SHOT -- AND THE
TWO IMAGE LANES DISAGREE ABOUT HOW MUCH THAT MATTERS (2026-08-28).** Five renders
of one storyboard panel, one seed, everything else fixed, varying only how the
framing clause is worded and whether it opens the composed prompt or closes it:

| clause | position | result |
|---|---|---|
| "A close shot: head and shoulders only ..." | last | medium-wide |
| "The head and shoulders fill the frame ..." | last | **close** |
| "The head and shoulders fill the frame ..." | first | medium-close |
| "The figure fills the frame from the shoulders up ..." | first | **close** |
| "The figure fills the frame from the shoulders up ..." | last | **close** |

**Position does nothing; wording does everything.** The single failure is the
cell that names the shot. This is section 9's two-hander result on a different
lane and a different model, so treat it as general: write what fills the frame.
Naming the SUBJECT beats naming a body part ("the figure fills the frame from the
shoulders up" over "the head and shoulders fill the frame").

**And the CONDITIONED QWEN lane obeyed the shot-list phrasing that z-image
ignored.** Do not conclude from one lane complying that a prompt is well formed.
The keyframe was a correct close-up while the sketch of the same beat, from the
same words, was a medium-wide -- which is what a producer sees as "the sketches
are not close to the keyframes". `wide` agreed before any of this and proved
nothing: wide is the sketch lane's own default.

**A CAMERA MOVE ALONE IS NOT A MOTION PROMPT (2026-08-28).** The storyboard's
`clipPhrase` was the WHOLE clip text, so a panel with a push-in submitted "The
camera pushes in slowly toward the subject, then holds." and nothing else -- no
subject, no action. Given the frozen-portrait result above, clip text with no
action in it biases the lane toward the failure that reads as success. A
locked-off panel was worse: no phrase meant no motion prompt, so
`resolvedLtxMotionPrompt` fell back to `Shot.prompt`, the KEYFRAME text, whose
name then gets SUNG. Clip text is composed from the panel's own words with names
removed, plus the camera sentence. Names are substituted EXACT-CASE where
`motion-prompt-policy.ts` warns case-insensitively: that module accepts the
Zero/zero collision because a false positive costs one glance, and rewriting text
has no such margin.

**THE FRAMING LAW, RE-MEASURED ON THE STORYBOARD LANE WITH A MATCHED CONTROL
(2026-08-29).** Every earlier statement of "identity is framing" compared shots
across projects, sessions or lanes. This pair does not: same project, same board,
same anchor, same day, same style contract, same conditioned Qwen keyframe lane,
both rendered at the full 1920x1088 canvas. The panel's `shotSize` is the only
variable.

| panel | shotSize | face | identity_anchor |
|---|---|---|---|
| the approach | `wide` | **46px** | **0.2695** |
| held in the light | `close` | **293px** | **0.8186** |

46px is under `JUDGEABLE_FACE_PIXELS` (82), so by this project's own rule the
0.2695 **cannot be read at all** -- it is not evidence of a stranger, it is
evidence of nothing. 0.8186 sits above the 0.4518-0.6336 same-person band and
near the best keyframes recorded here.

**The producer diagnosed it before any instrument ran**, and their words are the
useful part: *"the keyframe generated correctly based on the sketch but the
keyframe Zero char is matted and not high res... it totally does look like him
but its cartooned hard."* That is what 46 pixels of face looks like. It is NOT a
resolution problem -- both files are 1920x1088, 2.09 MP, and the template's
`EmptySD3LatentImage` default of 1536x864 is overwritten by the shot's raster
through the bound `width`/`height` slots. Checking the file rather than the
template is what settled that.

`cast-staged-too-wide` in `storyboard-shot-plan.ts` already fires on this, and it
now names EVERY wide cast panel rather than stopping at the first. The old
once-per-board reasoning was right for the staging CLAUSE, which is board-level,
and wrong for `shotSize`, which is per panel: a nine-panel board with five
offenders named one, so fixing it left four to be found one 186-second render at
a time.

**A GLOWING ABSTRACT CHARACTER IS A CAST MEMBER, AND THE INSTRUMENTS WORK ON IT
(2026-08-28).** Zero and Bandwidth are getting second forms as luminous "wisp"
beings -- no skin, no feet, translucent ribbons -- and the reasonable prediction
was that every face-embedding instrument would go silent. It does not. One wisp,
rendered on the reference lane, auto-bound and cast: `ready: true`, face found on
the anchor (119px, detScore 0.608) and on the keyframe (355px), and
**`identity_anchor` 0.8167** -- above the 0.343 stranger floor, the 0.487
same-seed line and the 0.4518-0.6336 same-person band. InsightFace detects a
humanoid face structure whether or not it is made of skin. **No `subjectMode`
flag and no separate data model are needed.**

**What breaks instead is the ATTRIBUTE measurement, and it fabricates
confidently.** `/measure` on that wisp returned age "late 30s", gender "woman",
**skinTone "warm brown"**, hairColor "blue" -- all labelled `confidence:
"measured"` -- on a translucent violet figure with no skin and no hair. Only
`eyeColor` said `low`. That matters because `compileCharacter` builds the
description ENTIRELY from those fields, so accepting the measurement compiles the
character to "late 30s woman, warm brown skin, blue hair, green eyes" and the
authored wisp is gone. A null would be safe; a confident wrong value is not.
Full detail: `docs/WISP_AS_CAST_MEMBER_2026-08-28.md`.

**And the reference lane's own framing clause is shot-list phrasing that gets
ignored.** `CHARACTER_REFERENCE_FRAMING.headshot` reads "headshot portrait, face
and shoulders" and returned a three-quarter body. Same failure as the storyboard
clauses above, on a third lane. It is inside `plain-studio-reference-v1`, a
HASHED policy, so rewording it is rule 5 work -- recorded, not started.

**READ `art.ref.filename`; NEVER REBUILD A COMFYUI OUTPUT PATH.** ComfyUI writes
`_00001_`, `_00002_`, ... per panel or shot, and a re-render leaves the old file
in place. A shell `cp` with `_00001_` hardcoded returned the ORIGINAL after every
re-render on 2026-08-28, so three different prompts looked like one identical
image and produced a confident wrong conclusion that reached code and a test.
This is contract rule 1's clip-lane failure (00009 vs 00010) recurring in the
image lanes. The stored ref was correct the whole time.

**AND `motion_mean` IS NOT COMPARABLE ACROSS SHOT TYPES.** It is a whole-frame
mean absolute pixel difference (`lib/qa/inspect_clip.py`), and `dead_seconds`
counts full seconds under 0.5 of it. A locked-off portrait on a plain backdrop
trips that by construction -- most of its frame is a wall that cannot move -- so
the 0.88 of a good portrait take is not the 6.57 of a beach scene, and reading
the low one as "the take went static" is wrong. It was read that way on
2026-08-27 and the frames disproved it in one look. Use the RATIO
`face_motion_mean / motion_mean` to ask whether the SUBJECT moved: 1.95x-2.74x
across these four, all healthy.

**THE MEASURED CLIPS THEMSELVES ARE GONE (2026-08-27).** The owner deleted the
old projects, which took every rendered take with them: 0 of the 23 files named
in `telemetry_clip_metrics` still exist on disk. What SURVIVED is the derived
record -- `telemetry_clip_metrics` (23 rows), `telemetry_render_attempts` (68),
`generation_receipt_events` (1161) and `cockpit_jobs` -- so every motion, colour,
VRAM and frame-count figure quoted below is still queryable and still true.

What is NOT recoverable is a NEW measurement over an old take. The 25-sample
identity trajectories in `docs/MSR_MATCHED_COMPARISON_2026-08-26.md` were
sampled from clips that no longer exist, and `identity_self` / `identity_anchor`
were never meaningful on those two-handers anyway (see that doc). So those
medians, minima and above-floor counts are now held ONLY by that document, which
is why it is marked cite-never-delete. Do not plan work that depends on
re-sampling a pre-2026-08-27 take; re-render instead, and expect the anchors to
have moved (both were re-shot that morning).

**`composeShotPrompt` LOOKS LIVE AND IS NOT, AND THE NAIVE GREP SAYS THE OPPOSITE
(traced 2026-08-27).** It is called from `render-stage-server.ts:202` and
`render-job-server.ts:3064` -- clip admission and the durable GPU worker, both
unambiguously live files -- and it genuinely weaves `project.mood` and
`project.colorWorld` as a "Palette lock ... HARD grade". Every signal says those
fields reach every clip. Following each call site says otherwise:

| call site | reaches a submitted prompt? |
|---|---|
| `render-stage-server.ts:267, 305` | only the qwen / z-image branches of `/api/comfy/render`, and that keyframe path is FENCED |
| `render-job-server.ts:3064` | VALIDATION only, guarded by `if (!referenceLane)` -- never the live clip lane |
| `render-stage-server.ts:209` | `telemetryPrompt`, not a binding |
| `render-batch-server.ts` | `PUBLIC_ALPHA_RENDER_BATCH_ENABLED = false` |
| `intelligence.ts:411` | telemetry projection |
| `shot-card.tsx:853`, `scene-detail.tsx:44` | UI preview |

The live clip lane composes from `resolvedLtxMotionPrompt(shot)`
(`ltx-reference-snapshot.ts:269`); the live keyframe lanes are the PACKAGED ones,
which bind their own snapshots. So `genre` / `mood` / `colorWorld` / `visualRule`
reach no live render -- but do NOT delete them on that basis without checking
stored records: 2 of 7 projects carry `mood` and `colorWorld` today, so it is a
migration rather than #57's clean cut.

**HOST RAM IS THE SECOND WALL, AND IT IS TIGHTER THAN IT LOOKS (2026-08-27).**
Everything about this rig is discussed in terms of the 32 GiB card. Measured
across 125 renders from `telemetry_render_attempts.context_json.gpu.hostPeakMb`:

| engine | HOST peak | vram peak |
|---|---|---|
| `ltx-template-reference` (clip) | **40.0 GiB** | 25.5 GiB |
| `qwen-image-edit` (cast keyframe) | **39.2 GiB** | 24.2 GiB |
| `z-image` | 33.0 GiB | 14.5 GiB |

The box has **46 GiB**. A clip render alone peaks at 40 of them, and
`--lowvram` is why: it puts the text encoder on the CPU, so ComfyUI held
**36.7 GiB** resident during a mixed session. Add the brain (2.7 GiB) and the
dev server (2.5 GiB) and the machine is at ~45 of 46.

**What that costs, caught in the act on 2026-08-27.** Two consecutive clips in
one run, from `~/ComfyUI/user/comfyui_8188.log`:

```
clip 1  CPU text encode  23:03:52 -> 23:05:28    96s
clip 2  CPU text encode  23:07:10 -> 23:11:05   235s   <- 2.4x, with 12 GiB in swap
```

Nothing changed but memory pressure. `free -g` showed 0 GiB free and 12 GiB of
swap in use, and the log says "Using RAM pressure cache" before the slow one.

So a render that seems to hang is worth checking against `free -g` and the
ComfyUI log before it is treated as a stall: the GPU sits near IDLE (2%, 11.9 GiB)
while the CPU text encoder grinds through swap.

**RESTARTING COMFYUI FIXES IT, AND THAT IS THE CONTROLLED RESULT.** The same
project, same shots, same lane, with a ComfyUI restart as the only variable:

| | clip time |
|---|---|
| host exhausted (ComfyUI at 36.7 GiB, 12 GiB swapped) | 520s, 527s |
| immediately after restarting ComfyUI (40 GiB free) | **157s** |

**3.3x, from freeing host RAM.** ComfyUI's own cache is what fills it -- killing
the process dropped the box from 21 GiB used to 6. So on a long mixed run,
restarting between heavy phases is not superstition; it is worth more than any
ordering change in this file.

**THREE LANES, AND NO TWO OF THEM FIT ON THE CARD (2026-08-27).** Measured from
`telemetry_render_attempts`, so it needs no GPU time to re-derive:

| lane | peak VRAM | n |
|---|---|---|
| z-image (plain keyframe, panel sketch) | 14.5 GiB | 36 |
| qwen-image-edit (cast keyframe) | 24.2 GiB | 46 |
| LTX (clip) | 25.5 GiB | 19 |

Any two of those exceed the 32 GiB card, so EVERY transition between lanes is a
full unload and reload. The cost, timed on a real 9-shot board:

| | |
|---|---|
| z-image keyframe, warm | 13s, 12s, 13s |
| qwen keyframe (swapping in) | 195-236s |
| z-image keyframe AFTER a qwen one | **38s** against a 13s warm baseline |
| LTX clip, cold / warm | 207s / 162s |
| z-image panel sketch, cold / warm | 18.2s / **8.1s** (n=5) |
| the same on a FRESH ComfyUI process | 71s first, then 8-9s |

So render ORDER is worth real minutes: all plain keyframes, then all conditioned
keyframes, then all clips. `lib/projects/render-queue-order.ts` owns that
ordering and is testable without a GPU.

**BUT THE MECHANISM IS NOT WHAT IT LOOKS LIKE, and the first version of this
paragraph had it wrong.** ComfyUI does NOT keep a model resident between
prompts. From `comfyui_8188.log` across three back-to-back conditioned
keyframes, it reloads `QwenImage` every single time:

```
00:03:16 -> 00:03:42   load, 26s
00:06:30 -> 00:06:53   load, 23s
00:09:46 -> 00:09:54   load,  8s
```

What changes is the COST of each load. A repeat load of the same weights is
served from the OS page cache and gets cheaper; alternating two models evicts
each other's pages, so every load pays full price. That is why a z-image
keyframe costs 13s warm and **38s straight after a Qwen one**.

So grouping does not save whole model loads -- it makes each load cheap instead
of expensive. Real, worth doing, and about **25s per avoided alternation** rather
than the ~180s a "keeps it resident" reading would predict. The conditioned
keyframe itself stays ~190s whatever the order, because that is sampling.

**THE GENERIC `/api/comfy/render` KEYFRAME PATH IS FENCED.** It answers 409
"paused during baseline recovery because it still uses an unpackaged managed
graph". A batch built on `renderStage(..., "keyframe")` renders NOTHING while
looking correct -- shots sit at `status: draft` with no `promptId` and an idle
ComfyUI, and every static check stays green. The live plain lane is the packaged
`/projects/[id]/shots/[id]/keyframe/render` (`renderProjectKeyframe`).

**THE LOCAL BRAIN BATCHES ACROSS ITS FOUR SLOTS.** `Qwen3-4B-Instruct-2507-Q4_K_M`
on `:8090`, CPU: **16.6 tok/s**, one request **8.0s**, three concurrently
**11.0s**. So N candidates cost about one candidate's latency -- generate them as
N separate calls, never one call returning an array, which is slower AND loses
everything to one unparseable reply. At that rate a ~1500-word creative card is
two minutes; keep cards structured and short.

*Provenance, annotated 2026-11-23 (numbers unchanged):* these figures were
measured on 2026-08-27 on the RTX 5090 workstation's CPU (historical commit
`ddd2ab82`, "Measured on this rig"), before the DGX Spark ran the Director. They
are not Spark figures; do not quote them for the Spark's 4B. No fixed Spark
latency or throughput table exists yet: the director-architecture probe harness
and the 4B thread sweep are the pending measurements. What the Spark's 4B is
asked to read on a built Film is in §8dn.

**A HIGH IDENTITY SCORE CAN MEAN THE TAKE WENT STATIC.** Measured 2026-07-13 on
the guide-only Ingredients configurations: every clip in that matrix started
alive and died into a static studio portrait, ABANDONING the scene and the
location and reverting to the reference's white backdrop — 57%, 86% and 92%
frozen frames, while scoring **0.89–0.94 identity, flat**, because the ending
behaves like a photograph. The one clip that kept moving (0% frozen) scored
LOWER. So read `motion_mean` and `dead_seconds` beside any identity number: a
take that stops moving will out-score a take that acts.

**The prime suspect is our own prompt, and it is still shipped.**
`lib/projects/ingredients-plan.ts` appends a `stability` clause to every
Ingredients prompt — *"The background stays sharp, stable and consistent for the
entire shot…"* — on a lane that is offered and pinnable today. It has never been
A/B'd against its own absence. If you are chasing a take that freezes into a
portrait, that clause is the first thing to test, and removing it is a
one-line experiment.

**THERE IS A FOURTH CONTROL, and it is the one people forget: the SAME PERSON in
a different real photograph scores 0.4518–0.6336** (271–278 px faces, measured
2026-08-19). That is the realistic ceiling for a genuine match — not 1.0. A take
at 0.55 is not "half right"; it is inside the band two photographs of one human
score against each other. Read every identity number against this, the 0.343
stranger floor and the 0.487 same-seed line together.

**The conditioned Qwen lane LOCKS identity when the face is big enough.** Four
keyframes of one character, same anchor, same lane, only framing changed:

| framing | similarity | face | judgeable? |
|---|---|---|---|
| wide, angled away | 0.143 | 65 px | no |
| wide, facing camera | 0.4397 | 69 px | no |
| **chest-up, facing camera** | **0.9193** | **226 px** | **YES** |
| z-image, text only (control) | 0.0801 | 70 px | no |
| same person, second real photo (CONTROL) | 0.4518–0.6336 | 271–278 px | yes |

**Every low number there was FRAMING, not the engine.** The two wide shots scored
an identical 0.4397 at 69 px whether she faced camera or not; moving to 226 px
tripled it. Re-measured at 4x upscale the low scores barely moved (Qwen 0.1257,
z-image 0.0789), so it is not a resolution artifact of the instrument either.
Full detail: `docs/IDENTITY_MODEL_DECISION.md`.

**Take length is measured, not assumed (2026-08-23).** Five takes on `ltx25-i2v`
at 960x544: 6.04s/145f, 10.04s/241f and 16.04s/385f, all first attempt. Per-frame
cost FALLS with length (1.40 -> 0.49 s/frame) because fixed overhead amortises,
and VRAM does not scale with duration at all - all five sit in a 1,141 MiB band,
76-80% of the card. Frame counts are the graph's own `1 + floor(fps*seconds/8)*8`.
The constants now say so: `LTX25_MEASURED_SAFE_SECONDS` is **16.04** and
`LTX25_UNMEASURED_WARN_SECONDS` is **17**, redefined as the first whole second with
no measurement behind it rather than a VRAM projection. The old pair (10.04 / 12)
carried a **0.80 GiB/s** slope fitted to two renders at the retired 960x512
geometry, which put a 16s take near 33 GiB on a 32 GiB card; it rendered at 25.4.
That slope drove a producer-facing warning against the one thing 2.5 exists to do,
and it is now guarded by a test. **Do not re-derive a per-second VRAM cost from a
pair of renders** — query `telemetry_render_attempts` /
`json_extract(context_json,'$.gpu.vramPeakMb')`, which needs no GPU time.

**VRAM ON THIS RIG IS WEIGHTS-DOMINATED. STOP TREATING SEQUENCE LENGTH AS AN OPEN
QUESTION.** The line above says "duration", and a 2026-08-24 session read that
narrowly: it built a render around whether DOUBLING the sampled sequence (a
full-length IC-LoRA guide, appended by `nodes_lt.py:407` rather than written into
the frames) would cost memory. It did not — three ingredients takes sat at
24.8/25.7/26.9 GB while the token count went 9,690 -> 19,380. That is the same
answer for the same reason: the ~24 GiB int8 transformer dominates and activations
are streamed, which is exactly WHY a 2.7x frame range fits in a 1,141 MiB band. If
activations scaled, that band could not exist. So duration, guide length and any
other sequence-length axis are all answered — what they cost is TIME (281s vs
148-248s for the doubled guide), and time is a footnote on this project, not a
reason to revert a graph change. Spend a render on what the graph does to the
IMAGE. Only a change to WEIGHTS resident at once — a second heavy model, a
different base, a new adapter loaded alongside — reopens the VRAM question.

**SCOPE (added 2026-09-26): BOTH PARAGRAPHS ABOVE ARE THE 5090 UNDER `--lowvram`,
AND THEY DO NOT TRANSFER TO THE SPARK.** The flat band comes from `--lowvram`
streaming weights on a 32 GiB card. The Spark runs `--gpu-only`, and there memory
DOES grow with take length. Same package (`ltx25-i2v-bridge`), same 1920x1088 at
24 fps, same argv, box-wide `hostPeakMb` from `context_json.gpu`: 15 takes of
7.71 s sat at 98,819-98,923 MiB and 5 of 6 takes of 15.71 s at
107,391-107,707 MiB (the sixth read 111,249), roughly +8.6 GiB for +8 s, about
1.1 GiB per second of take. Those Spark peaks are box-wide and include the helper
brains and whatever models were resident, so they bound the growth, not a
package's own cost; Spark rows since 2026-09-26 also carry the Run's own
`preSubmitMemAvailableMb` and `minMemAvailableMb` (RIG_DGX_SPARK.md). Do not
quote "sequence length is free" on the Spark.

**TWO-STAGE EARNS ITS COST ON A SHOT WITH NO FACE IN IT (2026-08-25).** The
measurement that moved the default was about IDENTITY — a 70px face becoming
452px — so the open question was whether the extra ~60s buys anything on a
faceless shot, where `native` would then be the right rung and the default merely
expensive. Answered on scene 1 of the matrix project, same prompt, same 6.04s,
same 145 frames, same 1920x1088 canvas:

| | 1a two-stage @ `upscaled-2x` | 1e single-stage @ `native` |
|---|---|---|
| clip renders | 1920x1088 | 960x544 |
| motion mean | 8.53 | 4.94 |
| colour spread | 3.07 | 3.82 |
| colour jump max | 1.05 | 1.99 |

**The reliable signal is SHARPNESS, and it is not subtle.** At the same timestamp
the two-stage take resolves individual bricks, mortar, graffiti, window bars,
pipe hardware, rain streaks and puddle reflections; the native take is soft
everywhere, with flat brick and blobbier steam. That is a property of the
sampling resolution, so it transfers.

**Do NOT lean on the motion and colour numbers from this pair.** The two takes
ended on different seeds, so they are different alleys, and those three figures
are partly scene rather than geometry. The comparison was run with prompt,
duration, canvas and frame count matched and the start frame NOT matched; a
future run wanting a clean colour comparison has to match the seed and re-render
the keyframe before animating.

`native` stays offered and stays honest — it is the rung qualified at n=7 and it
renders faster — but it is a deliberate trade against visible detail, not a
free saving on shots without a character.

**MSR HOLDS ONE PERFORMER AND NOT THE OTHER, AND THAT ASYMMETRY IS THE RESULT
(2026-08-26).** `ltx25-msr-two-stage` was forked from the default lane so the
confounded first MSR comparison could be re-run with everything but the
reference conditioning held fixed: same shot, same seed 60128388, same motion
prompt byte-for-byte, same 1920x1088, same 15.04s/361 frames, and a start frame
that decodes to identical raw RGB in both runs. Twenty-five samples per clip,
each frame split at the midline, each half scored against that character's own
Source Artifact by `lib/qa/face_identity.py`:

| | median | min | >0.343 | median face |
|---|---|---|---|---|
| Zero, shipped | 0.3343 | 0.1287 | 11/25 | 154px |
| Zero, MSR | **0.4597** | **0.3396** | **24/25** | 161px |
| Bandwidth, shipped | 0.3801 | 0.0766 | 19/25 | 153px |
| Bandwidth, MSR | 0.3831 | 0.2405 | 16/25 | 157px |

Both performers ENTERED at the same score — the shared start frame reads 0.5730
for Zero and 0.5533 for Bandwidth, a gap inside noise — so both lanes were handed
the same two well-identified people. Both lanes then lose identity from it; MSR
halves Zero's loss (−0.24 -> −0.11) and does nothing whatever for Bandwidth's
(−0.17 both). Face height matches across lanes to within 8px and all 100 samples
clear the 82px floor, so this is not framing.

**And it did not win by going static**, which is the explanation that has to die
before any identity gain is believed here: `motion_mean` 6.57 -> **8.03**,
`face_motion_mean` 8.23 -> 8.89, `dead_seconds` 0 both. MSR scored higher while
moving MORE. VRAM 25,388 MB, first attempt.

**What it does NOT show:** that MSR stops decay. Split into thirds every drift
figure is inside the 0.1 noise band, the shipped lane's included, so this shot
never tested the decay claim — MSR's advantage is a LEVEL, not a slope. The
measurement also is not neutral: MSR conditions on the very artifact the score is
taken against, while the shipped lane reaches it only through the keyframe. The
asymmetry is the reason to think that is not the whole story, since a lane merely
pulling toward the anchor would have moved Bandwidth too.

**The open question is expression, and TWO RENDERS FAILED TO TEST IT.** Anchor
resolution (both 1.98 MP), face size, framing and start-frame quality are all
excluded. Bandwidth SINGS the whole clip where Zero stays closed-mouth, and both
anchors are closed-mouth studio headshots, so the pose confound documented above
for head turn is the obvious candidate. It is still a candidate.

Attempt one added "keeping her face level and open to the camera" and the model
answered by MOVING THE CAMERA: it pans until Zero leaves the frame, her face
gains 32px, and the instrument scores CROWD MEMBERS in his half at 0.00-0.12. A
clause naming the camera is not a single-variable change to an action.

Attempt two was structurally parallel and framed cleanly (25/25 judgeable both,
162px/157px) — and the treatment never applied. Sampled at six points she is
singing in every one. **The clip lane follows the START FRAME's posture over a
contradicting motion prompt.**

So expression cannot be A/B'd through the motion prompt on this lane at all. The
only way to change what a face is DOING is to change the keyframe, which moves
the start frame — the one thing a matched comparison cannot afford to move. A
future test has to accept that trade and say so. Do not tune MSR until it is run,
and do not read either control clip as evidence about expression. Full detail, including the side-assignment step and why the built-in
`identity_self`/`identity_anchor` columns are meaningless on a two-hander:
`docs/MSR_MATCHED_COMPARISON_2026-08-26.md`.

### Ingredients reference-only control — 2026-09-08

**Completed composition failure.** Project
`bcfb0a4a-f5fd-4155-8901-1f64469dfabc`, Shot
`855ab6d8-6b6f-4b1a-91e2-8c7624c7ef81`, Run
`77602923-6989-455c-8600-f2e969d6d9e6` finished at
`2026-09-08T19:24:14.598Z`. The requested single photographic woman beside the
courtyard fountain remained an animated three-panel reference sheet: portrait,
full body and separate courtyard. Eleven sampled frames across all 121 output
frames corroborate the owner's report. Output is **960×544 final**, 24 fps,
approximately 5.04 seconds, one stage; ordinary two-stage I2V stays 1920×1088.

The original panel hashes, prepared sheet and frozen Run sheet all matched.
The exact instruction reached the text encoder unchanged. Submitted and durable
executed graphs match at
`e43fa725dffa54aaea79ecb4df6b9554f5b183254f42a78c012eefbfae580274`;
MP4 graph metadata corroborates them and fingerprints the frozen sheet
`6ab205f45462a46dde4ba8c470553470671a0990edacd55d669f6c85d9c5f6d6`.
The video SHA-256 is
`2aea163bab4d06f16b2d87b4f59f37911e678e2212d374e7cbd92a60d526db1d`.
Executed controls were Ingredients strength 1.3, guide 1, CFG 1, eight
`euler_ancestral_cfg_pp` steps and seed 20260908, using an empty latent and repeated
sheet guidance, with no opening-image node. Absence of that node did not prevent
the model from retaining the input layout.

This result joins the earlier guide-only failures below. It isolates a failed
input/prompt/graph/model combination, not a general cause or adapter ranking.
It did not test MSR's separate subject and background inputs and does not prove
Qwen is mandatory. The owner authorized retiring the exact
`ltx25-ingredients-reference-only` package from new selection/admission while
retaining its package, Runs and receipt readers. The older
opening-image-plus-Ingredients package and accepted Zero reference are preserved.
Full completed-control evidence: `archive/2026-09-19/INGREDIENTS_REFERENCE_ONLY_CONTROL_2026-09-08.md` (private).

### Ingredients guide-only history — 2026-08-24

The following is the dated experiment record, including its original conclusion.
Its measurements remain evidence; its imperative wording is not current
operating authority. The fresh-seed sequence and changing guide/graph/prompt
inputs do not isolate a universal cause. The September 8 control above is a
different failed configuration, not a rediscovery or invalidation of this work.

**DO NOT "FIX" THE INGREDIENTS GRAPH TOWARD THE VENDOR'S. Four attempts on
2026-08-24, all measured, all worse — the last one catastrophically.** Same shot,
same lane, fresh seed each, `identity_anchor` against a 0.343 stranger floor:

| config | anchor | note |
|---|---|---|
| start frame + 1-frame guide (**shipped**) | **0.615–0.670** | the only good one |
| + full-length guide @1.2 | 0.394 | subject receded; face 0.1193 |
| + full-length guide @1.0 | 0.492 | face 0.1527, still receding |
| + a prompt clause denying the sheet authority | 0.637 | became the sheet's own headshot on a white backdrop |
| vendor-correct graph, no start frame | **−0.093** | anti-correlated; not her, not the place |

Every deviation from the shipped config is REAL and still true: the guide is one
frame where the card says "the still sheet looped to the output's length", the
loader runs 1.0 where the vendor's 2.5 blueprint runs 1.2, we squeeze the sheet
instead of scaling its shorter side to 544, we run 960×544 not the adapter's
768×448 trained bucket, and we add an `LTXVImgToVideoInplace` their graph has zero
of. **Fixing them made the output worse, and the reason is not the graph.**

**Cast/authority/location relax for sheet-conditioned shots only (2026-08-17).** A
reference SHEET carries identity on a 2.5 base — identity_anchor **0.6993 median**
over five runs, well clear of the **0.343** stranger floor — so when
a Shot's clip pin resolves to a sheet package (`ltxPackageUsesReferenceSheet`), the
sheet supplies the person and the location panel and the plain keyframe supplies
composition. Those three blockers lift for that Shot and the source snapshot records
the REAL library ids. Everything else is unchanged: same five bindings, same package
bytes, cast Shots on the sovereign lane still refused, id-less legacy
character/location still refused, unrecognised pin fails closed.

**A style's treatment field places objects when it names them — 2026-09-01.**
Seven renders, one alley, seed 77001, z-image, the `[Style]` section the only
variable. Two arms named a fixture; both built one. Rewriting the noun as a
sentence about physics changed nothing, and stripping the scene's own signage
did not stop it:

| `[Style]` text | result | SSIM vs A |
|---|---|---|
| A `Neon Sign, Bent Glass Tubing` | two glass fixtures on plinths | — |
| B `light exists only as glowing gas inside bent glass tubes, dark transformer housings` | the SAME two fixtures | **0.654** |
| C B's text, scene cut to "one bare sodium bulb, no signage" | the same two, standing beside the bulb | 0.490 |
| D `gouache, opaque watercolour, paper tooth, pigment pooling` | a painting, no hardware | 0.279 |
| E `bloom haloing every light source, colour fringing, magenta and cyan spill on wet brick` | neon noir, no hardware | 0.335 |

**So it is the noun, not the label and not the grammar.** B is a total rewrite
of the field and lands 0.654 from A; D is four words and lands 0.279. The field
has full authority — it spends it on building the thing when the thing is
nameable, and on the whole picture when it is not. E is the control that
matters: the neon LOOK is completely separable from the fixture, and reads
*stronger* without it, so this needs no LoRA.

**A device word in `[Tags]` is harmless; it is `[Style]` that places.** Measured
the same day: `Security Camera` (tags) with a treatment of compression
artefacts, fisheye and a burned-in timecode rendered the frame AS footage, no
camera in it. `Retro Terminal, Phosphor CRT` with scanlines, CRT bloom and
overlaid readout text rendered the alley graded green with a text column over
it, no monitor in it. Both are `overlay`; A is `device`; D and E are
`treatment`.

`styleBehaviourForecast` in `lib/projects/style-input.ts` predicts `device` from
the treatment text and **advises rather than refuses** — the fixtures in A were
invented, coherent, and nobody asked for them, which makes them a look worth
reaching on purpose. It forecasts `device` only: overlay has two samples.

**The `[Tags]` slot barely styles; `[Style]` does the work — 2026-09-01.** Four
more renders, same alley, same seed 77001, same `[Target]`. The treatment field
held IDENTICAL and generic across three arms (`flattened perspective, visible
surface texture, muted limited palette, soft edges`), so the format tag was the
only variable:

| `[Tags]` | result |
|---|---|
| `Medieval Hanging` | photoreal alley. **No hanging, no cloth, nothing placed.** |
| `Security Camera` | photoreal alley. No timecode, no fisheye, no vignette. |
| `Gouache Painting` | a clean digital illustration — but **not gouache**: no paper, no brushwork, no pooling |

Against the same word in the trailing slot: `[Style]: gouache, opaque
watercolour, paper tooth, pigment pooling` gives an unmistakable gouache
painting with a paper border, visible brushwork and pooled pigment. **SSIM
between the two gouache arms: 0.496.** Same word, same everything else, and the
slot decides whether you get the medium or a vague stylisation.

**This refuted the hypothesis it was built to test.** Woven Tapestry, Stained
Glass Panel and Linocut Block each placed an object in frame, and that was
blamed on artefact nouns in their `[Tags]` — `Medieval Hanging`, `Leaded Panel`,
`Reduction Block`. Arm A above says tags place nothing. The objects came from
their TREATMENT fields, through nouns the forecast's list does not carry:
"worn selvedge edge", "black lead came", "ink caught on the block edge", "blank
paper as the third colour".

**The list was deliberately NOT widened for those.** "paper tooth" is in the
measured-good gouache arm and "blank paper as the third colour" is in a
measured-bad one; a rule separating them on the word `paper` would fire on both.
Some placements are subtler than a word list can catch, and a forecast that
false-alarms on a working style is worse than one that stays quiet.

**Sand On Glass cannot be reached, on two attempts.** Its own words are all
process (`grains piled thick for dark and swept thin for light`, `fingertip drag
marks`) and rendered a plain photograph. Reworded to describe the PICTURE
instead (`glowing amber monochrome`, `forms made only of light and shadow`,
`grainy soft-edged shapes`, `no fine detail anywhere`) it moved the lighting
warmer and stayed photographic. Sand animation looks to be outside what z-image
holds, which is a capability finding rather than a wording one.

**A placeable noun places from ANY slot — it is caption frequency, not position
— 2026-09-01 (second pass).** The tag experiment above found `Medieval Hanging`
and `Security Camera` placing nothing from `[Tags]`, and the object-noun rule was
measured on `[Style]`. Both were then over-generalised into an exemption: shot
entries compose into `[Target]`, camera language is normal there, so the advisory
was switched off for them. Twenty-four renders later:

| words | slot | result |
|---|---|---|
| `camera close behind the figure at shoulder height` | `[Style]` of a shot | **a man holding a DSLR, in frame** |
| tags `Whip Pan, Swish Pan` | `[Tags]` | **a frying pan, with smoke** |
| `the camera set far back from the subject` | `[Style]` of a shot | no camera |
| `the far figure turned to the camera` | `[Style]` of a shot | no camera |

**So the slot does not decide and the effect is not deterministic.** What
predicts it is whether the noun's dominant caption meaning is a physical object.
"Pan" is overwhelmingly cookware and only rarely a camera move, so the object won
from the LEADING slot — which refines rather than contradicts the tag result:
`Medieval Hanging` and `Security Camera` are dominantly the things the tag meant.

The advisory now fires for every kind. A shot author who means the apparatus can
write it and ignore the warning; what they can no longer do is not be told.

**The artist axis landed 8 for 8, and that is the surprising half.** #81's
founding measurement is that a bare name is unreliable — "Makoto Shinkai"
returned a real anime frame and "Arcane by Fortiche" returned a photograph.
Every entry here was required to survive its own movement name being deleted, so
each carries concrete visual vocabulary (line weight, palette, edge treatment,
fill behaviour) alongside the name. All eight rendered as the movement:
Constructivist Diagonal as a genuine screen print with a paper edge, Ukiyo-e
Woodblock as flat colour with a keyline, Whiplash Nouveau with the whiplash line.
**A named influence is reliable when it is not carrying the prompt alone.**

**Two shot failures were NOT vocabulary.** `Straight Down Overhead` states its
viewpoint six ways ("viewpoint directly above, looking straight down", "strictly
no horizon line") and rendered a front-on portrait — the instruction was clean
and simply not obeyed. `Slow Push In` collided with its own showcase scene,
producing a face with the machine subject floating in front of it. Neither is a
word to fix; the first looks like a capability limit and the second an argument
for a shot entry choosing a subject that suits it.

**The managed views were a ~1 MP bucket that no code of ours chose — 2026-09-05
(measured after the owner: "bandwidth headshot was detailed and her side shot is
not as detailed").** The upload spec (input floor) and the clip, keyframe and
board canvases were fixed in August; the six view recipes' OUTPUT size never
was. The official-full Qwen graph's Kontext scale snaps Image 1 to a ~1.05 MP
bucket by aspect (880x1184 for a portrait), so every generated view has had two
thirds of the upload's pixels since day one (uploads 1.57 MP; the July grounded
lane rendered 768x1152, smaller). Measured on Bandwidth's chain, her upload as
the anchor, sharpness at a common scale, identity against the headshot:

| image | canvas | face width | sharpness | identity |
|---|---|---|---|---|
| headshot upload | 1081x1455 | 429 px (40% of frame) | 300 | 1.000 |
| Full Body v4 (from the headshot) | 880x1184 | 90 px | 234 | 0.649 |
| Side v7 (from the headshot) | 880x1184 | 175 px | 207 | 0.626 |
| Back v8 (from the body) | 880x1184 | no face | 206 | n/a |

Identity held (both generated faces sit above the 0.45 to 0.63 band two real
photographs of one person score). The detail loss is three things: FRAMING (a
full-length figure at 80% of the canvas gives the face 90 px, a profile 175, the
headshot 429; that is the face-fraction law of Aug 19 and no lane changes it),
the BUCKET (a quarter of the upload's pixels for the whole figure), and a
per-hop SOFTENING (300 to 234 to 207) that had never been measured before.

**And every Qwen edit pass loses a little colour — the same day (the owner:
"close but the coloring is a bit off").** Zero's chain, figure pixels only,
background masked:

| image | mean brightness | mean saturation | bright pixels | cyan share |
|---|---|---|---|---|
| headshot upload (the official look) | 0.70 | 0.78 | 52% | 7% |
| Full Body v5 (every turn's Image 1) | 0.68 | 0.70 | 41% | 31% |
| Side drawn from the headshot (head-only, did not turn) | 0.65 | 0.75 | 39% | 29% |
| Side from the body, afternoon seed | 0.63 | 0.63 | 24% | 30% |
| Side from the body, new seed | 0.66 | 0.63 | 34% | 30% |

Not darker, duller: 0.78, 0.70, 0.63 down the lineage, and the same 0.63 on two
seeds, so it is the hop count, not the draw. The Side drawn straight from the
headshot looked richer because it was one step up the chain, and paid for it by
not turning. Registry 15 (the same evening) declares 1216x1632 for every view on
the project-keyframe fork of the package (above the bucket; the width and height
are hashed into the payload); its first Run is the VRAM measurement and had not
run when this was written. A colour match to Image 1 on the turn is a separate
unit, not built.

**The canvas, measured — 2026-09-05 evening.** Registry 15's first Runs,
through the routes, the app's own telemetry: Bandwidth's Side v8 at
1216x1632 peaked at 22,382 MB of VRAM and her Full Body v6 at 22,295, against
22,066 to 22,269 MB for the afternoon's bucket-sized runs. Two megapixels
cost about 150 MB. The like-for-like pair (her Full Body from the same
headshot on the same seed 424242, bucket against canvas), face crops at a
common scale, identity against the headshot:

| image | canvas | face height | face detail (crop at 256) | identity | saturation |
|---|---|---|---|---|---|
| Full Body v4, bucket | 880x1184 | 120 px | 75 | 0.649 | 0.373 |
| Full Body v6, canvas | 1216x1632 | 198 px | 164 | 0.921 | 0.406 |
| Full Body v7, canvas, RE-DRAWN from the v4 body (registry 16) | 1216x1632 | 166 px | 56 | 0.600 | 0.388 |
| Zero: Full Body v5, bucket, from his headshot | 880x1184 | 163 px | 263 | 0.900 | 0.585 |
| Zero: Full Body v7, canvas, RE-DRAWN from the v5 body | 1216x1632 | 227 px | 194 | 0.801 | 0.575 |
| Zero: Side v7 fa04d5f7, bucket, from the v5 body | 880x1184 | 135 px (profile) | 74 | n/a (profile) | 0.634 |
| Zero: Side v8 0ad89d77, canvas, from the v5 body | 1216x1632 | no face found (profile) | n/a | n/a | 0.611 |

1.65x the face, 2.2x the facial detail, identity from the one-person band to
0.92, colour closer to the upload. On a full-figure TURN (her Side v8 from
the body) the face is 158 px and its crop is softer than the bucket body's
(57 against 75): framing, not pixels, and a profile at that size is outside
what the face model can judge. Two confounds in the pair are not the canvas:
a headshot shows no wardrobe below the shoulders (the bucket body drew a
dress, the canvas body jeans), and the v6 words dropped "both complete
feet" (the canvas figure is cropped at the shins). The v7 re-draw from the
adopted body (registry 16) held the dress, the pose and both feet exactly,
but its face is softer than its 120 px source's: a second Qwen pass adds no
detail the source lacks. Detail comes from Image 1; consistency comes from
Image 1; a one-input recipe picks one.

### The words on both lanes, isolated (2026-09-06, project `799e265b`, five renders)

The remake's eight stills read as a photoreal man. The handoff's reading was
that the sketch's MEDIUM leaked into the still. Half right, and the half that
is wrong matters more.

**What was changed, through the routes, with nothing else touched:** the four
style-contract fields rewritten positively (staging reduced from 583 characters
of a young man's build to 288 of place alone), both scene settings de-negated,
and the hue words removed from panels 2 and 3 by hand.
`storyboardStyleContractAdvisories` went from **4 to 0**; the composed prompts
went from three-to-five hue words and one live negation each to **zero of
both**.

| what | before | after |
|---|---|---|
| sketch medium, panels 2 and 3 | colour render | **graphite, both** |
| panel 3 staging (`placement: left`, `posture: three-quarter` set by hand) | centred, front-on, full figure | **rear silhouette, arms spread** |
| panel 3 `shotSize: close` | full figure | full figure (**unchanged**) |
| still, world (shot 2 drew a literal sea) | ocean water under a nebula | **rings of light, water gone** |
| still, face | photoreal human head | photoreal human head (**unchanged**) |

So the hue finder's 8/8 correlation with the rendered medium holds and is
causal: remove the hue words and the pencil medium draws pencil. The two unset
framing axes are real and land hard. **`shotSize` remains inert even in a clean
prompt** — the staging clause is no longer fighting it, and a `close` panel
still drew a full figure, so the ambiguity theory is not the whole answer.

**The world rule reached the still, and that is the advisory's own prediction
landing.** The remake's shot 2 drew a literal sea under a nebula sky, filed at
the time as the critic's job (#128 step 4). The world field carried "a vast
**ocean**", "**coral-shaped** circuitry" and "no water as water" — three
positive injections of water and coral into a cfg-1 lane with no negative
channel — and `negative-phrasing` had been standing on that field since the
board was made. Stated positively, with `ocean` and `coral` replaced by "a
vast field of concentric rings" and "angular lattices of circuit-light", the
same shot on the same seed came back over the ring field with **no water at
all**. There is **no ocean/water finder.** What existed was a standing
`negative-phrasing` advisory on the world field, and nothing refused. A VLM
critic was not needed. Sheet: `docs/measured/2026-09-06-words-isolated-shot2.png`.

**Graphite held; the silhouette did not.** The after-sketch is pencil. It is
still a humanoid with a skull-ish head, not the faceless body-volume the
pencil medium is for. The sheet proves the medium; it does not prove Zero.

**And the still's face is decided by none of it.** Two opposite face clauses in
Zero's description — `a fine nose and a calm even mouth` and `two eyes of
steady white light and no other feature. No skin, no hair, no human face` —
produced near-identical stills on the same sketch. Image 2 was
`view: "body"`, his adopted Full Body v5, which is a correct flat-cel anime
being. **Image 2 was the being and Image 1 was graphite, and the still still
finished photoreal**, because the from-sketch instruction took "the body's
construction and its colours from Image 2" and never its STYLE — the word the
six view recipes carry and the reason they hold a being's look. `filmLook` is
deliberately excluded from that instruction, so nothing in it owned the finish
and Qwen fell to its photographic prior. That is #135: composer text plus a
`finish` token on the look, not a recipe bump.

One regression from the rewrite, recorded so it is not repeated: the still
overrode Image 1's rear-silhouette composition and drew a front-facing figure.
v5's clause "where the drawing's silhouette and these words disagree, the words
decide" was written to settle the subject's **body material** and is settling
its **pose**.

### The finish, measured (2026-09-06 afternoon, same specimen, commit `a745049`)

#135's scoped slice shipped and was put in front of the GPU on the same
specimen, through `POST /shots/render-all` only, two shots, no recipe bump
(`PROJECT_KEYFRAME_SKETCH_SOURCE_VERSION` is still **5** and the catalog is
still `["1".."5"]`). Look `finish` = `anime-cel`; the Image-2 clause gained
"**and its style**"; the words-decide sentence was scoped to what the body is
made of and how it ends, explicitly not pose, place, scale or facing.

| | shot 2 `_00004_` | shot 3 `_00003_` |
|---|---|---|
| finish | **held — flat cel, the photoreal prior is gone** | **held — flat cel** |
| pose / place / facing | front standing sketch → front standing still | **failed:** REAR silhouette, left of frame, arms into the ring tunnel → front-facing, centred |
| subject | male anime face, dark hair, mermaid tail | dark face and white eyes, muscled human torso, mermaid tail |

**So the finish token and "and its style" did the job they were written for,
and did it without a version bump** — the same package, the same slots, the
same snapshot keys, the stored `instruction` as the provenance. What did not
move is the same thing that did not move in the morning: the silhouette. The
morning's line was *graphite held, the silhouette did not*; the afternoon's is
*the finish held, the silhouette still did not*. The scoped words-decide
sentence was not enough to make Image 1's composition survive, which is the
open pose unit, not a reason to reopen #135 or to bump a recipe.

Both stills grew a **mermaid tail**, which is Zero's character record speaking
("below the hips, the body dissolves into a tail of cyan ribbons") and the
owner's to rewrite — no code. One finish on two panels is **not** the
one-panel-one-seed-per-finish grid the issue body asked for; that measurement
is still owed. Sheets:
`docs/measured/2026-09-06-still-finish-{shot2,shot3}-{sketch,anime-cel}.png`.

Guardian note, because the error text misleads: shot 3's first admission was
refused at 22 GB free against ~29 GB needed and the message said "Restart
ComfyUI and retry". **Nothing was restarted.** Qwen unloaded, the retry passed
at ~30 GB free. That refusal is the guardian working, per AGENTS §0.

## 10. Paused, deleted, and what holds each

**Paused, failing closed** (implementation present, fenced by a flag, un-pausable):
render batches, Keyframe Variations, the Ingredients composer, Cockpit workflow
editing. AI Director mutations/autofix are paused; the Director is a read-only advisor.

**DELETED, not paused** (implementation, templates and weights gone; restoring one
is new work against LTX 2.5, not a flag flip): **WAN TI2V and WAN S2V/lip-sync are DELETED, not paused** — both templates, both lanes, the segment-chain worker
and every writer of `method: "lipsync"`, and no WAN weight is in the 16-row model
set. So are LoRA training, pose/SAM3, LTX effects and inpaint/outpaint. Each keeps a REFUSAL so a
producer's stored Shot fails closed instead of rendering as something else, and
each keeps its stored-value parsers. Do not read a refusal as a paused feature:
`templates/` holds twelve files and none of them is one of these.

**"DELETED" WAS TRUE IN THE CODE AND FALSE ON THE SCREEN, UNTIL 2026-08-30.**
Everything above this line was already accurate — no WAN template, no WAN
weight, admission refusing every pin. The producer's view had not caught up, and
none of the five closed sets could see it, because every offending surface was
reachable through a module that is reachable for other reasons (8a at module
scale). What a producer could actually see:

- the Shot panel printed a **"WAN" / "S2V" badge** beside the duration, reading
  as a live engine choice;
- `prompt-contracts.ts` shipped two complete **WAN craft-advice contracts**,
  linted against and shown on any stored WAN pin, one lesson reading *"Use the
  lip-sync method for performance shots"*;
- `METHOD_OPTIONS` offered **"Motion (TI2V-5B)"** and **"Lip-sync (S2V-14B)"**,
  and `VIDEO_PRESETS` a **"Performance / lip-sync"** piece preset — both with
  zero importers, and both a second copy of a concept the shipping code owns
  elsewhere;
- `studioCapability` promised lip-sync **returns** "when that graph is promoted
  into a Workflow Package with a receipt", which nothing can keep;
- the 409 refusal itself said the lanes were *"paused for public alpha"* and
  told the producer to use a control deleted on 2026-08-21.

All cut or rewritten. **The method that found them was probing the running
pages, not grepping** — `curl` each producer page and match on the vocabulary of
a dead lane. A grep finds hundreds of legitimate refusals and stored-value
parsers and buries the six that render.

**And a deleted pin was a DEAD END, not just cosmetic.** The panel PATCHes
`motionEngine` straight from its draft and `validateShotPatch` accepts only
`"ltx"` or null, so a Shot carrying a stored `"wan"` could not save ANY edit —
change the prompt, press Save, get *"motionEngine must be 'ltx' or null."* — with
no way out, because the select that could have changed it is gone. Saving now
clears the pin. Refusing to RENDER a deleted lane is the fence working; refusing
to let a producer edit their way OFF it is a trap, and it survived because 0 of
10 stored Shots carry one. **When you fence a lane, check that a record already
inside it can still be edited.**

`EngineFamily` narrowed to `z-image | ltx` the same day. The ~60 sites that READ
`kind = 'render-chain'` and the `MotionEngine = "wan" | "ltx"` union both STAY —
they are the defence that stops a stored row entering the live queue, and
`insertHistoricalRenderChainJobForTests` exists only so they remain testable.

**Qwen-Image-Edit is load-bearing, not residue.** `project-keyframe-plain-policy.ts`
refuses NINE conditions — 11 until #57 deleted the asset and location blockers as structurally unfireable — and the cast family is in every real shot,
because the plain package binds `rawPrompt` and five slots and would silently drop a
cast member. The conditioned Qwen lane is the ONLY recipe family that declares a
character, and since #69 it is TWO packages: one reference, or two for a Shot
carrying two cast members under an ensemble policy.
Do not remove it without a validated replacement.

**Three ceilings must never return, and each is held by a TEST rather than by
this file:** the dead engine's fixed take budget
(`tests/no-legacy-take-ceiling.test.mjs`, which scans the whole repo), the
`LTX_BASE` swap and the 20 GiB VRAM floor it unlocked
(`tests/model-residency-heavy.test.mjs` asserts the real reservation —
under-reserving is how the 5090 freezes WSL), and `LTX_23_SHOT_CAPABILITY_AUDIT`
(`tests/scene-builder-boundary.test.mjs` asserts its absence).

**LTX 2.3 IS PHYSICALLY GONE** — the tree, not just this sentence. Commit
`ab87ed5` deleted 115 files and 75,622 lines: every 2.3/WAN/SAM3 template, the
seven IC-LoRA effect lanes and their chunk orchestrator, inpaint, pose transfer,
both WAN lanes, the segment-chain worker and the Ingredients canary.
`templates/` held 12 files and the workflow catalog 12 entries on the day 2.3 was
deleted; both have grown since with 2.5 work (**30** files and **24** catalog
entries as of 2026-09-19 — do not re-quote the 12s as current), and every entry
has a file on disk. **You do not need to go looking for 2.3 residue** — a
whole-repo test now holds that. The ONE legitimate 2.3 artifact is the
Ingredients IC-LoRA *adapter* file, a 2.3-trained adapter the vendor's own 2.5
blueprint loads; `gemma4_e2b_it_bf16` also stays, because it belongs to 2.5.

**`claimHeavyLibrary` has no production caller.** Only `renew` and `release` are
used, by `heavy-library-watcher.ts`. Do not "fix" the library lock; there is
nothing calling it to fix.

## 11. Where to look next

| doc | what it is | status |
|---|---|---|
| `docs/FEATURE_MATRIX.md` | the Active/Paused/Deleted register | machine-checked, current |
| `docs/LTX_2_5_REFERENCE.md` | vendor facts, each with a source and date | current; read before tuning a graph |
| `docs/MEASUREMENTS_2026-08-24.md` | pre-reset measurements | **the only copy — cite, never delete** |
| `docs/VALIDATION_RUN_2026-08-23.md` | eleven defects found by driving the app by hand | current, and the model for how to find more |
| `docs/CHARACTER_SHEET_STANDARD.md` | panel-count experiment, confound analysis | current |
| `docs/IDENTITY_MODEL_DECISION.md` | the framing law demonstrated, and the same-person control | **sole source for four controls — cite, never delete** |
| `docs/MSR_MATCHED_COMPARISON_2026-08-26.md` | MSR vs the default lane, everything but the lane held fixed | **primary source — cite, never delete** |
| `docs/SINGLE_CHARACTER_BASELINE_2026-08-27.md` | four one-character takes on re-shot anchors; pose and light dominate | **primary source — cite, never delete** |
| `docs/TWO_REFERENCE_STAGING_2026-08-27.md` | why positional/prop staging breaks a two-reference keyframe | **primary source — cite, never delete** |
| `docs/STORYBOARD_LANE_E2E_2026-08-27.md` | one project from a sentence to clips, and the seven things only running it found | **primary source — cite, never delete** |
| `docs/STORYBOARD_TO_PROJECT_PROCESSOR.md` | board -> project, its invariants, and two defects found building it | **primary source — cite, never delete** |
| `docs/STORYBOARD_STYLE_CONTRACT_2026-08-27.md` | the board's two style layers, the brain's measured rate, and why the contract is not a snapshot key | **primary source — cite, never delete** |
| `docs/CUTLIST_LTX25_NATIVE.md` | a work QUEUE, not a record | partly superseded — see its banner before acting on an item |
| `docs/SESSION_HANDOFF.md` | the crop-ladder measurements | superseded in part; test-load-bearing |

**The open issues are the roadmap.** `gh issue list` beats any list kept here,
because a list kept here goes stale and an issue does not.

**Public alpha is not ready.** What works end to end, verified by render:
character creation (describe → generate → settle → hash-bound identity source),
the four-panel reference pack on z-image, keyframes on both lanes, clips on
`ltx25-i2v-two-stage`, and continuation from a previous clip's final frame.


## Retracted identity comparison — retained during 2026-09-07 documentation cleanup

**RETRACTED: 0.394** compared a 960x512 landscape band with a 768x960 portrait,
so it measured a framing difference and is not a clean identity baseline.
The historical matched-shape control was **0.581 at 640x800**. These numbers
belong to that experiment and do not qualify the current Zero illustration or
an LTX model generally. The original account remains in
the archived session record, `archive/SESSION_HANDOFF_2026-08.md` (private).
