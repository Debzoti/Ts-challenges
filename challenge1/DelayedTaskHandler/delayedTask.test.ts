/**
 * Tests for delayedTask() — run with: node --test
 * Each test maps to one line of the TODO spec:
 *   1. resolve with work() after the delay
 *   2. reject with "Cancelled" if aborted before completion
 *   3. clear the setTimeout when cancelled (work must NEVER run)
 *   4. reject immediately if the signal is already aborted
 *   5. remove the abort listener after the Promise settles
 * Plus the "Think about" questions: cancellation AFTER resolution,
 * and which timer must be cleared.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { delayedTask } from "./delayedTask.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const openTimers = () =>
  process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;

/**
 * AbortSignal is an EventTarget — there is no listenerCount().
 * Proxy the real signal to OBSERVE subscription hygiene (add/remove calls),
 * while aborts still dispatch through the genuine controller.
 */
function spySignal(ac: AbortController) {
  const target = ac.signal;
  const calls = { add: 0, remove: 0 };
  const spy = new Proxy(target, {
    get(t, prop) {
      if (prop === "addEventListener")
        return (type: string, fn: EventListener, opts?: AddEventListenerOptions) => {
          calls.add++;
          return t.addEventListener(type, fn, opts);
        };
      if (prop === "removeEventListener")
        return (type: string, fn: EventListener, opts?: EventListenerOptions) => {
          calls.remove++;
          return t.removeEventListener(type, fn, opts);
        };
      const value = t[prop as keyof AbortSignal];
      return typeof value === "function" ? (value as Function).bind(t) : value;
    },
  });
  return { spy, calls };
}

// ── resolve with work() after the delay ────────────────────────────────

test("resolves with the result of work(), and only after the delay", async () => {
  const ac = new AbortController();
  const started = Date.now();
  let ranAfterMs = -1;

  const out = await delayedTask(() => {
    ranAfterMs = Date.now() - started;
    return { payload: "value" };
  }, 60, ac.signal);

  assert.deepEqual(out, { payload: "value" });
  assert.ok(ranAfterMs >= 50, `work ran early: ${ranAfterMs}ms`);
});

// the NOTE asks: what if work() itself throws?
test("rejects with work()'s own error if the callback explodes", async () => {
  const ac = new AbortController();

  await assert.rejects(
    delayedTask(() => {
      throw new Error("work exploded");
    }, 20, ac.signal),
    /work exploded/,
  );
});

// ── reject with "Cancelled" if aborted before completion ───────────────

test("rejects with Cancelled when aborted mid-flight (NOT a crash, NOT a hang)", async () => {
  const ac = new AbortController();
  const started = Date.now();

  const p = delayedTask(() => "never gets here", 5000, ac.signal);
  setTimeout(() => ac.abort(), 30);

  // must reject at ~cancel time, not wait out the 5s delay
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.equal((e as Error).message, "Cancelled");
    return true;
  });
  assert.ok(Date.now() - started < 1500, "caller hung instead of rejecting on abort");
});

// ── clear the setTimeout when cancelled + work never runs ──────────────

test("cancel clears the timer: work() never runs, even past the original deadline", async () => {
  const ac = new AbortController();
  let workRan = false;

  const p = delayedTask(() => { workRan = true; }, 60, ac.signal);
  ac.abort(); // synchronous abort right after scheduling
  await assert.rejects(p, /Cancelled/);

  await sleep(130); // comfortably past where the timer would have fired
  assert.equal(workRan, false, "timer was NOT cleared — work ran after cancellation");
});

test("cancel leaves no dangling timer handle behind", async () => {
  const before = openTimers();
  const ac = new AbortController();

  const p = delayedTask(() => 1, 10_000, ac.signal); // a huge timer...
  ac.abort();                                        // ...must be gone on cancel
  await assert.rejects(p, /Cancelled/);

  assert.ok(
    openTimers() <= before,
    `timeout handles: ${before} -> ${openTimers()} (10s timer still scheduled)`,
  );
});

// ── reject immediately if the signal is already aborted ────────────────

test("already-aborted signal rejects instantly, work() never scheduled", async () => {
  const ac = new AbortController();
  ac.abort(); // before the task even exists
  const { spy, calls } = spySignal(ac);
  let workRan = false;
  const started = Date.now();

  await assert.rejects(
    delayedTask(() => { workRan = true; return 1; }, 5000, spy),
    /Cancelled/,
  );

  assert.ok(Date.now() - started < 100, "should reject synchronously, not after 5s");
  assert.equal(workRan, false);
  assert.equal(calls.add, 0, "attached a listener it never needed");
});

// ── remove the abort listener after the Promise settles ────────────────

test("success path removes its abort listener (no leak on the shared signal)", async () => {
  const ac = new AbortController();
  const { spy, calls } = spySignal(ac);

  await delayedTask(() => "done", 20, spy);

  assert.equal(calls.add, 1, "exactly one listener should have been attached");
  assert.equal(calls.remove, 1, "listener left behind after resolution");
});

test("cancel path: { once: true } detaches — a second abort is a silent no-op", async () => {
  const ac = new AbortController();

  const p = delayedTask(() => 1, 5000, ac.signal);
  ac.abort();
  await assert.rejects(p, /Cancelled/);

  ac.abort(); // if the stale listener somehow stayed attached, its throw/rej must not explode
  await sleep(30); // uncaught errors here would be blamed on the NEXT test
});

// ── NOTE: what happens if cancellation occurs AFTER resolution? ────────

test("aborting after resolution is a silent no-op; the result stands", async () => {
  const ac = new AbortController();

  const out = await delayedTask(() => "resolved", 20, ac.signal);
  ac.abort(); // too late — the task already won
  await sleep(30); // if the stale listener misfired, the runner would see an uncaught error

  assert.equal(out, "resolved");
});
