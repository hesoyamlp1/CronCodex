"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type StatusResponse = {
  status: string;
  uptime: number;
  tasks: number;
};

type Task = {
  name: string;
  enabled: boolean;
  nextRun: string | null;
  running: boolean;
};

type TaskExecution = {
  id?: string;
  taskName?: string;
  status?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  message?: string;
  result?: string;
  [key: string]: unknown;
};

type MemoryEntry = {
  id: string;
  taskName?: string;
  content?: string;
  createdAt?: string;
  timestamp?: string;
  [key: string]: unknown;
};

type WsEvent = {
  type: string;
  data: unknown;
  timestamp?: string;
};

type ConnectionState = "connected" | "disconnected" | "reconnecting";
type TriggerType = "cron" | "event" | "manual";

const initialStatus: StatusResponse = {
  status: "unknown",
  uptime: 0,
  tasks: 0,
};

function formatDuration(totalSeconds: number) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return "0m";
  }

  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const segments = [
    days > 0 ? `${days}d` : null,
    hours > 0 || days > 0 ? `${hours}h` : null,
    `${minutes}m`,
  ].filter(Boolean);

  return segments.join(" ");
}

function formatDateTime(value?: string | null) {
  if (!value) {
    return "暂无";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function inferTriggerType(name: string): TriggerType {
  const lowerName = name.toLowerCase();

  if (lowerName.includes("cron") || lowerName.includes("schedule") || lowerName.includes("timer")) {
    return "cron";
  }

  if (lowerName.includes("event") || lowerName.includes("webhook") || lowerName.includes("listener")) {
    return "event";
  }

  return "manual";
}

function getExecutionLabel(execution: TaskExecution) {
  return (
    (typeof execution.status === "string" && execution.status) ||
    (typeof execution.result === "string" && execution.result) ||
    (typeof execution.message === "string" && execution.message) ||
    "已记录"
  );
}

export default function DashboardPage() {
  const [status, setStatus] = useState<StatusResponse>(initialStatus);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [memoryEntries, setMemoryEntries] = useState<MemoryEntry[]>([]);
  const [taskLogs, setTaskLogs] = useState<Record<string, TaskExecution[]>>({});
  const [expandedTask, setExpandedTask] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("disconnected");
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionMessage, setActionMessage] = useState<string>("");
  const [pendingTask, setPendingTask] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchJson = useCallback(async <T,>(input: RequestInfo | URL, init?: RequestInit): Promise<T> => {
    const response = await fetch(input, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Request failed: ${response.status}`);
    }

    if (response.status === 204) {
      return null as T;
    }

    return (await response.json()) as T;
  }, []);

  const loadStatus = useCallback(async () => {
    const data = await fetchJson<StatusResponse>("/api/status");
    setStatus(data);
  }, [fetchJson]);

  const loadTasks = useCallback(async () => {
    const data = await fetchJson<Task[]>("/api/tasks");
    setTasks(Array.isArray(data) ? data : []);
  }, [fetchJson]);

  const loadMemory = useCallback(async () => {
    const data = await fetchJson<MemoryEntry[]>("/api/memory");
    setMemoryEntries(Array.isArray(data) ? data : []);
  }, [fetchJson]);

  const loadTaskLogs = useCallback(
    async (taskName: string) => {
      const data = await fetchJson<TaskExecution[]>(`/api/tasks/${encodeURIComponent(taskName)}/logs`);
      setTaskLogs((current) => ({
        ...current,
        [taskName]: Array.isArray(data) ? data : [],
      }));
    },
    [fetchJson],
  );

  const refreshAll = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }

      try {
        await Promise.all([loadStatus(), loadTasks(), loadMemory()]);
        if (expandedTask) {
          await loadTaskLogs(expandedTask);
        }
      } catch (error) {
        setActionMessage(error instanceof Error ? error.message : "数据加载失败");
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [expandedTask, loadMemory, loadStatus, loadTaskLogs, loadTasks],
  );

  const scheduleRefresh = useCallback(
    (delay = 400) => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }

      refreshTimerRef.current = setTimeout(() => {
        void refreshAll({ silent: true });
      }, delay);
    },
    [refreshAll],
  );

  useEffect(() => {
    void refreshAll();

    const poller = setInterval(() => {
      void refreshAll({ silent: true });
    }, 30000);

    return () => {
      clearInterval(poller);
    };
  }, [refreshAll]);

  useEffect(() => {
    let cancelled = false;

    const connect = () => {
      if (cancelled) {
        return;
      }

      setConnectionState((current) => (current === "connected" ? current : "reconnecting"));

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//localhost:3000/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (cancelled) {
          socket.close();
          return;
        }

        setConnectionState("connected");
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as WsEvent;
          if (payload.type) {
            setActionMessage(`实时事件：${payload.type}`);
          }
        } catch {
          setActionMessage("收到实时更新");
        }

        scheduleRefresh(250);
      };

      socket.onerror = () => {
        setConnectionState("reconnecting");
      };

      socket.onclose = () => {
        if (cancelled) {
          return;
        }

        setConnectionState("disconnected");
        reconnectTimerRef.current = setTimeout(() => {
          connect();
        }, 2000);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [scheduleRefresh]);

  const activeTaskCount = useMemo(() => tasks.filter((task) => task.running).length, [tasks]);

  const handleToggleTask = useCallback(
    async (taskName: string) => {
      const nextTask = expandedTask === taskName ? null : taskName;
      setExpandedTask(nextTask);

      if (nextTask) {
        try {
          await loadTaskLogs(taskName);
        } catch (error) {
          setActionMessage(error instanceof Error ? error.message : "日志加载失败");
        }
      }
    },
    [expandedTask, loadTaskLogs],
  );

  const handleTriggerTask = useCallback(
    async (taskName: string) => {
      setPendingTask(taskName);
      setActionMessage("");

      try {
        const execution = await fetchJson<TaskExecution>(`/api/tasks/${encodeURIComponent(taskName)}/trigger`, {
          method: "POST",
        });

        setTaskLogs((current) => ({
          ...current,
          [taskName]: [execution, ...(current[taskName] ?? [])],
        }));
        setActionMessage(`任务 ${taskName} 已触发`);
        await refreshAll({ silent: true });
      } catch (error) {
        setActionMessage(error instanceof Error ? error.message : "触发任务失败");
      } finally {
        setPendingTask(null);
      }
    },
    [fetchJson, refreshAll],
  );

  const handleDeleteMemory = useCallback(
    async (entryId: string) => {
      setPendingDeleteId(entryId);
      setActionMessage("");

      try {
        await fetchJson<{ success: boolean }>(`/api/memory/${encodeURIComponent(entryId)}`, {
          method: "DELETE",
        });
        setMemoryEntries((current) => current.filter((entry) => entry.id !== entryId));
        setActionMessage("记忆已删除");
      } catch (error) {
        setActionMessage(error instanceof Error ? error.message : "删除记忆失败");
      } finally {
        setPendingDeleteId(null);
      }
    },
    [fetchJson],
  );

  return (
    <div className="dashboard-shell">
      <div className="dashboard-backdrop" />
      <div className="dashboard-grid">
        <header className="topbar card">
          <div className="brand-block">
            <div className="brand-mark">CC</div>
            <div>
              <p className="eyebrow">Automation Control</p>
              <h1>CronCodex</h1>
            </div>
          </div>
          <div className="topbar-right">
            <div className={`connection-pill ${connectionState}`}>
              <span className="connection-dot" />
              <span>{connectionState === "connected" ? "已连接" : connectionState === "reconnecting" ? "重连中" : "已断开"}</span>
            </div>
            <button className="ghost-button" type="button" onClick={() => void refreshAll({ silent: true })}>
              {isRefreshing ? "刷新中..." : "刷新数据"}
            </button>
          </div>
        </header>

        <main className="content-stack">
          <section className="stats-grid">
            <article className="card stat-card status-card">
              <div className="stat-head">
                <span className="eyebrow">系统状态</span>
                <span className={`status-badge ${status.status === "running" ? "live" : "idle"}`}>
                  <span className="pulse-dot" />
                  {status.status || "unknown"}
                </span>
              </div>
              <strong>{status.status === "running" ? "运行中" : "已停止"}</strong>
              <p>WebSocket 与接口状态会在这里同步显示。</p>
            </article>

            <article className="card stat-card">
              <span className="eyebrow">运行时长</span>
              <strong>{formatDuration(status.uptime)}</strong>
              <p>按天 / 小时 / 分钟格式展示。</p>
            </article>

            <article className="card stat-card">
              <span className="eyebrow">任务总数</span>
              <strong>{status.tasks || tasks.length}</strong>
              <p>来自后端状态接口与任务列表交叉校验。</p>
            </article>

            <article className="card stat-card">
              <span className="eyebrow">活跃任务</span>
              <strong>{activeTaskCount}</strong>
              <p>当前正在执行的任务数量。</p>
            </article>
          </section>

          <section className="card section-card">
            <div className="section-head">
              <div>
                <p className="eyebrow">Task Center</p>
                <h2>任务列表</h2>
              </div>
              <span className="muted-note">点击任务名可展开执行历史</span>
            </div>

            <div className="task-table-wrap">
              <div className="task-table task-table-head">
                <span>任务</span>
                <span>触发类型</span>
                <span>状态</span>
                <span>下次执行</span>
                <span>执行中</span>
                <span>操作</span>
              </div>

              {tasks.length === 0 && !isLoading ? (
                <div className="empty-state">当前没有任务数据。</div>
              ) : null}

              {tasks.map((task) => {
                const triggerType = inferTriggerType(task.name);
                const logs = taskLogs[task.name] ?? [];
                const isExpanded = expandedTask === task.name;

                return (
                  <div className="task-row-group" key={task.name}>
                    <div className="task-table task-row">
                      <button className="task-name-button" type="button" onClick={() => void handleToggleTask(task.name)}>
                        <span>{task.name}</span>
                        <span className={`chevron ${isExpanded ? "open" : ""}`}>⌄</span>
                      </button>
                      <span>
                        <span className={`badge badge-${triggerType}`}>{triggerType}</span>
                      </span>
                      <span>
                        <span className={`badge ${task.enabled ? "badge-success" : "badge-muted"}`}>
                          {task.enabled ? "enabled" : "disabled"}
                        </span>
                      </span>
                      <span className="mono-text">{formatDateTime(task.nextRun)}</span>
                      <span>
                        {task.running ? (
                          <span className="running-indicator">
                            <span className="spinner" />
                            运行中
                          </span>
                        ) : (
                          <span className="muted-note">空闲</span>
                        )}
                      </span>
                      <span>
                        <button
                          className="primary-button"
                          type="button"
                          disabled={pendingTask === task.name}
                          onClick={() => void handleTriggerTask(task.name)}
                        >
                          {pendingTask === task.name ? "触发中..." : "触发"}
                        </button>
                      </span>
                    </div>

                    {isExpanded ? (
                      <div className="log-panel">
                        {logs.length === 0 ? (
                          <div className="empty-state compact">暂无执行历史。</div>
                        ) : (
                          logs.map((execution, index) => (
                            <div className="log-item" key={execution.id ?? `${task.name}-${index}`}>
                              <div>
                                <strong>{getExecutionLabel(execution)}</strong>
                                <p>
                                  开始：{formatDateTime(execution.startedAt as string | undefined)}
                                  {execution.finishedAt ? ` 结束：${formatDateTime(execution.finishedAt as string)}` : ""}
                                </p>
                              </div>
                              <span className="mono-text">
                                {typeof execution.durationMs === "number"
                                  ? `${Math.round(execution.durationMs)} ms`
                                  : formatDateTime((execution.timestamp as string | undefined) ?? null)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card section-card">
            <div className="section-head">
              <div>
                <p className="eyebrow">Memory Store</p>
                <h2>记忆管理</h2>
              </div>
              <span className="muted-note">保留最近同步的记忆条目</span>
            </div>

            <div className="memory-list">
              {memoryEntries.length === 0 && !isLoading ? <div className="empty-state">当前没有记忆数据。</div> : null}

              {memoryEntries.map((entry) => (
                <article className="memory-item" key={entry.id}>
                  <div className="memory-main">
                    <div className="memory-meta-row">
                      <span className="badge badge-event">{entry.taskName || "未知任务"}</span>
                      <span className="mono-text">{formatDateTime((entry.createdAt as string | undefined) ?? (entry.timestamp as string | undefined) ?? null)}</span>
                    </div>
                    <p>{entry.content ? String(entry.content).slice(0, 180) : "无内容"}</p>
                  </div>
                  <button
                    className="danger-button"
                    type="button"
                    disabled={pendingDeleteId === entry.id}
                    onClick={() => void handleDeleteMemory(entry.id)}
                  >
                    {pendingDeleteId === entry.id ? "删除中..." : "删除"}
                  </button>
                </article>
              ))}
            </div>
          </section>
        </main>

        <footer className="status-strip">
          <span>{isLoading ? "正在加载数据..." : "数据已就绪"}</span>
          <span>{actionMessage || "等待新的实时事件"}</span>
        </footer>
      </div>
    </div>
  );
}
