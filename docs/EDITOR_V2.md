# Editor V2

## The editor today (read 2026-11-23, main `cdc114d`)

This section describes the editor in the code today; the section after it
describes the real-media acceptance tooling. The October 2026 editor (its tabs,
five lanes and Tide clips) and its acceptance runs moved on 2026-12-02 to the
private documentation archive
(`archive/2026-12-02/EDITOR_V2_OCTOBER_2026_HISTORY.md`): that surface has since
been replaced, so none of its measurements applies to the current build.

**One Edit surface.** The cut is `EditSequenceEditor`. On the Edit stage it is
the stage itself. Until a cut exists it offers **Start the cut from the plan**
and **Start empty sequence**. Below that, the shots in board order keep their own
play-through and shot-order export, which the Director's Edit step reads. The
**Shot timeline | Sequence editor** switch survives only for a frame-edited
project (`timelineEditMode`).

**The Director's Edit step is Review & fix (owner, 2026-12-08).** On a Film with
the Director, **Make my cut** lays out the plan and the cut plays in a plain
player over its shots, with **Fix shot N** beside it for the shot under the
playhead (`components/editor/edit-review-fix.tsx`): **Retake a stretch** (DGX
Spark, pictures only: a stretch inside the take redrawn with both ends held, for a
bad hand or face, or the take's ending with new words; `ltx25-retake`), **New take**
(the whole shot on a fresh clip seed, `motionSeed`, never the still's `seed`),
**Make this shot longer**, and the shot's take stack. Retake a stretch is also in
Editor mode's take stack and on the Director's Motion step. Its stretch is picked on
the picture: the take plays in the panel, **Start here** starts the stretch at the
last grid place at or before the paused frame (everything before it is kept, so a
hand the take already put wrong stays wrong; start before it happens), **End here**
ends a fix at the first place after it, and a bar shows what is kept and redrawn.
A running retake shows its live render in the panel, open or closed. Each is a new take beside the one the cut
plays; the cut changes only when the artist puts the take in through the bar's
**Newer take** review (one undoable edit). There are no tracks, mixer or titles
on this step: **Open in Editor mode** is the full editor on the same cut. A
project song makes a visual project a song-cut piece rather than a Film
(`filmPlanningApplies`), so attaching one to a Film takes its Edit step back to
the full editor. A Film's sound goes into its cut instead: **Add sound** in the
editor's bar takes a ZB Radio track or any file (music, a speech, a voice
recording, an effect), imports it byte for byte through
`POST /api/projects/[id]/edit-sequence/audio` (multipart, or JSON `{ radio }`) and
places it on A2 · Music, A3 · Narration or A4 · SFX in one undoable edit
(`lib/projects/edit-add-sound.ts`); music stops where the picture ends, with a
two-second fade, and a muted target track is unmuted in the same edit.

**Editor mode** opens the whole film full screen. Press E, or open it from the
address (`?editor=1&lens=…`). It is `EditorModeLayer` → `FilmEditor`, with the
Board, Still, Motion and Edit lenses and the take Compare (P9, P10). Its bar
offers Start the cut while the film has none. At the Edit lens it mounts the same
`EditSequenceEditor`, so both ways in edit one cut.

**Six tracks.** Every new cut, from the plan or empty, has the same six tracks:
V1 · Picture, V2 · Overlay, A1 · Clip sound, A2 · Music, A3 · Narration and
A4 · SFX. From the plan, each shot's selected take goes on V1. Its own sound goes
on A1 for every shot, linked to its picture, at gain 0 until someone has heard it
(owner decision A, 2026-11-23); a shot that keeps its ambience starts kept, and a
spoken line goes on its own A5 · Dialogue track at full level. The song
goes on A2 and the voiceover on A3. A Film shot plays its slot from its first
frame, and the take's half-second handle stays covered by the next shot. At a
scene change the incoming take dissolves in over 8 frames of its own opening
(`lib/projects/film-clip-handle.ts`). A cut saved before A4 existed adds it with
its first sound.

**Hearing the cut in Editor mode (2026-12-09).** A sound laid in the cut (Add
sound, the radio shelf) shows on A2 and plays with the film: `filmEditorCutSounds`
lists the cut's audio clips that belong to no shot, where the cut puts them and why
a silent one is silent (muted, soloed out, level 0), and `FilmEditorCutMusic`
plays them on the film clock through the cut's own sampler, so fades, mute, solo
and ducking match the cut; a project song stays the bed. A1 and A2 each have a
whole-track switch (**Track off · turn on** on A1 when its track is muted, **Track
on/off** on A2), one undoable track-settings edit each. Each slot draws its clip's
still lead-in (vertical ticks, under the shot before) and its spare tail
(diagonal, under the shot after), with a legend in the bar and the numbers on
hover.

**Pop out (2026-12-09).** **Pop out** moves the monitor, its transport, the take
stack and the AI operation cards into their own same-origin window, which can be
moved to another screen, resized or made full screen. The Editor renders into it
through a portal (one React tree), so the playhead, the shot on screen and new
takes reach it with nothing sent between windows, and its keys go to the Editor's
own handler. Closing it, **Bring back**, leaving Editor mode or leaving the page
docks the monitor; a blocked popup is said in words.

**Shoot shots N–M as one take (2026-12-10, DGX Spark only).** The take stack
offers 2-4 consecutive shots of the shot's own Film scene drawn as one native
multi-shot LTX take (`components/editor/film-multishot-take.tsx`). The card
shows the exact paragraph (each shot's own clip words joined by "A hard cut
transitions to the next shot: ", editable), each still and the frame it is
written at, the length and the cost. A group that cannot be shot says why. A Film
shot is at least 5 s, so in practice two shots fit in the model's 20 s. The take
comes back cut into one candidate take per shot ([MEASURED_REFERENCE
§8ee](MEASURED_REFERENCE.md): the take is split, never played whole); nothing is
put in the cut, and each shot's piece is used from its own take stack. The
same card opens under the Director's reply to "Shoot shots 1 and 2 as one take"
(the shot numbers the Editor shows); the conversation itself queues nothing.
Shots are numbered as the Editor numbers them: a Film built from its board counts
its shots from index 0, and its first shot is still 01 (the cut's "Newer take" and
"Plan moved" review counts the same way since 2026-12-10; it had said "00").
A piece has no Run of its own: in the take stack it says **one take**, names the
take it was cut from ("Cut from the one take of shots 01–02 … Run 0c2818e0") and
opens that take's Run for its receipt, instead of "no receipt"
(`readShotTakePieces`, served with the shot's Runs by GET …/takes). A piece is
already cut past its still's lead, so it enters the cut **whole**, from its first
frame and, when the cut ripples, to its last: "Newer take", Compare's "Use in the
cut" and the clip inspector's "Use in the cut" send `swap-source` with `whole`
for a take the source bin marks `wholeTake` (read from the piece's candidate
record). Before this a swap kept the old take's In, 14 frames into the piece
(The Last Relay 01–02, 2026-12-10, repaired by hand with a ripple trim).
[FEATURE_MATRIX](FEATURE_MATRIX.md) has the layout and its guards.

**The tools.** Each edit is one closed command, applied whole or refused whole,
exact to the native frame, through one history.
- P5: ripple trim, roll, slip, slide, swap take, retime by repeated frames,
  insert and overwrite placement, and rearrange.
- P6: the mixer (gain, mute, solo, ducking decided by placement), titles, lower
  thirds, end cards and captions, proxies, sprites and waveforms, the J/K/L
  shuttle, skimming, audio scrub and the trim monitor's loop.
- P7: the AI operations on a shot's clip. Each is a popover that shows its words,
  lane and cost before anything renders.
- P8: the cut's own exports: a draft preview, interchange (OTIO, FCPXML, FCP7 XML
  and a CMX3600 EDL), aspect versions and a project archive.

Undo moves back along the history, and a new edit branches without deleting the
redo branch. A replayed request returns its first answer.

**The master and its verdict.** Export renders one immutable master from the
exact plan the Program monitor plays, bound to its history entry and sequence.
It stays provisional until the artist presses **Approve this master** or
**Reject this master** beside it, with an optional note (PR #267). Until then
the master reads "Artist approval pending". The verdict is appended to the history, bound to the master's bytes
and sequence. Only the route's human press records one; the Director can read it
but not write it. On the Spark, every export also queues the Director's movie
review on the shared vision model.

**The picture fills the frame (2026-11-23).** The Program canvas and the master
read one fit, `editPictureFit`, with the older stitch exporter's rule
(`fitFilter`):
- a picture within 2% of its box's aspect covers the box, centred, with the
  residual cropped (4 rows off the top and bottom of a 1088-row take). That
  includes a picture-in-picture box of the take's own shape, which was drawn
  before with a sliver of transparent padding at each side;
- any other shape (a portrait take in a 16:9 cut, or a picture-in-picture box of
  another shape) is contained, centred, with transparent padding;
- a picture whose size cannot be read is contained.

Before this change both contained the 1920×1088 LTX takes in the 1920×1080 frame.
So every Film master exported from the cut before it has black bars 7 pixels wide
down both sides, and the preview drew the same bars. All six such masters were
read on 2026-11-23: takes 2, 3, 5, 6 and 7 of Four Seasons, and Road. Each has
columns 0–6 dark on both sides at 20, 60 and 100 s. Those masters keep their
bytes; exporting the same cut again fills the frame.

**Does a master play its plan?** `lib/qa/edit_master_agreement.py` measures a
master against the plan its export record holds, rebuilt from the takes' own
frames. `scripts/edit-plan-samples.mjs` reads that plan from a saved
`GET …/edit-sequence` body. It checks:
- pictures: the difference, each frame's position against its neighbours, and
  bars at the edges;
- that the cuts land on plan;
- dissolve weights;
- each sound's gain and lag, and silence where nothing plays;
- with `--canvas`, PNGs captured from the Program canvas.

Its self-test renders a small cut through the real renderer. The clean master
must agree, and each planted defect must fail the check made for it: a take one
frame late, a cut one frame late, sound 10 ms late, A1 at -3 dB, a 12-frame
dissolve where the plan has 8, and contained takes.

On take 7's master (2026-11-23, 144 frames checked) it reports:
- the bars, 7 pixels on each side, on every frame checked;
- every frame placed exactly;
- all 27 cuts it found on plan (9 planned cuts between alike shots it cannot
  see, as `cut_times.py` says of itself);
- dissolve weights within 0.019;
- 27 sound stretches within 0.04 dB at a lag of 0.0 ms.

Rebuilt in the master's own contained geometry, that master agrees with its plan
in everything (median frame difference 2.24/255).

Take 7's recorded sequence was also rendered again with the fix, from the same
take bytes. That was a CPU render outside the app, at the codec-default encode,
so it is not an export. It has no bars on any frame checked, and every frame
reads in the covered geometry. It agrees with its plan in every check, with a
median frame difference of 2.32/255 and a worst of 3.56. Neither result is a
verdict on whether the film is good.

The same instrument found one property of the renderer. A mono source is
upmixed at -3 dB on each side (swresample's default centre mix), so it plays 3 dB
under its gain per channel. The browser preview has not been measured against it.

**What is accepted.** Nothing on this build. No trim, roll, slip, slide, split,
overlap, mix, undo or refresh has been run on real Film media and accepted. The
editor has not been checked at 1314×969 or 1440×900. The Completion Matrix
(`docs/completion-matrix/motion-edit-lab.md`, P0 #8) and issue #2 hold what
remains.

## 2026-11-23 real-media acceptance tooling (zs#2)

The current cut (EditSequenceEditor on the Edit stage and in Editor mode) is accepted on real Film media without
touching the artist's project. The generic tools are in `scripts/editor-acceptance/`; the Spark controller and evidence
are in `qualification/editor-acceptance-zs2-20261123/` (`evidence/INDEX.md` says how to start, stop and reset it).

- **Sandbox.** `seed-project.py` copies one project (take 7) from the live app's reads: the stored record from
  `GET /api/projects` and every file it names, byte for byte, refusing when a frozen source or master differs from its
  pin or a file is reached through a symlink. `sandbox-next.py` serves the deployed build over that copy inside the
  reviewed CPU fence: every store in the sandbox, every `*_URL` service the code reads closed (it refuses a tree that
  reads one it does not close), developer fixtures off, no `.env*`. A seeded copy reproduces the live cut's `expected`
  identity exactly. The sandbox's service-control scripts are stubs.
- **ComfyUI is not simply closed.** `/api/comfy/view` proxies ComfyUI's `/view`, so a sandbox without it shows no take,
  still or master, and the source-mutation fence refuses song, narration and gain edits when ComfyUI's queue cannot be
  read. `comfy-view-standin.py` answers exactly GET `/view` (from the sandbox's own copies, with ComfyUI's ranges and
  ETags) and GET `/queue` (empty, which is true); every submit, upload, interrupt, free or other call is refused and
  logged.
- **Browsers.** The Spark's Playwright shell cannot decode H.264. `firefox-driver.py` drives the snap Firefox through
  geckodriver inside the fence (codec probe, the three documented viewports set exactly, frame 0 presented, paused seeks
  checked against `data-decoded-sources`, the canvas saved at its native size, every write logged). `chromium-probe.mjs`
  measures real-time playback, seeks, the Source monitor and wire bytes in a desktop Chromium on the owner's :3001 path
  or through a tunnel to the sandbox. Its guard (`request-guard.mjs`) refuses every write on a read-only run and every
  `export-verdict` body in every mode: the route records any caller's verdict as the artist's, so no automated run may
  send one. `live-guard.py` snapshots the live project by GET before and after each session and fails on any change.

First results (deploy 193): Firefox 157 decodes the takes and exposes WebCodecs; the Program canvas presents frame 0 at
1314×969, 1440×900 and 1920×1080 and paused seeks are exact, including inside a dissolve. On the live app the Edit page
fetched 0.75 MB of pictures where it fetched 133 MB on deploy 181, played 58.5 s of film in 60.1 s, and presented 20 of
20 paused seeks exactly. The Director transcript poll (about 2.5 MB every five seconds) is now its largest non-media
read. The preview's sound/picture offset reading is a new instrument and is not yet validated. None of this is the
machine acceptance (it waits for the pillarbox fix) or the artist's verdict.
