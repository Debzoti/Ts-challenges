/*
 *     
 Resolve with the operation’s result if it finishes in time.

 Reject with a clear TimeoutError if it takes too long.

 Do not leave dangling timers after completion.

 Support an optional AbortSignal so the underlying operation can actually stop.

Think about
 A timeout does not automatically cancel the original Promise.

 What happens if the operation resolves one millisecond after the timeout?

 How can you clear the timer once either outcome occurs?

 How would you combine this with your retry function?

Promise.race is useful here, but be careful: racing does not cancel the losing Promise;
cancellation requires cooperation from the underlying operation, commonly via AbortController.
 */

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeoutError";
  }
}

export async function withTimeout<T>(operation: (signal : AbortSignal) => Promise<T>, timeout: number): Promise<T>{
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // const timoeutPromise: Promise<T> = new Promise((_, reject) => {
  //   //track a timer and timeout
  //   timer = setTimeout(() => reject(new Error("error timedout")), timeout);
  // })

  // return Promise.race([operation, timoeutPromise]) // issue with race even if the fatsest promisees settels othe rpromisese wont reject 
  //   //we have to pay for the extra bandwidth
  //   .then((val) => { console.log("Job done"); return val})
  //   .catch((err) => { console.log("job issue"); throw err; })
  //   .finally(()=> clearTimeout(timer))
  // 
  try {
    // cooperative path: the signal makes well-behaved ops (fetch, fs, pg...) reject
    // abandonment path: race still settles even if the op IGNORES the signal
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new TimeoutError(`operation timed out after ${timeout}ms`);
        controller.abort(err); // tell cooperators to actually STOP
        reject(err);           // abandon the rest
      }, timeout);
    });
    return await Promise.race([operation(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort(new TimeoutError("settled: stop any leftover work")); ///even if its settled
  }
}