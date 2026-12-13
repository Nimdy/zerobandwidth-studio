import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";

/**
 * THE TIMELINE READS THE SONG ON REQUEST, AND SHOWS WHAT IT FOUND.
 *
 * Mounted through the real `TimelineView` with HTTP intercepted. Held here:
 *
 *   - mounting reads nothing — the reader is asked for until H15 has passed
 *     (design §5.9), even though the owner's D3 is that it will run on attach;
 *   - "Read the song" POSTs to the reading route and the returned project is
 *     handed up, so the panel then renders the STORED record, not a response;
 *   - what it renders leads with the octave and its alternates, marks the
 *     tag's names as suggestions with their match, shows the tag's lyrics, and
 *     says vocals were not measured rather than staying silent about them;
 *   - the octave line follows the EFFECTIVE tempo: after the artist picks
 *     another octave the reader's pick stays on screen, and "choose by ear" is
 *     not said to someone who already has;
 *   - strength and match are labelled uncalibrated and no row is drawn as
 *     "unsure", the downbeat and the key carry their doubt, and a locked
 *     reading's button cannot be pressed into an error.
 */
const { buildSongReading } = await import("../lib/projects/song-reading.ts");

test("Timeline reads the song on request, and shows sections, octave and tag", async (t) => {
  let project = mkProject([{ ...mkShot(), id: "shot-a", label: "01-shot", durationSeconds: 5 }], {
    song: { ref: IDENTITY.ref, name: "Love Has a Shape", source: "radio",
      attachedAt: IDENTITY.attachedAt, durationSeconds: 64.25 },
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (!String(url).includes("/song/reading")) return new Response(new ArrayBuffer(0));
    requests.push({ url: String(url), method });
    const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
    project = { ...project, song: { ...project.song, reading: built.reading } };
    return Response.json({ project, reused: false });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/timeline-song-reading"] });
  t.after(() => runtime.dispose());
  const { TimelineView } = await runtime.load("@/components/timeline-view");
  const draw = () => runtime.render(TimelineView, { project, selectedShotId: null, onSelectShot() {}, onProjectUpdated(updated) { project = updated; } });
  draw(); await runtime.flushEffects();

  assert.equal(requests.length, 0, "mounting must not read the song");
  assert.doesNotMatch(renderedText(draw()), /Tag:\s+2\s+sections/);

  await clickRendered(renderedButton(draw(), "Read the song"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.match(requests[0].url, /\/api\/projects\/p\/song\/reading$/);
  assert.ok(project.song.reading, "the returned project must be handed up");

  const text = renderedText(draw()).replace(/\s+/g, " ");
  assert.match(text, /120\.00\s+BPM/);
  assert.match(text, /octave by the only octave between 80 and 200 BPM/);
  assert.match(text, /60\.00 BPM · 240\.00 BPM/, "the other octaves must be offered, not hidden");
  assert.match(text, /Verse 1 \(tag suggests, match 0\.71\)/, "a tag name is a suggestion with its score");
  assert.match(text, /drums \+ low hits \+ sub/);
  assert.match(text, /vocals: not measured/);
  assert.match(text, /Love has a shape…/, "the tag's lyrics are shown");
  /* Strength is shown as a number and called uncalibrated; no row is drawn
   * as "unsure" — on the one hand-labelled song five correct boundaries
   * scored under 0.6. */
  const dashed = renderedNodes(draw(), (node) => node.type === "tr" && /border-dashed/.test(node.props.className ?? ""));
  assert.equal(dashed.length, 0, "an uncalibrated number must not style a boundary as doubtful");
  assert.match(text, /Strength and match are uncalibrated/);
  assert.match(text, /downbeat 0:00\.25 \(unverified, phase margin 0\.40\)/);
  assert.match(text, /Key \(an estimate, not yet checked on real songs\): Bb major, or F major/,
    "a flat key is spelled flat, with its runner-up");
});

async function mountPanel(t, songExtra) {
  const song = { ref: IDENTITY.ref, name: "Love Has a Shape", source: "radio",
    attachedAt: IDENTITY.attachedAt, durationSeconds: 64.25, ...songExtra };
  const project = mkProject([{ ...mkShot(), id: "shot-a", label: "01-shot", durationSeconds: 5 }], { song });
  t.mock.method(globalThis, "fetch", async () => Response.json({ project, reused: true }));
  const runtime = await componentRuntime({ clientModules: ["@/components/timeline-song-reading"] });
  t.after(() => runtime.dispose());
  const { TimelineSongReading } = await runtime.load("@/components/timeline-song-reading");
  return runtime.render(TimelineSongReading, { project, onProjectUpdated() {} });
}
const layer = (extra) => ({ version: 1, forSha256: IDENTITY.sha256, updatedAt: "2026-09-24T02:00:00.000Z", ...extra });
const read = (output = readerOutput()) => buildSongReading(output, IDENTITY, "2026-09-24T01:00:00.000Z").reading;

test("after the artist picks an octave, the reader's pick stays on screen", async (t) => {
  const text = renderedText(await mountPanel(t, { reading: read(), readingOverrides: layer({ tempoBpm: 60 }) }))
    .replace(/\s+/g, " ");
  assert.match(text, /60\.00 BPM \(your choice\)/);
  assert.match(text, /You chose 60\.00 BPM; the reader measured 120\.00 BPM/);
  assert.match(text, /Other readings of the same beats: 120\.00 BPM \(the reader's pick\) · 240\.00 BPM/,
    "the alternates are counted from the effective tempo, so the reader's pick is one of them");
  assert.doesNotMatch(text, /same beats: 60\.00/, "the artist's own choice is not an alternate to itself");
});

test("an undecided octave asks for an ear, until the artist has used one", async (t) => {
  const undecided = readerOutput({ tempo: { ...readerOutput().tempo, decidedBy: "snare", margin: 1.05,
    octaveVotes: { slower: 3, faster: 4 } } });
  const asked = renderedText(await mountPanel(t, { reading: read(undecided) })).replace(/\s+/g, " ");
  assert.match(asked, /does not settle the octave \(margin 1\.05\)\. Choose by ear: 60\.00 BPM · 240\.00 BPM/);
  assert.match(asked, /octave by where the snare sits against the beat, 4 of 7 windows/);

  const chosen = renderedText(await mountPanel(t, { reading: read(undecided), readingOverrides: layer({ tempoBpm: 240 }) }))
    .replace(/\s+/g, " ");
  assert.doesNotMatch(chosen, /Choose by ear/, "an artist who chose is not asked to choose");
  assert.match(chosen, /You chose 240\.00 BPM; the reader measured 120\.00 BPM/);
});

test("a LOCKED reading's button cannot be pressed into an error", async (t) => {
  const tree = await mountPanel(t, { reading: read(), readingOverrides: layer({ locked: true }) });
  assert.equal(renderedButton(tree, "Read the song").props.disabled, true);
  assert.match(renderedText(tree), /Locked by the artist/);
});

/**
 * THE TABLE NEVER WIDENS THE PAGE (2026-09-27). With a gutter in every cell and its times on one line, the seven-column
 * table needs ~474px; on a 390px phone it had no box of its own, so the whole Edit stage measured 516 wide, the phone
 * zoomed out and Strength and Name sat past the card's border. It scrolls sideways inside its own box (with the edge
 * fade), so no reading, however long its names, can push the page past the screen, and its columns stay readable.
 */
test("the song reading's table scrolls sideways inside its own box, never the page", async (t) => {
  const tree = await mountPanel(t, { reading: read() });
  const table = renderedNodes(tree, (node) => node.type === "table")[0];
  assert.ok(table, "the reading's table");
  const holder = renderedNodes(tree, (node) => [node.props.children].flat(Infinity).includes(table))[0];
  assert.match(holder?.props.className ?? "", /\bscroll-fade-x\b/, "the table is held in a sideways scroller of its own");
  assert.equal(renderedNodes(holder, (node) => node.type === "table").length, 1, "holding the table alone, not the sentences around it");
});
