import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { MemoryEntry, MemoryProvider, MemorySearchOptions } from './provider.js';

interface FileMemoryProviderConfig {
  dir?: string;
}

interface MemoryStore {
  entries: MemoryEntry[];
}

const DEFAULT_MEMORY_DIR = './.croncodex/memory';
const MEMORY_FILENAME = 'memory.json';

function normalizeLimit(limit?: number): number {
  if (!Number.isFinite(limit) || (limit ?? 0) <= 0) {
    return 10;
  }

  return Math.floor(limit as number);
}

function sortByNewest(entries: MemoryEntry[]): MemoryEntry[] {
  return [...entries].sort((a, b) => b.timestamp - a.timestamp);
}

export class FileMemoryProvider implements MemoryProvider {
  private readonly dir: string;
  private readonly filePath: string;

  constructor(config: FileMemoryProviderConfig = {}) {
    this.dir = resolve(config.dir ?? DEFAULT_MEMORY_DIR);
    this.filePath = resolve(this.dir, MEMORY_FILENAME);
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });

    try {
      await readFile(this.filePath, 'utf8');
    } catch {
      await this.writeStore({ entries: [] });
    }
  }

  async search(options: MemorySearchOptions): Promise<MemoryEntry[]> {
    const store = await this.readStore();
    const normalizedQuery = options.query?.trim().toLowerCase();
    const normalizedTaskName = options.taskName?.trim();
    const limit = normalizeLimit(options.limit);

    const filtered = store.entries.filter((entry) => {
      if (normalizedTaskName && entry.taskName !== normalizedTaskName) {
        return false;
      }

      if (!normalizedQuery) {
        return true;
      }

      const matchContent = entry.content.toLowerCase().includes(normalizedQuery);
      const matchTaskName = entry.taskName.toLowerCase().includes(normalizedQuery);
      return matchContent || matchTaskName;
    });

    return sortByNewest(filtered).slice(0, limit);
  }

  async add(entry: Omit<MemoryEntry, 'id' | 'timestamp'>): Promise<MemoryEntry> {
    const store = await this.readStore();
    const newEntry: MemoryEntry = {
      ...entry,
      id: randomUUID(),
      timestamp: Date.now(),
    };

    store.entries.push(newEntry);
    await this.writeStore(store);
    return newEntry;
  }

  async getAll(taskName?: string): Promise<MemoryEntry[]> {
    const store = await this.readStore();
    const normalizedTaskName = taskName?.trim();

    const filtered = normalizedTaskName
      ? store.entries.filter((entry) => entry.taskName === normalizedTaskName)
      : store.entries;

    return sortByNewest(filtered);
  }

  async delete(id: string): Promise<boolean> {
    const store = await this.readStore();
    const nextEntries = store.entries.filter((entry) => entry.id !== id);

    if (nextEntries.length === store.entries.length) {
      return false;
    }

    await this.writeStore({ entries: nextEntries });
    return true;
  }

  private async readStore(): Promise<MemoryStore> {
    await this.init();

    const content = await readFile(this.filePath, 'utf8');

    try {
      const parsed = JSON.parse(content) as Partial<MemoryStore>;
      if (!Array.isArray(parsed.entries)) {
        return { entries: [] };
      }

      return {
        entries: parsed.entries.filter((entry): entry is MemoryEntry => this.isMemoryEntry(entry)),
      };
    } catch {
      return { entries: [] };
    }
  }

  private async writeStore(store: MemoryStore): Promise<void> {
    await mkdir(this.dir, { recursive: true });

    const tempFilePath = `${this.filePath}.tmp`;
    const payload = `${JSON.stringify({ entries: store.entries }, null, 2)}\n`;

    await writeFile(tempFilePath, payload, 'utf8');
    await rename(tempFilePath, this.filePath);
  }

  private isMemoryEntry(value: unknown): value is MemoryEntry {
    if (typeof value !== 'object' || value === null) {
      return false;
    }

    const entry = value as Partial<MemoryEntry>;

    if (
      typeof entry.id !== 'string' ||
      typeof entry.taskName !== 'string' ||
      typeof entry.content !== 'string' ||
      typeof entry.timestamp !== 'number'
    ) {
      return false;
    }

    if (entry.metadata !== undefined) {
      return typeof entry.metadata === 'object' && entry.metadata !== null;
    }

    return true;
  }
}
