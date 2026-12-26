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

async function withTimeout<T>(operation: Promise<T>, timeout: number): Promise<T>{
  let timer : number;
  const timoeutPromise: Promise<T> = new Promise((_, reject) => {
    //track a timer and timeout
    timer = setTimeout(() => reject(new Error("error timedout")), timeout);
  })

  return Promise.race([operation, timoeutPromise]) // issue with race even if the fatsest promisees settels othe rpromisese wont reject 
    //we have to pay for the extra bandwidth
    .then((val) => { console.log("Job done"); return val})
    .catch((err) => { console.log("job issue"); throw err; })
    .finally(()=> clearTimeout(timer))
}