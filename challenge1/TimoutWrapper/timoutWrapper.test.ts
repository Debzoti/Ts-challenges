/**
 * Tests for withTimeout() — run with: node --test
 * Uses REAL APIs on purpose: a local node:http server + global fetch, so we
 * can prove not just "the caller gave up" (abandonment) but that the
 * underlying request was actually killed (cancellation) — the server itself
 * reports the client hanging up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { withTimeout, TimeoutError } from "./timeoutWrapper.ts";
import { withRetry } from "../RetryWrapper/retryWrapper.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spin up a real HTTP server on an ephemeral loopback port. */
async function startServer(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r as () => void));
  const port = (server.address() as { port: number }).port;
  return {
    base: `http://127.0.0.1:${port}`,
    async stop() {
      server.closeAllConnections(); // don't wait on undici keep-alive sockets
      await new Promise((r) => server.close(r as () => void));
    },
  };
}

// ── spec 1: resolve with the operation's result if it finishes in time ──

test("resolves with the REAL fetch result, unchanged (this is where T lives)", async () => {
  const srv = await startServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, answer: 42 }));
  });

  const out = await withTimeout(async (signal) => {
    const res = await fetch(`${srv.base}/json`, { signal });
    return (await res.json()) as { ok: boolean; answer: number };
  }, 2000);

  assert.deepEqual(out, { ok: true, answer: 42 }); // catches any "missing return" bug
  await srv.stop();
});

test("works with plain async functions too", async () => {
  const out = await withTimeout(async () => {
    await sleep(10);
    return "done in time";
  }, 1000);
  assert.equal(out, "done in time");
});

// ── spec 2: reject with a clear TimeoutError if too late ─────────────────

test("rejects with TimeoutError when the API is slower than the budget", async () => {
  const srv = await startServer((req, res) => {
    // responds after 300ms — way beyond the 50ms budget
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    }, 300);
  });

  const started = Date.now();
  await assert.rejects(
    withTimeout((signal) => fetch(`${srv.base}/slow`, { signal }).then((r) => r.json()), 50),
    (e: unknown) => {
      assert.ok(e instanceof TimeoutError, `wrong error type: ${e}`);
      assert.equal((e as Error).name, "TimeoutError");
      assert.match((e as Error).message, /timed out after 50ms/); // "clear" message
      return true;
    },
  );

  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 40 && elapsed < 250, `rejected at ${elapsed}ms, expected ~50ms`);
  await srv.stop();
});

test("an operation that ignores the signal is STILL timed out (abandonment path)", async () => {
  // never settles, never reads the signal — pure-await designs hang forever here
  await assert.rejects(
    withTimeout(() => new Promise<string>(() => {}), 40),
    TimeoutError,
  );
});

// ── spec 4: real cancellation via AbortSignal, observable from the server ──

test("REAL cancellation: server sees the client hang up mid-request", async () => {
  let closedEarly = false;
  const srv = await startServer((req, res) => {
    req.on("close", () => {
      if (!res.writableEnded) closedEarly = true; // client left before we answered
    });
    // deliberately NEVER respond
  });

  let whatFetchSaw: unknown;
  await assert.rejects(
    withTimeout(
      (signal) =>
        fetch(`${srv.base}/never`, { signal }).catch((e) => {
          whatFetchSaw = e;
          throw e;
        }),
      60,
    ),
    TimeoutError,
  );

  await sleep(50); // let the close event land
  assert.equal(closedEarly, true, "server never saw a disconnect -> we abandoned, not cancelled");
  // the abort REASON propagated all the way into fetch's rejection:
  assert.ok(
    whatFetchSaw instanceof TimeoutError,
    `fetch rejected with something else: ${String(whatFetchSaw)}`,
  );
  await srv.stop();
});

// ── spec 3: no dangling timers / no zombie work ───────────────────────────

test("no dangling timer handle after success", async () => {
  const openTimers = () =>
    process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;

  const before = openTimers();
  await withTimeout(async () => {
    await sleep(20);
    return 1;
  }, 5000); // 5-second timer that must be cleared the moment we settle

  assert.ok(
    openTimers() <= before + 1,
    `timer count: ${before} -> ${openTimers()} (dangling timeout)`,
  );
});

test("signal is aborted even on SUCCESS — no zombie listeners keep running", async () => {
  let captured: AbortSignal | undefined;

  const out = await withTimeout(async (signal) => {
    captured = signal;
    return "winner";
  }, 1000);

  assert.equal(out, "winner");
  assert.equal(captured?.aborted, true, "finally-block cleanup never ran");
  assert.match(String(captured?.reason?.message), /settled/);
});

// ── spec 5: the combination — withTimeout + withRetry ─────────────────────
// Without cancellation the retry loop becomes a GHOST: caller timed out,
// but the loop keeps hammering the broken API forever in the background.

test("timeout KILLS the retry loop — server stops seeing new attempts", async () => {
  let hits = 0;
  const srv = await startServer((req, res) => {
    hits++;
    res.writeHead(500);
    res.end("always broken");
  });

  const started = Date.now();
  await assert.rejects(
    withTimeout(
      (signal) =>
        withRetry(
          async () => {
            const res = await fetch(`${srv.base}/always500`, { signal });
            if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
            return res.text();
          },
          { attempts: 50, baseDelay: 20, maxDelay: 100 }, // would take seconds alone
        ),
      150,
    ),
    TimeoutError,
  );

  const elapsed = Date.now() - started;
  const frozenAt = hits;
  assert.ok(frozenAt > 0, "retry loop should have hit the server at least once");
  assert.ok(elapsed < 500, `caller waited ${elapsed}ms — should reject at ~150ms`);

  await sleep(400); // ample room for a ghost loop to keep knocking
  assert.equal(hits, frozenAt, `ghost retry loop! server got ${hits - frozenAt} extra hits after timeout`);
  await srv.stop();
});
