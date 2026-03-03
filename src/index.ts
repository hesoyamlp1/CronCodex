#!/usr/bin/env node

import { existsSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Command } from 'commander';

import { CodexClient } from './codex/client.js';
import { loadConfig } from './config/loader.js';
import type { CronCodexConfig } from './config/schema.js';
import { FileMemoryProvider } from './memory/file.js';
import type { MemoryProvider } from './memory/provider.js';
import { TaskRunner } from './scheduler/runner.js';
import { createServer } from './server/index.js';
import { createLogger, type Logger } from './utils/logger.js';

type RuntimeContext = {
  config: CronCodexConfig;
  logger: Logger;
  memoryProvider: MemoryProvider | null;
  codexClient: CodexClient;
  runner: TaskRunner;
};

function createMemoryProvider(config: CronCodexConfig): MemoryProvider | null {
  if (!config.memory.enabled) {
    return null;
  }

  if (config.memory.provider !== 'file') {
    throw new Error(`当前仅支持 file 记忆提供器，收到: ${config.memory.provider}`);
  }

  const dir =
    typeof config.memory.config.dir === 'string'
      ? config.memory.config.dir
      : undefined;

  return new FileMemoryProvider({ dir });
}

async function createRuntime(configPath?: string): Promise<RuntimeContext> {
  const config = await loadConfig(configPath);
  const logger = createLogger(config.logging);
  const memoryProvider = createMemoryProvider(config);

  if (memoryProvider) {
    await memoryProvider.init();
  }

  const codexClient = new CodexClient(config.codex);
  const runner = new TaskRunner(config, codexClient, memoryProvider, logger);

  return {
    config,
    logger,
    memoryProvider,
    codexClient,
    runner,
  };
}

function formatTrigger(task: CronCodexConfig['tasks'][number]): string {
  if (task.trigger.type === 'cron') {
    const tz = task.trigger.timezone?.trim();
    return tz ? `cron: ${task.trigger.cron} (${tz})` : `cron: ${task.trigger.cron}`;
  }

  if (task.trigger.type === 'event') {
    if (task.trigger.event.source === 'file-watch') {
      return `event: file-watch (${task.trigger.event.path})`;
    }

    const route = task.trigger.event.route?.trim() || '/';
    return `event: webhook (${route})`;
  }

  return 'manual';
}

async function handleStart(configPath?: string): Promise<void> {
  const { config, logger, runner, memoryProvider } = await createRuntime(configPath);

  await runner.start();

  let server: Awaited<ReturnType<typeof createServer>> | null = null;

  if (config.server.enabled) {
    server = await createServer({
      runner,
      memoryProvider,
      logger,
      host: config.server.host,
      port: config.server.port,
    });
    await server.listen({
      host: config.server.host,
      port: config.server.port,
    });
    logger.info('API server 已启动: http://%s:%d', config.server.host, config.server.port);
  }

  logger.info('CronCodex 已启动。');
  logger.info('任务总数: %d，启用任务: %d', config.tasks.length, config.tasks.filter((t) => t.enabled).length);
  logger.info('Codex 模式: %s，工作目录: %s', config.codex.mode, config.codex.cwd);

  let stopping = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (stopping) {
      return;
    }

    stopping = true;
    logger.info('收到 %s，正在停止调度器...', signal);

    try {
      await runner.stop();

      if (server) {
        await server.close();
        logger.info('API server 已停止。');
      }

      logger.info('CronCodex 已停止。');
      process.exit(0);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('停止失败: %s', message);
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

async function handleRun(taskName: string, prompt?: string): Promise<void> {
  const { runner } = await createRuntime();

  const execution = await runner.executeTask(taskName, {
    prompt,
  });

  if (execution.status === 'completed') {
    console.log('任务执行成功');
    console.log(`任务: ${execution.taskName}`);
    console.log(`开始时间: ${new Date(execution.startedAt).toISOString()}`);
    if (execution.completedAt) {
      console.log(`结束时间: ${new Date(execution.completedAt).toISOString()}`);
    }
    if (execution.threadId) {
      console.log(`Thread ID: ${execution.threadId}`);
    }
    console.log('输出:');
    console.log(execution.result ?? '');
    return;
  }

  console.error('任务执行失败');
  console.error(`任务: ${execution.taskName}`);
  console.error(`错误: ${execution.error ?? '未知错误'}`);
  process.exitCode = 1;
}

async function handleList(configPath?: string): Promise<void> {
  const { config, runner } = await createRuntime(configPath);
  const statuses = runner.getTaskStatus();

  const rows = config.tasks.map((task) => {
    const status = statuses.find((item) => item.name === task.name);
    const enabled = status?.enabled ?? task.enabled;
    const running = status?.running ?? false;
    const state = enabled ? (running ? '运行中' : '已启用') : '已禁用';

    return {
      名称: task.name,
      触发器: formatTrigger(task),
      状态: state,
    };
  });

  if (rows.length === 0) {
    console.log('当前没有配置任何任务。');
    return;
  }

  console.table(rows);
}

async function handleInit(): Promise<void> {
  const targetPath = resolve(process.cwd(), 'croncodex.yaml');
  const examplePath = resolve(process.cwd(), 'croncodex.example.yaml');

  if (existsSync(targetPath)) {
    console.log(`已存在配置文件，跳过创建: ${targetPath}`);
    return;
  }

  if (existsSync(examplePath)) {
    await copyFile(examplePath, targetPath);
    console.log(`已生成配置文件: ${targetPath}`);
    return;
  }

  const bundledExamplePath = fileURLToPath(
    new URL('../croncodex.example.yaml', import.meta.url),
  );
  const fallbackContent = await readFile(bundledExamplePath, 'utf8');
  await writeFile(targetPath, fallbackContent, 'utf8');
  console.log(`已生成配置文件: ${targetPath}`);
}

const program = new Command();

program
  .name('croncodex')
  .description('CronCodex 任务调度 CLI')
  .version('0.1.0');

program
  .command('start')
  .description('启动引擎（加载配置、初始化模块、启动调度）')
  .option('--config <path>', '配置文件路径')
  .action(async (options: { config?: string }) => {
    await handleStart(options.config);
  });

program
  .command('run <task>')
  .description('手动执行指定任务')
  .option('--prompt <p>', '覆盖任务默认 prompt')
  .action(async (task: string, options: { prompt?: string }) => {
    await handleRun(task, options.prompt);
  });

program
  .command('list')
  .description('列出所有任务（名称、触发器、状态）')
  .option('--config <path>', '配置文件路径')
  .action(async (options: { config?: string }) => {
    await handleList(options.config);
  });

program
  .command('init')
  .description('在当前目录生成 croncodex.yaml 示例配置')
  .action(async () => {
    await handleInit();
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`CLI 执行失败: ${message}`);
  process.exit(1);
});
