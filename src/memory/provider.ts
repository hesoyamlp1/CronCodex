export interface MemoryEntry {
  id: string;
  taskName: string;
  content: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

export interface MemorySearchOptions {
  query?: string;
  taskName?: string;
  limit?: number;
}

export interface MemoryProvider {
  /** 搜索相关记忆 */
  search(options: MemorySearchOptions): Promise<MemoryEntry[]>;

  /** 添加记忆 */
  add(entry: Omit<MemoryEntry, 'id' | 'timestamp'>): Promise<MemoryEntry>;

  /** 获取全部记忆 */
  getAll(taskName?: string): Promise<MemoryEntry[]>;

  /** 删除记忆 */
  delete(id: string): Promise<boolean>;

  /** 初始化 */
  init(): Promise<void>;
}
