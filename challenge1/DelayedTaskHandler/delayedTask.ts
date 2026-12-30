/*
TODO: 
Resolve with work() after the delay.
Reject with "Cancelled" if aborted before completion.
Clear the setTimeout when cancelled.
Reject immediately if the signal is already aborted.
Remove the abort listener after the Promise settles.

NOTE:Think about
Which timer must be cleared?
What happens if cancellation occurs after resolution?
Why should the abort listener use { once: true }?
How would you test both the success and cancellation paths?
This reinforces that Promise cancellation is cooperative: the operation must listen to the signal, clean up, and reject itself.
*/

export async function delayedTask<T>(work: () => T, delayMs: number, signal : AbortSignal): Promise<T>{
  return new Promise<T>((res, rej) => {
    if (signal.aborted) {
      rej(new Error("Cancelled"));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      clearTimeout(timer);   
      rej(new Error("Cancelled"));
    };
    timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      try {
        res(work());
      } catch (e) {
        rej(e);
      }
    }, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  })
}