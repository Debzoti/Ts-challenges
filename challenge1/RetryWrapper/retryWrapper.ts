/*
create a wrapper rerty for unreliable async opeartions 
Retry only retryable failures, such as network errors or 5xx responses.

Do not retry client errors such as 400 or 404.

Increase delay after each failure: for example, 100ms, 200ms, 400ms.

Stop after the maximum number of attempts.

Preserve the original error if all retries fail.

//jitter: DECORRELATED (AWS-style hybrid) — each wait is drawn from
//  [base, prevDelay*3] (the client's OWN previous delay), then capped
//  by the classic exponential ladder min(maxDelay, base*2^n).
//  -> no shared schedule between clients, and a hard floor of baseDelay.
*/
//need maxDelay, baseDelay, attempts
export interface Options{
  attempts : number,
  baseDelay : number,
  maxDelay: number,
  isRetryable? : (err : unknown) => boolean,
  random? : () => number
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(operation : () => Promise<T>, options : Options) : Promise<T> {
  const random = options.random ?? Math.random;
  const isRetryable = options.isRetryable ??
    ((e : unknown) => {
      const status = (e as { status?: number })?.status;
      if (status === undefined) return true;          // network / socket failure
      if (status === 408 || status === 429) return true; // transient client errors
      return status >= 500;                            // only 5xx is retryable
    });
    let lastError: unknown;
    // seed of the decorrelated chain: every delay depends on the PREVIOUS
    // delay this call drew, not on a schedule shared by all clients
    let prevDelay = options.baseDelay;
    for (let times = 0; times < options.attempts; times++){
      try {
        return await operation();
      } catch (err) {
        lastError = err;
        // client errors (400/404) must abort immediately, no delay
        if (!isRetryable(err)) throw err;
        const isLastAttempt: boolean = times === options.attempts - 1;
        if (isLastAttempt) break; // no need to sleep after last attempt is done already  
        // ceiling: still the classic exponential ladder, clamped by maxDelay
        const cap = Math.min(options.maxDelay, options.baseDelay * 2 ** times);
        // floor of the draw is baseDelay -> no ~0ms hammering (unlike full jitter)
        const upper = Math.max(options.baseDelay, prevDelay * 3);
        const optimalDelay = Math.min(
          cap,
          options.baseDelay + random() * (upper - options.baseDelay),
        );
        console.log(`attempt: ${times + 1} and range ${[upper, optimalDelay]}`);
        prevDelay = optimalDelay; // chain: this draw defines the NEXT range
        await sleep(optimalDelay);
      }
    }
  throw lastError;
}