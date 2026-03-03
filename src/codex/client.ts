import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

import { Codex, type ApprovalMode, type SandboxMode, type ThreadOptions } from '@openai/codex-sdk';

import type { CodexClientConfig, CodexResult, CodexRunOptions } from './types.js';

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

type ResolvedRunOptions = {
  prompt: string;
  threadId?: string;
  cwd: string;
  model: string | null;
  sandbox: SandboxMode;
  approvalPolicy: ApprovalMode;
  timeout: number;
};

type ExecEvent = {
  type?: string;
  thread_id?: string;
  message?: string;
  error?: {
    message?: string;
  };
  item?: {
    type?: string;
    text?: string;
  };
};

export class CodexClient {
  private readonly config: CodexClientConfig;

  constructor(config: CodexClientConfig) {
    this.config = config;
  }

  async run(options: CodexRunOptions): Promise<CodexResult> {
    const startedAt = Date.now();

    try {
      const resolved = this.resolveOptions(options);
      const result = await this.runWithRetry(resolved);

      return {
        ...result,
        success: true,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        threadId: options.threadId ?? '',
        output: '',
        success: false,
        error: this.toErrorMessage(error),
        durationMs: Date.now() - startedAt,
      };
    }
  }

  private resolveOptions(options: CodexRunOptions): ResolvedRunOptions {
    return {
      prompt: options.prompt,
      threadId: options.threadId,
      cwd: options.cwd ?? this.config.cwd,
      model: options.model ?? this.config.model ?? null,
      sandbox: this.toSandboxMode(options.sandbox ?? this.config.sandbox),
      approvalPolicy: this.toApprovalMode(
        options.approvalPolicy ?? this.config.approvalPolicy,
      ),
      timeout: this.normalizeTimeout(options.timeout),
    };
  }

  private async runWithRetry(
    options: ResolvedRunOptions,
  ): Promise<Omit<CodexResult, 'success' | 'durationMs'>> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await this.runSingleAttempt(options);
      } catch (error) {
        lastError = error;

        if (attempt === RETRY_DELAYS_MS.length) {
          break;
        }

        await sleep(RETRY_DELAYS_MS[attempt]);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Codex 执行失败，且没有可用的错误信息。');
  }

  private async runSingleAttempt(
    options: ResolvedRunOptions,
  ): Promise<Omit<CodexResult, 'success' | 'durationMs'>> {
    const controller = new AbortController();
    const timeoutHandle = globalThis.setTimeout(() => {
      controller.abort();
    }, options.timeout);

    try {
      if (this.config.mode === 'sdk') {
        return await this.runWithSdk(options, controller.signal);
      }

      return await this.runWithExec(options, controller.signal);
    } catch (error) {
      if (this.isAbortError(error)) {
        throw new Error(`Codex 执行超时（${options.timeout}ms）。`);
      }

      throw error;
    } finally {
      globalThis.clearTimeout(timeoutHandle);
    }
  }

  private async runWithSdk(
    options: ResolvedRunOptions,
    signal: AbortSignal,
  ): Promise<Omit<CodexResult, 'success' | 'durationMs'>> {
    const codex = new Codex();
    const threadOptions: ThreadOptions = {
      workingDirectory: options.cwd,
      sandboxMode: options.sandbox,
      approvalPolicy: options.approvalPolicy,
    };

    if (options.model) {
      threadOptions.model = options.model;
    }

    const thread = options.threadId
      ? codex.resumeThread(options.threadId, threadOptions)
      : codex.startThread(threadOptions);

    const turn = await thread.run(options.prompt, { signal });
    const threadId = thread.id ?? options.threadId;

    if (!threadId) {
      throw new Error('Codex SDK 没有返回线程 ID。');
    }

    return {
      threadId,
      output: turn.finalResponse,
    };
  }

  private async runWithExec(
    options: ResolvedRunOptions,
    signal: AbortSignal,
  ): Promise<Omit<CodexResult, 'success' | 'durationMs'>> {
    const args = this.buildExecArgs(options);
    const child = spawn('codex', args, {
      cwd: options.cwd,
      signal,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (!child.stdout || !child.stderr) {
      child.kill();
      throw new Error('Codex CLI 进程启动后缺少标准输出或标准错误流。');
    }

    const stderrChunks: Buffer[] = [];
    let threadId = options.threadId ?? '';
    let lastMessage = '';

    child.stderr.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'),
      );
    });

    const lineReader = createInterface({
      input: child.stdout,
      crlfDelay: Infinity,
    });

    const parseOutputPromise = (async () => {
      for await (const line of lineReader) {
        const parsed = this.parseExecLine(line);
        if (!parsed) {
          continue;
        }

        if (parsed.type === 'thread.started' && parsed.thread_id) {
          threadId = parsed.thread_id;
        }

        if (parsed.type === 'item.completed' && parsed.item?.type === 'agent_message') {
          lastMessage = parsed.item.text ?? lastMessage;
        }

        if (parsed.type === 'turn.failed') {
          throw new Error(parsed.error?.message ?? 'Codex turn.failed');
        }

        if (parsed.type === 'error') {
          throw new Error(parsed.message ?? 'Codex 返回了错误事件。');
        }
      }
    })();

    const exitPromise = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, closeSignal) => {
        if (code === 0 && closeSignal === null) {
          resolve();
          return;
        }

        const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
        const detail =
          closeSignal !== null
            ? `signal ${closeSignal}`
            : `exit code ${code ?? 1}`;
        const suffix = stderrText ? `: ${stderrText}` : '';
        reject(new Error(`codex exec 退出异常（${detail}）${suffix}`));
      });
    });

    try {
      await Promise.all([parseOutputPromise, exitPromise]);
    } finally {
      lineReader.close();
    }

    if (!threadId) {
      throw new Error('codex exec 输出中没有线程 ID。');
    }

    return {
      threadId,
      output: lastMessage,
    };
  }

  private buildExecArgs(options: ResolvedRunOptions): string[] {
    const args = [
      'exec',
      '--json',
      '--full-auto',
      '--sandbox',
      options.sandbox,
      '--config',
      `approval_policy="${options.approvalPolicy}"`,
      '--cd',
      options.cwd,
    ];

    if (options.model) {
      args.push('--model', options.model);
    }

    if (options.threadId) {
      args.push('resume', options.threadId, options.prompt);
      return args;
    }

    args.push(options.prompt);
    return args;
  }

  private parseExecLine(line: string): ExecEvent | null {
    const trimmed = line.trim();
    if (!trimmed) {
      return null;
    }

    try {
      return JSON.parse(trimmed) as ExecEvent;
    } catch {
      return null;
    }
  }

  private normalizeTimeout(timeout?: number): number {
    if (typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0) {
      return timeout;
    }

    return DEFAULT_TIMEOUT_MS;
  }

  private toSandboxMode(value: string): SandboxMode {
    if (
      value === 'read-only' ||
      value === 'workspace-write' ||
      value === 'danger-full-access'
    ) {
      return value;
    }

    throw new Error(`不支持的 sandbox 模式: ${value}`);
  }

  private toApprovalMode(value: string): ApprovalMode {
    if (
      value === 'never' ||
      value === 'on-request' ||
      value === 'on-failure' ||
      value === 'untrusted'
    ) {
      return value;
    }

    throw new Error(`不支持的 approvalPolicy: ${value}`);
  }

  private isAbortError(error: unknown): boolean {
    if (error instanceof Error) {
      return error.name === 'AbortError' || error.message.includes('aborted');
    }

    return false;
  }

  private toErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    return String(error);
  }
}
