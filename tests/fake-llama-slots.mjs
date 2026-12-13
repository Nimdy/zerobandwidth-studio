/**
 * A fake llama-server at the brain client's HTTP boundary that QUEUES THE WAY THE REAL ONE DOES: it runs at most
 * `slots` completions at once and holds every other one in its own first-in, first-out queue, where the caller's
 * request signal (the client's timeout) keeps running. That is what a 4B started with `-np 1` does to a second
 * caller, and it is the thing the client's slot cap exists to keep callers out of.
 *
 * Each completion is named by its last message's content. A name `held(name)` accepts is held until `release(name)`
 * is called (every name, by default); any other answers as soon as it runs. The answer is `reply(name)`, streamed.
 * /props reports `propsSlots` (or fails while `propsDown` is set), and /tokenize counts four characters a token.
 * `close()` drops every open request and refuses later ones, as a stopped server does; call it after the tests.
 */
const encoder = new TextEncoder();

function answer(text) {
  const whole = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`
    + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
  return new Response(new ReadableStream({ start(controller) { controller.enqueue(encoder.encode(whole)); controller.close(); } }),
    { headers: { "content-type": "text/event-stream" } });
}

export function fakeLlamaServer({ slots, propsSlots = slots, held = () => true, reply = (name) => `answer to ${name}` } = {}) {
  const open = new Set();
  const server = {
    slots,
    propsSlots,
    propsDown: false,
    propsAsked: 0,
    /** Completion names in the order they reached the server, and the order they began running. */
    arrived: [],
    started: [],
    running: 0,
    peak: 0,
    queue: [],
    gates: new Map(),
    /** Ends a held completion; one released before it arrives is answered at once. */
    release(name) {
      server.gate(name).open();
    },
    gate(name) {
      let gate = server.gates.get(name);
      if (!gate) {
        let resolve;
        const opened = new Promise((done) => { resolve = done; });
        gate = { opened, open: resolve };
        server.gates.set(name, gate);
      }
      return gate;
    },
    admit() {
      while (server.running < server.slots && server.queue.length > 0) {
        const job = server.queue.shift();
        server.running += 1;
        server.peak = Math.max(server.peak, server.running);
        job.start();
      }
    },
    /** Drops every open request and refuses later ones, as a stopped server does, until `fresh` opens it again. */
    close() {
      server.refusing = true;
      for (const job of [...open]) job.end(new TypeError("fetch failed"));
    },
    /** While set, a completion is refused as a down server refuses it; `fresh` uses it to drain a test's leftovers. */
    refusing: false,
  };

  async function fetch(url, init = {}) {
    const u = new URL(String(url));
    if (u.pathname === "/props") {
      server.propsAsked += 1;
      if (server.propsDown) return new Response("down", { status: 503 });
      return Response.json({ default_generation_settings: { n_ctx: 16384 }, total_slots: server.propsSlots, model_path: "/m/Qwen3-4B-Instruct-2507-Q4_K_M.gguf" });
    }
    if (u.pathname === "/tokenize") {
      const { content } = JSON.parse(init.body);
      return Response.json({ tokens: new Array(Math.ceil(content.length / 4)).fill(1) });
    }
    if (u.pathname !== "/v1/chat/completions") throw new Error(`unexpected fetch ${u}`);
    if (server.refusing) throw new TypeError("fetch failed");
    const name = JSON.parse(init.body).messages.at(-1).content;
    const signal = init.signal;
    server.arrived.push(name);
    if (signal?.aborted) throw signal.reason;
    return new Promise((resolve, reject) => {
      /*
       * A real request holds a socket open, which keeps the event loop alive until the client's timeout fires. This
       * fake holds a promise, so it keeps a timer referenced while the request is open; without it the process could
       * end before an unreferenced AbortSignal.timeout ever fired.
       */
      const alive = setInterval(() => {}, 1_000);
      let state = "queued";
      const job = {
        start() {
          state = "running";
          server.started.push(name);
          const hold = held(name) ? server.gate(name).opened : new Promise((done) => setTimeout(done, 1));
          hold.then(() => { if (state === "running") job.end(null); });
        },
        /** Settles the request: answered when `failure` is null, rejected with it otherwise. */
        end(failure) {
          if (state === "queued") server.queue.splice(server.queue.indexOf(job), 1);
          else if (state === "running") server.running -= 1;
          state = "ended";
          open.delete(job);
          clearInterval(alive);
          signal?.removeEventListener("abort", aborted);
          server.admit();
          if (failure) reject(failure);
          else resolve(answer(reply(name)));
        },
      };
      function aborted() { if (state !== "ended") job.end(signal.reason); }
      signal?.addEventListener("abort", aborted, { once: true });
      open.add(job);
      server.queue.push(job);
      server.admit();
    });
  }

  return { server, fetch };
}

/**
 * Starts a test on an empty server with `slots` slots: whatever an earlier test left open is dropped, and every call
 * still waiting in the client (`snapshot`, the client's `brainBudgetSnapshot`) is refused as it arrives, so no test
 * inherits another's calls and a failure is the test's own.
 */
export async function fresh(server, snapshot, slots) {
  server.close();
  await until(() => { const budget = snapshot(); return budget.inFlightTokens === 0 && budget.waiting === 0; }, "an earlier test's calls to settle");
  server.refusing = false;
  server.slots = slots;
  server.propsDown = false;
  server.arrived.length = 0;
  server.started.length = 0;
  server.peak = 0;
  server.gates.clear();
}

/** Yields to the event loop until `predicate` holds, or fails after `ms`. */
export async function until(predicate, what, ms = 3_000) {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}
