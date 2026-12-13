# Film planning without a song (#191)

A visual project with no attached song plans from its exact treatment and brief.
The planning table offers Film notes, three Film pitches, Film style, cast,
places and props, scene timing, then shots for each source scene. Attaching a
song offers the existing music stages. Recorded artifacts and old Direction
A/B/C cards remain readable when the source mode changes; a mode change does
not rewrite durable jobs or grant new decisions to inactive stages.

## Artist journey

1. On Brief, run Film notes and review the exact source pages, scene boundaries,
   spoken lines and visible ambiguities. Accept the reading or correct its JSON.
   Page coverage proves which words were processed, not that every meaning was
   extracted correctly.
   Film notes @4 can also classify complete unheaded narrative citations as
   source story units with `heading:null`. It does not invent headings or
   promote every nonempty field. One unit may cover several accepted places;
   timing and coverage remain later proposals. Old annotation versions and
   historical readings remain readable unchanged.
2. On Look, request three Film pitches. Generation leaves them unchosen. Draw
   optional proofs through the existing serial concept owner, then explicitly
   choose A, B or C. Proofs test the medium and composition without binding
   character identity images. Earlier accepted Directions remain visible.
3. Accept the Film style, presence, places and props. These share the existing
   design schemas and library owners, but use distinct `film.design.*` kinds.
   Shared two-person pictures retain both ordered cast identities under the
   project's existing ensemble policy. No pass silently splits the picture.
4. On Board, review scene durations and per-shot frame budgets. Literal seconds
   declarations come from exact source spans; missing, approximate, range or
   conflicting durations remain unresolved. A proposed duration is visibly a
   proposal. Code does not stretch scenes to match the project target. Each
   Director shot holds as long as its action needs, up to the rig's take
   (`film-scenes@5`, owner 2026-12-06: "all the shots are 5.6 ... we should have
   some ranges"). A person crossing the frame, arriving or leaving stays at most
   6 s, cut while still in frame ([MEASURED_REFERENCE §8cr](MEASURED_REFERENCE.md):
   a 15 s take of a walking person ends on an empty place); a hold on the place or
   on someone doing something slow and physical with it runs longer. Every shot
   with a person in it has them walking through the place or acting on it
   (`film-scenes@9`, `film-shots@17`, owner 2026-12-07: "the chars should always
   interact with the location... walking through it or doing something"): the
   shot list refuses a motion line where the person only stands, waits, looks or
   listens (IDLE), gives the person a speed such as "slowly" (PACE), or names
   breathing in any of a shot's words (BREATH), and the Director writes it again. A
   Director scene of four or more shots all within a second of one length is
   refused. A shot PLAYS 5 to 19 whole seconds and its clip is made 0.6 s longer
   (`film-scenes@7`, owner 2026-12-06: "there is always about .6 seconds before
   motion ... this is why we add .6 seconds to any shot", chosen as whole seconds
   on screen). The clip is rendered 5.6 to 19.6 s, under the model's 20.04 s
   (§8dw), and the cut starts it 0.6 s in, so the still moment before anything
   moves is never seen. The film's length and its target count only what plays.
   Every Director shot but a source scene's last is a whole number of seconds; the
   last takes the odd frames the scene's length leaves. The Director is told the
   rule and a proposal outside it is refused; the artist's own timeline edits hold
   5 to 19 s. A scene the story itself makes shorter than 5 s is one shot of its
   length. A timing drafted before the rule still reads, but it is never accepted:
   the Board card names the shots outside it and its one press, "Time the shots
   again with the Director · no GPU", asks for a new timing with the same events
   and scene lengths; the accept route refuses it (409) with nothing written. The
   scene timing card and Motion say what rendering the clips takes, by length, in
   the Spark's measured times (§8dx: a 5 s shot about 6 min, a 19 s shot about 23 min).

   A shot can START WHERE THE ONE BEFORE ENDS (owner 2026-12-06: "continue from a
   shot... AI director or manual"). Its clip opens on the last frame of the shot
   before it in its scene, so the cut does not show and it has no still of its own.
   The Director sets it where its shot list (`film-shots@16` and later) keeps a `continuous`
   cut on the shot before's own set-up; the artist switches it either way on Still
   and Motion ("Start it where Shot N ends" / "Give it its own still instead"). Still
   neither counts nor draws such a shot; Motion renders it as soon as the clip before
   lands, in the batch or from its own card, and says so when that clip fails.
5. Review each story unit's blocking (`film-blocking@1`, 2026-11-19): for every
   Director scene, the place's furniture laid on a coarse grid as its wide sees
   it, the line the camera keeps to one side of, the set-ups (the wide, a side
   view from beside one wall, a closer view of one thing) and where each person
   enters, moves and leaves. The card marks each set-up "view kept" or "not drawn
   yet". It is planning only: no word of it reaches a picture. Since
   `film-blocking@2` (2026-11-19, [MEASURED_REFERENCE §8cu](MEASURED_REFERENCE.md))
   the grid is measured, not invented: the Spark's CPU vision model boxes each
   piece of the place's furniture in its kept wide picture, under the shared
   reservation the Director's quality reviews take, and code derives each zone
   (across from the box's centre, the third kept; back from the box's bottom, by
   rank within the place, cut into near, middle and back at the two widest gaps).
   The reading is recorded once per picture, furniture list and instrument, and
   the blocking records it as an input: it waits, with the reason on the card
   ("Reading where things stand in Stone Farmhouse…"), while a place has no
   usable reading, and never falls back to invented zones. The planner is told
   the positions as facts and chooses the line, the views and the paths among
   the furniture the picture shows; furniture it does not show cannot be stood
   at. A watch started with the server asks for the readings; asking for the
   blocking asks again for one that failed. Version-1 blockings read, accept and
   edit as before. The shot list of
   `film-shots@5` is planned from the accepted blocking and records it as an
   input; each shot (version 2) carries its purpose, cut, set-up and each
   person's opening and closing state, and code derives the placement (the
   computed screen side), the presence, the part of the place and the camera's
   destination from them. Continuity findings (a jump in position, a crossed
   line, a jump cut, a close shot before the place is shown, someone not there,
   a change of the time of day, a prop that appears in a hand, a zone the still
   never names) are blocks the Director's retake answers, and the card shows
   them per shot. A blocked shot's still binds its set-up's kept view, with no
   spread. The style's variety quotas stay out of the shot prompt, and board
   check V2 does not run on a Film board. Version 1 shot lists read, compose
   and project unchanged and are accepted and edited without a blocking.
   `film-shots@6` (2026-11-19) writes a unit of more than eight shots a page
   at a time: pages break between Director scenes (a longer scene is cut
   into nearly equal runs), each page is asked only for its slots under a
   tuple grammar and told where each person stands as it opens, and the
   pages are joined into one whole-unit proposal that is checked once. A line
   owned twice or by no one, or a shot the composer refuses, sends its page
   back (repaired first). The stored proposal is the same whole-unit shape,
   so readers, guards, edits and the projection are unchanged. Its stills
   are drawn at each person's start zone.
6. Request and review each scene's shots. The proposal records exact sketch,
   still and motion drafts, seed, ordered cast and unvoiced source lines. Editing
   shots requires **Preview my edit**, followed by **Save my version** for those
   same bytes. Changing the editor or its upstream source invalidates that path.
   The drafts record the composer that wrote them (`film-panel@N`), and a
   recorded proposal is always recomposed by its own, byte for byte; a new
   proposal, an artist's edit and a rebuilt list use the current one.
   `film-panel@12` (2026-11-23, [MEASURED_REFERENCE §8dk](MEASURED_REFERENCE.md))
   leaves the end of a walk out of the clip's words when the still shows one
   person facing the lens and the walk ends at the place's furniture deeper
   than its nearest depth band (the blocking's measured zones): "bndwdth walks
   forward and arrives at the wooden gate" binds as "bndwdth walks forward.",
   with a `walk-end-behind` note. On Four Seasons take 7 the frontal stills drew
   her already past the step and the gate, and the destination turned her round
   and walked her back into the house in 3 of 4 Lab clips at the two unpicked
   seeds; without it she walked on toward the lens in 4 of 4, and 6 of 6 with
   each shot's own seed. A back view walking deeper, an end in the nearest band,
   and a gaze or turn toward a thing keep their words. Taking out a bare "away"
   and keeping a same-zone back view frontal were measured too and did not help,
   so neither is a rule. In take 7 the rule changes shots 2 and 4 only.
   `film-panel@13` (2026-11-23, #256) composes the grammar around the
   planner's words, which are sentences, and adds or drops none of them. An
   opener ("A wide shot of") before words that begin with a capital letter
   names the person in shot and closes only when those words already put them
   in it ("A wide shot of the woman. Sunlight filters through … as she
   stands …"), the join it already wrote before "She …". Otherwise (nobody in
   shot, or words that name nobody) it runs into the words with a leading
   "The", "A" or "An" in lower case ("A wide shot of the wooden jetty
   stretches …"), as a music board's opener always has; any other first word
   is left as written. The opener never names a person the words leave out,
   so the refusal of a shot whose words never say someone is there reaches
   the same shots as at @12. An assigned prop whose phrase is a bare name is
   not added again as a label when the words already name its noun with one
   of its own describing words ("glass lanterns" for "Glass-sheltered
   lanterns"). Each change is an `opener-sentence` or `prop-named` note.
   Recomposed at @13, the seven accepted Film lists change in four shots of
   220: take 7's 16 and 17, take 3's 17 and 22. Rendered in the Lab (§8dq): no
   `@13` still is worse than its `@12` twin.
   Take 7's other two composed-word findings are the shot list's, not the
   composer's, and are unchanged: shot 33 plans a detail, for which the still
   composer writes no size sentence by design (its words must carry the
   framing, and they describe her walking whole), and shot 10's "empty after
   she has passed" is the planner's own sentence, with her in frame.
7. Accepting shots projects the recorded proposal through the existing board
   writer. Review and approve the board, then build Shots. Building preserves
   frame timing, seed, exact drafts and dialogue metadata atomically. Refresh
   restores those planned fields, including seed, and preserves existing media.
   Scene timing compiled from 2026-11-18 stores an id for each Director scene
   (v2 sequences); the model cannot author one, and an earlier timing keeps its
   bytes and hash and reads the same ids from its story unit and the scene's
   place there. Panels and Shots projected from a v2 timing carry
   `film.directorSceneId`; earlier ones carry none and readers take the scene
   from the plan. On a Film board the plan's order is the Shots' order: Build
   puts a Shot at its plan position (only later Shots' `index` moves), a
   re-projected section returns to its plan place, and refresh reports a
   drifted Shot order with the order that fixes it, without moving any Shot.
   The plan is rearranged on Board as a draft (P2): moves, holds, copies,
   splits, merges and removals are operations held in the browser until
   Review's accept, which PUTs `{structure: {base, ops}}` to the scene timing.
   One planning transaction records the new timing and every written shot list
   as accepted artist edits, or nothing; a base version that moved since answers
   409. A rewritten shot list stores its shots' ids (`shotIds: "stored"`), so a
   moved shot keeps its words, seed, panel and sketch. Built Shots never move
   here, and a built Shot never leaves the film; Undo accept restores the earlier
   versions exactly as a new accept. Story units keep their order, and Fit to
   bars is not offered: a Film plan exists only for a piece with no song.
   Built Shots change only through a reviewed Shot order proposal (P3,
   version 2 of the Director's reorder proposal): moves, the whole order,
   copy, split, merge, a new shot, and the "Out of the film" bin, where a
   Shot goes whole (every still, clip, take and Run id) and from where Put
   back returns it. The accept writes Shots, bin and the board's panels in one
   write; on a Film the plan leads, so a Film Shot is never moved by itself:
   after a plan change one "follow-plan" proposal, which the refresh offers,
   gives every built Shot its plan place and `Shot.film`, and takes out of the
   film a Shot whose plan shot left the plan (a plan draft may now remove or
   merge a built shot, confirming its panel). `shots/reorder`,
   `scenes/reorder`, the proposal accept and the beat-cut apply wait only for
   the project's own admitted work (`withProjectTimelineMutationMaintenance`);
   `POST /reorder` had no caller and is deleted.
   Each panel's sketch is the plan, drawn (`film-sketch@1`, issue #255,
   2026-11-22). The Board's **Draw sketches** press runs the board's sketch
   pass, one panel at a time through the per-panel render route and the
   worker; the Board lens and a chosen card draw one panel. Nothing draws
   until pressed: accepting the plan grants no GPU. Where the project keeps a
   picture of the panel's place (the still's own Image 1) and the machine runs
   `flux2-klein-base-4b-edit` (the DGX Spark), the sketch is a one-reference
   edit of that picture. Its words are the still's place line; the plan in a
   sentence (who by kind, where the blocking stands them by the place's
   furniture, which way they face, how much of them the frame holds); and the
   board's drawing medium. They never include the style's film treatment
   (which drew photographs, 5 of 5), the place's paragraph (§8cv), a name or a
   trigger: admission refuses words that carry one. Otherwise the panel is
   drawn from its own words on the board's engine, with the drawing medium in
   the slot a Film style's treatment used to fill. The facts ride in the
   sketch's source snapshot, so claim, adoption and staleness derive one sha.
   `film-sketch@2` (2026-11-22): a person whose stand is named gets no frame
   position, which had drawn her standing in the water (take 7's panels 14,
   22, 24 and 29). A sketch keeps the composer it was drawn under, and an @1
   sketch reads stale so the Board offers to draw it again. A single person's
   close from behind is framed first ("A close view of a woman's head and
   shoulders, filling the frame. She stands at ..., seen from behind"), which
   drew it in 14 of 18 Lab cells. Any other close or medium sketch does not
   draw the planned size, so the panel states the planned size beside the
   drawn sketch.
   The board approval still hashes the quick snapshot, so no approved board
   moved. The still is not checked against the sketch: fed in, the sketch lost
   the place 21 of 21 times. The Board says so: "The still is drafted from
   the place picture; this sketch is the plan." Measured limits: a closer
   view lost the place; a medium's "from the waist up" kept it and drew her
   smaller than asked; a close has not been drawn on this lane.
   **Every panel is drawn before the board is approved or built (owner,
   2026-12-08).** `setStoryboardBoardApproval` refuses approval, and the build
   answers 409 `undrawn`, while any panel has no sketch or one still drawing
   (`lib/projects/storyboard-undrawn.ts`); no acknowledgement answers it, and
   the build also refuses under an approval recorded before the rule. The
   Film card's step before Approve is **Sketch the N panels**, whose press
   starts the Board's own sketch pass. "The Last Relay" was approved and built
   with all 25 panels undrawn, and nothing on the path asked for them.
8. On Still, separately review and accept each exact instruction with its ordered
   images. Board approval and build grant no still-image acceptance.
   **A Film still keeps its place picture's framing (Completion Matrix P0 #2,
   2026-11-27).** Its Image 1 is the place's picture or a kept view of it
   (`plannedStillLocationViewFor`), never the panel's sketch, and on
   `flux2-klein-base-4b-edit` the edit keeps that picture's framing. The plan's
   stand, facing and size are therefore not guaranteed: words do not move her
   (§8cy, §8dq), a sketch fed in lost the place 21 of 21 (§8di), and the
   automated place-first rule held start and place on 1 of 6 shots (§8dl). The
   Still card says so beside the pictures (`FILM_STILL_FRAMING_LINE`), and the
   editor's lens chips no longer wait on sketches: Board reads done once every
   planned shot is built, and Still reads next once a built shot waits for its
   still. `tests/film-still-image-one-is-place.test.mjs` holds the binding: a
   Film shot whose panel has a drawn sketch still accepts the place as Image 1. Script lines
   remain explicitly unvoiced; a cue such as `ZERO:` does not create a VoiceLine,
   recording, speaker identity or measured speaking interval.

## Choosing the look and its style (2026-12-04)

- **Three looks, three palettes (`film-look@8`).** At most one colour may be in all three looks. More than that is asked again once
  (FILM-LOOKS-ALIKE) and never stops a choice. A library place's own measured colours are not counted.
- **Every look can show the film's own characters (`film-look@8`).** A film with a photographed person in it is only offered looks that
  can use their pictures. Another medium is offered when the artist asks for it by name ("stop motion") or already chose it.
- **Three looks side by side, one decision.** Each look shows its picture, its colours, one sentence and Choose; the rest opens under them.
  The visual style has no review of its own on Look: one button, Continue to your cast, carries on when the Director could not by itself.
- **A saved style's words are the artist's (`film-design-style@5`).** A look that uses a saved style copies its words exactly, so what the
  checks find in them is a note and not a block. The planner is also given the words every picture must do without before it writes.
- **A story told in seasons shows each one (`film-look@9`, `film-seasons.ts`).** A picture takes its colours from its place, and a
  place has one picture, so a place in another season is another place with its own colours. The seasons are read from the
  artist's words. Two are described to the planner; from three on, each look has a key frame, a place and a palette group for every
  season, asked again once and never stopping a choice. A library place keeps its own name, picture and colours.
- **Choosing a look carries on by itself** (owner decision, `lib/director/look-continuation-server.ts`). The artist's `choose-pitch`
  with `continueTextPlanning` also approves the visual style written from that look: the style pass runs (a stale, missing or failed
  style never stops it), the style is accepted and written to the board, and the next text pass, the cast, is queued and waits for
  the artist. One ledger row, traced to the artist's own turn, carries it; the planning runner advances it when a pass settles or is
  stopped and when the runner starts, so it works with the browser closed and after a restart. Craft findings left after the
  retakes are recorded on the version and in its decision (`acknowledged: accepted with the look you chose …`) and stop nothing.
  It stops, with the reason in the conversation, only for a cast block, a locked style, inputs that changed, a sketch engine this
  machine refuses, a board whose hand-made panels it would replace, a board write that failed, a look with an open part, or a pass
  that failed or was stopped. Choosing another look ends it and stops its style pass. A style already accepted and current is never
  replaced this way: a change to it waits for review. The planning route's own accept of a look records no artist turn, so it
  carries nothing on; `choose-pitch` takes the current looks (`state.lookBinding`) whatever the Director is asking.
- **A place's own picture is drawn as soon as every place is accepted (owner, 2026-12-04).** The last place's press draws them all and says
  how many (`film-place-pictures-server.ts`); pictures still missing after that are offered in one press when nothing is at work, before the
  props and the locations plan, so a place is never in Canvas without a picture for long.
- **The yes to the locations plan draws its pictures (owner, 2026-12-04).** The plan is shown by its places' pictures, and its button says how many
  it draws (`drawFilmPlaceAngles`). The same angle is never drawn twice; two different side angles of one place both are.
- **A place is written from the picture its look was chosen by (`film-place-home-server.ts`, owner's film, 2026-12-04).** Before a place is
  written it has its Canvas location with that picture; the picture is listed and the place names nothing else as furniture. Places
  accepted from words before this offer "Use my look's pictures" on References, and stand until the artist accepts the new ones.
  Each place on References says where it is and has its own button: check it, or write it again. One whose words were not written from
  its picture says so.
- **A season's place has its own areas (owner, 2026-12-04).** Each place of the look is one Canvas location, listed in the story's order; the
  locations plan (`film-design-angles@5`) gives a place six or more shots happen in four to six pictures, of different parts of it. They
  are kept inside that location, and stills take turns across them.
- **A note about wording never stops the artist (`finding-stops.ts`, owner, 2026-12-04).** The planner is asked again for every gate
  while it writes. What is left stays on the version under its details; only a block, a name in words every picture carries, or a
  plan that contradicts itself or its picture holds it back. A place reads as its picture, one sentence and one press, which keeps
  it as a new library location and accepts it (`create-location` with `continueTextPlanning`).
- **A visual style that comes with the look is never a question.** The Director asks about a style draft only when the artist asked
  to change a style that is already accepted and current. The panel says one thing at a time (`director-now.ts`): what is being
  made, or the one thing it needs, read from the same step as the page card.
- **`continue-from-look`** does the same from whatever state the style is in, for the look that is chosen now.
- **Asking for looks also draws their pictures** (owner decision). `new-looks` writes three looks again from the accepted
  story notes, and accepting the notes with `continueTextPlanning` writes the first three; each authorizes A's, B's and C's
  first four key frames, twelve new images at most, drawn by the existing proof authorization once the looks are ready. An older
  authorization still active is ended. The chosen look stays chosen. A craft block on the new looks holds their pictures, as it
  holds any concept proof.

## Indoor scenes: one world, several sets (owner decision C, 2026-11-23)

"A film can move from outside a farmhouse to inside it. That's ordinary filmmaking
behavior." A building the story enters is two places of one film, each with its own
picture: its outside and the room it is entered by. Nothing here adds a system: the
inside is an ordinary Film place, kept as an ordinary library location in its
building's world, and goes through every place's existing artist gates.

- **Pitch (`film-look@7`).** Every new pitch place states its `setting` ("exterior"
  under open sky, "interior" inside walls under a ceiling), and the prompt says a
  building the story goes into is two places. PITCH-INSIDE (a block, new answers
  only) holds a story row whose scene's own words go inside (the room, the interior,
  a kitchen or fireplace, someone standing inside; going in and a fire outdoors are
  not read) when none of its places is an inside. A pitch written before @7 states
  no setting and is not read, so its edits are checked as before.
- **Place (`film-design-place@8`).** A place keeps its pitch's setting and names its
  `passages`: each piece of its own furniture, word for word, a person goes through
  into another place of the pitch (`{placeId, through}`, at most six). It is told the
  other places by the pitch's words, never their library descriptions (§8cl).
  LIBRARY-SETTING reports a bound library place whose kept views were worded for the
  other side of the walls. Recorded places have no passages and read byte for byte.
- **Locations plan (since `film-design-angles@4`).** Each passage's door gets a closer view;
  ANGLE-PASSAGE reports one no view looks toward (take 7's close shot at the cabin
  door bound the wide and drew another building).
- **Scene timing (`film-scenes@4`).** The timing is told each place's setting and
  passages (PLACES_JSON): an inside moment happens at an inside place, going in is
  the outside's last shot at its door, and a move through a passage is one
  continuous move. SCENE-INSIDE-OUT blocks a slot or scene intention inside a
  building at an outdoor place (take 7's shots 38-40); SCENE-PASSAGE reports a scene
  moving between places no passage joins.
- **Blocking (`film-blocking@3`).** A person going from one place into the next
  leaves by its passage and comes in by the passage's other side (BLOCK-PASSAGE, a
  block; a door the picture does not show is a report), the next place opens on a
  view toward that door (BLOCK-ARRIVAL), and each person records which way the view
  looks as they enter and leave (`entryView`, `exitView`: toward or away from the
  door). That field is planning only: no composer reads it, because §8dm found the
  plan's direction words are read relative to the lens; composing it into clip words
  waits for a Lab measurement.
- **Shot list (`film-shots@15`).** Going through a door is the last shot in the place
  left and the first in the place entered; an outdoor shot never says what is
  inside. INSIDE-OUT's block and words are unchanged; its message names the inside a
  passage joins to the place. No composer change.
- **The card and the Director.** When the timing or the shot list sets an inside
  moment at an outdoor place the film has no inside for, the card keeps "Fix these
  with the Director" (end the scene at the door) and offers **Add the inside as a
  place**: the look's own run route with the note "Add the inside of <place> as its
  own place, setting interior, for scene N; keep everything else as accepted." and
  the accepted look as its base, its cost said first (the look is chosen again, the
  style, cast, places, props and locations plan are planned again, and then the
  timing, the blocking and the shots, which read the look too; no GPU). The
  Director's facts say which places are inside and the doors between them, and a
  new location for a place a passage joins to another is offered that place's world
  first (`connected`), with a note when the world has no look (its picture is then
  drawn from its own words only).
- **The library.** An inside is created in its building's world through the existing
  create-location: under a top-level location such as Stone Farmhouse, which becomes
  a world. That writes only the new place; the farmhouse's record, its selection
  (source and picture bytes), its library link and every project's frozen locations
  stay byte for byte, and every accepted version bound to it stays current
  (`tests/film-location-world-binding.test.mjs`). The one digest that would change is
  a film that *picked* the location by `filmLibrary` (its `kind` becomes "world" in
  the picks digest); on 2026-11-23 no project on the Spark had a `filmLibrary` record.
- **Measured (§8do, §8dp).** An inside drawn from its words and its world's look keeps
  every shot in its room, and going out does not morph the inside clip. Across a door
  cut it is not the same door (0 of 4), and carrying the door's pixels matched on 1 of 2
  seeds. Ending the entering clip at the closed door removed the invented inside 2 of 2
  on one shot. A longer film still waits for door continuity.

## One project conversation and bounded visual development

Film projects keep their production workspace beside a persistent right-side
Director conversation. Brief, Look, References and the remaining stage tabs stay
visible. The sidebar, expanded view and project entry in Operations use the same
project transcript and current-state reader. The sidebar has one transcript
scroll area and a fixed composer; its compact activity strip keeps active Stop
available while detailed execution evidence and the step list open on demand.
Global Operations chat remains the non-executing Advisor.

The conversation projects real planning jobs, versioned artifacts, artist
decisions and existing concept images. Reloading this view records no messages,
calls no model and submits no work. Earlier drafts and advice remain history;
they are not current blockers or new artist approvals. The existing live panel
continues to show trace-backed model activity and the exact planning-job Stop.
Its compact line is the Director thinking out loud (2026-11-16): one press,
remembered per browser, shows the steps read from the pass's own trace rows with
their times, the newest 4,000 characters of the planner's live reasoning
(`thinkingPreview`, cleared when a retake or repair call starts) and the answer
as it forms. The reasoning there is ephemeral progress: it lives only as long as
the trace keeps its rows and is never written into an artifact, receipt or
accepted record. The 4B chat brain has no thinking mode, so a chat reply shows
its steps and forming reply without thoughts.

| Conversation action | Existing owner and boundary |
| --- | --- |
| Review or ask about current Film state | Read the planning table, versioned artifacts, proof results and Room Pass; optional conversational explanation remains advisory. |
| Accept Film Notes or choose a pitch | Exact displayed artifact/version and question, then the existing planning acceptance API. A preference, edit request or stale answer is not acceptance. Before the press the review says what accepting also writes (`acceptWrites`: the board it creates, the style it writes, a place's frozen picture with the views kept for it in earlier films, the cast added to References, panels written or removed); after it, the reply names the version the accept recorded and what the projection wrote, or that its board write was refused, in plain words (raw records stay in the log), with the retry the artist can make: “Write onto the board again” on that stage under Director planning (the Director refuses to accept a version that is no longer a draft). A write that succeeded but could not be read back is said as done. The sketch settings are said by their menu labels, never their ids, and a place keeps “its picture’s exact bytes” only when its library location has a picture that resolves. |
| Request a correction | A new existing planning job with the artist's exact request guidance; historical drafts are preserved. Every Director correction revises the version its question is bound to, which the planner reads whole (see Request guidance): the card's Fix and Change something, the panel's boxes and a typed correction alike. Only the card's two scene-timing presses ("Time them to …", "Set up the scenes first") send an explicit no-base, because they restructure the timing. |
| Authorize concept development | Named A/B/C directions and a visible maximum of new concept Runs, recorded with the exact artist turn and source binding in the existing Director ledger. Notes must already be accepted. |
| Carry an authorized proof phase | The existing planning owner generates missing pitches; the existing GPU worker prepares concepts and serially admits previews through the existing concept admission, guardian, receipts and adoption owners. |
| Stop authorized proof work | Revoke the recorded phase first, then cancel its exact associated planning/render job through the existing queue owner. Completed images are retained. |

Notes acceptance alone grants no GPU budget. A separate explicit bounded proof
authorization can carry the phase through without per-image confirmations.
When the phase starts from accepted Notes, their original job guidance is copied
unchanged into that phase's Pitches request and receives its existing job/input
provenance. It is not a global instruction inherited by unrelated stages.

The proof phase refuses unresolved validation blocks and changed source inputs,
reuses matching existing or active Runs, and stops on guardian refusal, failure,
cancellation or budget exhaustion. It does not silently retry. Budget is committed
before admission for recovery without duplicate submissions; actual completions
and reused images are reported separately. The immutable grant and mutable
progress use the existing Director ledger; there is no second renderer or worker.

Concept proofs test style and composition without conditioning on approved
character photographs. They are not identity-qualified production stills.
Completed proofs return to this conversation for an explicit direction decision.
Film design, references, scene timing and Shots still use their existing stages
and artist gates. This conversation does not grant unattended acceptance of
those later artifacts, stills, motion or export, and it does not make Advisor
prose executable.

## Live Director execution

The Director sidebar observes the existing durable planning job across workspace
stages. It shows model activity, page and model-attempt progress, elapsed time,
the runner heartbeat, retries, checks and terminal status. Stop uses the existing
queue cancellation owner; navigating away only disconnects the view. Advisor
conversation remains separate from Planner admission and artist acceptance.

The existing brain stream supplies answer and thinking update counts. Only answer
text appears in the bounded live preview, labeled provisional and unapproved.
The stage runner records job-scoped observations in the existing trace history;
trace GET and SSE filter before their history limit so refresh and reconnect can
recover the same activity. Durable job status owns completion and cancellation;
neither a stream ending nor a heartbeat is proof of a successful draft. Worker
recovery attempts remain distinct from the model's retakes. After trace retention
expires, terminal drafts and their Room Pass records still supply final evidence.

Film Pitch contact-risk feedback preserves the accepted source action, operator,
observer and causal result. It may flag anatomy risk and ask for mitigation, but
does not authorize replacing control operation with passive standing. The narrow
holding matcher excludes explicit container subjects such as “the chamber holds
a machine”; real or uncertain human holding still warns. Detailed blocking and
reference selection remain later planning work. Historical pitches, findings and
retakes remain readable unchanged.

## Operational review at production boundaries

The Advisor and the Planner have separate authority. Query the existing
`POST /api/director` with `{projectId}` and
`GET /api/projects/{projectId}/storyboard-board/build` when reviewing a board,
before admitting its stills or clips, and after reviewing a selected scene cut.
Lab adoption and direct clip admission do not consume the Advisor ledger as a
production gate. The production agent must reconcile each relevant finding with
the actual panel, effective cast, ordered image bytes and selected footage.
Mixed cast can be intentional coverage; an offscreen speaker need not be visible
in the picture. An informational missing inspector receipt is not a failed
generation receipt or an artist verdict. Record the interpretation without
fabricating an approval or a resolved finding.

## Request guidance

Owner criticism can be submitted as the existing planning `run` request's
`note`. The job freezes its exact meaningful bytes and records a content-keyed
`source.planning-guidance:<sha>` input scoped to that stage and key. The runner
binds those same bytes in the actual model prompt, including repairs, and the
room pass records them. Identical scoped guidance can reuse a result; different
guidance cannot. Old jobs retain null guidance and their original hashes.
Request guidance grants no acceptance and does not rewrite accepted story or
design. It is scoped to that request, not automatically inherited as global
direction by later stages. Persistent story changes still use the existing
source/edit owner and its staleness rules.

A correction may also name the recorded version it revises: `baseArtifactId` on
the same `run` request. Every Director correction sends the version its question
is bound to (wave 2 corr-1, 2026-11-24): a command that names no base gets the
bound version where it is executed (`executeDirectorPlanningCommand`), so the
panel's "Ask the Director" and "Request this correction" and a typed correction
revise it too. Before this only the card named it, and the evaluation's blocking
and shot-list corrections (P7, P8) were fresh passes that never read the version
they corrected. `baseArtifactId: null` is an explicit "revise nothing", sent
only by the card's scene-timing presses. A correction of the accepted Film Notes
is allowed and yields a new unaccepted draft of them. A correction that waits
only for its picture (a place design for its picture's listing, a blocking for
its places' readings, still on their way, or asked for again after a listing or
reading that failed) is kept, one per stage and key, and the place reader starts
it through the same owner once the picture lands (wave 2 corr-9); so is a new
take or a refresh pressed while a picture is on its way. It is dropped, with why
in the activity log, when the picture cannot be read, when a fix's base is no
longer the newest version, is accepted, is set aside or is out of date, and when
the artist accepts that stage and key meanwhile, whichever press it is (the
accept reply, the planning card and the Director's card each say so in the same
sentence). A new take or refresh pressed before a version was accepted is
dropped when it resumes. The resume hands the owner the kept row's identity, and
the owner checks it once more, with no await between that check and creating the
pass, so an accept that lands during the resume refuses it. A refusal is logged
in the artist's words (the ledger row keeps the owner's own text). A press the
owner keeps again although every picture is in hand (its record cannot be read)
is dropped once with that said, never resumed in a loop. The reader reconciles
kept presses on its start and every pass, so a resume cut short by a restart
still starts or drops them. The card says "starts by itself" only while one of
its pictures is still being listed or read, names what waits (a fix, a new take
or a refresh), and keeps Accept available, saying first that accepting drops it.
A press that is refused promises nothing ("Nothing was queued."). A planning
answer whose reply names a question that has since changed is answered without
the model: the version it answered, that nothing was queued, and the current
question with its presses. The card and the panel show
each revised version against what it revised, word by word (corr-3), from
`lib/projects/planning/revision-scope.ts`, whose GET-only replay is
`scripts/revision-scope.mjs`. It reads every field through one closed table of
artist words per stage: an id is said through a name (a person's, a place's, a
facet's, a library location's) or as what kind of thing changed, and a field
the table does not know is "another detail", its value unshown. It aligns lists
by identity (a shot by its slot, a timing scene by its scene, a blocking scene
by its Director scene AT its place, because one Director scene spanning two
places is listed twice) and never counts what code derives (each exclusion is
cited to its type's own documentation). Only a correction gets "asked for" and
"not asked for" marks: a pass that recorded the version it revised. A pass that
read no version (a continuation, a stale refresh, a correction recorded before
corrections named their base) is shown as a new pass that did not revise it, and
Update's carry-forward as what Update changed; neither is marked. A correction's
target is read from its note: a Fix's checks (by path, and by a flagged word
found in the version's prose only; a check that names no part, such as a
style's "style", or a flagged word found only in a zone, a held prop or a
set-up, makes the reach unknown); in a typed note, shot numbers and ranges the
shot list has, open-ended ones included ("from shot 6 on", "shots 6 to the
end", "after shot 5", "the last 3 shots"; a number it does not have, or a shot
number beside a range word it does not read, makes the reach unknown),
a blocking's scenes by their place's name or a shot in them, and the part of a
blocking scene it names (where someone goes: entries, paths and exits; or the
set-ups and their line), a timing's scenes by number, the cast design's people
by name, the location angles' places by name, props by their words, looks by
letter, and a story's people, places, title and ending. Words a note quotes to
keep ("keeping these exact words: …") name nothing; an artist's own edit is all
asked for; "every shot" is unknown. These targets are a reading of the note's
words, not the planner's intent, and were refined against the evaluation's 11
hand labels they agree with on 9 (MEASURED_REFERENCE §8ds; the replay fails as
LABEL DRIFT if one of those nine stops agreeing). The planning owner refuses a version of
another project, stage or key, a rejected or superseded one, and a stage outside
the planner kit. The job freezes the id; the pass records
`source.planning-base:<artifact id>` with that version's content sha, and the
stage kit puts the version in front of the planner in its own delimited block
(`VERSION_BEING_REVISED_JSON`), before the guidance, in every call including
repairs. A paged stage shows each page only its part: a Film shot page sees its
own slots of the list, in the answer form they were compiled from. The
Director's Fix of a paged shot list asks only for the pages that hold a shot its
checks named: each also sees the shot either side of it, and every other page,
shot, stored id, spoken line and bound speaker stays exactly as that version has
it. A shot the merged list refuses still asks for its page. A Fix's note says as
many findings as its 2,000 characters hold; the rest are put beside the version
(`CHECKS_ALSO_FOUND_JSON`), each page its own, so none is dropped. Such a run
records the `request-guidance@3` binding (`@2` before 2026-12-04); a run with no
base binds and records exactly `request-guidance@1`, its inputs and prompt
unchanged. The binding is a reuse identity only: no recorded version goes out of
date or runs again because it changed. Before this
(2026-11-20) the fix note carried the draft only when it fitted under the
2,000-character note limit, and on Four Seasons take 2 no place or shot list
did, so each fix rewrote from scratch.
For a current Film shot artifact, use the existing `PUT` edit preview with
`baseArtifactId`, `content` and `previewOnly:true`, then save the exact reviewed
preview through the same edit owner. Accepted source edits use their existing
staleness rules. Neither path silently rewrites a historical plan.

Film V1 stores independent i2v pictures and directed push/pull motion. Starting
blocking must be in `visual.words`; temporal action must be in
`motion.subject` or `motion.envStems`. `visual.action` alone is planning metadata.
The plan does not submit last-frame continuation or a bridge merely because its
prose describes continuity. Those need an explicit supported production choice.
Scene Builder records richer opening/end-state and transition semantics, but its
current adoption into board panels does not carry those semantics into built
Shots. Do not treat that unused representation as an operational connection.

Review the actual sequence before export: automated checks establish declared
intent, wiring and evidence within their recorded scope. They do not certify
physical blocking, a cut's geography or the owner's cinematic judgment.

## Source and hash ownership

| Record | Exact authority and current-use checks |
| --- | --- |
| `source.film-words:` | Exact treatment and brief; UTF-8 SHA without trim, NFC or newline normalization. UTF-16 half-open quote spans reject split surrogate pairs. |
| `source.film-clock:` | Stored project FPS plus explicit target duration, or null when absent. Timing and shots record it directly; changing it does not stale raw notes. |
| `source.film-cast-policy:` | Existing resolved project cast policy, independent of words and clock. No new cast-policy owner. |
| `source.planning-guidance:<sha>` | Immutable job request bytes, stage and key. Full historical job sources resolve independently of the jobs display limit; this is guidance, not an accepted planning artifact. |
| `source.planning-base:<artifact id>` | The content sha of the recorded version a correction revises (`planning_jobs.base_artifact_id`, frozen at admission). It resolves from every job that named one and never goes stale, since a recorded version's content never changes; it is not an accepted upstream. |
| `film.notes` | Raw source, exact scene/dialogue spans, duration declarations, unresolved interpretations and complete page coverage. |
| `film.look`, `film.design.*` | Chosen proposal/design identities plus direct Film words and relevant existing cast, castable and style-source digests. |
| `film.scenes`, `film.shots:<sceneId>` | Direct raw words, clock and policy refs plus exact accepted upstream artifact identities. Shot wrappers include the recorded composition preview. A version-2 shot list also records `film.blocking:<sceneId>` and carries that blocking with its `blockingSha256`; `shotPlanSha256` changes only for a re-planned unit. |
| `film.blocking:<sceneId>` | The same inputs as the unit's shot list; version 2 also records `source.film-place-reading:<placeId>` for each place of the unit, the sha of the reading of its kept wide picture. Code owns each blocking scene's Director scene, place, slots, library location, time of day and set-up ids, and in version 2 the reading it carries and the zones derived from it; every stored version is compiled again from the Director's owned parts. A plan draft that leaves a unit's scenes as they were records its blocking again, byte for byte, against the new timing. |
| Board panel `film` | Source/clock/policy/scene/shot digests, artifact identity, frame interval, exact dialogue and recorded draft instruction bytes. Board approval includes this metadata. |
| Shot `film` | The same planned metadata copied with the atomic Shot write; still direction and audio acceptance remain separate. |

Scene and line IDs are deterministic for an exact source snapshot. Duplicate
occurrence ordinals do not promise identity stability after inserting an earlier
identical scene. New text produces new evidence; historical quotes are not
relabelled as current.

Pure duration conversion uses bounded decimal integers and rational FPS,
rounding once to an integer frame count. Partition checks require positive,
complete frame arrays with an exact sum. The shipped project clock remains the
existing stored integer FPS domain; this change does not add fractional-FPS
project settings. Compatibility seconds equal `durationFrames / fps`; Film
approval and refresh never quantize them to quarter seconds or assume 24 fps.

## Planned frames and rendered length

The Film frame budget is planning/edit intent preserved through board and Shot
build. It is not a generated-frame or final-export guarantee. The existing LTX
2.5 graph derives `1 + floor(fps * seconds / 8) * 8` frames (`ltx25Frames`):
a 71-frame plan at 25 fps requests 2.84 seconds but derives 65 generated frames.

`projectExportSource` passes requested or explicitly edited seconds and selects
the cut's actual clip frame rate. The existing FFmpeg stitcher probes native
clip duration, normally retains it within its 0.15-second tolerance and retimes
larger differences. Exact trim/hold behavior belongs to the existing explicit
frame-edit map and `exactFrameCut` path. This Film change creates no such map
and does not alter those owners. Check actual clip timing on Edit before
claiming the delivered cut fits the planned budget; automatic Film-budget
conformance is separate remaining edit/render work.

## Projection and acceptance boundaries

The current-source owner verifies exact accepted artifact content, status,
recorded dependencies and raw project sources before projection/build/refresh.
The existing project lock fences accepted artifacts and project source changes
again before the temporary database file is renamed. A bare historical Film
shot plan remains readable but cannot project or build without a recorded exact
preview. Panel comparison includes cast exclusion, sketch text, motion, hold and
plan fields; a matching metadata hash alone is insufficient.

Character and style libraries have independent locks. Their digests are an
explicit snapshot from the current-input read, not a cross-store transaction.
A library change during a project-file await is discovered by the next
current-use check; this implementation does not claim an atomic library/project
commit. Existing media and prior accepted records are preserved.

The unattended Director still binder refuses Film metadata or frame plans
before composing or accepting anything. It cannot treat a planning choice as
approval of future sketch/image bytes. Dialogue text does not enter visual or
motion instructions merely because it is spoken in that shot.

## Compatibility and verification

The existing song digests, artifact kinds, stage IDs, historical pass versions,
music composition keys and bars timing remain intact. New registered planner
passes include the shared request-guidance prompt-binding revision in their
effective pass version, keeping new prompt behavior out of old reuse identities.
A run that revises a recorded version records `request-guidance@3` instead, so
its reuse identity never meets a run without one.
The visual composer extraction
leaves the music wrapper's inputs and output bytes unchanged. Film does not
fabricate SongNotes, BPM, song section indices or Pitch adapters. Existing music
proofs retain role `pitch`; Film proofs use `film-pitch`.

There is no bulk record migration. Optional Film metadata extends new records;
legacy board/Shot readers continue to accept absent metadata. Current Film use
requires the complete verified wrapper, while historical raw/bare readers remain
available. Mode applicability controls new offers and mutations, not durable
job replay or history.

Tests use isolated project and ingredient stores. The full stubbed-planner walk
runs the real durable queue/runner through all eight stages, an explicit choice,
279 frames at 25 fps, two-person shots, board approval and four built Shots with
exact unvoiced text. Separate tests cover exact edited previews, changed-source
refusals, rename fences, empty motion, old composition bytes and mounted UI
callbacks. Stubbed tests establish wiring and authority; live planner output,
layout and picture quality require separate inspection. No existing artist
project or choice is implicitly approved by these tests.
