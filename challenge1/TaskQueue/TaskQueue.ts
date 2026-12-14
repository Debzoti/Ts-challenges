/**
 * Three requirements
 * 1. enqueue should return a Promise of that task's result. Right now the result is discarded.
 * 2. It needs pendingCount, runningCount and isIdle() methods
 * 3. make it generic Promise<T> not 'string'
 */

export interface Task<T>{
    id: number,
    execution :()=> Promise<T>
}

export interface TaskObj<T>{
  task: Task<T>,
  resolve: (value: T | Promise<T>) => void,
  reject : (reason : unknown) => void
}

export class TaskQueue<T>{
    private tasks : TaskObj<T>[];
    private runningTasks : number;
    private concurrencyLimit : number;
    constructor(concurrencyLimit : number){
        this.tasks = [];
        this.concurrencyLimit = concurrencyLimit;
        this.runningTasks  = 0;

    }

    public enqueue(task : Task<T>) : Promise<T>{
      return new Promise<T>((resolve, reject) => {
        this.tasks.push({ task, resolve, reject });
        this.runNextTask();
      });
    }

  public getPendingCount() : number {
    return this.tasks.length;
  }
  public getrunningCOunt() : number {
    return this.runningTasks;
  }
  public isIdle() : boolean {
    return (this.tasks.length == 0 && this.runningTasks == 0);
  }
    private async runNextTask() : Promise<void>{
        //check for current task are running is leatt than concurrency limit
        if(this.runningTasks < this.concurrencyLimit && this.tasks.length){
          const taskObj = this.tasks.shift();
          if (!taskObj || !taskObj.task) return;
          this.runningTasks++;
          taskObj.task.execution()
            .then( (ans) => {
              taskObj.resolve(ans);
            })
            .catch(e => taskObj.reject(e))
            .finally(() => {
              this.runningTasks--;
              this.runNextTask();
            })

        }
    }

}

//promise factory for creating task
function createTask(duration : number) :() => Promise<string>{
    return () => {
        return new Promise((resolve) =>{
        console.log(`task started at ${duration} ms`);
        setTimeout(()=>{
            resolve(`done task at ${duration} ms` );
        }, duration)
     })
    }
}

const tq = new TaskQueue<string>(3);
///test the the queue// Adding tasks to the queue
for (let i = 1; i <= 10; i++) {
  tq.enqueue({
    id: i,
    execution: createTask(i * 1000)
  })
    .then(console.log)
    .catch(err => console.log(err));

}
