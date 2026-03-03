import fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';

import { type MemoryProvider } from '../memory/provider.js';
import {
  type TaskExecution,
  type TaskRunner,
  type TaskRunnerEvent,
} from '../scheduler/runner.js';
import { type Logger } from '../utils/logger.js';

interface CreateServerOptions {
  runner: TaskRunner;
  memoryProvider: MemoryProvider | null;
  logger: Logger;
  host: string;
  port: number;
}

interface WsMessage {
  type: 'taskStarted' | 'taskCompleted' | 'taskFailed';
  data: TaskExecution;
  timestamp: number;
}

interface TriggerBody {
  prompt?: string;
}

type NameParams = {
  name: string;
};

type MemoryParams = {
  id: string;
};

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function replyError(reply: FastifyReply, statusCode: number, error: unknown): FastifyReply {
  return reply.status(statusCode).send({ error: toErrorMessage(error) });
}

function getTriggerBody(body: unknown): TriggerBody {
  if (!body || typeof body !== 'object') {
    return {};
  }

  const maybePrompt = (body as Record<string, unknown>).prompt;

  if (maybePrompt === undefined) {
    return {};
  }

  if (typeof maybePrompt !== 'string') {
    throw new Error('请求体字段 prompt 必须是字符串');
  }

  return { prompt: maybePrompt };
}

export async function createServer(options: CreateServerOptions): Promise<FastifyInstance> {
  const app = fastify({
    logger: false,
  });

  await app.register(websocket);

  app.setErrorHandler((error, request, reply) => {
    const message = toErrorMessage(error);
    options.logger.error('API 请求失败: %s %s, 错误: %s', request.method, request.url, message);
    void reply.status(500).send({ error: message });
  });

  app.setNotFoundHandler((request, reply) => {
    options.logger.warn('未命中路由: %s %s', request.method, request.url);
    void reply.status(404).send({ error: '路由不存在' });
  });

  app.get('/api/status', async () => {
    return {
      status: 'running',
      uptime: process.uptime(),
      tasks: options.runner.getTaskStatus().length,
    };
  });

  app.get('/api/tasks', async () => {
    return options.runner.getTaskStatus();
  });

  app.post<{ Params: NameParams }>(
    '/api/tasks/:name/trigger',
    async (
      request: FastifyRequest<{ Params: NameParams }>,
      reply: FastifyReply,
    ) => {
      try {
        const body = getTriggerBody(request.body);
        const execution = await options.runner.executeTask(request.params.name, body);
        return execution;
      } catch (error) {
        return replyError(reply, 400, error);
      }
    },
  );

  app.get<{ Params: NameParams }>(
    '/api/tasks/:name/logs',
    async (request: FastifyRequest<{ Params: NameParams }>) => {
      return options.runner.getHistory(request.params.name);
    },
  );

  app.get('/api/memory', async (_request, reply) => {
    if (!options.memoryProvider) {
      return replyError(reply, 503, '记忆模块未启用');
    }

    try {
      return await options.memoryProvider.getAll();
    } catch (error) {
      return replyError(reply, 500, error);
    }
  });

  app.delete<{ Params: MemoryParams }>(
    '/api/memory/:id',
    async (request: FastifyRequest<{ Params: MemoryParams }>, reply: FastifyReply) => {
      if (!options.memoryProvider) {
        return replyError(reply, 503, '记忆模块未启用');
      }

      try {
        const deleted = await options.memoryProvider.delete(request.params.id);

        if (!deleted) {
          return replyError(reply, 404, '记忆不存在');
        }

        return { success: true };
      } catch (error) {
        return replyError(reply, 500, error);
      }
    },
  );

  app.post<{ Params: NameParams }>(
    '/api/webhook/:name',
    async (request: FastifyRequest<{ Params: NameParams }>, reply: FastifyReply) => {
      try {
        const execution = await options.runner.executeTask(request.params.name);
        return execution;
      } catch (error) {
        return replyError(reply, 500, error);
      }
    },
  );

  app.get(
    '/ws',
    { websocket: true },
    async (socket) => {
      const register = (event: TaskRunnerEvent) => {
        const handler = (execution: TaskExecution) => {
          const payload: WsMessage = {
            type: event,
            data: execution,
            timestamp: Date.now(),
          };

          try {
            socket.send(JSON.stringify(payload));
          } catch {
            // 客户端可能已断开，忽略发送异常。
          }
        };

        options.runner.on(event, handler);
        return handler;
      };

      const startedHandler = register('taskStarted');
      const completedHandler = register('taskCompleted');
      const failedHandler = register('taskFailed');

      socket.on('close', () => {
        options.runner.off('taskStarted', startedHandler);
        options.runner.off('taskCompleted', completedHandler);
        options.runner.off('taskFailed', failedHandler);
      });
    },
  );

  return app;
}
