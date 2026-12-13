# The control vocabulary: what LTX 2.5 reliably obeys, as UI

**Purpose.** The owner's stated destination (2026-09-20): *"after we have finally
locked in all of what LTX 2.5 can do and handle the language then we make sure
those are the settings users can use in the UI... of course we still want them to
experiment because they might find something."*

This file is the bridge between `MEASURED_REFERENCE.md` (what was measured) and
the producer UI (what an artist should be offered). **Nothing enters this file
that has not been rendered and looked at.** Every row cites its measurement.
A row with no citation is a proposal, and is marked as one.

> **THIS WAS A SPEC. IT IS NOW MOSTLY SHIPPED — CORRECTED 2026-09-23.**
>
> The original banner here read *"This is a SPEC, not an implementation. No
> control listed here is wired yet."* It was written 2026-09-20 10:55
> (`e76afcde`) and was already wrong by 15:12 the same day. It stayed for three
> days, which is exactly the failure AGENTS.md names: a note that records a
> state, is never updated, and then talks the next session out of work that is
> already done. **Do not read this file as a work list without checking the
> source first.** Where each section stands today:
>
> | section | status | where it lives |
> |---|---|---|
> | §0 held-framing phrase | **shipped** | `HELD_FRAMING_PHRASE`, `lib/projects/presets.ts:90` — bound by the Static and Handheld presets (`:258`, `:265`) and both subject-layer storyboard moves |
> | §0b, §0c framing laws | **shipped as advisories** | `tight-two-shot`, `profile-pair`, `lib/projects/prompt-advisories.ts:184`, `:220` |
> | §2, §2b camera move | **shipped** | `STORYBOARD_CAMERA_MOVES`, `lib/projects/storyboard-board-types.ts:1076`; pickers at `components/storyboard/storyboard-panel-editor.tsx:565` and `components/guided/guided-table.tsx:1183`; `cameraMoveMeasuredNote` prints the measured failure at the point of choice |
> | §2b destination | **shipped and qualified by render (§8bp)** | `destinationTemplate` + `validateStoryboardCameraDestination`, `storyboard-board-types.ts:1013`; written by the DP pass, `lib/projects/dp-pass.ts`; stored at `lib/projects/store.ts:4701` |
> | §3 shot size | **shipped** | `STORYBOARD_SHOT_SIZES`, `storyboard-board-types.ts:1464`; picker at `storyboard-panel-editor.tsx:504` |
> | §6, §6a prompt linter | **shipped, 10 rules** | `lib/projects/prompt-advisories.ts`; rendered in five components — `ltx-guided-prompt.tsx`, `shot-card.tsx`, `shot-creative-editor.tsx`, `storyboard-panel-editor.tsx`, `ltx-shot-configuration.tsx` |
> | §7 first-and-last-frame | **lane exists, host-scoped** | `ltx25-i2v-bridge`, registered in all three registries (`lib/receipts/ltx-accepted-packages.ts:160`, `lib/projects/run-evidence.ts:258`, `lib/comfy/workflow-catalog-manifest.ts:894`) |
>
> **Genuinely still open**, and the only rows to treat as work: §5's angle picker
> (deliberately unshipped — the retests never settled it); §6a **rule 7**, the
> colour-word-against-the-bound-location check, which is the one rule of the
> eight with no implementation because it needs the location's own description
> and not just the prompt text; §8's negative-prompt slot (redirected — node
> 1008 is dead by render, `LTX2_NAG` is the route, and nothing uses it); and
> §8's Cinemagraph-versus-hold A/B.
>
> `lib/rnd/findings.ts` is the live reconciliation: 51 of its 59 findings carry
> a `becameControl` naming what an artist can now click. Read it before reading
> the tables below as a to-do.

---

## 0. THE ONE PRINCIPLE THE WHOLE SPEC RESTS ON

**Describe the IMAGE with numbers. Describe the MOTION in ordinary
cinematographic English.**

*(An earlier draft of this section said "write quantities, not adjectives" on the
strength of the canted-horizon cell alone. The four camera-motion cells measured
hours later show that is right about the image and WRONG about the path. §8af
supersedes it; the corrected rule is below.)*

**Numbers work on the frame** — a thing the model can see in one image:

| wording | result |
|---|---|
| "the horizon tilted **hard** to one side" | **0 degrees** — the adjective did nothing |
| "the whole frame rotated **twenty degrees** clockwise" | **16.2 degrees** (§8aa) |
| "from the waist up", and the whole shot-size ladder | **6 of 6 exact** (§8u) |
| "the lens a few centimetres above the water" (on a boot) | **landed** (§8ab) |

**Numbers fail on the path** — a thing that exists only across time. Four cells,
identical in every respect but the motion sentence (§8af):

| wording | result |
|---|---|
| "reduce the distance by **fifteen percent**" | 1.78x push-in |
| "a **two-hundred-and-seventy degree** orbital arc" | 1.74x push-in, **no orbit at all** |
| "**one millimetre** of drift at **zero point four hertz**" | 1.84x push-in |
| "a fast whip pull-back: the view **rockets backward and upward**" | **a large crane up and back, exactly as asked** |

1.78, 1.74, 1.84 — three completely different requested moves producing one
identical default. They were not approximated; they were not parsed. The only
one written in plain English did what it said.

**What this means for the UI.** A picker for FRAMING should bind an explicit,
measured phrase. A picker for MOTION should bind natural camera language and
must never emit notation — no percentages, no degrees of arc, no hertz. The
owner's storyboard bible is a superb METHOD (it forces a specific image) and
must not be copied as a FORMAT into a motion prompt, where the measurement is
precisely the part that fails.

**One phrase change worth making today, before any UI exists:**

| for a steady shot, bind | measured |
|---|---|
| ~~"The framing holds steady..."~~ | 5 of 12, spanning 0.43x–1.62x |
| **"Handheld camera, small constant drift, never leaving him"** | **0.97x, framing preserved** |

The honest instruction beats the one that asks for something the model does not
do. Content change, not a code change, available to every shot in the repo.

Caveat that survives from the earlier draft: **getting the 20-degree tilt cost
the framing** — face width fell 181px to 81px and identity .858 to .699 —
because the clause explaining which lines should run diagonally describes the
ROOM, and describing the room drags the camera wide (§8o). A quantity is worth
having; the sentence around it still has to be disciplined.

---

## 0b. THE HOUSE FRAMING RULE — frame so the ground is visible

**Owner, 2026-09-20:** *"no shots should just be headshots... it should be waist
up... this way they can be positioned deeper into the location... that is the
key, deeper into the location at the right distance."*

This is the answer to the "greenscreen" complaint, and it is a framing rule, not
a lighting one (§8ak).

| framing | face | reads |
|---|---|---|
| tight over-the-shoulder | 288px | **pasted** |
| close | 295px | **pasted** |
| **waist up** | **205px** | **standing IN the place** |
| mid-thigh | 167px | better still |
| deep + foreground occlusion | small | fully integrated |

**The mechanism.** At 288-295px there is no GROUND between the lens and the
subject, so they float in front of the location instead of standing in it. From
about 205px down, floor appears in front of them — and floor is what puts a
person in a room.

**It costs nothing.** §8y's identity ladder has its knee at 205px: going from
295px to 205px costs .058 of likeness and buys the entire location. The instinct
to push closer "so the face reads" stops paying at a medium shot.

**So the default is waist up or wider.** A close-up becomes a deliberate choice
with a stated cost, not what you get by accident. And it stacks with the proven
depth grammar rather than competing: ground in front, something dark and soft at
the frame edge, the subject in the gap (`h12`, §8ad).

## 0c. FOR TWO PEOPLE, TURN THEM BEFORE YOU GO WIDE

§8am, the same evening, on the cell §0b's rule was built from. Four takes, one
loft, one pair, one seed, every take pinned at the face size the owner rejected
— varying ONLY how the two of them are turned.

| staging | head turn | face | likeness |
|---|---|---|---|
| facing each other, in profile | profile | 99px | **.305** |
| facing each other, "turned three-quarters" | **profile — unmoved** | 102px | **.301** |
| **side by side, both facing the lens** | **frontal** | 115px | **.743** |
| over-the-shoulder, far one to camera | three-quarter | 110px | **.528** |

**Head orientation is worth about .45.** Across that same ~110px neighbourhood
the entire shot-size ladder moves likeness by hundredths. So for a two-hander,
turning them is the FIRST lever and framing is the second — §0b still holds for
the pasted-on read, it is just no longer where you start.

**And the obvious fix does not work.** *"Both turned three-quarters toward the
lens, looking at each other"* scored .301 against .305 with the measured head
angle unchanged. Two people an arm's length apart looking at each other ARE in
profile; that is geometry, and the model honours the geometry over the adjective
describing it. **Only a BLOCKING change moves this.** Two are measured:

* stand them side by side, both facing the lens
* put one shoulder in the foreground and turn the far one toward camera

This also demotes the "uncanny band" (§8al) from cause to symptom: 110px is
perfectly fine frontal. It is 110px *in profile* that is wrong.

**In the UI:** the `profile-pair` advisory fires on the honest description AND
on the three-quarter phrasing, because the second is exactly what an artist
writes after being warned about the first.

---

## 1. The three classes

Every piece of language we have tested falls into one of three buckets, and the
bucket decides the UI treatment:

| class | meaning | UI treatment |
|---|---|---|
| **PROVEN** | rendered, looked at, did what it said | a picker with the exact proven wording bound |
| **UNRELIABLE** | executes sometimes; outcome not predictable from the words | offer only with an honest label, never as a default |
| **HARMFUL** | measurably degrades the render | the prompt box warns; never emitted by us |

The free-text box stays. The pickers are there so an artist does not have to
rediscover a proven phrase, not to stop anyone writing their own.

---

## 2. PROVEN — camera move

> ### SUPERSEDED IN PART, 2026-09-20/21. READ §2b BELOW BEFORE SHIPPING ANY OF THIS.
>
> The table here is real and the wordings in it are the ones §8v measured. What
> changed is that **the sentences this product actually ships are not these
> sentences**, and when they were rendered, nine of eleven did not do what they
> say. The cause has since been isolated to one clause. §2b has it.

Source: MEASURED_REFERENCE §8v (ten-cell camera matrix), §8r (two deliberate-move
tests in SIGNAL). Eight of ten named moves executed and were confirmed on contact
strips, not inferred from face-width numbers.

| control label | bound motion wording | evidence |
|---|---|---|
| Push in | "The camera pushes slowly in toward him." | §8v |
| Pull back | "The camera pulls slowly back away from him." | §8v |
| Pan | "The camera pans slowly to the left across the scene." | §8v |
| Tilt | "The camera tilts slowly up from his feet to his face." | §8v |
| Orbit / arc | "The camera arcs slowly around him from left to right." | §8v, §8r (`20-test-move-orbit`) |
| Crane up | "The camera rises slowly above them." | §8v, §8r (`21-test-move-crane`) |
| Handheld | "Handheld camera, small constant drift, never leaving him." | §8v |
| Track past | "The camera tracks past him from left to right." | §8v |

> **BLOCKER, added 2026-09-20 after looking at the strips (§8v-ii).** Direction
> is reliable; **magnitude is not.** Three of the four moves scored from face
> loss overshoot so far in five seconds that the shot ends with no subject in
> frame — `pan left` finishes on a pillar, `tilt up` finishes on bare ceiling,
> `arc` finishes on the back of his head. `track past` is the only one of the
> four that reads correctly end to end.
>
> A move instruction is obeyed as a DIRECTION, not as a path between two
> framings: `tilt up from his feet to his face` honoured neither endpoint.
>
> **RESOLVED 2026-09-20 (§8af), and the cheap option is gone.** Quantified
> wording was the hoped-for fix and it does not work: "reduce the distance by
> fifteen percent", "a two-hundred-and-seventy degree orbital arc" and "one
> millimetre of drift at zero point four hertz" produced 1.78x, 1.74x and 1.84x
> — one identical default from three different requests. Notation is not parsed.
>
> So magnitude has exactly two remaining levers: **a shorter clip**, or
> **first-and-last-frame conditioning (§8s)**, which specifies the END FRAMING
> as an image instead of describing a path and hoping it stops in time. §8s was
> "proven and unbuilt" when this was written; **the lane now exists** —
> `ltx25-i2v-bridge`, registered in all three registries and measured on the
> Spark at both endpoints (174px -> 376px against a 376px target, §8at). What
> is still missing is not the graph but the PRODUCT question: nowhere in the UI
> gets an end frame yet, and the storyboard's drawn arrows are the candidate.
>
> That makes the camera control a DESTINATION control, not a direction control:
> "push in **to this framing**", with a target keyframe, rather than "push in".
> It is the larger build and it is the one the measurements support. A control
> that hands an artist "Tilt up" and returns a ceiling is worse than no control.

**Two rules attach to this picker and must ship with it.**

1. **A move is proven AT a framing.** §8v ran at chest-up. A move that works in a
   medium shot is not thereby proven in a wide. Do not let the picker imply
   otherwise. (See `camera-move-framing-floor`.)
2. **A big move invents the world beyond the plate** (§8r). The reference
   conditions the opening framing only; anything a crane or a pull-back uncovers
   is generated. The crane test revealed a classical building on an industrial
   rooftop. Warn on the reveal-type moves.

---

## 2b. WHAT THE PRODUCT ACTUALLY SHIPS, AND WHY IT DOES NOT WORK

Measured 2026-09-20/21 across twenty-six clips: §8an, §8ap, §8as.

**The sentences in §2 above are not the sentences the menu submits.** §8v wrote
per-shot lines like *"the view tilts upward from him to the concrete ceiling and
the lamps burning above."* `STORYBOARD_CAMERA_MOVES` ships generic ones like
*"The camera tilts slowly upward and holds, ending on what stands above the
opening frame."* Rendered on one pixel-identical keyframe with everything else
held, **nine of eleven arrived as the same pull-back** regardless of what they
asked for — a sideways track that retreats down the tunnel, a tilt that pulls
back, and *"drifts almost imperceptibly, ending almost where it began"* landing
at 0.42x.

### It is not the framing, and it is not the noun

Two candidate causes were tested and both are dead.

**Framing (§8ap).** The same phrases from §8v's own opening — a keyframe verified
byte-identical in pixels — behave the SAME in eleven of twelve cells. So §0b's
house framing rule is exonerated and is NOT in tension with the camera control.

**The noun (§8as).** "The view" against "The camera" produced 0.18x against
0.18x with the same face displacement. Identical. That was the cheapest possible
fix and it changes nothing.

### It is the DESTINATION, and that is an architecture problem

| destination | result |
|---|---|
| "ending on **what stands above the opening frame**" | pull-back, 0.18x |
| "ending on **the concrete ceiling and the lamps burning above**" | **a real upward move**, 0.75x |

A relation is not resolved; a thing in the picture is. **So the destination has
to name furniture the model can find in THIS shot** — and a registry with one
sentence per move for every location structurally cannot do that.

**The implication for the UI is not a wording edit.** Either the camera sentence
is composed per shot against the location (the Director has the scene; nothing
does this today), or the artist supplies the destination themselves. The panel's
camera picker now says exactly that at the point of choice, for the options
measured failing.

### What still ships as-is

`push-in`, `pull-back` and `crane-pull-back` execute — they travel toward or
away, which needs no destination noun. Their MAGNITUDE remains uncontrolled
(2.1x in, 0.10x out in five seconds), so §8s's first-and-last-frame conditioning
is still the open item — as a PRODUCT question, not a graph one. The
`ltx25-i2v-bridge` lane is built and measured; what nothing does yet is give an
artist a way to supply the end framing.

### Three menu decisions that are the owner's, not an agent's

Recorded rather than acted on, because each removes or renames something a saved
panel may already reference.

**1. Two options run the subject out of the shot, from both openings tested.**
`descent-push-in` pushed until the top of his head left the frame;
`crane-tilt-up` pulled back until he was too small to measure and invented a
brick facade that is not in the location reference. They currently carry the
measured warning at the picker. Keep, shorten the default hold, or remove.

**2. The menu offers the same instruction under two names, twice.** In
`CAMERA_MOVES`, `static` and `handheld` are byte-identical (both resolve to
`HELD_FRAMING_PHRASE`). In `STORYBOARD_CAMERA_MOVES`, `static-sway` and
`static-morph` are byte-identical to each other. A producer choosing between
them is choosing between two labels for one sentence.

**3. `CAMERA_MOVES` has no picker at all** and has not had one since 2026-08-21,
and the field it writes BLOCKS both keyframe lanes. It survives because
`validate.ts` checks PATCHes against its ids. It is a validation vocabulary
wearing a control's clothes, and its header now says so — but it is still one
grep away from being mistaken for the live menu.


## 3. PROVEN — shot size (still stage only)

Source: §8u. Six requested shot sizes, six exact hits, in a clean ladder:
36 / 103 / 167 / 205 / 295 / 409 px of face width.

| control label | bound wording | measured face width |
|---|---|---|
| Extreme wide | "...small and fully visible from head to foot, standing far down the road" | 36px |
| Full | "...from head to foot, standing" | 103px |
| Cowboy | "...from mid-thigh up, filling the middle of the frame" | 167px |
| Medium | "...from the waist up, filling the middle of the frame" | 205px |
| Close | "...from the shoulders up, his head large in frame" | 295px |
| Extreme close | "...his eyes and mouth filling the frame" | 409px |

**This control is honest about the still and must be labelled as such.** §8r-ii
measured the clip stage discarding it: a correct close-up still ended its clip
wider than a cowboy shot began. The UI must not present shot size as a property
of the *shot*. It is the framing at frame 1. Pair it with a camera move, or cut
short.

---

## 4. UNRELIABLE — hold / locked off / static

Source: §8r (5 held of 12), §8r-ii (2 held of 5 under a full control — same
sentence, same seed 70707, same location, same character; drift spanned
0.43x to 1.62x).

**There is no wording we have found that reliably holds the camera still.**
Drift runs both directions and can halve or half-again the subject's size.

Recommended UI treatment: a "Hold framing" option that says, in the control
itself, that the camera may drift and that a named move is the reliable choice.
Do not make it the default. Today it is the implicit default of every shot in
the repo, which is why so much footage wanders.

*Open:* Cinemagraph is a trained locked-off camera (`camera-move-framing-floor`)
and is the one lane that should genuinely hold. It has never been A/B'd against
this. That is the test that would move "hold" into PROVEN.

---

## 5. UNRELIABLE — camera angle and tilt

Source: §8u. Of six non-shot-size still controls, only two landed. Low angle,
high angle, canted horizon and silhouette did not reliably arrive.

**The model resists going below eye level — but the limit is narrower than it
first looked.** §8v: "sink low and look up" made the camera RISE. §8u: the
low-angle still came back an ordinary eye-level medium. Two independent stages,
same refusal, and this was recorded as the hardest limit found.

**Then `h05-ecu-boot` landed "the lens a few centimetres above the water"
perfectly** (§8ab) — a true ground-level macro on wet asphalt. The difference is
the SUBJECT: every failed test asked the camera to look UP AT A STANDING PERSON,
while h05's subject is on the ground. So the constraint may be about the upward
view of a figure rather than lens height at all. `h01b` is queued to decide it,
holding the chest-up framing and changing only the words locating the lens.
**Do not quote "it will not go low" as a standing constraint until that returns.**

**UPDATE 2026-09-20, and it is good news.** The canted-horizon retest LANDED
once asked as a quantity: 16.2 degrees for a requested twenty, against zero
for the adjective (§8aa). Camera angle moves from "not a control" to "a
control IF written as a quantity", pending the remaining retests. Two of the
four original retests were confounded by my own design and repaired cells are
queued; the exposure retest is inconclusive.

Do not ship an angle picker yet on one clean cell. LAB 2 (`h01`–`h04`) re-asks all
four as physical measurements — "lens 15 centimetres above the wet asphalt"
rather than "a low shot" — on the theory that position beats adjective, which is
how the owner's VidMuse storyboard bible writes every camera note. If that
lands, angle moves to PROVEN with the measurement-style wording bound. If it
does not, angle is a documented limitation of the local model.

---

## 6. HARMFUL — the prompt linter

Each of these was a real defect the owner caught in a delivered cut. All are
cheap to detect in the prompt box before a single second of GPU is spent.

| token | what it does | evidence |
|---|---|---|
| tripod, dolly, crane, rig, camera mount | **renders the equipment in frame** | §8t — "Locked-off tripod shot." put a tripod in the picture |
| breathe, breathing, deep breath | renders heavy, distracting breathing | owner note, 2026-09-20 cut |
| slowly (on a subject verb) | slows the *performance*, not just the camera | owner note — "turns her head slowly" read as slow motion |
| any negation ("no hands", "not looking") | at cfg 1 there is no negative channel, so the word is INJECTED | `lane-negation-physics`, §8n |
| naming an object to exclude it | the object renders | `prompt-text-leak` |
| "Image 1", "use the reference for..." | doubles the rate of framed-picture artifacts and lost characters | AGENTS.md, §8k |
| a colour instruction over a plate already that colour | compounds to a monochrome | shot 13, on the fix list |
| a character/wardrobe string followed by a modifier | the modifier attaches to the LAST GARMENT, not the subject — an extreme close-up of a hand returned a hand holding BOOTS | §8ab |

The linter warns; it does not block. The artist owns the words (AGENTS.md).

### 6a. THE RULES, PRECISE ENOUGH TO IMPLEMENT

**This is now the highest-value item in this document, and the reason is
uncomfortable.** On 2026-09-20 I wrote the negation rule into AGENTS.md in the
morning and then wrote TWO negations into my own shot plan that afternoon —
"His actual body is not in frame" and "neither looking at the other" — both of
which rendered exactly what they excluded (§8ad). Knowing the rule did not
prevent the sentence, because both read as natural English describing a
composition. **A rule in a file protects nobody at the moment they are typing.**

Each rule is `pattern -> message`, checked against the composed instruction and
the motion prompt, at the point of typing and again before binding.

| # | pattern (case-insensitive) | message | evidence |
|---|---|---|---|
| 1 | `\\b(tripod\\|dolly\\|crane\\|gimbal\\|steadicam\\|camera rig\\|camera mount)\\b` | Camera equipment named in a prompt gets DRAWN. Describe the framing or the move instead. | §8t |
| 2 | `\\b(breathe\\|breathing\\|breath)\\b` | Renders heavy, distracting breathing. Remove it; stillness needs no instruction. | owner note |
| 3 | `\\bslowly\\b` within 4 words of a subject verb | "Slowly" on a person slows the PERFORMANCE and reads as slow motion. Use it on the camera only. | owner note |
| 4 | `\\b(no\\|not\\|never\\|neither\\|nor\\|without\\|none of)\\b` | At cfg 1 there is no negative channel: a negation INJECTS the word. Say what IS in frame. | §8w, §8ad, `lane-negation-physics` |
| 5 | `\\bis not in frame\\b\|\\bout of frame\\b\|\\bnot visible\\b` | Excluding something by naming it puts it in the shot. Frame so it is absent instead. | §8ad |
| 6 | `\\bimage \\d\\b\|\\buse the reference\\b\|\\bpicture \\d\\b` | Talking about the references doubles framed-picture artifacts and lost characters. | §8k |
| 7 | a colour word that also appears in the bound location's own description | The plate already has this colour; naming it compounds to a monochrome. | shot 13 |
| 8 | a character/wardrobe string immediately followed by a participle (`\\b(hanging\\|resting\\|standing\\|lying\\|holding)\\b`) | The modifier will attach to the LAST GARMENT named, not your subject. Name the body part and stop. | §8ab |

**Rule 4 needs care and is worth the care.** It will fire on innocuous English
("no more than an arm's length"), so it must warn rather than block and must
quote the clause it matched. A noisy warning the artist dismisses is still
better than the silent failure it replaces — and rules 4 and 5 would have caught
both of my own mistakes.

**Rule 8 is the subtle one.** It cannot be checked on the template, because the
character string is a variable there; it must run on the COMPOSED text. Every
rule here runs on the composed instruction for the same reason.

**Where it must NOT run:** never on the stored character description, and never
by rewriting. It annotates the artist's words and never edits them.

**This is the answer to "should we re-enable the Director's auto-fix?"
(owner, 2026-09-20).** The case for an LLM pass over the prompt was that it
caught things. Everything in the table above is a defect that shipped in a
delivered cut, and every one is a fixed string with a known, measured
consequence — a tripod appears, breathing appears, the performance slows, the
excluded word gets injected. A deterministic linter catches all of them, every
time, for free, and can cite the render that proves each one.

An LLM auto-fixer would have to rediscover these, would be right most of the
time rather than always, and — the part that actually matters — **rewrites the
artist's words**, which AGENTS.md forbids for measured reasons: composing into
the bound instruction doubled the defect rate across four arms (§8k). Warn on
the known tokens; do not rewrite. If a generative pass comes back later, it
belongs at the DRAFTING stage, before the artist has said the words are theirs,
never between their words and the sampler.

---

## 7. PROVEN — structural

| fact | consequence for UI | evidence |
|---|---|---|
| 10s clips render clean (~2x the 5s cost) | the duration control can offer 10s without hedging | §8r |
| first-and-last-frame conditioning works, and generates a move | a "target framing" control is buildable | §8s |
| three references beat two (.819/.774 vs .699/.598) | the still lane's input cap is 3, not 2 | §8o |
| native beats upscaled-2x on speed, ties on identity | native should be the default budget | §8v run notes |
| head angle beats face size above ~80px | framing advice should say "keep him facing the lens", not only "get closer" | §8q |
| relative height must be stated in words | the encoder normalises each reference to its own budget | AGENTS.md |

---

## 7b. Running as of 2026-09-20 11:00, and what each answers

Serialised behind one another so nothing contends for the heavy-work slot. Each
waits on the previous by process check AND an idle queue.

| # | run | the question it settles |
|---|---|---|
| 1 | LAB 1 grammar, 4 cells left | does framing alone change what "hold" does (§8r-ii) |
| 2 | 7 IC-LoRA filters, 1 shot each | do any of the Creative Lab effects work here at all — none has ever executed |
| 3 | LAB 2, 16 cells | **do physical measurements beat adjectives?** Four LAB 1 failures re-asked as positions ("lens 15 centimetres above the wet asphalt"), eight insert shots LAB 1 had none of, four bible camera phrasings |
| 4 | shot 13 re-render | one-variable fix: delete the colour instruction over an already-blue plate |
| 5 | greenscreen A/B, 6 arms | why the over-the-shoulder shots read pasted |

**Reading a clip-effect result (run 2), because it is not where you would look.**
`POST .../shots/[id]/clip-effects` returns a **projection** —
`{effects, scene, hasClip, candidates, running}` — and NOT a candidate id. The
results live in their own candidate store, read back through the same route's
`GET`; there is no `clipEffects` field on the Shot. A harness that polls the
Shot sees nothing forever: the GPU renders all seven effects and every one is
recorded as "no result". Identify your candidate by diffing `candidates[].id`
across the admission, then poll `GET` until `state` reaches
`completed | failed | stopped`, watching `windows.stalled` for a Run with no
worker behind it. `effects` in that same projection is what THIS machine will
accept — admission refuses anything else by name, so check it once up front.

**Run 3 is the one that matters most.** If position beats adjective, the angle
row in §5 moves from "not a control" to a control, and the owner's VidMuse
storyboard method — which writes every camera note as a measurement — becomes
the house style for bound prompt text.

**Run 5's hypothesis, recorded before the render so it cannot be rationalised
afterwards.** The bound instruction for shot 08 says the subject is *"lit and
sharp"* and the room behind her is *"small and soft."* That is a description of
a composite: sharp subject, deliberately defocused background, no light named as
falling on both, and nothing in frame that the subject touches. Six arms change
one cue each — delete "small and soft", name a shared light, add atmosphere, put
her hand on the worktable, layer the background depth — against a verbatim
control. Keyframes only; the artist judges whether it looks pasted, because no
instrument here measures that and inventing one would repeat the 2026-09-17
mistake of trusting a cosine over a picture.

Known confound, also recorded up front: three of those arms add words about the
ROOM, and describing a location competes with the plate (§8o, and the shot-13
over-blue). An arm that changes the FRAMING rather than the integration is
showing the §8o effect, not a greenscreen fix.

---

## 7c. The clip effects, and the cost they hide

Source: §8z. First execution of any IC-LoRA effect here, 2026-09-20.

| effect | status | note for the UI |
|---|---|---|
| `clean-plate` | **PROVEN** | removes people AND reconstructs what they occluded. Also generates a location plate with nobody in it, from a shot that already exists. |
| `day-to-night` | **PROVEN** | true relight; geometry measurably intact |
| `deblur` | **PROVEN** | 2.88x real detail, identity-safe (.833 to .820). **NOT a motion deblur** — a subject smeared by his own movement stays smeared. Never label it as one. |
| `decompression` | inconclusive | does not invent detail on clean input, which is correct, but has never been given genuinely compressed input |
| `colorization` | UNTESTED | needs a DESATURATED source; it is for monochrome footage, not for re-grading |
| `water-simulation` | retry queued | refused at 1088px on a 241-frame clip |
| `pixel-upscaler-x2` | retry queued | same refusal, and it is the awkward one: its purpose is resolution, and at a size small enough to fit it upscales nothing that matters |

**THE BLOCKER FOR ALL OF THEM: the requested size is the OUTPUT size.** Four of
five passes returned a 960x544 or smaller video from a 1920x1088 master. Asking
for the master's size is what produced both refusals, so on this hardware every
effect is currently a downscale. A UI that offers these must either say so
plainly at the point of use or re-upscale afterwards and own that cost. **Trained
size and clip length interact** — a ten-second clip cannot take the largest
sizes — so the picker has to validate the pairing before admission rather than
letting the artist discover it as a refusal.

---

## 8. What is still missing before this can ship

1. **A negative-prompt slot.** VidMuse leans on a negative block; we structurally
   have none on the still lane. Needs a version-3 artist source snapshot. Until
   then every exclusion has to be done by framing, which works but is a smaller
   instrument.
2. **LAB 2 results** — the measurement-vs-adjective test (§5 above) decides
   whether angle is a control or a limitation.
3. **The seven IC-LoRA filters** have never been executed here. Queued.
4. **Cinemagraph vs "hold"** — the test that could rescue §4.
5. **Repeats.** Almost every cell above is n=1. The direction-of-drift claim in
   §8r-ii is explicitly NOT safe to design around yet.

---

## 9. The rule this file exists to enforce

An artist should never have to discover by wasted renders that "locked-off
tripod shot" puts a tripod in the frame, or that asking the camera to hold still
is a coin flip. Everything above was found by rendering and looking. The point
of the UI is that it only has to be found once.
