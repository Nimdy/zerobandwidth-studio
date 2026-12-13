import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/*
 * Take 4, 2026-11-20: Next sat at 100% CPU while a film planned, and an accept took 45 s. Reads re-parsed the 2 MB
 * db.json and locations.json per lookup and opened a fresh SQLite handle per query. These hold that the caches are safe:
 * a reader cannot change what the next reader sees, and every write, from this process or another, is seen at once.
 */
const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");

test("a project read is a copy: changing it changes nothing; a store write and a write to the file from elsewhere are read at once", async () => {
  const project = await store.createProject({ name: "Cache probe" });
  const first = await store.getProjectReadOnly(project.id);
  first.name = "Changed by a reader"; first.shots.push({ id: "phantom" });
  const again = await store.getProjectReadOnly(project.id);
  assert.equal(again.name, "Cache probe"); assert.equal(again.shots.length, 0);
  assert.equal((await store.listProjectsReadOnly()).find((row) => row.id === project.id).name, "Cache probe");
  await store.updateProject(project.id, { name: "Renamed by the store" });
  assert.equal((await store.getProjectReadOnly(project.id)).name, "Renamed by the store", "the store's own write");
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(fs.readFileSync(file, "utf8"));
  db.projects.find((row) => row.id === project.id).name = "Written by another process";
  fs.writeFileSync(file, JSON.stringify(db, null, 2));
  assert.equal((await store.getProjectReadOnly(project.id)).name, "Written by another process", "a rewrite of the file itself");
});

test("a location read is a copy, and an update is read at once", async () => {
  const location = await locations.createLocation({ name: "Probe hall", description: "A tall hall with a single steel door." });
  const read = await locations.getLocation(location.id);
  read.name = "Changed by a reader";
  assert.equal((await locations.getLocation(location.id)).name, "Probe hall");
  await locations.updateLocation(location.id, { name: "Renamed hall" });
  assert.equal((await locations.getLocation(location.id)).name, "Renamed hall");
  assert.equal((await locations.listLocations()).find((row) => row.id === location.id).name, "Renamed hall");
});

test("the shared read-only handle sees a commit at once, and a replaced database file is opened again", async () => {
  const { readExistingCockpitDb } = await import("@/lib/server/sqlite-read-only");
  const { cockpitDb, cockpitDbPath } = await import("@/lib/server/sqlite");
  const db = cockpitDb();
  db.exec("CREATE TABLE IF NOT EXISTS cache_probe (value TEXT)");
  db.prepare("INSERT INTO cache_probe (value) VALUES (?)").run("first");
  const count = () => readExistingCockpitDb((ro) => ro.prepare("SELECT COUNT(*) AS n FROM cache_probe").get().n);
  assert.equal(count(), 1);
  db.prepare("INSERT INTO cache_probe (value) VALUES (?)").run("second");
  assert.equal(count(), 2, "a commit after the handle was opened");
  /* A restore renames a new database file over the path: the handle on the old file is dropped and the new one read. */
  const file = cockpitDbPath(), copy = `${file}.probe`;
  const { DatabaseSync } = await import("node:sqlite");
  const other = new DatabaseSync(copy);
  other.exec("CREATE TABLE cache_probe (value TEXT); INSERT INTO cache_probe VALUES ('a'), ('b'), ('c');");
  other.close();
  fs.renameSync(copy, file);
  for (const side of ["-wal", "-shm"]) fs.rmSync(`${file}${side}`, { force: true });
  assert.equal(count(), 3, "the file now at the path, not the handle's old one");
});
