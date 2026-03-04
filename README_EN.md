# CronCodex

> 🤖 A local automated task scheduling system powered by [OpenAI Codex](https://github.com/openai/codex)

[中文文档](./README.md)

CronCodex lets you define automated tasks in YAML and execute them via Codex using cron schedules, file watchers, or manual triggers. Perfect for code reviews, lint fixes, deployment checklists, and more — all observable through a REST API, WebSocket events, and a Next.js Dashboard.

## ✨ Features

- **🕐 Multiple Triggers** — Cron scheduling / file watching / webhooks / manual execution
- **🔀 Dual Codex Mode** — SDK (`@openai/codex-sdk`) and CLI (`codex exec`) support
- **🧠 Long-term Memory** — Automatically stores task outputs and injects them as context in future runs
- **🔄 Thread Continuation** — Reuse Codex conversation threads to maintain context
- **📊 Dashboard** — Dark-themed Next.js dashboard with real-time task monitoring
- **🔌 REST API** — Full HTTP API for integration with other systems
- **📡 WebSocket** — Real-time task execution event streaming
- **⚡ Concurrency Control** — Per-task configurable concurrency limits

## 📦 Installation

```bash
npm install
npm run build
```

## 🚀 Quick Start

### 1. Generate Config

```bash
node dist/index.js init
```

This creates a `croncodex.yaml` with detailed comments in the current directory.

### 2. Edit Configuration

```yaml
codex:
  mode: sdk
  sandbox: workspace-write
  approvalPolicy: never

tasks:
  - name: daily-review
    enabled: true
    trigger:
      type: cron
      cron: "0 9 * * *"
      timezone: Asia/Shanghai
    prompt: "Review yesterday's changes and summarize key risks."
    useMemory: true

  - name: lint-on-change
    enabled: true
    trigger:
      type: event
      event:
        source: file-watch
        path: ./src
    prompt: "Lint and fix the recently changed files."
```

### 3. Start the Engine

```bash
node dist/index.js start
```

> Codex handles its own authentication and configuration — CronCodex does not require any additional setup.

### 4. Start Dashboard (Optional)

```bash
cd dashboard
npm install
PORT=3001 npm run dev
```

Open `http://localhost:3001` in your browser.

## 📋 CLI Commands

| Command | Description |
|---------|-------------|
| `croncodex start [--config <path>]` | Start the scheduling engine |
| `croncodex run <task> [--prompt <p>]` | Manually execute a specific task |
| `croncodex list [--config <path>]` | List all configured tasks |
| `croncodex init` | Generate example configuration file |

## 🔌 API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/status` | System status (uptime, task count) |
| GET | `/api/tasks` | Task list with trigger types and next run times |
| POST | `/api/tasks/:name/trigger` | Manually trigger a task |
| GET | `/api/tasks/:name/logs` | Task execution history |
| GET | `/api/memory` | List all memory entries |
| DELETE | `/api/memory/:id` | Delete a memory entry |
| POST | `/api/webhook/:name` | Webhook trigger |
| WS | `/ws` | Real-time event stream |

### WebSocket Message Format

```json
{
  "type": "taskStarted | taskCompleted | taskFailed",
  "data": {
    "taskName": "daily-review",
    "startedAt": 1709500000000,
    "status": "running"
  },
  "timestamp": 1709500000000
}
```

## 🏗 Project Structure

```
src/
├── index.ts              # CLI entry point (commander)
├── config/
│   ├── schema.ts          # Zod config schema with defaults
│   └── loader.ts          # YAML config loader & validator
├── codex/
│   ├── types.ts           # Type definitions
│   └── client.ts          # Dual-mode Codex client (SDK + exec)
├── scheduler/
│   ├── cron.ts            # Cron scheduling (croner)
│   ├── event.ts           # File watching (chokidar)
│   ├── manual.ts          # Manual trigger
│   └── runner.ts          # TaskRunner execution engine
├── memory/
│   ├── provider.ts        # MemoryProvider interface
│   └── file.ts            # JSON file-based storage
├── server/
│   └── index.ts           # Fastify REST + WebSocket server
└── utils/
    └── logger.ts          # Logger with daily rotation
dashboard/                 # Next.js Dashboard
```

## ⚙️ Configuration

See [`croncodex.example.yaml`](./croncodex.example.yaml) for a fully commented example.

### Trigger Types

| Type | Description | Config |
|------|-------------|--------|
| `cron` | Cron expression scheduling | `cron: "0 9 * * *"`, `timezone: Asia/Shanghai` |
| `event` (file-watch) | File system change monitoring | `event.source: file-watch`, `event.path: ./src` |
| `event` (webhook) | HTTP webhook trigger | `event.source: webhook`, `event.route: /webhook/demo` |
| `manual` | Manual-only execution | No additional config |

### Codex Modes

| Mode | Description |
|------|-------------|
| `sdk` | Via `@openai/codex-sdk` npm package (recommended) |
| `exec` | Via local `codex` CLI binary (requires separate installation) |

### Memory

When `useMemory: true`, task outputs are stored and injected as context in future executions. The default provider stores entries as JSON files in `.croncodex/memory/`.

## 🛠 Tech Stack

- **TypeScript** + **ESM** — Type-safe modular architecture
- **Zod** — Runtime config validation
- **croner** — Lightweight cron scheduler
- **chokidar** — Cross-platform file watcher
- **Fastify** — High-performance HTTP server
- **@fastify/websocket** — WebSocket support
- **Next.js 16** — Dashboard frontend
- **commander** — CLI framework

## 📄 License

MIT
