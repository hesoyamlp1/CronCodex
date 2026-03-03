import chokidar, { type FSWatcher } from 'chokidar';

const DEFAULT_DEBOUNCE_MS = 1000;

interface EventWatchRegistration {
  watcher: FSWatcher;
  timer: NodeJS.Timeout | null;
  debounceMs: number;
}

export class EventScheduler {
  private readonly watches = new Map<string, EventWatchRegistration>();

  constructor(private readonly onTrigger: (taskName: string) => void) {}

  /** 注册文件监听事件 */
  registerFileWatch(taskName: string, path: string, debounceMs = DEFAULT_DEBOUNCE_MS): void {
    this.unregister(taskName);

    const watcher = chokidar.watch(path, {
      ignoreInitial: true,
      persistent: true,
    });

    const registration: EventWatchRegistration = {
      watcher,
      timer: null,
      debounceMs: this.normalizeDebounce(debounceMs),
    };

    const trigger = (): void => {
      if (registration.timer) {
        clearTimeout(registration.timer);
      }

      registration.timer = globalThis.setTimeout(() => {
        registration.timer = null;
        this.onTrigger(taskName);
      }, registration.debounceMs);
    };

    watcher.on('add', trigger);
    watcher.on('change', trigger);
    watcher.on('unlink', trigger);

    this.watches.set(taskName, registration);
  }

  /** 注销事件 */
  unregister(taskName: string): void {
    const registration = this.watches.get(taskName);
    if (!registration) {
      return;
    }

    if (registration.timer) {
      clearTimeout(registration.timer);
    }

    void registration.watcher.close();
    this.watches.delete(taskName);
  }

  /** 停止所有 */
  async stopAll(): Promise<void> {
    const closeTasks: Array<Promise<void>> = [];

    for (const registration of this.watches.values()) {
      if (registration.timer) {
        clearTimeout(registration.timer);
      }

      closeTasks.push(registration.watcher.close());
    }

    this.watches.clear();
    await Promise.all(closeTasks);
  }

  private normalizeDebounce(value: number): number {
    if (!Number.isFinite(value) || value <= 0) {
      return DEFAULT_DEBOUNCE_MS;
    }

    return Math.floor(value);
  }
}
