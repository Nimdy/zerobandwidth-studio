/**
 * THE TAKE BROWSER'S DAYS ARE LOCAL DAYS, IN ONE FUNCTION FOR BOTH ENDS.
 *
 * The facets route buckets rows with labZonedDay and a day section loads
 * [labZonedDayStart(D), labZonedDayStart(D+1)), so they agree only if these are
 * right where days are not 24 hours: New York's 2026-03-08 (23 h) and
 * 2026-11-01 (25 h), Kolkata's +5:30, and Lord Howe, whose clocks move by half
 * an hour. Break-test: compute the offset once at the day's UTC midnight and
 * never again (a fixed offset); the New York DST starts go red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { labZonedDay, labZonedDayStart, labZonedDayBounds, labValidTimeZone, labAddDays, labParseDay } = await import("@/lib/lab/lab-take-time");

const hours = (from, to) => (Date.parse(to) - Date.parse(from)) / 3_600_000;

test("New York's two 2026 daylight-saving days are 23 and 25 hours, and each starts at its local midnight", () => {
  const tz = "America/New_York";
  assert.equal(labZonedDayStart("2026-03-08", tz), "2026-03-08T05:00:00.000Z", "EST midnight");
  assert.equal(labZonedDayStart("2026-03-09", tz), "2026-03-09T04:00:00.000Z", "EDT midnight after the spring change");
  assert.equal(hours(labZonedDayStart("2026-03-08", tz), labZonedDayStart("2026-03-09", tz)), 23);
  assert.equal(labZonedDayStart("2026-11-01", tz), "2026-11-01T04:00:00.000Z");
  assert.equal(labZonedDayStart("2026-11-02", tz), "2026-11-02T05:00:00.000Z");
  assert.equal(hours(labZonedDayStart("2026-11-01", tz), labZonedDayStart("2026-11-02", tz)), 25);
  assert.equal(labZonedDay("2026-03-08T06:59:59.000Z", tz), "2026-03-08", "01:59:59 EST, before the jump");
  assert.equal(labZonedDay("2026-03-08T07:00:00.000Z", tz), "2026-03-08", "03:00 EDT, after it");
  assert.equal(labZonedDay("2026-03-08T04:59:59.999Z", tz), "2026-03-07");
  assert.equal(labZonedDay("2026-11-02T04:59:59.999Z", tz), "2026-11-01", "the repeated hour still belongs to the 1st");
});

test("Kolkata (+5:30) and UTC", () => {
  assert.equal(labZonedDayStart("2026-09-21", "Asia/Kolkata"), "2026-09-20T18:30:00.000Z");
  assert.equal(labZonedDay("2026-09-20T18:29:59.900Z", "Asia/Kolkata"), "2026-09-20");
  assert.equal(labZonedDay("2026-09-20T18:30:00.000Z", "Asia/Kolkata"), "2026-09-21");
  assert.equal(labZonedDayStart("2026-09-27", "UTC"), "2026-09-27T00:00:00.000Z");
  assert.equal(labZonedDay("2026-09-27T23:59:59.999Z", "UTC"), "2026-09-27");
  assert.deepEqual(labZonedDayBounds("2026-09-27", "UTC"), { from: "2026-09-27T00:00:00.000Z", to: "2026-09-28T00:00:00.000Z" });
});

test("Lord Howe moves by half an hour: its October day is 23.5 hours and its April day 24.5", () => {
  const tz = "Australia/Lord_Howe";
  assert.equal(labZonedDayStart("2026-10-04", tz), "2026-10-03T13:30:00.000Z", "+10:30 before the change");
  assert.equal(labZonedDayStart("2026-10-05", tz), "2026-10-04T13:00:00.000Z", "+11:00 after it");
  assert.equal(hours(labZonedDayStart("2026-10-04", tz), labZonedDayStart("2026-10-05", tz)), 23.5);
  assert.equal(hours(labZonedDayStart("2026-04-05", tz), labZonedDayStart("2026-04-06", tz)), 24.5);
});

test("every day start round-trips: it is on its own day and the instant before it is not", () => {
  for (const tz of ["America/New_York", "Asia/Kolkata", "Australia/Lord_Howe", "UTC", "Asia/Kathmandu", "America/Santiago"]) {
    for (let day = "2026-01-01"; day < "2027-01-01"; day = labAddDays(day, 1)) {
      const start = labZonedDayStart(day, tz);
      assert.equal(labZonedDay(start, tz), day, `${tz} ${day}: its start is on it`);
      assert.equal(labZonedDay(Date.parse(start) - 1, tz), labAddDays(day, -1), `${tz} ${day}: the instant before is the day before`);
    }
  }
});

test("zones and days are validated", () => {
  assert.equal(labValidTimeZone("America/New_York"), true);
  assert.equal(labValidTimeZone("Mars/Olympus"), false);
  assert.equal(labValidTimeZone(""), false);
  assert.equal(labValidTimeZone(42), false);
  assert.deepEqual(labParseDay("2026-02-29"), null, "2026 is not a leap year");
  assert.deepEqual(labParseDay("2026-09-27"), { year: 2026, month: 9, day: 27 });
  assert.equal(labAddDays("2026-12-31", 1), "2027-01-01");
});
