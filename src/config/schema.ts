import { z } from 'zod';

const codexConfigSchema = z.object({
  mode: z.enum(['sdk', 'exec']).default('sdk'),
  model: z.string().nullable().default(null),
  sandbox: z
    .enum(['read-only', 'workspace-write', 'danger-full-access'])
    .default('workspace-write'),
  approvalPolicy: z
    .enum(['untrusted', 'on-failure', 'on-request', 'never'])
    .default('never'),
  cwd: z.string().default('.'),
});

const memoryConfigSchema = z.object({
  enabled: z.boolean().default(true),
  provider: z.enum(['file', 'mem0', 'chromadb']).default('file'),
  config: z.record(z.string(), z.unknown()).default({}),
});

const cronTriggerSchema = z.object({
  type: z.literal('cron'),
  cron: z.string(),
  timezone: z.string().default(''),
});

const fileWatchEventSchema = z.object({
  source: z.literal('file-watch'),
  path: z.string(),
});

const webhookEventSchema = z.object({
  source: z.literal('webhook'),
  route: z.string().default(''),
});

const eventTriggerSchema = z.object({
  type: z.literal('event'),
  event: z.discriminatedUnion('source', [fileWatchEventSchema, webhookEventSchema]),
});

const manualTriggerSchema = z.object({
  type: z.literal('manual'),
});

const taskSchema = z.object({
  name: z.string(),
  enabled: z.boolean().default(true),
  trigger: z.discriminatedUnion('type', [
    cronTriggerSchema,
    eventTriggerSchema,
    manualTriggerSchema,
  ]),
  prompt: z.string(),
  useMemory: z.boolean().default(false),
  continueThread: z.boolean().default(false),
  timeout: z.number().default(300000),
  maxConcurrency: z.number().default(1),
});

const serverConfigSchema = z.object({
  enabled: z.boolean().default(true),
  port: z.number().default(3000),
  host: z.string().default('localhost'),
});

const loggingConfigSchema = z.object({
  level: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  dir: z.string().default('./logs'),
  retainDays: z.number().default(30),
});

export const cronCodexConfigSchema = z.object({
  codex: codexConfigSchema.default({
    mode: 'sdk',
    model: null,
    sandbox: 'workspace-write',
    approvalPolicy: 'never',
    cwd: '.',
  }),
  memory: memoryConfigSchema.default({
    enabled: true,
    provider: 'file',
    config: {},
  }),
  tasks: z.array(taskSchema).default([]),
  server: serverConfigSchema.default({
    enabled: true,
    port: 3000,
    host: 'localhost',
  }),
  logging: loggingConfigSchema.default({
    level: 'info',
    dir: './logs',
    retainDays: 30,
  }),
});

export type CronCodexConfig = z.infer<typeof cronCodexConfigSchema>;
