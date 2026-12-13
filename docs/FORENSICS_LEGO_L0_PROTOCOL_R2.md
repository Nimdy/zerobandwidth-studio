# Physical LEGO scene — L0 acquisition protocol, revision R2 (draft)

**Issue:** #18, stage L0. **Supersedes, where it differs:** [FORENSICS_LEGO_L0_PROTOCOL.md](FORENSICS_LEGO_L0_PROTOCOL.md)
(revision 2). That file stays byte-identical as the earlier version; everything it says that R2 does not change still
holds, section by section. R2 is recorded before any photograph is analysed.

**Standing.** This is a **development capability** protocol: it measures how the Forensics Lab's reconstruction
methods behave on a real, physical scene. It is **not** a courtroom, evidential or authenticity qualification, and
nothing in it qualifies F4, the incremental method or F5 for real casework. F5 stays EXPERIMENTAL / UNQUALIFIED; no
GPU training, model download or F5 admission is authorized here.

## R2-1. Correction: where the 1024 px bound applies (replaces the second row of §1 and §7 step 1)

The earlier revision said F4 `scene-geometry` enforces the 1024 px bound and that `frame-selection` accepts larger
frames. **That is wrong.** The gate is in **frame selection** (`forensics-server/frame_selection.py`): every frame
wider or taller than 1024 px is rejected there with the reason "unsupported dimensions: geometry V1 accepts 32–1024
pixels per axis without resizing". A full-size phone photograph (about 4000 px) is therefore rejected at selection,
and a photo set can end with every frame rejected. F4's receipts for such a run are unchanged, but its geometry view
now says plainly "Every frame was rejected … and why" instead of looking like a result.

The decision the earlier §7 step 1 asked for, a **recorded derivative transform**, now exists as its own versioned
instrument: `photo-normalization/v1` ([FORENSICS_RECONSTRUCTION.md](FORENSICS_RECONSTRUCTION.md)). It applies the
declared EXIF orientation, area-resizes the long side to a declared bound (default 1024, up to 2048), records tool,
parameters and input/output hashes, and keeps the original unchanged as the evidence. Its effect on pixel-level
claims is stated in its limitations: the derivative is not evidence of the original pixels.

## R2-2. Capture format (replaces the camera settings of §3)

- **JPEG.** Set the phone to capture JPEG (on iPhone: Settings > Camera > Formats > **Most Compatible**). RAW may be
  kept alongside, sealed separately; it is not an input.
- **HEIC is refused** by photo normalization unless it can be decoded faithfully, and today it cannot: the pinned
  FFmpeg 6.1.1 does not assemble HEIF grid images, so its decode would not be the photograph. A HEIC original is
  refused with the instruction to capture or export JPEG; no conversion is performed for you.
- Main 1× lens, the phone's 12 MP mode (48/50 MP modes are larger than needed and their decode is not yet measured
  within the 2 GiB sandbox), HDR / night / portrait / scene-AI / flash off, focus and exposure locked, fixed white
  balance if available. Record make, model, lens and capture mode.
- Do not disable EXIF: the orientation tag is applied and the 35 mm-equivalent focal length becomes a labelled
  "declared metadata prior, not a calibration".

## R2-3. Two separate conditions (replaces S1 and S1-H of §4)

The scene, lighting, ground truth (§5) and preservation rules are shared. The photographs form **two separate
conditions**, each acquired into its own investigation and analysed and reported separately. Neither condition's
photographs may enter the other's analysis.

**Condition T — the original 16-photo tripod experiment** (unchanged in substance from S1). The 24 tripod stations,
Ring A about 25° and Ring B about 50° elevation at 15° azimuth steps, with the station log and lens trilaterations, and
the preregistered 16 TRAIN / 8 TEST split of §6. Analysed with F4 (16 frames) after photo normalization at 1024, and
with the incremental method on the same normalized photographs. This condition carries the measured camera centres.

**Condition H — a dense handheld sweep, 80–120 photographs.** Two handheld orbits around the board:
- **Orbit 1** at about **25°** elevation and **Orbit 2** at about **50°** elevation;
- **5–10°** azimuth steps between consecutive photographs (dense overlap: the incremental method's default COLMAP
  thresholds registered only 2 of 16 synthetic views at 22.5° spacing but all 24 at 15°);
- a steady distance from the board centre, the subject filling most of the frame, no zoom;
- every photograph sharp; retake on the spot rather than keeping a blurred one.

Condition H has no station log, so its cameras have **no independent ground-truth centres**; it is evaluated on
registration share, model count, guard flags, reprojection error and the scene distances of §5, not on camera-centre
error. The incremental method takes at most 64 frames per run: a sweep of more than 64 photographs is analysed as
declared subsets (for example, alternate photographs), each subset recorded before analysis.

**S0** (calibration photos) and **S2** (stability repeat of Condition T stations) are unchanged.

## R2-4. Analysis order (replaces §7 step 1)

1. **CPU preflight:** two JPEG photographs from the chosen phone and settings, acquired into a scratch investigation;
   photo normalization at 1024; F4 frame selection and the incremental method over the two receipts. Report the
   recorded dimensions, orientation, focal prior and every rejection reason.
2. **Condition T:** photo normalization (1024) → F4 frame selection → F4 scene geometry; and photo normalization →
   incremental method (`estimated`, the default, and `metadata-prior` intrinsics, each a separate run). Compare camera centres with the
   station log (C1 of §6).
3. **Condition H:** photo normalization (1024, and separately 2048 as a declared option, not as a claimed
   improvement) → incremental method over each declared subset.

Every run is CPU only, within the declared budget, and its receipt is reported as a measurement of this scene.

## R2-5. Completion (amends §7 step 5)

L0 R2 is complete when the §7 conditions hold for Condition T, and Condition H has at least 80 sharp JPEG originals
over the two orbits, acquired with receipts in its own investigation. Any later change is a new revision, recorded
before analysis.
