/**
 * ONE VOCABULARY FOR BOXES AND HEADINGS IN THE PROJECT VIEWS (Wave 2, item 2.6, 2026-09-27).
 *
 * The audit counted 148 hand-written box recipes (a radius, a border and a panel or page background in one class
 * string) and 40 heading styles in the project views, beside 43 and 6 in the R&D Lab, which the owner called solid.
 * Boxes are now the named surfaces (PANEL_1, PANEL_2, WELL, CONTROL_SURFACE, PILL, overlaySurface, panelSurface with
 * a tone) or a Panel, and headings are the type ramp's steps (Heading, PanelTitle, SectionLabel; a page's title is
 * PageHeader's). What is left is listed here with its reason, so a new hand-made box or heading fails, and an
 * exception is a decision someone wrote down.
 *
 * The definition is class-audit.py's: a class string holding `rounded*`, `border` or `border-line*`, and
 * `bg-panel*` or `bg-bg*`; a heading is a raw <h1>..<h6> with a literal className.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
/* The project views, as the audit groups them: components/ minus the Lab, the primitives and the excluded families. */
const OUTSIDE = /^components\/(rnd|ui|signal|telemetry|studio|receipts)\//;

/* [file, a fragment of the one recipe excused there, why]. A new box in the same file is not excused. */
const BOX_EXCEPTIONS = [
  ["components/director/director-badge.tsx", "", "the Director badge's own HUD overlay (fixed night colours throughout), rebuilt on Wave 3's signal tokens"],
  ["components/director-chat.tsx", "rounded-2xl", "a chat bubble: the user's, the Director's and a failed reply are three tones of one bubble"],
  ["components/character-turntable.tsx", "size-3", "the turntable's angle dots, one filled dot per view"],
  ["components/cast/character-side-profile-workbench.tsx", "h-9 w-9", "the compare slider's round handle"],
  ["components/storyboard/storyboard-board.tsx", "text-danger", "a panel's delete × over its picture: danger ink on an opaque chip so it reads on any drawing"],
];
const excused = (rel, text) => BOX_EXCEPTIONS.some(([file, fragment]) => file === rel && text.includes(fragment));

function sources(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) return sources(abs);
    return entry.endsWith(".tsx") ? [abs] : [];
  });
}
const projectViews = () => sources(path.join(ROOT, "components")).map((abs) => path.relative(ROOT, abs)).filter((rel) => !OUTSIDE.test(rel));
const STR = /"([^"\n]*)"|`([^`]*)`|'([^'\n]*)'/g;
const CLASSY = /(^|\s)(rounded|border|bg-|text-|p[xytblr]?-|space-[xy]-|gap-|flex|grid|font-|uppercase|tracking-)/;

test("a box in the project views is a named surface or a Panel, not a hand-written recipe", () => {
  const found = [];
  for (const rel of projectViews()) {
    const src = readFileSync(path.join(ROOT, rel), "utf8");
    for (const match of src.matchAll(STR)) {
      const text = match[1] ?? match[2] ?? match[3] ?? "";
      if (!text || !CLASSY.test(text) || text.startsWith("/") || text.includes("://") || text.split(/\s+/).length < 2) continue;
      const tokens = new Set(text.split(/\s+/));
      const box = [...tokens].some((t) => t.startsWith("rounded")) && [...tokens].some((t) => /^border(-line.*)?$/.test(t)) && [...tokens].some((t) => /^bg-(panel|bg)/.test(t));
      if (box && !excused(rel, text)) found.push(`${rel}:${src.slice(0, match.index).split("\n").length} ${text.slice(0, 90)}`);
    }
  }
  assert.deepEqual(found, [], `use PANEL_1, PANEL_2, WELL, CONTROL_SURFACE, PILL, panelSurface(level, tone), overlaySurface(tone) or <Panel>:\n${found.join("\n")}`);
});

/* [file, why]: raw headings a page may still type by hand. */
const HEADING_EXCEPTIONS = [
  ["components/director/director-badge.tsx", "the Director badge's mono HUD labels, one colour per lane"],
  ["components/storyboard/storyboard-sheet.tsx", "the printable storyboard sheet's title, sized for paper"],
  ["components/about/about-studio.tsx", "the About page is a showcase, not a work screen: its hero line, section titles and the two featured credits are display type above the ramp (owner, 2026-11-16: \"make the about me cutting edge\"); its other headings use Heading"],
  ["components/projects/home-cards.tsx", "the studio home's Continue hero and empty-studio line are display type above the ramp, in the About page's language (owner, 2026-11-16: \"completely overhaul the projects dashboard pages and make this … thing cutting edge\"); every library card's title is a Heading"],
  ["components/character-library.tsx", "the open character's name is display type above the ramp, as the studio home's Continue hero sets a piece's (owner, 2026-11-17: \"canvas studio needs a updated vibe of the branding\"); the library's other headings use Heading and SectionLabel"],
  ["components/workspace/look-studio.tsx", "a Film look is a poster: its title is display serif type above the ramp, as the owner's two reference boards set it (2026-11-16, \"it has to be cutting edge\"); the stage's own heading stays the ramp's"],
];

test("a heading in the project views is a step of the type ramp, not a size typed by hand", () => {
  const HEAD = /<(h[1-6])\b[^>]*className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
  const found = [];
  for (const rel of projectViews()) {
    if (HEADING_EXCEPTIONS.some(([file]) => file === rel)) continue;
    const src = readFileSync(path.join(ROOT, rel), "utf8");
    for (const match of src.matchAll(HEAD)) found.push(`${rel}:${src.slice(0, match.index).split("\n").length} <${match[1]} className="${match[2] ?? match[3]}">`);
  }
  assert.deepEqual(found, [], `use <Heading>, <PanelTitle>, <SectionLabel> or <PageHeader> from components/ui/primitives:\n${found.join("\n")}`);
});

test("every page's title is PageHeader's size: no page types its own", () => {
  /* The seven pages the audit measured had five title sizes (text-4xl, 3xl, 2xl, xl, and an 11px crumb). */
  const found = [];
  for (const rel of [...projectViews(), ...sources(path.join(ROOT, "app")).map((abs) => path.relative(ROOT, abs))]) {
    if (HEADING_EXCEPTIONS.some(([file]) => file === rel)) continue;
    const src = readFileSync(path.join(ROOT, rel), "utf8");
    for (const match of src.matchAll(/<h1\b[^>]*className=\{?([^>]*)/g)) if (!/PAGE_TITLE/.test(match[1])) found.push(`${rel}:${src.slice(0, match.index).split("\n").length}`);
  }
  assert.deepEqual(found, [], `a page's <h1> is PageHeader's, or wears PAGE_TITLE:\n${found.join("\n")}`);
});

test("every exception still exists, so the list cannot outlive what it excuses", () => {
  for (const [rel] of HEADING_EXCEPTIONS) assert.ok(statSync(path.join(ROOT, rel)).isFile(), `${rel} is listed as an exception and no longer exists`);
  for (const [rel, fragment] of BOX_EXCEPTIONS) {
    assert.ok(statSync(path.join(ROOT, rel)).isFile(), `${rel} is listed as an exception and no longer exists`);
    assert.ok(readFileSync(path.join(ROOT, rel), "utf8").includes(fragment), `${rel} no longer holds the recipe it is excused for`);
  }
});
