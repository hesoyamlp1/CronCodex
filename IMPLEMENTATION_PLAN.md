# CronCodex — 本地 Codex 自动化调度系统

TypeScript 全栈：Codex 任务调度（cron / 事件驱动 / 手动）+ 长期记忆 + Web Dashboard。

## 系统架构

```mermaid
graph TD
    subgraph Frontend ["Dashboard (Next.js)"]
        UI[任务管理 / 执行日志 / Memory]
    end

    subgraph Backend ["核心引擎"]
        API[REST API + WebSocket]
        CONFIG[ConfigLoader - YAML + Zod]
        
        subgraph Triggers ["触发器"]
            CRON[Cron 定时]
            EVENT[事件驱动]
            MANUAL[手动/API]
        end
        
        RUNNER[TaskRunner]
        MEMORY[Memory 记忆层]
        CODEX[CodexClient]
        LOG[Logger]
    end

    subgraph External ["外部"]
        SDK["@openai/codex-sdk"]
        EXEC["codex exec"]
    end

    UI -->|HTTP / WS| API
    API --> CONFIG
    CONFIG --> Triggers
    Triggers -->|触发| RUNNER
    RUNNER --> CODEX & MEMORY & LOG
    CODEX --> SDK & EXEC
```

## 技术栈

| 层 | 技术 |
|---|---|
| 核心 | TypeScript 5.x, Node.js 18+, ESM |
| Codex 集成 | `@openai/codex-sdk` (SDK) + `codex exec` (CLI) |
| Cron | `croner` |
| 事件 | `chokidar` (文件监听) |
| 配置 | `yaml` + `zod` |
| API | `fastify` + `@fastify/websocket` |
| 记忆 | File (默认) / Mem0 / ChromaDB (可选) |
| 前端 | Next.js (App Router) |

## 配置结构 (YAML + Zod 校验)

```yaml
codex:
  mode: sdk          # sdk | exec
  model: null        # 模型覆盖
  sandbox: workspace-write
  approvalPolicy: never
  cwd: .

memory:
  enabled: true
  provider: file     # file | mem0 | chromadb
  config: {}

tasks:
  - name: daily-review
    trigger:
      type: cron
      cron: "0 9 * * *"    # 每天 9 点
    prompt: "Review yesterday's changes and summarize"
    useMemory: true
    continueThread: false

  - name: lint-on-change
    trigger:
      type: event
      event:
        source: file-watch
        path: ./src
    prompt: "Lint and fix the recently changed files"

  - name: manual-deploy
    trigger:
      type: manual
    prompt: "Run deployment checklist"

server:
  enabled: true
  port: 3000
  host: localhost

logging:
  level: info
  dir: ./logs
  retainDays: 30
```

## 模块详细设计

### Codex Client (`src/codex/client.ts`)
- **SDK 模式**：`new Codex()` → `startThread()` → `run(prompt)`，支持 `resumeThread(threadId)`
- **Exec 模式**：`spawn('codex', ['exec', ...])` → `--json` JSONL 流 / `--output-schema`
- 错误重试（3 次指数退避）、超时处理、线程 ID 持久化

### 调度器
- **Cron** (`src/scheduler/cron.ts`)：`croner` 注册/销毁，时区支持，并发控制
- **事件** (`src/scheduler/event.ts`)：chokidar 文件监听 + Webhook 路由，防抖
- **手动** (`src/scheduler/manual.ts`)：`triggerTask(name, overrides?)`

### TaskRunner (`src/scheduler/runner.ts`)
所有触发器的统一执行入口：
1. 检查 enabled + 并发限制
2. 若 `useMemory` → 搜索相关记忆注入 prompt
3. 调用 CodexClient
4. 若 `useMemory` → 保存结果到记忆
5. 写日志 + WebSocket 广播

### Memory (`src/memory/`)
- 统一接口：`search()` / `add()` / `getAll()` / `delete()`
- `file.ts`：JSON 存储，零依赖（默认）
- `mem0.ts` / `chromadb.ts`：可选适配器

### API Server (`src/server/index.ts`)

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/status` | 系统运行状态 |
| GET | `/api/tasks` | 任务列表 + 下次触发 |
| POST | `/api/tasks/:name/trigger` | 手动触发 |
| GET | `/api/tasks/:name/logs` | 执行历史 |
| GET | `/api/memory` | 记忆列表 |
| DELETE | `/api/memory/:id` | 删除记忆 |
| POST | `/api/webhook/:name` | Webhook 触发 |
| WS | `/ws` | 实时事件 |

### CLI (`src/index.ts`)
- `croncodex start [--config]` — 启动
- `croncodex run <task>` — 手动执行
- `croncodex list` — 列出任务
- `croncodex init` — 生成配置

## 目录结构

```
CronCodex/
├── docs/                    # Codex 官方文档 + 此计划
├── croncodex.example.yaml
├── package.json
├── tsconfig.json
├── dashboard/               # Next.js
└── src/
    ├── index.ts
    ├── config/
    │   ├── schema.ts
    │   └── loader.ts
    ├── codex/
    │   ├── client.ts
    │   └── types.ts
    ├── scheduler/
    │   ├── cron.ts
    │   ├── event.ts
    │   ├── manual.ts
    │   └── runner.ts
    ├── memory/
    │   ├── provider.ts
    │   ├── file.ts
    │   ├── mem0.ts
    │   └── chromadb.ts
    ├── server/
    │   └── index.ts
    └── utils/
        └── logger.ts
```

## 分阶段实施

| Phase | 内容 | 产出 |
|-------|------|------|
| **1** | 核心引擎 | 配置 + Codex Client + 调度器 + Memory + CLI |
| **2** | API Server | REST API + WebSocket + Webhook |
| **3** | Dashboard | Next.js 前端界面 |
