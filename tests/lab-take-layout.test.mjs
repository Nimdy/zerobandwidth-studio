/**
 * THE TAKE GRID'S GEOMETRY IS ARITHMETIC, AND IT HOLDS THE VIEW STILL.
 *
 * Column counts move 24 px past a threshold, never back and forth on a
 * scrollbar; each density has its pitch; the layout's total is its rows; the
 * visible range is a binary search; and anchorScroll keeps the first visible
 * tile exactly where it was when a section above it comes back shorter or
 * longer than counted, when the columns change, or when new takes are merged
 * above it. A window anywhere in 10,000 takes mounts at most 80 tiles at S.
 * Break-test: have anchorScroll return the old scrollTop (anchor on raw
 * scrollTop); the anchor cases go red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  columnsFor, rowPitch, tileWidth, layoutSections, visibleRange, mountedRange, anchorOf, anchorScroll, rowOfTile, tileAt, dayRailTicks, locateFlat, flatIndexOf,
  LAB_TAKE_HYSTERESIS,
} = await import("@/lib/lab/lab-take-layout");

test("the column count moves only 24 px past a threshold", () => {
  /* 6 columns of 220 at M need 6*220 + 5*8 = 1360 px. */
  const threshold = 1360;
  assert.equal(columnsFor(threshold, "M"), 6);
  assert.equal(columnsFor(threshold - 1, "M"), 5);
  const held = columnsFor(threshold, "M");
  assert.equal(columnsFor(threshold - 17, "M", held), held, "17 px under the threshold keeps six");
  assert.equal(columnsFor(threshold - LAB_TAKE_HYSTERESIS - 1, "M", held), 5, "25 px under it crosses");
  assert.equal(columnsFor(threshold + 17, "M", 5), 5, "and on the way up, 17 px past keeps five");
  assert.equal(columnsFor(threshold + 25, "M", 5), 6);
  assert.equal(columnsFor(1472, "S"), 8, "the 1840x920 grid pane at S: eight columns");
  assert.equal(columnsFor(1472, "M"), 6);
  assert.equal(columnsFor(1024, "M"), 4, "and four with the inspector open");
  assert.equal(columnsFor(358, "S"), 2, "a phone: two");
  assert.equal(columnsFor(358, "M"), 2, "two at M too: one take a screen is not browsing");
  assert.equal(columnsFor(358, "L"), 1, "L is one large take");
  assert.equal(columnsFor(900, "List"), 1);
});

test("each density's pitch is the 16:9 media, its caption and the gap", () => {
  assert.equal(tileWidth(1024, 4), 250);
  assert.equal(rowPitch(1024, 4, "M"), Math.round(250 * 9 / 16) + 44 + 8);
  assert.equal(rowPitch(1024, 4, "S"), Math.round(250 * 9 / 16) + 24 + 8);
  assert.equal(rowPitch(1024, 4, "L"), Math.round(250 * 9 / 16) + 62 + 8);
  assert.equal(rowPitch(1024, 1, "List"), 56);
});

test("sections lay out as a header and their rows, and the total covers every take from the first paint", () => {
  const layout = layoutSections({ days: [{ day: "2026-09-27", count: 10 }, { day: "2026-09-26", count: 3 }, { day: "2026-09-25", count: 0 }], cols: 4, pitch: 100, headerH: 32 });
  assert.deepEqual(layout.rows.map((row) => row.kind === "header" ? `h${row.section}` : `${row.section}:${row.first}+${row.count}`), ["h0", "0:0+4", "0:4+4", "0:8+2", "h1", "1:0+3", "h2"]);
  assert.equal(layout.total, 32 * 3 + 100 * 4);
  assert.equal(rowOfTile(layout, 0, 9), 3);
  assert.deepEqual(tileAt(layout, 5, 2), { section: 1, index: 2 });
  assert.equal(tileAt(layout, 5, 3), null, "no fourth tile on a short row");
  assert.deepEqual(dayRailTicks(layout).map((tick) => [tick.day, tick.position]), [["2026-09-27", 0], ["2026-09-26", 332 / 496], ["2026-09-25", 464 / 496]]);
  assert.deepEqual(locateFlat(layout, 11), { section: 1, index: 1 });
  assert.equal(flatIndexOf(layout, 1, 1), 11);
  assert.deepEqual(visibleRange(layout, 0, 150, 0), { first: 0, last: 2 }, "the row starting at 132 is in a 150 px view");
  assert.deepEqual(visibleRange(layout, 140, 100, 1), { first: 1, last: 4 }, "rows 2 and 3 are in view, one more either side");
});

test("the first visible tile stays put when a section above loads shorter or longer, the columns change, or new takes merge", () => {
  const days = [{ day: "2026-09-27", count: 30 }, { day: "2026-09-26", count: 40 }, { day: "2026-09-25", count: 50 }];
  const prev = layoutSections({ days, cols: 4, pitch: 190, headerH: 32 });
  /* The viewer is looking at the day before yesterday, 37 px into a row. */
  const row = rowOfTile(prev, 2, 21);
  const scrollTop = prev.offsets[row] + 37;
  const anchor = anchorOf(prev, scrollTop);
  assert.deepEqual([anchor.section, anchor.index, anchor.delta], [2, 20, -37]);
  const onScreen = (layout, top, section, index) => layout.offsets[rowOfTile(layout, section, index)] - top;

  const shorter = layoutSections({ days: [{ day: "2026-09-27", count: 30 }, { day: "2026-09-26", count: 33 }, days[2]], cols: 4, pitch: 190, headerH: 32 });
  const afterShort = anchorScroll(prev, shorter, anchor);
  assert.equal(onScreen(shorter, afterShort, 2, 20), -37, "a section above came back 7 short: the tile did not move");
  assert.equal(afterShort, scrollTop - 190, "ten rows became nine");

  const longer = layoutSections({ days: [{ day: "2026-09-27", count: 30 }, { day: "2026-09-26", count: 49 }, days[2]], cols: 4, pitch: 190, headerH: 32 });
  assert.equal(onScreen(longer, anchorScroll(prev, longer, anchor), 2, 20), -37, "and 9 long");

  const wider = layoutSections({ days, cols: 6, pitch: 150, headerH: 32 });
  assert.equal(onScreen(wider, anchorScroll(prev, wider, anchor), 2, 20), -37, "six columns instead of four");

  /* Three new takes arrive on the newest day; the anchor is a take, found in the next layout by its id. */
  const merged = layoutSections({ days: [{ day: "2026-09-27", count: 33 }, days[1], days[2]], cols: 4, pitch: 190, headerH: 32 });
  assert.equal(onScreen(merged, anchorScroll(prev, merged, anchor), 2, 20), -37, "new takes above");
  const sameDay = anchorOf(prev, prev.offsets[rowOfTile(prev, 0, 8)] + 10);
  const shifted = anchorScroll(prev, merged, sameDay, (section, index) => ({ section, index: index + 3 }));
  assert.equal(onScreen(merged, shifted, 0, 11), -10, "new takes on the anchor's own day: the same take (now 3 later) stays put");
  assert.equal(anchorScroll(prev, merged, null), 0, "at the top, the top");
});

test("a window anywhere in 10,000 takes mounts at most 80 tiles at S (1840x920), fewer at M", () => {
  const days = Array.from({ length: 120 }, (_, index) => ({ day: `d${String(index).padStart(3, "0")}`, count: index % 7 === 0 ? 330 : 70 }));
  const total = days.reduce((sum, day) => sum + day.count, 0);
  assert.ok(total >= 10_000, `${total} takes`);
  for (const [density, width] of [["S", 1472], ["M", 1472], ["M", 1024], ["L", 1472]]) {
    const cols = columnsFor(width, density);
    const layout = layoutSections({ days, cols, pitch: rowPitch(width, cols, density) });
    let most = 0;
    for (let top = 0; top < layout.total; top += 997) {
      const { first, last } = mountedRange(layout, top, 700, density);
      let tiles = 0;
      for (let row = first; row <= last; row += 1) tiles += layout.rows[row].kind === "tiles" ? layout.rows[row].count : 0;
      most = Math.max(most, tiles);
    }
    assert.ok(most <= 80, `${density} at ${width}: ${most} tiles mounted`);
  }
});
