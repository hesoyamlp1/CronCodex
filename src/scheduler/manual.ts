export class ManualScheduler {
  constructor(private readonly onTrigger: (taskName: string) => void) {}

  /** 触发一个任务 */
  trigger(taskName: string): void {
    this.onTrigger(taskName);
  }
}
