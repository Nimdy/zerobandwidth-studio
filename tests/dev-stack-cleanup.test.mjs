import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/*
 * THE STACK'S PROCESS TABLE, READ HONESTLY (2026-09-05). Two `npm run dev`
 * jobs suspended with Ctrl-Z survived every restart: they held no port, so
 * `npm run stop`'s port kill never saw them, and a stopped process cannot act
 * on SIGTERM. The classifier groups stack processes by job and calls a group
 * live only when a member listens on a stack port; ending a group is
 * SIGCONT, SIGTERM, SIGKILL. Every rule below was broken on purpose and
 * watched fail. The fixtures are the real table of that afternoon, the login in its paths replaced by a placeholder.
 */
const D = await import("../scripts/dev-stack.mjs");

const PS = `    PID    PPID    PGID     SID STAT ELAPSED COMMAND
  12124    9548   12124    9548 Tl     70172 npm run dev
  12135   12124   12124    9548 T      70172 sh -c npm run check:runtime && node scripts/dev-with-comfy.mjs
  12190   12135   12124    9548 Tl     70171 node scripts/dev-with-comfy.mjs
 190678   12190   12124    9548 Z      61885 [bash] <defunct>
 350986    9548  350986    9548 Tl     56126 npm run dev
 350997  350986  350986    9548 T      56126 sh -c npm run check:runtime && node scripts/dev-with-comfy.mjs
 351058  350997  350986    9548 Tl     56126 node scripts/dev-with-comfy.mjs
 351066  351058  350986    9548 Z      56126 [python] <defunct>
 351542  351058  350986    9548 Tl     56113 /home/user/.nvm/versions/node/v22.22.2/bin/node --disable-warning=ExperimentalWarning ./node_modules/next/dist/bin/next dev --webpack
 351588  351542  350986    9548 Z      56113 [next-server (v1] <defunct>
1308747    9548 1308747    9548 Sl+      499 npm run dev
1308758 1308747 1308747    9548 S+       499 sh -c npm run check:runtime && node scripts/dev-with-comfy.mjs
1308842 1308758 1308747    9548 Sl+      498 node scripts/dev-with-comfy.mjs
1308850 1308842 1308747    9548 Sl+      498 python main.py --listen 127.0.0.1 --port 8188 --disable-cuda-malloc --lowvram
1309190 1308842 1308747    9548 Sl+      485 /home/user/.nvm/versions/node/v22.22.2/bin/node --disable-warning=ExperimentalWarning ./node_modules/next/dist/bin/next dev --webpack
1309236 1309190 1308747    9548 Sl+      485 next-server (v16.2.9)
1309199 1308842 1308747    9548 Sl       490 /home/user/llama/llama-server -m brain.gguf --port 8090
   4242    9548    4242    9548 Ss+     3000 vim AGENTS.md
`;
const SS = `LISTEN 0      512         127.0.0.1:8090  0.0.0.0:* users:(("llama-server",pid=1309199,fd=3))
LISTEN 0      128         127.0.0.1:8188  0.0.0.0:* users:(("python",pid=1308850,fd=30))
LISTEN 0      511                 *:3000        *:* users:(("next-server (v1",pid=1309236,fd=24))
`;

test("the parsers read ps and ss as this box prints them", () => {
  const rows = D.parseProcessTable(PS);
  assert.equal(rows.length, 18, "every row, header skipped");
  assert.deepEqual(rows[0], { pid: 12124, ppid: 9548, pgid: 12124, sid: 9548, stat: "Tl", elapsedSeconds: 70172, args: "npm run dev" });
  assert.equal(rows.find((r) => r.pid === 351588).args, "[next-server (v1] <defunct>");
  const listeners = D.parseListeners(SS);
  assert.deepEqual([...listeners.get(3000)], [1309236]);
  assert.deepEqual([...listeners.get(8188)], [1308850]);
  assert.deepEqual([...listeners.get(8090)], [1309199]);
});

test("one job is one process group; a group is live only when a member listens on a stack port; the rest are stale, with the reason", () => {
  const scan = D.classifyDevStacks(D.parseProcessTable(PS), D.parseListeners(SS));
  assert.deepEqual(scan.groups.map((g) => [g.pgid, g.live]), [[12124, false], [350986, false], [1308747, true]], "oldest first; the brain and the editor are not stack jobs");
  const [a, b, live] = scan.groups;
  assert.equal(a.stopped, 3); assert.equal(a.zombies, 1); assert.match(a.reason, /stopped \(Ctrl-Z\), 3 of 3/);
  assert.equal(b.stopped, 4); assert.equal(b.zombies, 2); assert.match(b.reason, /stopped \(Ctrl-Z\), 4 of 4/);
  assert.deepEqual(live.listens.map((l) => [l.name, l.port, l.pid]), [["dev", 3000, 1309236], ["comfy", 8188, 1308850]]);
  assert.equal(live.reason, "listens on :3000 and :8188");
  assert.deepEqual(scan.stale.map((g) => g.pgid), [12124, 350986]);
  assert.deepEqual(scan.live.map((g) => g.pgid), [1308747]);
  assert.equal(scan.groups.some((g) => g.members.some((m) => /llama-server|vim/.test(m.args))), false);
});

test("a stopped listener is not live; a running second stack without a port is stale; ComfyUI started by hand is its own live job; the caller's own group is never classified", () => {
  const table = D.parseProcessTable(PS);
  // the live server suspended: its socket is still open, but nobody is home
  const suspended = table.map((r) => (r.pgid === 1308747 ? { ...r, stat: "T" } : r));
  assert.equal(D.classifyDevStacks(suspended, D.parseListeners(SS)).groups.find((g) => g.pgid === 1308747).live, false, "a stopped process that still holds the socket is not a live stack");
  // a second `next dev` that could not bind :3000
  const bindFailed = [...table,
    { pid: 5000, ppid: 9548, pgid: 5000, sid: 9548, stat: "Sl+", elapsedSeconds: 30, args: "npm run dev" },
    { pid: 5010, ppid: 5000, pgid: 5000, sid: 9548, stat: "Sl+", elapsedSeconds: 29, args: "/usr/bin/node ./node_modules/next/dist/bin/next dev --webpack" },
  ];
  const second = D.classifyDevStacks(bindFailed, D.parseListeners(SS)).groups.find((g) => g.pgid === 5000);
  assert.equal(second.live, false); assert.equal(second.reason, "running but holds no stack port");
  // ComfyUI launched separately, in its own group
  const separate = [...table.filter((r) => r.pid !== 1308850), { pid: 7000, ppid: 9548, pgid: 7000, sid: 9548, stat: "Sl", elapsedSeconds: 900, args: "python main.py --listen 127.0.0.1 --port 8188 --lowvram" }];
  const ss = D.parseListeners(SS.replace("pid=1308850", "pid=7000"));
  const comfy = D.classifyDevStacks(separate, ss).groups.find((g) => g.pgid === 7000);
  assert.equal(comfy.live, true); assert.equal(comfy.reason, "listens on :8188");
  assert.equal(D.classifyDevStacks(separate, ss).groups.find((g) => g.pgid === 1308747).reason, "listens on :3000", "the dev job without ComfyUI is still live on its own port");
  // the caller is never a target of its own scan
  assert.equal(D.classifyDevStacks(table, D.parseListeners(SS), { selfPgid: 1308747 }).groups.some((g) => g.pgid === 1308747), false);
  // zombies only: a job whose members all died under a parent that could not reap them
  const zombiesOnly = table.map((r) => (r.pgid === 12124 ? { ...r, stat: "Z" } : r));
  assert.equal(D.classifyDevStacks(zombiesOnly, D.parseListeners(SS)).groups.find((g) => g.pgid === 12124).reason, "every member is a zombie");
});

test("ending a group continues it first, so a job stopped with Ctrl-Z gets to act on SIGTERM and exit cleanly (a real process)", async () => {
  /*
   * A detached sh in its own process group with a TERM trap that leaves a
   * marker, then SIGSTOP: the shape of a Ctrl-Z'd `npm run dev`. The marker
   * appears only if the group was CONTINUED before SIGTERM reached it; a
   * plain SIGTERM pends on a stopped process, and SIGKILL alone would end
   * the job without the marker. That difference is the whole bug.
   */
  const marker = path.join(os.tmpdir(), `dev-stack-term-${process.pid}-${Date.now()}`);
  const child = spawn("sh", ["-c", `trap 'echo bye > "${marker}"; exit 0' TERM; sleep 300`], { detached: true, stdio: "ignore" });
  const pgid = child.pid;
  child.unref();
  await new Promise((r) => setTimeout(r, 200));
  process.kill(-pgid, "SIGSTOP");
  await new Promise((r) => setTimeout(r, 200));
  const statOf = () => (spawnSync("ps", ["-o", "stat=", "-p", String(child.pid)], { encoding: "utf8" }).stdout || "").trim();
  assert.match(statOf(), /^T/, "the job is stopped");
  // SIGTERM alone does nothing to a stopped process: that is how `npm run stop` used to leave it
  process.kill(-pgid, "SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  assert.match(statOf(), /^T/, "still stopped after SIGTERM");
  assert.equal(existsSync(marker), false, "and its TERM trap has not run");
  const results = D.endDevStackGroups([pgid], { graceMs: 2_000 });
  assert.deepEqual(results, [{ pgid, ended: true, remaining: [] }]);
  const gone = statOf();
  assert.ok(gone === "" || /^Z/.test(gone), `the job is gone (ps says "${gone}")`);
  assert.equal(existsSync(marker), true, "the job was continued first and exited through its own TERM handler, not by SIGKILL");
  try { unlinkSync(marker); } catch { /* already gone */ }
});

test("npm run stop ends the leftover groups after its port kills, npm run dev warns about stale jobs, and dev:clean is on the menu (source)", () => {
  const stop = readFileSync(new URL("../scripts/stop-dev.mjs", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(stop, /endDevStackGroups\(leftover\.groups\.map\(\(g\) => g\.pgid\)\)/, "stop ends every remaining stack job, live or stale");
  assert.ok(stop.indexOf("killPort(3000") < stop.indexOf("endDevStackGroups("), "after the port kills, not instead of them");
  const dev = readFileSync(new URL("../scripts/dev-with-comfy.mjs", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(dev, /scanDevStacks\(\)[\s\S]{0,300}?parked\.stale\.length/, "the launcher reads the same classifier and reports stale jobs");
  assert.match(dev, /npm run dev:clean -- --kill/, "and names the command that ends them");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts["dev:clean"], "node scripts/dev-stack.mjs");
});
