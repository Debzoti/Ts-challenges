
/*implement a notifiction handler so noisy event get ollpaed into one notifixcation */
// implement a debouncer for handelling repidly calling satte chnages whcih will crash the endpoint
// it should handle for latest calls only pick and wait the latest calls and wait for timeout
// 


/*functional requiremnets 
where debouncing neeeed in notification
document editing, price chnages, comment activity, job status
*/

/*non func requirements
*/

// ---> we will contunue it later a full fledge notification service


/*a basic debouncing function which handles calls we might add it or update inside the notification service */


const debounce = <This, Args extends any[], Result>
  (fn: (this: This, ...args: Args) => Result, wait : number) => {
  let timer : ReturnType<typeof setTimeout> | null = null;
  let latestArgs : Args | null = null;
  let latestRef : This | undefined ;
  function debounced(this : This, ...args : Args):void {
    latestArgs = args;
    latestRef = this;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const argsLatest = latestArgs, refLatest = latestRef;
      latestArgs = null;
      latestRef = undefined;
      if(argsLatest !== null) fn.apply(refLatest as This, argsLatest);
    }, wait)
  }  
    return debounced;
} 

