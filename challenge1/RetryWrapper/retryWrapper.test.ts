/**
 * Tests for withRetry() — run with:  node --test
 * Node 24 strips TS types natively, so no tsx / vitest / install is needed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { withRetry } from "./retryWrapper.ts";

// ── helpers ──────────────────────────────────────────────────────────

/** Build an Error carrying an HTTP-ish .status field. */
const err = (msg: string, status?: number) => Object.assign(new Error(msg), { status });

/**
 * Turn a declarative "script" into an operation the queue can call.
 * Each entry either resolves (value) or rejects (Error).
 * Also records WHEN each attempt started so we can assert real delays.
 */
function spy<T>(script: Array<T | Error>) {
  const stamps: number[] = [];
  let i = 0;

  const operation = async (): Promise<T> => {
    stamps.push(Date.now());
    const step = script[i++];
    if (step === undefined) throw new Error(`spy: unexpected call #${i}`);
    if (step instanceof Error) throw step;
    return step;
  };

  /** gaps[n] = ms actually waited before attempt n+1 */
  const gaps = () => stamps.slice(1).map((s, k) => s - stamps[k]!);

  return { operation, calls: () => i, gaps };
}

/** Real timers jitter on CI, so compare with a tolerance. */
const near = (actual: number, expected: number, slack = 0.6) =>
  actual >= expected * (1 - slack) && actual <= expected * (1 + slack);

// ── spec 1: retry retryable failures (5xx / network) ─────────────────

test("resolves the value on first success and calls exactly once", async () => {
  const s = spy<string>(["immediate"]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 100, maxDelay: 5000 });

  assert.equal(out, "immediate");
  assert.equal(s.calls(), 1, "must not call again after success");
});

test("retries retryable 5xx failures, then succeeds", async () => {
  const s = spy<string>([err("gateway", 503), err("server", 500), "recovered"]);

  const out = await withRetry(s.operation, { attempts: 4, baseDelay: 100, maxDelay: 5000 });

  assert.equal(out, "recovered");
  assert.equal(s.calls(), 3, "should stop as soon as one attempt succeeds");
});

test("network errors without a status are retryable by default", async () => {
  const s = spy<string>([new Error("ECONNRESET"), "ok"]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

  assert.equal(out, "ok");
  assert.equal(s.calls(), 2);
});

// ── spec 2: do NOT retry client errors (400 / 404) ───────────────────

test("does not retry a 404 — aborts after exactly one call", async () => {
  const s = spy<string>([err("Not Found", 404), "never runs", "never runs"]);

  await assert.rejects(
    () => withRetry(s.operation, { attempts: 5, baseDelay: 100, maxDelay: 5000 }),
    /Not Found/,
  );

  assert.equal(s.calls(), 1, "404 must NOT be retried");
});

test("does not retry a 400", async () => {
  const s = spy<string>([err("Bad Request", 400), "never"]);

  await assert.rejects(
    () => withRetry(s.operation, { attempts: 5, baseDelay: 100, maxDelay: 5000 }),
  );

  assert.equal(s.calls(), 1);
});

test("honours a custom isRetryable predicate", async () => {
  const s = spy<string>([err("nope", 500), "never", "never"]);

  await assert.rejects(
    () =>
      withRetry(s.operation, {
        attempts: 4,
        baseDelay: 5,
        maxDelay: 50,
        isRetryable: () => false, // nothing is retryable
      }),
  );

  assert.equal(s.calls(), 1, "custom predicate must be consulted");
});

test("isRetryable can whitelist unusual errors", async () => {
  const s = spy<string>([err("teapot", 418), "ok"]);

  const out = await withRetry(s.operation, {
    attempts: 3,
    baseDelay: 5,
    maxDelay: 50,
    isRetryable: (e) => (e as { status?: number }).status === 418,
  });

  assert.equal(out, "ok");
  assert.equal(s.calls(), 2);
});

// ── spec 3: increasing delay 100ms, 200ms, 400ms ─────────────────────

test("backoff doubles after each failure: 100, 200, 400 (jitter pinned to max)", async () => {
  const s = spy<string>([err("a", 500), err("b", 500), err("c", 500), "ok"]);

  await withRetry(s.operation, {
    attempts: 4, baseDelay: 100, maxDelay: 5000,
    random: () => 1,        // deterministic: jitter multiplier pinned
  });

  const g = s.gaps();
  assert.equal(g.length, 3, "3 failures => 3 waits");
  assert.ok(near(g[0]!, 100), `first gap was ${g[0]}ms, expected ~100`);
  assert.ok(near(g[1]!, 200), `second gap was ${g[1]}ms, expected ~200`);
  assert.ok(near(g[2]!, 400), `third gap was ${g[2]}ms, expected ~400`);
});

test("decorrelated chain with pinned draws: random = 0.5 -> [100, 200, 350]", async () => {
  // chain math (base=100, max=5000):
  //  n0: prev=100 -> between(100,300)@.5 = 200 -> capped by ladder 100
  //  n1: prev=100 -> 200 -> cap 200 -> 200
  //  n2: prev=200 -> between(100,600)@.5 = 350 -> cap 400 -> 350
  const s = spy<string>([err("a", 500), err("b", 500), err("c", 500), "ok"]);

  await withRetry(s.operation, {
    attempts: 4, baseDelay: 100, maxDelay: 5000,
    random: () => 0.5,
  });

  const g = s.gaps();
  assert.ok(near(g[0]!, 100), `expected ~100, got ${g[0]}`);
  assert.ok(near(g[1]!, 200), `expected ~200, got ${g[1]}`);
  assert.ok(near(g[2]!, 350), `expected ~350, got ${g[2]}`);
});

test("random = 0 still waits at least baseDelay (decorrelated floor)", async () => {
  // unlike full jitter, a draw of 0 can NEVER produce a ~0ms wait
  const s = spy<string>([err("a", 500), err("b", 500), "ok"]);

  await withRetry(s.operation, {
    attempts: 3, baseDelay: 500, maxDelay: 5000,
    random: () => 0,
  });

  const g = s.gaps();
  for (const gap of g) {
    assert.ok(gap >= 400, `floor violated: waited only ${gap}ms, expected >= ~500`);
  }
});

test("chain, not ladder: low draws keep delays LOW even as 2^n grows", async () => {
  // random = 0 pins every draw to base=100 -> gaps stay ~100, ~100
  // a pure exponential schedule would have grown to 100, 200 — this
  // proves the range comes from the client's own previous delay.
  const s = spy<string>([err("a", 500), err("b", 500), err("c", 500), "ok"]);

  await withRetry(s.operation, {
    attempts: 4, baseDelay: 100, maxDelay: 5000,
    random: () => 0,
  });

  const g = s.gaps();
  assert.ok(near(g[1]!, 100), `chain floor expected ~100, got ${g[1]}`);
  assert.ok(g[1]! < 160, `delay followed the ladder instead of the chain: ${g[1]}`);
});

test("REAL jitter: every delay stays within [base, min(maxDelay, base * 2^n)]", async () => {
  // no RNG injected -> exercises actual Math.random; assert bounds, not points
  for (let run = 0; run < 8; run++) {
    const s = spy<string>([err("a", 500), err("b", 500), err("c", 500), "ok"]);
    await withRetry(s.operation, { attempts: 4, baseDelay: 25, maxDelay: 5000 });
    const g = s.gaps();
    assert.equal(g.length, 3);
    g.forEach((gap, n) => {
      const nominal = 25 * 2 ** n;
      assert.ok(gap >= 20, `gap ${n}=${gap} below the baseDelay floor`);
      assert.ok(gap <= nominal + 25, `gap ${n}=${gap} exceeded nominal ceiling ${nominal}`);
    });
  }
});

test("REAL jitter is actually randomising (schedule differs run to run)", async () => {
  const totals: number[] = [];
  for (let run = 0; run < 6; run++) {
    const s = spy<string>([err("a", 500), err("b", 500), err("c", 500), "ok"]);
    await withRetry(s.operation, { attempts: 4, baseDelay: 60, maxDelay: 5000 });
    totals.push(s.gaps().reduce((a, b) => a + b, 0));
  }
  const distinct = new Set(totals.map((t) => Math.round(t / 25)));
  assert.ok(distinct.size > 1, `jitter produced identical schedules: ${totals}`);
});

test("maxDelay caps the exponential growth", async () => {
  const s = spy<string>([err("a", 500), err("b", 500), err("c", 500), "ok"]);

  await withRetry(s.operation, {
    attempts: 4, baseDelay: 1000, maxDelay: 50,
    random: () => 1,        // worst case: full jitter multiplier
  });

  for (const g of s.gaps()) {
    assert.ok(g < 150, `gap ${g}ms should have been capped near 50ms`);
  }
});

// ── spec 4: stop after max attempts ─────────────────────────────────

test("stops after the configured number of attempts", async () => {
  const s = spy<string>([err("e1", 500), err("e2", 500), err("e3", 500), err("e4", 500)]);

  await assert.rejects(
    () => withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 }),
  );

  assert.equal(s.calls(), 3, "attempts=3 means 3 calls, not 4");
});

test("does not waste a sleep after the final attempt", async () => {
  const s = spy<string>([err("x", 500), err("y", 500)]);
  const started = Date.now();

  const thrown = await withRetry(s.operation, {
    attempts: 2,
    baseDelay: 100,
    maxDelay: 5000,
  }).then(
    () => null,
    (e: unknown) => e,
  );

  // assert the payload too, otherwise a bogus throw can "pass" this test
  assert.ok(thrown instanceof Error && thrown.message === "y", `got: ${String(thrown)}`);
  assert.ok(Date.now() - started < 200, "should wait once (100ms), not 100 + 200");
});

test("attempts=1 calls once and never sleeps", async () => {
  const s = spy<string>([err("only", 500)]);
  const started = Date.now();

  await assert.rejects(
    () => withRetry(s.operation, { attempts: 1, baseDelay: 100, maxDelay: 5000 }),
  );

  assert.equal(s.calls(), 1);
  assert.ok(Date.now() - started < 50, "single attempt => zero delay");
});

// ── spec 5: preserve the original error ──────────────────────────────

test("rejects with the LAST failure, same object reference", async () => {
  const first = err("attempt 1", 503);
  const last = err("attempt 2", 503);
  const s = spy<string>([first, last]);

  const thrown = await withRetry(s.operation, {
    attempts: 2,
    baseDelay: 5,
    maxDelay: 50,
  }).catch((e: unknown) => e);

  assert.equal(thrown, last, "must be the same object, not a copy");
  assert.equal((thrown as { status?: number }).status, 503, "custom fields survive");
});

test("a non-retryable error keeps its own identity", async () => {
  const original = err("Not Found", 404);

  const thrown = await withRetry(() => Promise.reject(original), {
    attempts: 3,
    baseDelay: 5,
    maxDelay: 50,
  }).catch((e: unknown) => e);

  assert.equal(thrown, original);
});

// ── edge cases ───────────────────────────────────────────────────────

test("handles non-Error throws (strings, undefined)", async () => {
  let calls = 0;

  const thrown = await withRetry(
    async () => {
      calls++;
      throw "plain string failure";
    },
    { attempts: 2, baseDelay: 5, maxDelay: 50, isRetryable: () => true },
  ).catch((e: unknown) => e);

  assert.equal(thrown, "plain string failure");
  assert.equal(calls, 2);
});

test("preserves typed values, not just strings", async () => {
  const payload = { id: 7, ok: true };
  const s = spy<typeof payload>([err("blip", 500), payload]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

  assert.deepEqual(out, payload);
});

test("isRetryable is genuinely optional", async () => {
  const s = spy<number>([err("500", 500), 42]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

  assert.equal(out, 42);
});

// no 4xx other than 408/429 may ever be retried
test("every client error 4xx fails immediately", async () => {
  for (const status of [400, 401, 403, 404, 409, 422]) {
    const s = spy<string>([err(`HTTP ${status}`, status), "SHOULD NOT RUN", "nope"]);

    await assert.rejects(
      () => withRetry(s.operation, { attempts: 4, baseDelay: 100, maxDelay: 5000 }),
      new RegExp(`HTTP ${status}`),
    );

    assert.equal(s.calls(), 1, `${status} must not be retried`);
  }
});

test("429 Too Many Requests IS retried (rate limit is transient)", async () => {
  const s = spy<string>([err("slow down", 429), "ok after backoff"]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

  assert.equal(out, "ok after backoff");
  assert.equal(s.calls(), 2);
});

test("408 Request Timeout IS retried", async () => {
  const s = spy<string>([err("timeout", 408), "ok"]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

  assert.equal(out, "ok");
  assert.equal(s.calls(), 2);
});

test("every 5xx IS retried", async () => {
  for (const status of [500, 502, 503, 504]) {
    const s = spy<string>([err(`HTTP ${status}`, status), "recovered"]);

    const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

    assert.equal(out, "recovered", `${status} should be retryable`);
    assert.equal(s.calls(), 2);
  }
});

test("thrown value with no status at all is treated as a network failure", async () => {
  const s = spy<string>([new TypeError("fetch failed"), "ok"]);

  const out = await withRetry(s.operation, { attempts: 3, baseDelay: 5, maxDelay: 50 });

  assert.equal(out, "ok");
  assert.equal(s.calls(), 2);
});

test("throwing undefined does not crash the wrapper", async () => {
  let calls = 0;

  await assert.rejects(
    () =>
      withRetry(
        async () => {
          calls++;
          throw undefined;
        },
        { attempts: 2, baseDelay: 5, maxDelay: 50 },
      ),
  );

  assert.equal(calls, 2, "undefined has no status => treated as retryable");
});
