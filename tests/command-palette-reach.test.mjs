/**
 * The ⌘K palette must reach every page the nav offers, and must not offer a
 * destination that is really a redirect.
 *
 * It had drifted in both directions at once. It omitted `/studio` -- the FIRST
 * nav item, and the surface the rebuild is happening on -- along with `/system`
 * and `/guide`. And it listed "Characters" and "Locations" as destinations when
 * both are bare `redirect()` stubs into Canvas, so choosing one cost a 307 and
 * landed on a page with a different name.
 *
 * Pinned as a RELATIONSHIP between two files rather than as a list, because a
 * hand-written list is a snapshot of the day it was written. Add a nav entry and
 * this fails until the palette can reach it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const read = (f) => fs.readFile(path.join(process.cwd(), f), "utf8");

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** Every href the sidebar offers. */
async function navHrefs() {
  const source = stripComments(await read("components/nav-links.tsx"));
  return [...source.matchAll(/href:\s*"([^"]+)"/g)].map((m) => m[1]);
}

/** Every route the palette can navigate to, path only. */
async function paletteTargets() {
  const source = stripComments(await read("components/command-palette.tsx"));
  return [...source.matchAll(/run:\s*go\("([^"]+)"\)/g)].map((m) => m[1]);
}

test("every page in the nav is reachable from the palette", async () => {
  const nav = await navHrefs();
  const targets = new Set((await paletteTargets()).map((t) => t.split("?")[0]));
  assert.ok(nav.length >= 8, `expected a real nav, got ${nav.length} entries`);

  const unreachable = nav.filter((href) => !targets.has(href));
  assert.deepEqual(
    unreachable,
    [],
    `the palette cannot reach: ${unreachable.join(", ")}. A page in the sidebar but not the palette is one a keyboard-first producer cannot find.`,
  );
});

test("the palette does not route a producer through a redirect", async () => {
  /*
   * `/characters` and `/locations` are `redirect()` stubs kept so old links
   * still work. That is the right thing for an inbound URL and the wrong thing
   * for a control: the palette should send someone straight to the tab.
   */
  const targets = await paletteTargets();

  /* "/" is a redirect to /projects too (UI review 2026-12-12: the palette's "Home" was a second Projects through a 307). */
  for (const stub of ["/characters", "/locations", "/"]) {
    const page = await read(`app${stub === "/" ? "" : stub}/page.tsx`);
    assert.match(
      page,
      /redirect\(/,
      `${stub} is expected to be a redirect stub; if that changed, this test's premise did too`,
    );
    assert.equal(
      targets.includes(stub),
      false,
      `the palette must not navigate to ${stub}, which only redirects`,
    );
  }

  assert.ok(
    targets.some((t) => t.startsWith("/canvas?tab=characters")),
    "it must reach the characters tab directly instead",
  );
  assert.ok(
    targets.some((t) => t.startsWith("/canvas?tab=locations")),
    "and the locations tab",
  );
});

test("every route the palette offers has a page behind it", async () => {
  /*
   * The failure this prevents is the one that made /qualifications/camera
   * survive: a link outliving its page, invisible until someone clicks it.
   */
  for (const target of await paletteTargets()) {
    const route = target.split("?")[0];
    if (route === "/") continue;
    const candidates = [
      `app${route}/page.tsx`,
      `app${route}/page.ts`,
    ];
    const found = await Promise.all(
      candidates.map((c) => fs.access(path.join(process.cwd(), c)).then(() => true).catch(() => false)),
    );
    assert.ok(
      found.some(Boolean),
      `the palette offers ${target} but app${route}/page.tsx does not exist`,
    );
  }
});
