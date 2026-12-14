/*
create a wrapper rerty for unreliable async opeartions 
Retry only retryable failures, such as network errors or 5xx responses.

Do not retry client errors such as 400 or 404.

Increase delay after each failure: for example, 100ms, 200ms, 400ms.

Stop after the maximum number of attempts.

Preserve the original error if all retries fail.

//need to introduce jitter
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
    for (let times = 0; times < options.attempts; times++){
      try {
        return await operation();
      } catch (err) {
        lastError = err;
        // client errors (400/404) must abort immediately, no delay
        if (!isRetryable(err)) throw err;
        const isLastAttempt: boolean = times === options.attempts - 1;
        if (isLastAttempt) break; // no need to sleep after last attempt is done already  
        const currDelay = options.baseDelay * 2 ** times;
        const optimalDelay = random() * (Math.min(options.maxDelay, currDelay));
        await sleep(optimalDelay);
      }
    }
  throw lastError;
}