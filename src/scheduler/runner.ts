import { EventEmitter } from 'node:events';

import { CodexClient } from '../codex/client.js';
import { type MemoryEntry, type MemoryProvider } from '../memory/provider.js';
import { Logger } from '../utils/logger.js';
import { type CronCodexConfig } from '../config/schema.js';
import { CronScheduler } from './cron.js';
import { EventScheduler } from './event.js';
import { ManualScheduler } from './manual.js';

export interface TaskExecution {
  taskName: string;
  startedAt: number;
  completedAt?: number;
  status: 'running' | 'completed' | 'failed';
  result?: string;
  error?: string;
  threadId?: string;
}

export type TaskRunnerEvent = 'taskStarted' | 'taskCompleted' | 'taskFailed';

type TaskStatus = {
  name: string;
  enabled: boolean;
  triggerType: 'cron' | 'event' | 'manual';
  triggerDetail?: string;
  nextRun?: Date | null;
  running: boolean;
};

const MAX_HISTORY = 1000;
const DEFAULT_MEMORY_LIMIT = 5;

export class TaskRunner {
  private readonly cronScheduler: CronScheduler;
  private readonly eventScheduler: EventScheduler;
  private readonly manualScheduler: ManualScheduler;
  private readonly executions = new Array<TaskExecution>();
  private readonly runningCounts = new Map<string, number>();
  private readonly threadIds = new Map<string, string>();
  private readonly emitter = new EventEmitter();

  constructor(
    private readonly config: CronCodexConfig,
    private readonly codexClient: CodexClient,
    private readonly memoryProvider: MemoryProvider | null,
    private readonly logger: Logger,
  ) {
    this.cronScheduler = new CronScheduler((taskName) => {
      void this.executeTask(taskName);
    });
    this.eventScheduler = new EventScheduler((taskName) => {
      void this.executeTask(taskName);
    });
    this.manualScheduler = new ManualScheduler((taskName) => {
      void this.executeTask(taskName);
    });
  }

  /** 启动所有调度器，注册所有任务 */
  async start(): Promise<void> {
    if (this.config.memory.enabled && this.memoryProvider) {
      await this.memoryProvider.init();
    }

    for (const task of this.config.tasks) {
      if (!task.enabled) {
        continue;
      }

      if (task.trigger.type === 'cron') {
        this.cronScheduler.register(task.name, task.trigger.cron, task.trigger.timezone);
        this.logger.info('已注册 cron 任务: %s', task.name);
        continue;
      }

      if (task.trigger.type === 'event') {
        if (task.trigger.event.source === 'file-watch') {
          this.eventScheduler.registerFileWatch(task.name, task.trigger.event.path);
          this.logger.info('已注册文件监听任务: %s', task.name);
        } else {
          this.logger.warn('暂未实现 webhook 事件调度，任务未注册: %s', task.name);
        }
      }
    }
  }

  /** 执行某个任务 */
  async executeTask(taskName: string, overrides?: { prompt?: string }): Promise<TaskExecution> {
    const task = this.config.tasks.find((item) => item.name === taskName);

    if (!task) {
      const execution = this.createFinishedExecution(taskName, 'failed', {
        error: `任务不存在: ${taskName}`,
      });
      this.recordExecution(execution);
      this.emitEvent('taskFailed', execution);
      this.logger.error('执行任务失败，未找到任务: %s', taskName);
      return execution;
    }

    if (!task.enabled) {
      const execution = this.createFinishedExecution(taskName, 'failed', {
        error: `任务已禁用: ${taskName}`,
      });
      this.recordExecution(execution);
      this.emitEvent('taskFailed', execution);
      this.logger.warn('任务已禁用，跳过执行: %s', taskName);
      return execution;
    }

    const currentRunning = this.runningCounts.get(taskName) ?? 0;
    if (currentRunning >= task.maxConcurrency) {
      const execution = this.createFinishedExecution(taskName, 'failed', {
        error: `任务并发已达上限 (${task.maxConcurrency})`,
      });
      this.recordExecution(execution);
      this.emitEvent('taskFailed', execution);
      this.logger.warn('任务并发已达上限，跳过执行: %s', taskName);
      return execution;
    }

    const execution: TaskExecution = {
      taskName,
      startedAt: Date.now(),
      status: 'running',
    };

    this.incrementRunning(taskName);
    this.emitEvent('taskStarted', execution);
    this.logger.info('开始执行任务: %s', taskName);

    try {
      const prompt = await this.buildPrompt(taskName, overrides?.prompt ?? task.prompt, task.useMemory);
      const threadId = task.continueThread ? this.threadIds.get(taskName) : undefined;

      const result = await this.codexClient.run({
        prompt,
        threadId,
        cwd: this.config.codex.cwd,
        model: this.config.codex.model,
        sandbox: this.config.codex.sandbox,
        approvalPolicy: this.config.codex.approvalPolicy,
        timeout: task.timeout,
      });

      execution.completedAt = Date.now();
      execution.threadId = result.threadId || undefined;

      if (!result.success) {
        execution.status = 'failed';
        execution.error = result.error ?? 'Codex 执行失败';
        this.recordExecution(execution);
        this.emitEvent('taskFailed', execution);
        this.logger.error('任务执行失败: %s, 错误: %s', taskName, execution.error);
        return execution;
      }

      execution.status = 'completed';
      execution.result = result.output;

      if (task.continueThread && result.threadId) {
        this.threadIds.set(taskName, result.threadId);
      }

      if (task.useMemory && this.memoryProvider) {
        await this.saveMemory(taskName, result.output, result.threadId);
      }

      this.recordExecution(execution);
      this.emitEvent('taskCompleted', execution);
      this.logger.info('任务执行完成: %s', taskName);
      return execution;
    } catch (error) {
      execution.completedAt = Date.now();
      execution.status = 'failed';
      execution.error = error instanceof Error ? error.message : String(error);
      this.recordExecution(execution);
      this.emitEvent('taskFailed', execution);
      this.logger.error('任务执行异常: %s, 错误: %s', taskName, execution.error);
      return execution;
    } finally {
      this.decrementRunning(taskName);
    }
  }

  /** 获取任务列表及状态 */
  getTaskStatus(): TaskStatus[] {
    return this.config.tasks.map((task) => {
      const nextRun =
        task.trigger.type === 'cron' ? this.cronScheduler.getNextRun(task.name) : undefined;
      const triggerType = task.trigger.type;
      const triggerDetail =
        triggerType === 'cron'
          ? task.trigger.cron
          : triggerType === 'event'
            ? task.trigger.event.source === 'file-watch'
              ? task.trigger.event.path
              : 'webhook'
            : undefined;

      return {
        name: task.name,
        enabled: task.enabled,
        triggerType,
        triggerDetail,
        nextRun,
        running: (this.runningCounts.get(task.name) ?? 0) > 0,
      };
    });
  }

  /** 获取执行历史 */
  getHistory(taskName?: string): TaskExecution[] {
    if (!taskName) {
      return [...this.executions];
    }

    return this.executions.filter((execution) => execution.taskName === taskName);
  }

  /** 停止所有 */
  async stop(): Promise<void> {
    this.cronScheduler.stopAll();
    await this.eventScheduler.stopAll();
  }

  /** 注册事件监听（用于 WebSocket 广播） */
  on(event: TaskRunnerEvent, handler: (execution: TaskExecution) => void): void {
    this.emitter.on(event, handler);
  }

  /** 取消事件监听（用于 WebSocket 断开清理） */
  off(event: TaskRunnerEvent, handler: (execution: TaskExecution) => void): void {
    this.emitter.off(event, handler);
  }

  private emitEvent(event: TaskRunnerEvent, execution: TaskExecution): void {
    this.emitter.emit(event, { ...execution });
  }

  private incrementRunning(taskName: string): void {
    const current = this.runningCounts.get(taskName) ?? 0;
    this.runningCounts.set(taskName, current + 1);
  }

  private decrementRunning(taskName: string): void {
    const current = this.runningCounts.get(taskName) ?? 0;

    if (current <= 1) {
      this.runningCounts.delete(taskName);
      return;
    }

    this.runningCounts.set(taskName, current - 1);
  }

  private recordExecution(execution: TaskExecution): void {
    this.executions.push({ ...execution });

    if (this.executions.length > MAX_HISTORY) {
      this.executions.splice(0, this.executions.length - MAX_HISTORY);
    }
  }

  private createFinishedExecution(
    taskName: string,
    status: 'completed' | 'failed',
    details: Partial<Omit<TaskExecution, 'taskName' | 'startedAt' | 'status'>>,
  ): TaskExecution {
    const now = Date.now();
    return {
      taskName,
      startedAt: now,
      completedAt: now,
      status,
      ...details,
    };
  }

  private async buildPrompt(
    taskName: string,
    prompt: string,
    useMemory: boolean,
  ): Promise<string> {
    if (!useMemory || !this.memoryProvider) {
      return prompt;
    }

    const relatedMemories = await this.memoryProvider.search({
      taskName,
      query: prompt,
      limit: DEFAULT_MEMORY_LIMIT,
    });

    if (relatedMemories.length === 0) {
      return prompt;
    }

    return `${this.formatMemoryPrefix(relatedMemories)}\n\n${prompt}`;
  }

  private formatMemoryPrefix(entries: MemoryEntry[]): string {
    const lines = entries.map((entry, index) => {
      const timestamp = new Date(entry.timestamp).toISOString();
      return `${index + 1}. [${timestamp}] ${entry.content}`;
    });

    return `以下是与当前任务相关的历史记忆，请结合参考：\n${lines.join('\n')}`;
  }

  private async saveMemory(taskName: string, output: string, threadId?: string): Promise<void> {
    if (!this.memoryProvider) {
      return;
    }

    const content = output.trim();
    if (!content) {
      return;
    }

    await this.memoryProvider.add({
      taskName,
      content,
      metadata: threadId ? { threadId } : undefined,
    });
  }
}
