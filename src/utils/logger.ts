import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  type WriteStream,
} from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LoggerConfig {
  level: string;
  dir: string;
  retainDays: number;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const LEVEL_LABEL: Record<LogLevel, string> = {
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARN',
  error: 'ERROR',
};

const LEVEL_COLOR: Record<LogLevel, string> = {
  debug: '\x1b[36m',
  info: '\x1b[32m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
};

const COLOR_RESET = '\x1b[0m';

function normalizeLevel(level: string): LogLevel {
  const normalized = level.toLowerCase();
  if (normalized === 'debug' || normalized === 'info' || normalized === 'warn' || normalized === 'error') {
    return normalized;
  }
  return 'info';
}

function toDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export class Logger {
  private level: LogLevel;
  private dir: string;
  private retainDays: number;
  private currentDayKey: string | null = null;
  private currentStream: WriteStream | null = null;

  constructor(config: LoggerConfig) {
    this.level = normalizeLevel(config.level);
    this.dir = path.resolve(config.dir);
    this.retainDays = Number.isFinite(config.retainDays) && config.retainDays > 0 ? Math.floor(config.retainDays) : 30;
    this.ensureLogDir();
    this.cleanupOldLogs();
  }

  debug(message: unknown, ...args: unknown[]): void {
    this.log('debug', message, ...args);
  }

  info(message: unknown, ...args: unknown[]): void {
    this.log('info', message, ...args);
  }

  warn(message: unknown, ...args: unknown[]): void {
    this.log('warn', message, ...args);
  }

  error(message: unknown, ...args: unknown[]): void {
    this.log('error', message, ...args);
  }

  private shouldLog(level: LogLevel): boolean {
    return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[this.level];
  }

  private ensureLogDir(): void {
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
    }
  }

  private getLogFilePath(now: Date): string {
    const filename = `croncodex-${toDayKey(now)}.log`;
    return path.join(this.dir, filename);
  }

  private rotateStreamIfNeeded(now: Date): WriteStream {
    const dayKey = toDayKey(now);
    if (this.currentStream && this.currentDayKey === dayKey) {
      return this.currentStream;
    }

    if (this.currentStream) {
      this.currentStream.end();
      this.currentStream = null;
    }

    const stream = createWriteStream(this.getLogFilePath(now), {
      flags: 'a',
      encoding: 'utf8',
    });
    stream.on('error', (err) => {
      this.reportWriteError(new Date().toISOString(), err);
    });

    this.currentStream = stream;
    this.currentDayKey = dayKey;
    return stream;
  }

  private reportWriteError(timestamp: string, err: unknown): void {
    const errText = err instanceof Error ? err.message : String(err);
    console.error(
      `${LEVEL_COLOR.error}[${timestamp}] [ERROR] Failed to write log file: ${errText}${COLOR_RESET}`,
    );
  }

  private cleanupOldLogs(): void {
    const now = Date.now();
    const maxAgeMs = this.retainDays * 24 * 60 * 60 * 1000;

    for (const entry of readdirSync(this.dir)) {
      if (!entry.startsWith('croncodex-') || !entry.endsWith('.log')) {
        continue;
      }

      const filePath = path.join(this.dir, entry);
      try {
        const stats = statSync(filePath);
        if (!stats.isFile()) {
          continue;
        }
        if (now - stats.mtimeMs > maxAgeMs) {
          unlinkSync(filePath);
        }
      } catch {
        // 忽略单个文件异常，避免影响日志主流程。
      }
    }
  }

  private log(level: LogLevel, message: unknown, ...args: unknown[]): void {
    if (!this.shouldLog(level)) {
      return;
    }

    const now = new Date();
    const timestamp = now.toISOString();
    const text = format(message as never, ...args);
    const line = `[${timestamp}] [${LEVEL_LABEL[level]}] ${text}`;
    const coloredLine = `${LEVEL_COLOR[level]}${line}${COLOR_RESET}`;

    if (level === 'error') {
      console.error(coloredLine);
    } else if (level === 'warn') {
      console.warn(coloredLine);
    } else {
      console.log(coloredLine);
    }

    try {
      const stream = this.rotateStreamIfNeeded(now);
      stream.write(`${line}\n`, 'utf8', (err) => {
        if (err) {
          this.reportWriteError(timestamp, err);
        }
      });
    } catch (err) {
      this.reportWriteError(timestamp, err);
    }
  }
}

export function createLogger(config: LoggerConfig): Logger {
  return new Logger(config);
}
