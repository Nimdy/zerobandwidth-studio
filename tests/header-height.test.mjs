import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { componentRuntime } from "./component-runtime.mjs";

/**
 * EVERYTHING PINNED UNDER THE HEADER READS ITS MEASURED HEIGHT (2026-09-27). `--header-h` was a
 * constant 59px, the header's height as one row, and on the Spark the header is 100px from 1280 to
 * about 1579px wide: the right-hand cluster wraps. The stage tabs (`xl:top-(--header-h)`) pinned at
 * 59px, 41 of their 52px under the z-40 header, and the Director and Production rail lost their top
 * 29px. HeaderHeight measures the header's border box and writes it onto <html> whenever it changes.
 */

function fakePage(height) {
  const properties = new Map();
  const header = { height, getBoundingClientRect() { return { top: 0, height: this.height, bottom: this.height }; } };
  const observers = [];
  class ResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = []; this.connected = true; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.connected = false; this.targets = []; }
  }
  const document = {
    querySelector: (selector) => (selector === "body > header" ? header : null),
    documentElement: { style: { setProperty: (name, value) => properties.set(name, value), removeProperty: (name) => properties.delete(name) } },
  };
  /* What the browser does when the header's box changes: every live observer of it is called. */
  const resize = (next) => {
    header.height = next;
    for (const observer of observers) if (observer.connected && observer.targets.includes(header)) observer.callback([{ target: header }], observer);
  };
  return { properties, header, observers, resize, document, ResizeObserver };
}

async function mount(t, page) {
  const saved = { document: globalThis.document, ResizeObserver: globalThis.ResizeObserver };
  globalThis.document = page.document;
  globalThis.ResizeObserver = page.ResizeObserver;
  t.after(() => { globalThis.document = saved.document; globalThis.ResizeObserver = saved.ResizeObserver; });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/header-height"] });
  const { HeaderHeight, APP_HEADER_SELECTOR } = await runtime.load("@/components/header-height");
  assert.equal(APP_HEADER_SELECTOR, "body > header");
  assert.equal(runtime.render(HeaderHeight, {}), null, "it draws nothing");
  await runtime.flushEffects();
  return runtime;
}

test("the header's measured height, not a constant, is what the pinned tabs and panels sit under, and it follows the header as it wraps", async (t) => {
  /* 1440 on the Spark: the right cluster wraps and the header is 100px. */
  const page = fakePage(100);
  const runtime = await mount(t, page);
  assert.equal(page.properties.get("--header-h"), "100px", "a two-row header: the tabs pin at 100px, not 59px");
  assert.equal(page.observers.length, 1);
  assert.deepEqual(page.observers[0].targets, [page.header], "it watches the header itself");

  /* Widened past ~1580px the header is one row again. */
  page.resize(59);
  assert.equal(page.properties.get("--header-h"), "59px", "one row: back to 59px");
  page.resize(59.5);
  assert.equal(page.properties.get("--header-h"), "59.5px", "a fractional height is kept, so no 1px slit of the page shows under the tabs");

  runtime.dispose();
  assert.equal(page.observers[0].connected, false, "unmounted: it stops watching");
  assert.equal(page.properties.has("--header-h"), false, "and hands --header-h back to the stylesheet's first-paint value");
});

test("the root layout mounts it beside the header it measures, and the stylesheet keeps a first-paint value", async () => {
  /* The root layout is a server component that imports globals.css, so the runtime cannot render it; its
     source is the only place that says whether the measurer is mounted at all. */
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /import \{ HeaderHeight \} from "@\/components\/header-height";/);
  assert.match(layout, /<\/header>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<HeaderHeight \/>/, "rendered right after the header");
  assert.match(layout, /<header className="sticky top-0 /, "the header it measures is the pinned one");
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /--header-h: [\d.]+rem;/, "a value for the first paint, before the measurer runs");
});
