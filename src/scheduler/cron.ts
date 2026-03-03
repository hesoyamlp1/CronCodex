import { Cron } from 'croner';

type CronJob = InstanceType<typeof Cron>;

export class CronScheduler {
  private readonly jobs = new Map<string, CronJob>();

  constructor(private readonly onTrigger: (taskName: string) => void) {}

  /** 注册一个 cron 任务 */
  register(taskName: string, cronExpr: string, timezone?: string): void {
    this.unregister(taskName);

    const job = new Cron(
      cronExpr,
      {
        timezone: timezone?.trim() || undefined,
      },
      () => {
        this.onTrigger(taskName);
      },
    );

    this.jobs.set(taskName, job);
  }

  /** 注销一个 cron 任务 */
  unregister(taskName: string): void {
    const job = this.jobs.get(taskName);
    if (!job) {
      return;
    }

    job.stop();
    this.jobs.delete(taskName);
  }

  /** 获取下次触发时间 */
  getNextRun(taskName: string): Date | null {
    const job = this.jobs.get(taskName);
    if (!job) {
      return null;
    }

    return job.nextRun() ?? null;
  }

  /** 停止所有 */
  stopAll(): void {
    for (const job of this.jobs.values()) {
      job.stop();
    }

    this.jobs.clear();
  }
}
