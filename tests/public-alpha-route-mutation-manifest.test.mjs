import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";

const API_ROOT = path.join(process.cwd(), "app", "api");
const MANIFEST_PATH = path.join(
  process.cwd(),
  "lib",
  "recovery",
  "public-alpha-route-mutation-manifest.json",
);
const MUTATION_VERBS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DISPOSITIONS = [
  "active-package",
  "planning-inventory",
  "read-diagnostic",
  "operational-cleanup",
  "paused-entry",
  "delegated-fence",
  "developer-fixture",
  "bounded-publication",
];

async function routeFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await routeFiles(absolute)));
    else if (entry.isFile() && entry.name === "route.ts") files.push(absolute);
  }
  return files.sort();
}

function isExported(node) {
  return Boolean(
    ts.canHaveModifiers(node)
      && ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword),
  );
}

function exportedMutationVerbs(source, filename) {
  const parsed = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const verbs = [];
  for (const statement of parsed.statements) {
    if (ts.isFunctionDeclaration(statement) && isExported(statement)) {
      const name = statement.name?.text;
      if (MUTATION_VERBS.has(name)) verbs.push(name);
      continue;
    }
    if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && MUTATION_VERBS.has(declaration.name.text)) {
          verbs.push(declaration.name.text);
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(statement) && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        if (MUTATION_VERBS.has(element.name.text)) verbs.push(element.name.text);
      }
    }
  }
  return verbs;
}

function compareEntries(left, right) {
  return left.route.localeCompare(right.route) || left.verb.localeCompare(right.verb);
}

test("every public API mutation export has exactly one reviewed public-alpha disposition", async () => {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  assert.equal(manifest.schemaVersion, "public-alpha-route-mutation-manifest-v1");
  assert.deepEqual(Object.keys(manifest.dispositions).sort(), [...DISPOSITIONS].sort());
  for (const disposition of DISPOSITIONS) {
    assert.match(manifest.dispositions[disposition], /\S/);
  }
  assert.ok(Array.isArray(manifest.entries));

  const actual = [];
  for (const filename of await routeFiles(API_ROOT)) {
    const route = path.relative(process.cwd(), filename).split(path.sep).join("/");
    const source = await readFile(filename, "utf8");
    for (const verb of exportedMutationVerbs(source, filename)) actual.push({ route, verb });
  }
  actual.sort(compareEntries);

  const seen = new Set();
  const declared = manifest.entries.map((entry) => {
    assert.deepEqual(
      Object.keys(entry).sort(),
      ["disposition", "rationale", "route", "verb"],
      `unexpected manifest fields for ${entry.route}#${entry.verb}`,
    );
    assert.match(entry.route, /^app\/api\/.+\/route\.ts$|^app\/api\/route\.ts$/);
    assert.ok(MUTATION_VERBS.has(entry.verb), `invalid mutation verb ${entry.verb}`);
    assert.ok(DISPOSITIONS.includes(entry.disposition), `invalid disposition ${entry.disposition}`);
    assert.match(entry.rationale, /\S/, `missing rationale for ${entry.route}#${entry.verb}`);
    const key = `${entry.route}#${entry.verb}`;
    assert.equal(seen.has(key), false, `duplicate mutation manifest entry: ${key}`);
    seen.add(key);
    return { route: entry.route, verb: entry.verb };
  });

  assert.deepEqual(
    manifest.entries,
    [...manifest.entries].sort(compareEntries),
    "mutation manifest entries must stay deterministically sorted by route and verb",
  );
  assert.deepEqual(
    declared,
    actual,
    "manifest drift: classify every new mutation export and remove every stale entry",
  );
  // Exact manifest equality above rejects every unclassified or stale route.
  // Historical inventory changes (the count itself is not an authority): bumped
  // 186 -> 187 on 2026-08-15 for the per-shot review route, which is registered
  // in the manifest as active-package: it records a producer opinion bound to the
  // reviewed clip filename, admits no generation, and gates nothing.
  //
  // Bumped 180 -> 181 on 2026-08-16 for the character view SETTLEMENT command,
  // registered as operational-cleanup. `settleViewRenders` had zero production
  // callers — its caller was stripped when the managed lane was fenced — so a
  // completed render persisted nothing: the image landed on disk, the UI drew
  // it, and a reload showed "generating…" against a pending entry that could
  // never clear. ADR-003 keeps the poller pure, so the write needs a command of
  // its own. It admits no generation and is idempotent.
  // 181 -> 180 on 2026-08-16: the VLM auto-describe route was deleted with the
  // rest of the Qwen surface it belonged to.
  //
  // Bumped 180 -> 181 on 2026-08-18 for the PACKAGED character reference lane,
  // registered as active-package. Characters were the last generation lane with
  // no Generation Receipt, and not by omission: the legacy route creates no
  // cockpit_jobs row, and generation_receipt_events declares
  // FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id) — a receipt for a character
  // view was structurally impossible, for the one kind every later render
  // verifies identity against. This route admits through the pinned z-image-turbo
  // package with a complete receipt.
  //
  // 181 -> 180 later the same day: the four tiles were retargeted onto the
  // packaged lane and `app/api/characters/[id]/render/route.ts` was deleted, as
  // that note said it would be. The packaged route replaces it one-for-one, so
  // the count is back where it started with a receipted lane in place of an
  // unreceipted one.
  // 180 -> 179: the character view SETTLEMENT command went with the legacy lane
  // it served. Its 2026-08-16 entry above explains why it existed — the poller
  // could see a render finish but not write it. The packaged worker adopts
  // through the resource adapter now, so the browser has nothing to ask for, and
  // keeping the command would have been harmful rather than merely redundant: it
  // looks a pending promptId up in ComfyUI history, and a packaged Run's pending
  // id is a RUN id history has never seen — it would resolve "lost" and release
  // the claim of a render still in flight.
  // 179 -> 168: the LTX 2.3 purge (2026-08-18) deleted eleven mutation commands
  // with the lanes they served — the shot inpaint, LTX effect and pose-transfer
  // routes, standalone SAM3 segmentation, the character region edit, the
  // union-control V2V clip-candidate admission, and the Ingredients canary's five
  // qualification commands. Every one patched a template that is no longer in the
  // tree, so each would have failed at `getTemplate` after parsing input and, in
  // several cases, claiming the guardian.
  // 168 -> 166: the Shot pose route (POST and DELETE) went with the pose control
  // on 2026-08-18. Its POST was UNFENCED, so a producer could write `shot.pose`
  // freely — and doing so silently refused the Shot on both keyframe lanes
  // (`project-keyframe-plain-policy.ts:190`, conditioned policy :109). Its only
  // consumer was a prompt interpolation inside the fenced keyframe branch.
  // 166 -> 159: the LoRA identity-training stack went on 2026-08-18 — seven
  // mutation commands across app/api/training/** and train-identity. It was
  // fenced by TRAINING_MUTATION_ENABLED, absent from the nav, and all six of its
  // tables were empty. It existed to fix motion identity across a WAN chain,
  // which 2.5 does not have.
  // 159 -> 157: the two Signal Lab "attach to project" writers. They were the
  // only path by which a music experiment could write into project data — the
  // one coupling the two stores were designed not to have — and the project
  // Music Track they attached into is being removed. Signal Lab itself is
  // untouched, and the `attached_project_id` column and its readers stay so
  // historical takes remain openable.
  // 157 -> 146: the project Music Track. Eleven commands went with it — the song
  // upload/delete pair, lyric transcription and clear, stem upload/delete and
  // Demucs separation, and the four song-driven planners (beat-sync,
  // shots-from-sections, auto-storyboard, audio-remap). Music is deferred for
  // this product, and one of those planners was minting Shots the render lane
  // refuses.
  // 146 -> 141 on 2026-08-19: the five `/api/signal/live/*` mutation routes went
  // with the Live Code Room. Tidal is out of the music subsystem, so the room,
  // its `ghc-pkg` capability bridge and its sclang+ghci supervisor were deleted
  // rather than paused; nothing mutates through them any more because nothing
  // reaches them. This count is a REVIEWED baseline — it moves only alongside a
  // deliberate change to the mutation surface, never to make a red test green.
  // 141 -> 137 on 2026-08-19: the four project-location mutation routes went with
  // id-based place attachment (#57) — PUT+DELETE /location, PUT /scene-location,
  // PUT /scene-location-look. A place is prompt words now, so there is no id to
  // link and nothing for those routes to mutate. Reviewed baseline: it moves only
  // with a deliberate change to the mutation surface.
  // 137 -> 133 on 2026-08-21: the location-look lifecycle. POST /looks, PATCH and
  // DELETE /looks/[lookId] had zero callers and were NOT 409 stubs - they were
  // live, unfenced writes into a producer's location store, and the only thing
  // between them and a real write was that no UI asked. The fourth is the
  // already-fenced POST on their render route. The READ path stays: LegacyLooksReview
  // renders location.looks and labels itself review-only.
  // 133 -> 132 on 2026-08-21: POST /joins went with join QA. Its SSIM bands were
  // measured on WAN 2.2 TI2V-5B by an 8-hop last-frame-chaining lab, and
  // `joinPairs` never consulted `shotBoundaryMode`, so it scored a producer's
  // deliberate hard cut identically to a failed continuation.
  // 132 -> 131 on 2026-08-23: POST /api/telemetry/recommendation, an unconditional
  // 409 with no client in the tree. TELEMETRY_RECOVERY_POLICY survives it - the
  // telemetry dashboard renders that projection.
  // 131 -> 130 on 2026-08-23: POST .../ltx-candidate-take. Zero production
  // callers, and the adapter registry has no `ltx-clip-candidate` entry, so any
  // Run with that resourceType threw "no registered resource adapter". On 2.5 a
  // retake is just another i2v Run.
  // 130 -> 125 on 2026-08-23: the four legacy /api/templates routes (POST, PUT,
  // DELETE, restore POST, validate POST). No caller anywhere - the Templates page
  // renders WorkflowCatalogBrowser server-side and fetches nothing - and the
  // [id] GET said so itself: "Legacy API-format projection. Use /api/workflows
  // for sovereign catalog evidence."
  // 125 -> 120 on 2026-08-23: the four legacy render routes. POST on
  // characters/[id]/shots and locations/[id]/views/render, PATCH+DELETE on
  // characters/[id]/shots/[shotId], and POST on the character-look render route.
  // No client anywhere; two of them were not even fenced, so the only thing
  // between them and a real write was that nothing asked.
  // 120 -> 126 on 2026-08-27: the storyboard sketch board. POST+PATCH on the
  // board, POST on panels, POST on panels/reorder, PATCH+DELETE on a panel. All
  // six are `planning-inventory`: they write a planning record on the project
  // and nothing else. None queues a ComfyUI prompt, claims a GPU slot, takes the
  // ltx-lock or writes a receipt -- panel ART is a separate route on its own
  // lane, deliberately not part of this change. The board is also invisible to
  // every hashed source snapshot, which is asserted against real digests by
  // tests/storyboard-board-sha-invariance.test.mjs rather than argued.
  // 126 -> 127 on 2026-08-27: the panel sketch render route. `active-package`,
  // not `planning-inventory` like the six board routes above it: this one queues
  // real GPU work on the pinned z-image-turbo package, with a fixed Recipe id
  // and version, five declared bindings and a source SHA the store's CAS
  // re-derives from the panel before the Run may own it.
  // 127 -> 128 on 2026-08-27: the board style-candidate route. `read-diagnostic`,
  // because it WRITES NOTHING: it asks the local CPU brain for three style
  // contracts and returns them. Adoption happens through the board's own PATCH,
  // which is where the hashed surface moves -- keeping generation and adoption
  // as separate decisions is the point, since only the second changes a panel's
  // digest. No ComfyUI prompt, no GPU slot, no lock, no receipt.
  // 128 -> 129 on 2026-08-27: the storyboard processor's build route.
  // `planning-inventory`, like the six board routes: it turns an approved board
  // into the project's draft Shots and writes planning records only -- no ComfyUI
  // prompt, no GPU slot, no lock, no receipt. Its writes go through addShot and
  // updateShot rather than touching records directly, so the cast-descriptor
  // snapshot and the null-vs-empty motionPrompt distinction come along for free.
  // NO SKETCH BECOMES A KEYFRAME: built Shots carry keyframe: null, and the clip
  // lane's existing refusal is therefore the whole of "shown but not allowed to
  // animate". Its GET preview is deliberately a separate verb, so seeing the plan
  // costs nothing against this baseline and cannot be reached by accident.
  // 129 -> 130 on 2026-08-27: the board generate route. `planning-inventory`,
  // like the rest of the board: it asks the local CPU brain for panels and stores
  // beats, prompts, camera moves and holds. No ComfyUI prompt, no GPU slot, no
  // lock, no receipt -- sketching those panels is a separate, explicit act on its
  // own lane, and that separation is what keeps a text step from silently
  // becoming a render step.
  // 130 -> 131 on 2026-08-28: the style-adopted observation route.
  // 136 -> 137 on 2026-08-31: POST /api/styles/[id]/preview, the style
  // playground's render lane. `active-package`, and it is the real thing rather
  // than the label: a pinned z-image Workflow Package, a receipted Run, the
  // active-Run 409, a compare-and-swap claim on the style, and release on every
  // failure path. It is the tenth lane through that boundary and the first for
  // a resource that REMEMBERS every render instead of replacing one image.
  // 131 -> 132 on 2026-08-29: POST /api/studio/setup-proposal, Basic setup. It
  // reads a producer's sentence and returns a filled-in creation DRAFT for them
  // to confirm -- `read-diagnostic`, and structurally so: the file imports no
  // store and calls no create. The only thing that creates a project is the
  // producer pressing Create the piece, which posts that draft to
  // /api/projects, the same path the Advanced form uses. Every proposed value
  // is clamped to what the product offers before it reaches the form, so a 4B
  // model inventing a look id cannot produce a draft that LOOKS chosen.
  // `read-diagnostic`, and the classification is the whole review. It writes ONE
  // director_ledger row saying which named look a producer kept and which they
  // rejected -- no project state, no ComfyUI prompt, no GPU slot, no lock, no
  // receipt, and nothing a render reads. The board contract it describes was
  // already saved by a different route before this one is called, and the caller
  // ignores its failure on purpose: a lost observation costs a row in the Glass
  // Box, while putting telemetry on the save path would cost a producer their
  // choice.
  // It is a separate route rather than a field on the board PATCH for the same
  // reason: that route writes a HASHED board field under a busy guard, and
  // coupling an advisory write to it would teach a save that must not fail about
  // the style catalog.
  // NOT a Director mutation: DIRECTOR_AUTHORITY fences canMutateProjects and
  // canQueueRenders, and this is neither. It is an observation, which is what
  // canReview and canRecommend describe.
  // The style library, added 2026-08-31 (#81): POST /api/styles and PATCH and
  // DELETE on /api/styles/[id]. `planning-inventory`, and the classification is
  // load-bearing rather than clerical -- these three write a JSON library and
  // nothing else. No ComfyUI prompt, no GPU slot, no lock, no receipt, no
  // hashed surface. That is true because the render lane was deliberately NOT
  // built here: previewing a style needs a new Workflow Package Recipe, which is
  // a hashed identity, and it is sized on the issue rather than smuggled in
  // behind a library. IT LANDED on 2026-08-31, and it is `active-package` exactly
  // as this comment said it would be: POST /api/styles/[id]/preview, a pinned
  // z-image Workflow Package with a receipted Run, the active-Run 409, a
  // compare-and-swap claim and release on every failure path. Recorded here
  // because a prediction that came true is worth more than a prediction.
  // And POST /api/styles/[id]/proof, added the same day. `planning-inventory`
  // for the same reason and it is worth being explicit, because the name
  // "proof" sounds generative and is not: it QUEUES NOTHING. It records that an
  // image which already exists is a style's proof, after fetching that image
  // back through the same path the browser will use, so a ref that does not
  // resolve is refused rather than stored as a broken picture. The render that
  // made the image was admitted, guarded and receipted by whichever lane made it.
  // Two DELETEs added 2026-09-01, both `operational-cleanup`, and both the
  // opposite of generative: DELETE /api/styles/[id]/previews/[runId] forgets ONE
  // remembered render, DELETE /api/styles/[id]/demo drops a style's clip.
  // Neither queues anything and neither deletes bytes -- the file stays in
  // ComfyUI's output, because a picture somebody re-adopts later is cheaper to
  // keep than to re-earn. They exist because a bug that rotated a style's
  // subject left three renders of the wrong scene in one strip with no way to
  // drop them, and the producer had to look at them and ask.
  // 137 -> 135 on 2026-09-01: the older Scene Builder plan route (POST, PATCH) went
  // with #61. Its PATCH was the third writer of shots; adopt writes panels now.
  // 141 -> 137 on 2026-09-01: the project-character route (POST, PUT, DELETE) and
  // the scene-character route (PUT) went with #58's one-owner half. Cast has one
  // writer, `PATCH /shots/[shotId]` through `updateShot`; nothing project- or
  // scene-level writes it any more.
  //
  // Bumped 135 -> 137 on 2026-09-02 for the project song route (POST attach,
  // DELETE detach), registered as planning-inventory: CPU-only media handling
  // that copies one audio file under the project and measures it with ffmpeg.
  //
  // Bumped 137 -> 138 on 2026-09-02 for the storyboard animatic export route
  // (POST), registered as planning-inventory: ffmpeg renders the board's
  // sketches and the project song into an mp4 on the CPU.
  //
  // Bumped 138 -> 139 on 2026-09-02 for the song route's PATCH (the ambience
  // gain under the song), registered as planning-inventory: one number on
  // Project.song, no file, no generation.
  //
  // Bumped 139 -> 140 on 2026-09-02 for the shot keyframe UPLOAD route (POST),
  // registered as planning-inventory: a measured image copied under the shot
  // and adopted as its opening frame, judged by the clip lane's own shape rule.
  //
  // Bumped 140 -> 142 on 2026-09-02 for the voiceover route (POST attach,
  // DELETE detach), the song's handlers on a second slot, registered as
  // planning-inventory.
  //
  // Bumped 142 -> 143 on 2026-09-02 for the style-picks route (#118): which
  // library styles suit a piece, a read over the library and one brain
  // choice, registered as read-diagnostic.
  //
  // Bumped 143 -> 144 on 2026-09-02 for the style-designs route (#118): three
  // styles designed from the artist's words on the local brain, a read,
  // registered as read-diagnostic.
  //
  // Bumped 144 -> 145 on 2026-09-02 for the concept lane (#118): a world
  // concept drawn from its own four blocks onto the board, registered as
  // active-package like the panel sketch lane it mirrors.
  // Bumped 145 -> 147 on 2026-09-02: the built shots follow their panels
  // again (POST storyboard-board/refresh-shots, planning-inventory) and the
  // two durable verbs of #111 (POST shots/render-all, delegated-fence).
  // Bumped 147 -> 148 on 2026-09-03: the still made from the panel's sketch
  // (POST shots/[shotId]/keyframe/render/from-sketch, active-package).
  // Bumped 148 -> 151 across 2026-09-02/03: the treatment card, the DP pass and the casting cards, three planning writes onto the board.
  // 153 with the casting proof on the concept lane and the official record (#130).
  // 153 -> 155 on 2026-09-04 for the sketch anchor (POST, DELETE): the reference sketch engine's Image 1, classified planning-inventory.
  // 155 -> 156 on 2026-09-04 for the hue revision (POST): the reviser's first job, classified planning-inventory.
  // 156 -> 157 on 2026-09-04 for the character turnaround (POST): the machine's half of the studio lifecycle, classified active-package.
  // 157 -> 158 on 2026-09-06 for a library record on the board (POST storyboard-board/casting/from-library): a character or a place the artist already made becomes an official casting card with no proof, so a remade piece casts the people already built; a board write only, classified planning-inventory.
  // 158 -> 159 on 2026-09-07: Director reorder proposal issuance (planning-inventory); execute now accepts only its canonical reviewed decision.
  // 159 -> 162: verified take edits, explicit cut conversion and song-bound manual beats (#112), CPU planning-inventory.
  // 2026-09-08: 165 -> 167 adds CPU reference-sheet upload/composition and clear.
  // 167 -> 169 on 2026-09-12: agent generate-image (active-package) and agent
  // job cancel (operational-cleanup). Intent only; no Comfy graph, no service
  // control, no DGX mode switch.
  // 169 -> 171 on 2026-09-14 (#156): the artist's per-panel accept of the DP pass
  // and the hue revision (POST dp-pass/apply, POST revise-hues/apply), CPU
  // planning-inventory; the passes themselves gained a preview mode that writes nothing.
  // 171 -> 173 on 2026-09-14: the Creative Lab clip effects, DGX Spark only (POST shots/[shotId]/clip-effects,
  // active-package; POST shots/[shotId]/clip-effects/[candidateId] use or stop, active-package).
  // 173 -> 174 on 2026-09-15: the Project Bible's reader (POST projects/[projectId]/bible, #166), a planning write on the local brain.
  // 174 -> 177 on 2026-09-15: Direction A / B / C (POST storyboard-board/directions, directions/choose, directions/frames, #167), planning writes.
  // 177 -> 178 on 2026-09-15: one direction key frame drawn again (POST storyboard-board/directions/frames/redraw), a planning write.
  // 178 -> 183 on 2026-09-15 (#169): a casting card designed in conversation (PATCH casting/[cardId], POST talk, candidates, pick, redesign), planning writes.
  // 183 -> 184 on 2026-09-15: a character's composed motion reference (POST characters/[id]/motion-reference), a CPU planning write.
  // 184 -> 185 on 2026-09-17: bulk still directions (POST projects/[projectId]/still-directions), a CPU planning write that
  // drafts and accepts, for every Shot lacking one, exactly the draft the panel's own composer produces. It never overwrites an
  // existing accepted direction and admits no GPU work; it exists because a six-scene board is ~78 Shots and authoring each
  // direction by hand is the whole distance between a built board and an overnight run.
  // 185 -> 186 on 2026-09-17: one-shot gates (POST projects/[projectId]/one-shot), a CPU planning write that
  // passes the two PURE artist decision gates (choose direction, approve board) through their ordinary
  // commands and CAS, recording a receipt per gate. No render authority; an already-decided gate is untouched.
  // 186 -> 187 on 2026-09-18: the experiment lane (POST api/experiments), a CPU planning write that
  // creates a one-axis comparison project and drafts its directions through the existing bulk lane.
  // It admits no render; the caller starts the ordinary guarded batch.
  // 187 -> 189 on 2026-09-21: the negation retake (POST revise-negations, POST
  // revise-negations/apply), both CPU planning writes registered as
  // planning-inventory. The preview route runs the local brain and writes
  // NOTHING; the apply route writes only the rewrites the artist accepted, each
  // re-verified against the panel as stored. Sibling of the hue revision, added
  // because §8bb measured that asking the Director to phrase positively only
  // took it from 18 advisory hits to 12 across six bound prompts.
  // 189 -> 190 on 2026-09-22: the beat cut (POST beat-cut), a CPU planning write
  // registered as planning-inventory. Its GET preview writes nothing and is not
  // a mutation; the POST re-plans inside the source-maintenance fence and lays
  // every shot on the song's typed beat grid. Added because §8br measured that
  // the model will not cut to music on its own — handed the song as a real
  // conditioning input it reproduces the audio exactly and ignores its timing —
  // so synchronisation has to be edited rather than generated.
  // 190 -> 192 on 2026-09-22: POST and DELETE on song/beats, both
  // planning-inventory. They store and drop the song's MEASURED beat times.
  // Added because §8bt measured that a typed tempo cannot describe most of this
  // shelf: eleven of twenty-four radio tracks drift past a frame across their
  // length, Reality Bends by 1.07 s and Wild Free by 4.51 s, so the beat cut
  // that §8br justified needed beats it could not get from a number. The
  // analysis is CPU-only by construction — execCockpitPython empties
  // CUDA_VISIBLE_DEVICES — so neither verb touches the card.
  // 192 -> 194 on 2026-09-24: POST and PATCH on song/reading, both
  // planning-inventory. POST stores the Song Reader's measurement of the
  // attached song — the tempo octave the drums actually play (the beat tracker
  // read Yours to Give at 87.59 BPM against a real 175.02), bar-snapped
  // sections and the tag's names and lyrics — which until now no route could
  // produce: every Director pass saw only the song's length. PATCH stores the
  // artist's corrections and the beat source. CPU-only through
  // execCockpitPython; neither verb touches a shot or the card.
  // 194 -> 198 on 2026-09-24: the planning runtime (design §3.2, owner
  // decision D13), all four planning-inventory. POST planning/[stage]/run
  // queues a Director planning pass in planning_jobs; PUT planning/[stage]
  // records the artist's own version; POST .../accept is the gate; POST
  // .../lock is the artist's lock. They write planning_artifacts and
  // planning_jobs only — a CPU queue kept OUTSIDE cockpit_jobs so a plan that
  // runs for hours never holds the project or library fences — and no verb
  // touches a shot, a file or the card.
  // 198 -> 199 on 2026-09-24: the Director's still binding (POST
  // projects/[projectId]/director/stills/bind, design §7.6), planning-inventory.
  // It drafts each planned shot's still direction from its panel's plan and
  // accepts it through the ordinary preview/accept pair under the shot's own
  // source-mutation maintenance: text and bindings only, no render, no media.
  // 199 -> 200 on 2026-09-25: a Director pitch's key-frame proofs (POST
  // planning/[stage]/proofs, design §4.8 S7), planning-inventory. It writes a
  // pitch's four composed frames onto the board as concept-lane concepts and
  // queues nothing; each is drawn by the existing concept preview admission,
  // one Run at a time, from a labelled button.
  // 200 -> 204 on 2026-09-26: the R&D Lab spine. POST lab/runs and POST
  // lab/runs/[id]/reproduce are active-package: each admits guarded,
  // receipted, library-scoped lab-run Runs on sovereign catalog packages
  // through the one worker, with a closed intent and the prompt bound byte
  // for byte. POST lab/inputs (a content-addressed picture upload) and PATCH
  // lab/runs/[id] (a star, tags and a note) are planning-inventory: CPU only,
  // no generation, no project write.
  // 204 -> 207 on 2026-09-26: the Lab's ladders. POST lab/ladders and POST
  // lab/ladders/[id]/resume are active-package: each only admits lab-run Runs
  // one at a time through the ordinary guarded Lab admission, after the
  // server compiled every arm beside its control. POST lab/ladders/[id]/stop
  // is operational-cleanup: it stops, and admits nothing.
  // 207 -> 208 on 2026-09-26: POST lab/verdicts (Compare's verdict on two Lab
  // Runs), planning-inventory: curation only, its comparison computed from
  // both receipts on the server; no generation, no project write.
  // 208 -> 215 on 2026-09-26 (merged beside the ladders; 204 -> 211 on its own
  // branch): the R&D Lab tools. POST lab/upscale and POST
  // lab/v2v are active-package: each admits exactly the plan the page showed
  // as a chain whose model windows are guarded, receipted lab-run Runs through
  // the one worker (the master itself is CPU ffmpeg). POST lab/upscale/plan and
  // POST lab/v2v/plan are read-diagnostic: plans computed from a body, nothing
  // written. POST lab/chains/[id]/stop and /resume are operational-cleanup.
  // POST lab/prompt is planning-inventory: a recorded CPU brain answer that
  // creates no GPU job and binds nothing.
  // 215 -> 216 on 2026-09-27: POST system/comfy/node-packs, operational-cleanup.
  // The Spark's installer asks it to restart ComfyUI for a node pack it just
  // installed; the guardian decides (idle ledger, heavy slot, write-ahead,
  // the unit's own policy and owner) and admits no generation.
  // 216 -> 218 on 2026-09-27 (Visualize v2, slice A, merged beside the node
  // packs; 215 -> 217 on its own branch): POST system/host-logs/memwatch
  // and POST system/host-logs/journal, planning-inventory: each imports machine
  // records the owner sends (the hand-run memory sampler's logs, the kernel's OOM
  // kills and ComfyUI's lives) into their own tables before the sampler empties
  // its file or the journal rotates. CPU writes only, no GPU job, no Run, never
  // exported.
  // 218 -> 219 on 2026-09-27 (Visualize v2, slice B1; 217 -> 218 on its own
  // branch): POST projects/[projectId]/film/soundtrack,
  // planning-inventory: it asks the CPU soundtrack runner for a pass (av_sync.py
  // under nice 10, only while the queue has no GPU work) and appends measurement
  // evidence to settled clip Runs. No GPU job, no Run, no project field.
  // 219 -> 221 on 2026-09-27 (the t2v study's build items 1-3), both
  // planning-inventory: POST projects/[projectId]/shots/[shotId]/keyframe/from-lab
  // ("Send to shot": a Lab picture becomes the shot's still through the upload
  // path, refused while the project has admitted work, the words never written)
  // and POST characters/[id]/lab-input (the library hands the Lab an adopted
  // picture by digest; the Lab never reads the library). CPU only; neither
  // admits generation.
  // 221 -> 227 on 2026-09-28 (subject training, issue #181): POST training/runs
  // and POST training/runs/[runId]/resume, active-package (the Training tab's
  // labelled Start and Resume: one `training` attempt on the one GPU ledger,
  // claimed by the one worker, the guardian's external-trainer row before it;
  // not a Workflow Package), POST training/runs/[runId]/stop,
  // operational-cleanup, and POST training/sets, POST training/sets/[setId]/items
  // and PATCH training/sets/[setId]/items/[itemId], planning-inventory (the
  // Training Set record; a frame is decoded on the CPU).
  // 221 -> 223 on 2026-09-28 (#181 Phase 3, the adapter registry), both
  // planning-inventory: POST adapters/import (a LoRA file under the trainers
  // directory is read, hashed and key-mapped on the CPU, copied to its
  // content-addressed name and registered as a candidate) and PATCH
  // adapters/[sha256] (its state and reason only). Neither admits generation;
  // an adapter renders only when a Lab Run names it and carries its trigger.
  // 227 + 2 = 229 at the merge of both (2026-09-28).
  // 221 -> 223 on 2026-09-28 (the Lab's delete): POST lab/runs/trash,
  // planning-inventory (Trash and Restore set or clear lab_runs.trashed_at:
  // curation, nothing removed, refused for a take still running or settling),
  // and POST lab/runs/purge, operational-cleanup (Delete permanently / Empty
  // Trash inside the library's global destructive-maintenance fence, against
  // the manifest digest the dialog showed; removes the take's files and
  // mutable rows, keeps the append-only receipt and ledger row). Neither
  // admits generation.
  // 229 + 2 = 231 at the merge of the Lab's delete (2026-09-28).
  // 229 -> 230 on 2026-09-28 (Training Studio B9): PATCH training/sets/[setId], a
  // set's Brief (judging words, seeds, look target, before reel), a CPU write of
  // one row outside the dataset digest; planning-inventory, admits nothing.
  // 231 + 1 = 232 at the merge of the Training Studio (2026-09-28).
  // 232 -> 234 on 2026-09-29 (a shot speaks a line, MEASURED_REFERENCE §8ck):
  // PUT and DELETE projects/[projectId]/shots/[shotId]/voice-line,
  // planning-inventory (writes Shot.voiceLine and the shot's lane pin; the line
  // reaches a render only through the ordinary guarded clip admission). Neither
  // admits generation.
  // 234 -> 235 on 2026-09-29 (the location studio): PUT locations/[id]/image,
  // planning-inventory (makes an earlier settled render the image again, by
  // its recorded digest, from the record's current words; admits nothing).
  // 235 -> 236 on 2026-09-29 (the item studio): PUT items/[id]/image, the
  // location studio's rule for items (planning-inventory; admits nothing).
  // 251 -> 257 on 2026-11-03 (#62, the Forensics Lab's unrecorded verbs): POST
  // forensics/cases/[id]/investigation, investigator-reports, lineage and
  // reports, planning-inventory (append-only analyst records and private
  // offline-verifiable archives; none admits analysis); DELETE
  // research-scenes/[sceneId]/render/[jobId], operational-cleanup (stops the
  // session's own render); POST research-scenes/[sceneId]/render,
  // delegated-fence (the deployed LEGO viewer's render facade, fail-closed
  // without its explicit enablement; its public-alpha place is an open owner
  // decision, #18).
  // 257 -> 258 on 2026-11-11: POST lab/runs/[id]/prism/attention, read-diagnostic
  // (records a succeeded attention Run's retained evidence with the settle step's
  // own recorder; one content-addressed observation per stage, replay-safe; no
  // inference, capture or GPU work).
  // 258 -> 259 on 2026-11-12: POST training/sets/[setId]/caption-suggestion,
  // read-diagnostic (the caption writer: the CPU vision model looks at the
  // picture an item would hold and drafts its caption for the artist's box;
  // nothing stored, no GPU work; Add is still the only write).
  // 2026-11-15: POST training/sets/[setId]/trigger, planning-inventory (Change trigger: swaps the set's word in its
  // captions and judging words in place while no run used the set, else copies the set; CPU rows only).
  // 2026-11-23 (security review, decision C), the count unchanged at 274: POST still-directions, one-shot and
  // api/experiments are retired, answering 410 and writing nothing, and move from planning-inventory to paused-entry;
  // render-batch POST and PATCH stay paused-entry, now truly (PUBLIC_ALPHA_RENDER_BATCH_ENABLED = false again).
  // 274 -> 275 on 2026-11-23: POST system/telemetry-dead-letters, read-diagnostic (the Glass Box's Mark as history:
  // records an acknowledgement of a recovered dead letter beside the counter, which it never changes; refused for an
  // unknown site, a stale count or last failure, or a site telemetry has not written past). Admits nothing.
  const deadLetterRoute = "app/api/system/telemetry-dead-letters/route.ts";
  assert.equal(
    manifest.entries.find((entry) => entry.route === deadLetterRoute && entry.verb === "POST")?.disposition,
    "read-diagnostic",
    "marking a dead letter as history records a producer's judgement beside the counter and admits nothing",
  );
  const captionRoute = "app/api/training/sets/[setId]/caption-suggestion/route.ts";
  assert.equal(
    manifest.entries.find((entry) => entry.route === captionRoute && entry.verb === "POST")?.disposition,
    "read-diagnostic",
    "the caption writer drafts words for a box and must stay classified as a diagnostic action",
  );
  const auditRoute = "app/api/training/sets/[setId]/audit/route.ts";
  assert.deepEqual(actual.filter((entry) => entry.route === auditRoute), [
    { route: auditRoute, verb: "POST" },
  ]);
  assert.equal(
    manifest.entries.find((entry) => entry.route === auditRoute && entry.verb === "POST")?.disposition,
    "read-diagnostic",
    "explicit CPU set inspection must remain classified as a diagnostic action",
  );
});
