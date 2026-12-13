# Physical LEGO scene — L0 acquisition protocol (preregistration draft, revision 2)

**Issue:** #18, stage L0 only.

**Standing:**
- This is preparation, not execution. No capture has happened.
- It authorizes no Gaussian training, model download, F5 admission, GPU reservation or instrument extension, and no change to an instrument contract.
- F5 stays EXPERIMENTAL / UNQUALIFIED, and F15 stays disabled.
- Nothing here qualifies F4 or F5 on real photographs.

**Status:** draft for owner review. Once approved, the merged commit is the frozen preregistration. Any later change is a new version, recorded before any image is analysed.

L0 produces three things:
1. a sealed set of original photographs of a real, physical LEGO scene;
2. an independently measured ground-truth record, kept apart from the photographs, with its own timeline and uncertainty evidence;
3. a frozen split and claim plan for a later, separately authorized L1.

**Every claim in this protocol has exactly one standing:**

| Standing | Meaning |
|---|---|
| **MEASURABLE NOW** | An existing supported method produces it. It is reported as a measurement of this scene, not as a qualification. |
| **NOT EVALUABLE** | A required measurement method does not exist yet. Nothing is scored until a method is built and separately reviewed. |
| **PROSPECTIVE TARGET** | A number fixed in advance for a future method. It is not a current pass/fail criterion. |

---

## 1. What the existing instruments can and cannot do

| Fact (source) | Consequence |
|---|---|
| F4 `frame-selection` takes at most **16** candidate frames from one case (`docs/FORENSICS_F4.md`). | L1's training set is exactly **16 tripod stations**. |
| F4 `scene-geometry` refuses any display PNG larger than **1024 px** on an axis (`geometry_child.py`, feature extraction); `frame-selection` itself accepts larger frames. The F3 `image-measurements` display proxy is FFmpeg `select` plus an rgb24 PNG, with **no resize** (`analyzers.py`). That FFmpeg run is capped at 16,777,216 pixels. | By code reading, a typical phone photo (about 4000 px wide) is **not admissible** to F4 today. The CPU preflight (§7, step 1) confirms or refutes this with real receipts. It is compatibility only; it pre-approves no normalization. Use the phone's 12 MP mode, because 48/50 MP modes exceed the 16.7 MP FFmpeg cap. |
| F4 has **relative** scale and **no external scale anchor**. | Millimetres come only from this protocol's measurements, applied after F4, never inside it. |
| F4 cannot register a held-out view against a frozen model. | Independent TEST evaluation is **not evaluable** today (C2). |
| F4's positive-control bounds are synthetic-fixture acceptance criteria, "not a promise of real-world camera accuracy" (`docs/FORENSICS_F4.md`). | They are **not** applied here as qualification. Only the subgates that this scene's ground truth can support are reported, with their uncertainty (C1). |

## 2. Physical scene

**Base:** one 32×32 LEGO baseplate, taped or clamped flat to a rigid board (≥ 40×40 cm plywood or MDF) on a stable table. Nothing on the board moves during a session.

**Coordinate system** (right-handed, millimetres):
- **Axes:** the origin is on the baseplate's top surface, at its marked front-left corner. **X** runs along the front edge, **Y** along the left edge, **Z** up.
- **Nominal studs:** stud `(i, j)`, with `i, j` from 0 to 31, has its nominal centre at `x = 4.0 + 8.0·i` and `y = 4.0 + 8.0·j`. The nominal pitch is 8.0 mm, a brick is 9.6 mm and a plate is 3.2 mm.
- **Nominal is not measured:** real placement accuracy is established by the lattice check (§5).

**Room:** two walls form one corner.
- **Back wall:** along `j = 22–23`, from `i = 4` to `27`.
- **Left wall:** along `i = 4–5`, from `j = 4` to `23`.
- **Height:** 10 bricks.
- **Colour:** courses in a **non-repeating sequence of at least four colours**.
- **Open sides:** the front and right stay open.

**Objects.** All are snapped on during a session. The anchor stud is the stud under each object's front-left corner. Each object's anchor stud, orientation (0/90/180/270°), footprint and height go in GT-pre. The table and cabinet are *intended* to create poorly observed regions; whether those regions are actually unobserved is not asserted (C4).

| ID | Object | Purpose |
|---|---|---|
| O1 | Table (2×4 top on four 1×1 legs, 3 bricks high) | Intended poorly observed region underneath. |
| O2 | Chair beside the table | Small, partially occluded object. |
| O3 | Tall cabinet against the back wall (2×3, 6 bricks) | Intended poorly observed region behind it. |
| O4 | Red 2×2 brick in the open floor | Position target. |
| O5 | Multicolour 1×2 stack, 4 high | Height target. |
| O6 | Flat 2×4 tile pattern on the floor | Planar texture target. |

**Avoid in L0:** transparent, chrome or glossy pieces, minifigures, and anything not snapped.

**Markers:** four printed **ArUco DICT_4X4_50** markers, IDs 0–3, nominally 24 mm, glued onto 4×4 tiles at anchor studs `(0,0)`, `(28,0)`, `(28,28)` and `(0,28)`, outside the room. Print on matte paper with a laser printer. The printed size is *measured* (§5), not assumed.

## 3. Materials and instruments

**LEGO:** the baseplate, about 250 opaque standard bricks in at least four colours, and the object parts.

**Instruments.** Resolution is not accuracy. Each instrument's accuracy is the manufacturer's stated figure plus this protocol's own check, both recorded.

| Instrument | Resolution | Accuracy evidence required |
|---|---|---|
| Digital caliper, 150 mm | 0.01 mm | Stated accuracy; zero check before each session; repeated readings. A gauge block, if available, is measured and recorded. Without one, accuracy is "manufacturer-stated, not verified". |
| Steel ruler, 300 mm | 0.5 mm graduations | Not an accuracy claim. Reading uncertainty comes from three independent readings per distance. A 3D distance taken with a ruler carries its measured spread, never "0.5 mm". |
| Tape measure, 2 m | 1 mm | Two independent trilaterations per station (§4). Their disagreement is the reported uncertainty. |
| Spirit level | — | Records the board as level. Not used for orientation claims. |

**Camera:**
- **Device:** one phone or camera. Record make, model, lens and capture mode.
- **Mount:** a tripod with a phone clamp, and a timer or remote shutter.
- **Settings:**
  - main 1× lens, 12 MP mode, JPEG (plus RAW if offered);
  - HDR, night, portrait, scene-AI and flash off;
  - focus and exposure locked for the session;
  - fixed white balance if available.

**Light:** two identical diffuse, flicker-free LED lamps at fixed positions, with window light blocked. Positions and settings are recorded.

**Space:** a station map around the board with 24 *planned* station marks. Stations are about 450 mm from the room centre, so the setup needs roughly 1.2 × 1.2 m of stable table.

## 4. Capture protocol

**S0 — calibration photos (separate session and record).** 15–20 photos of a printed 9×6 checkerboard (25 mm nominal squares, measured with calipers), with the same device and settings. They are preserved for a future intrinsics method. Smartphones correct distortion in-camera and their focal length changes with focus, so any future intrinsics are an estimate labelled as an analyst claim.

**S1 — main session: 24 tripod stations.**
- **Rings:** two rings over the open 180° sector, aimed at the room centre with the phone level.
  - **Ring A** (A1–A12): about 25° elevation, 15° azimuth steps.
  - **Ring B** (B1–B12): about 50° elevation, the same azimuths.
- **At each station:**
  1. Place the tripod on its planned mark.
  2. Take the photo, plus one backup, and retake any blurred frame on the spot.
  3. *Then* measure the lens position. Use two independent tape trilaterations from two marked baseplate corners, plus the lens height above the baseplate top.
  4. Record both readings and the time in the station log (§5), and only then move on.
- **Lens offset:** the lens aperture's offset from the tripod screw is measured once with calipers. Where the entrance pupil sits *inside* the phone is unknown; it is carried as its own uncertainty term (§5), not assumed away.

**S1-H — optional handheld sweep:** 60–120 overlapping photos for future denser methods. Sealed separately and not an L1 input.

**S2 — stability repeat:** after 15 untouched minutes, re-shoot stations A1, A6, A12, B1, B6 and B12.

**Preservation:**
- Copy by cable, never through a messaging app.
- Compute SHA-256 immediately.
- Acquire every original unchanged into the Forensics Lab investigation `L0 physical LEGO capture S1`.
- Record EXIF, device settings, lamp positions and session times.
- The full-resolution originals are never replaced; any derivative is a separate, recorded object (§7).

## 5. Ground truth: timeline, separation and uncertainty

Ground truth is sealed in a **separate** investigation, `L0 ground truth (sealed; not an input)`. F4 stages read only receipts from their own case, so no reconstruction stage can read it. Records are **append-only**: a later record never rewrites an earlier one.

| Record | When | Contents |
|---|---|---|
| **GT-pre** (`forensic-lego-l0-ground-truth/v1`) | Before the first S1 photo | Build: object anchors, orientations, footprints, nominal heights; marker tiles; wall extents. The **planned** station map (planned centres; labelled planned). Instrument identities and their stated accuracy. |
| **Lattice and instrument check** | Before S1, sealed with GT-pre | Caliper zero, and a gauge block if available. Measured long spans: four stud-to-stud spans of 24 studs (192 mm nominal) along X and Y, three readings each. Measured printed marker sides. Measured brick-stack heights. Output: the observed scale error and spread of the lattice. That spread, not ±0.2 mm, is the placement uncertainty used later. |
| **Station log** (`forensic-lego-l0-station-log/v1`) | During S1 and S2, appended per station with timestamps | For each station: two measured lens-centre trilaterations, the height reading and the photo SHA-256 it belongs to. Sealed at the end of the session as its own record. It does not edit GT-pre's planned map. |
| **GT-post** | After S2 | Every anchor rechecked, plus the ten distances. **Valid:** every anchor unchanged, and every distance within its pre-session spread plus the instrument check. **Otherwise:** the session is void and is recaptured. |

**Ten independent distances:** marker-to-marker, object-to-object and wall height, each read three times, before and after the session. Each is compared with its lattice prediction, and the disagreement is reported, not assumed away.

**Camera-centre uncertainty budget.** These terms are reported from the records, not asserted.

| Term | Source |
|---|---|
| (a) Trilateration | Disagreement between a station's two independent trilaterations |
| (b) Height | Repeated height readings |
| (c) Lens offset | Caliper measurement of the aperture relative to the tripod screw |
| (d) Entrance pupil depth | Unknown within the phone body. Bounded by the phone's thickness and carried as a uniform term. |

The planning estimate of about ±5 mm is a hypothesis these records test. It is not a measured tolerance.

**Not measured:** camera rotation and lens intrinsics. Any claim that needs them is NOT EVALUABLE.

```json
{
  "schema": "forensic-lego-l0-ground-truth/v1",
  "recordedAt": "<ISO time, before the first S1 photo>",
  "units": "mm",
  "frame": "origin baseplate top front-left; X front edge; Y left edge; Z up; nominal stud (i,j) centre = (4+8i, 4+8j)",
  "objects": [{ "id": "O4", "anchorStud": [14, 9], "orientationDeg": 0, "footprintStuds": [2, 2], "nominalHeightMm": 9.6 }],
  "markers": [{ "id": 0, "dictionary": "DICT_4X4_50", "tileAnchorStud": [0, 0], "printedSideReadingsMm": [0, 0, 0] }],
  "walls": [{ "id": "back", "studs": [[4, 22], [27, 23]], "bricksHigh": 10 }],
  "plannedStations": [{ "id": "A1", "plannedCentreMm": [0, 0, 0], "split": "train", "standing": "planned" }],
  "instruments": [{ "kind": "caliper", "resolutionMm": 0.01, "statedAccuracyMm": null, "check": "zero + gauge block or none" }],
  "latticeCheck": { "spans": [{ "fromStud": [4, 0], "toStud": [28, 0], "nominalMm": 192.0, "readingsMm": [0, 0, 0], "instrument": "ruler" }] },
  "distances": [{ "from": "marker0", "to": "marker1", "readingsMm": [0, 0, 0], "instrument": "ruler" }],
  "notMeasured": ["camera rotation", "lens intrinsics"]
}
```

```json
{
  "schema": "forensic-lego-l0-station-log/v1",
  "session": "S1",
  "entries": [{ "station": "A1", "photoSha256": "<sha256>", "measuredAt": "<ISO time>",
                "trilaterationsMm": [[0, 0, 0], [0, 0, 0]], "heightReadingsMm": [0, 0] }],
  "lensOffsetMm": { "readings": [0, 0, 0], "entrancePupilDepthBoundMm": [0, 0] }
}
```

## 6. Preregistered split and claims (for L1, which needs separate authorization)

**Split, frozen now:**
- **TEST:** stations 2, 5, 8 and 11 of each ring (8 stations).
- **TRAIN:** the other 16.
- **Excluded:** S2 repeats are for stability only; S1-H and S0 are not inputs.
- **Manifest:** the split manifest (photo SHA-256 by station) is sealed before any F3 or F4 run on S1.

**C1. Pose feasibility: F4 V1 on the 16 TRAIN photos.** This is a report about this scene. Passing it does **not** pass F4 real-world qualification.

| Sub-measure | Standing | Definition |
|---|---|---|
| Registered share, denominator 16 | **MEASURABLE NOW** | From the F4 receipt. Unregistered stations are listed by ID. |
| Connected components | **MEASURABLE NOW** | From the F4 receipt. |
| F4's own outcome (result or abstention, with reasons) | **MEASURABLE NOW** | From the F4 receipt. |
| Repeat determinism | **MEASURABLE NOW** | Rerun the same selection; F4's documented repeat comparison. |
| Camera-centre agreement | **MEASURABLE NOW**, report only | Proper Sim(3) of registered F4 centres onto the *measured* station-log centres. Report the RMS. `R` is the RMS distance of the measured centres from their own centroid, computed from the log, not the nominal 450 mm. Report RMS / R with an interval propagated from the uncertainty budget, plus the noise floor that budget alone would produce. F4's synthetic bound of 0.05 is shown for reference only. |
| Relative rotation error | **NOT EVALUABLE** | Rotation is not measured. |
| Translation-direction error | **NOT EVALUABLE** | It needs ground-truth orientation. |
| Arc-sweep / path claims | **Not applicable** | Station photos are unordered; F4 makes no path claim for unordered photos. |

**Staged stop conditions (operational, not qualification).** No L1 training is requested if any of these holds:
- registration is below 90%;
- there is more than one component;
- F4 abstains.

If the upper end of the RMS / R interval exceeds 0.05, any training request first needs explicit owner review of the camera evidence.

**C2. Independent held-out appearance on TEST: NOT EVALUABLE.**
- **The gap:** station centres alone do not give full TEST extrinsics. F4 cannot register held-out views, so no independent TEST score exists today.
- **Prospective route,** which needs separate review before use:
  - **Intrinsics:** from S0 by a qualified calibration method.
  - **TEST orientation and position:** from the four ArUco markers only, using marker-corner PnP in the ground-truth frame. The frame link comes from TRAIN images' markers, never from TEST scene content.
  - **Scoring:** only inside a predeclared room mask that excludes the marker tiles. The pose uses only marker pixels, and no scored pixel informs it.
  - **Cross-check:** measured station centres check the marker-derived centres.
- **Conditional scores:** a score using cameras fitted with TEST images may be reported only labelled **NON-INDEPENDENT (TEST pixels influenced the cameras)**, and never as TEST performance.

**C3. Physical surface geometry: NOT EVALUABLE.**
- **Why:** a sparse-feature residual to planes is not a validated measure of a reconstruction's physical surface accuracy or completeness.
- **What a future estimator must define and qualify before scoring:**
  - the evaluated 3D source (which points or surfaces, from which artifact);
  - correspondence or segmentation to the measured floor and wall regions;
  - matching and rejection policy, and outlier handling;
  - the denominator for missing regions;
  - a full uncertainty budget, including the lattice check and alignment.
- **PROSPECTIVE TARGETS** (not current criteria, and separate from L0 and from any F4 or F5 claim): median floor/wall residual ≤ 2 mm and p90 ≤ 6 mm.

**C4. Coverage and UNKNOWN: NOT EVALUABLE.** Neither F4 nor F5 tests or labels unobserved volumes, and visibility cannot be computed without camera orientation and intrinsics.
- **Fixed now in ground-truth coordinates** (definitions only, no scores), so they cannot be chosen after the fact:

  | Volume | Box |
  |---|---|
  | **V1 under the table** | Footprint of O1's top, from z = 0 to the underside of the top |
  | **V2 behind the cabinet** | Between O3's back face and the back wall, over O3's width and height |
  | **V3 wall interiors** | The wall bricks' solid volume |

- **Prospective method:** ray-cast from each camera's independently established pose (the C2 route) through ground-truth occluders. A volume is reported **UNKNOWN** only if no permitted camera ray reaches it.

**Not claimed at L0 or L1:** missing-object detection, hidden-object completion, before/after change, authenticity.

**Voids:**
- any ground-truth value reaching a reconstruction or training stage;
- any change to the split, standings, volumes, thresholds or region rules after S1 photos are analysed;
- an object moved between GT-pre and GT-post;
- an original edited, recompressed or replaced.

A guardian refusal stops the run.

## 7. Next actions

1. **CPU compatibility preflight (owner and me, before building).**
   - The owner takes two photos of anything with the chosen phone and settings and acquires them into a scratch investigation.
   - I run the existing F3 `image-measurements` on both, then F4 `frame-selection` and `scene-geometry` over those receipts, CPU only. `scene-geometry` is the stage that enforces the 1024 px bound.
   - I report the recorded display-proxy dimensions and whether `scene-geometry` refuses on dimensions. A refusal for any other reason, such as two unrelated photos not overlapping, is reported as such and says nothing about size.
   - **If not admissible**, L1 is blocked until the owner decides one of:
     - (a) a **recorded derivative transform**: tool, parameters, and input and output hashes, acquired as distinct evidence linked to its unchanged original, with its effect on pixel-level claims stated;
     - (b) a **separately authorized F4 extension**.
   - Neither is pre-approved here. The full-resolution originals are retained unchanged either way.
2. **Review this protocol,** then merge it. The merge commit is the preregistration.
3. **Gather the §3 materials, build to §2, run the lattice and instrument check,** and seal GT-pre.
4. **Capture S0, S1 and S2 to §4** with the station log, seal GT-post, and acquire everything as §4 and §5 describe.
5. **L0 is complete** when:
   - GT-pre and the lattice check were sealed before the first photo;
   - the station log and GT-post are sealed, and GT-post is valid;
   - all originals are acquired with receipts;
   - at least 16 TRAIN and 8 TEST station photos are sharp;
   - the lighting log is unchanged;
   - the split manifest is sealed.

   L1 then needs separate authorization: CPU F4 first, then a GPU budget only if C1's stop conditions are clear.
