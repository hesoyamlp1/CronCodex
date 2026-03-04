# CronCodex

> 🤖 基于 [OpenAI Codex](https://github.com/openai/codex) 的本地自动化任务调度系统

[English](./README_EN.md)

CronCodex 允许你用 YAML 定义自动化任务，通过 cron 定时、文件监听或手动触发的方式，调用 Codex 来执行代码审查、lint 修复、部署检查等工作。所有执行结果可通过 REST API 和 WebSocket 实时查看，并配有 Next.js Dashboard。

![Dashboard 截图](https://raw.githubusercontent.com/your-repo/croncodex/main/docs/dashboard.png)

## ✨ 特性

- **🕐 多种触发方式** — Cron 定时调度 / 文件变更监听 / Webhook / 手动触发
- **🔀 双模式 Codex** — 支持 SDK (`@openai/codex-sdk`) 和 CLI (`codex exec`) 两种调用方式
- **🧠 长期记忆** — 自动将任务输出存入记忆，下次执行时作为上下文注入
- **🔄 线程续跑** — 可复用 Codex 对话线程，保持上下文连续
- **📊 Dashboard** — Next.js 深色主题仪表盘，实时查看任务状态
- **🔌 REST API** — 完整的 HTTP API，方便与其他系统集成
- **📡 WebSocket** — 实时推送任务执行事件
- **⚡ 并发控制** — 每个任务可独立配置最大并发数

## 📦 安装

```bash
git clone https://github.com/your-repo/croncodex.git
cd croncodex
npm install
npm run build
```

## 🚀 快速开始

### 1. 生成配置文件

```bash
node dist/index.js init
```

这会在当前目录生成 `croncodex.yaml`，包含详细注释。

### 2. 编辑配置

```yaml
codex:
  mode: sdk              # sdk 或 exec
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

### 3. 启动引擎

```bash
# 确保 OPENAI_API_KEY 已设置
export OPENAI_API_KEY=sk-...

node dist/index.js start
```

### 4. 启动 Dashboard（可选）

```bash
cd dashboard
npm install
PORT=3001 npm run dev
```

浏览器打开 `http://localhost:3001` 查看仪表盘。

## 📋 CLI 命令

| 命令 | 说明 |
|------|------|
| `croncodex start [--config <path>]` | 启动调度引擎 |
| `croncodex run <task> [--prompt <p>]` | 手动执行指定任务 |
| `croncodex list [--config <path>]` | 列出所有任务 |
| `croncodex init` | 生成示例配置文件 |

## 🔌 API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/status` | 系统运行状态 |
| GET | `/api/tasks` | 任务列表（含触发器类型和下次执行时间） |
| POST | `/api/tasks/:name/trigger` | 手动触发任务 |
| GET | `/api/tasks/:name/logs` | 任务执行历史 |
| GET | `/api/memory` | 记忆列表 |
| DELETE | `/api/memory/:id` | 删除记忆 |
| POST | `/api/webhook/:name` | Webhook 触发 |
| WS | `/ws` | 实时事件推送 |

## 🏗 项目结构

```
src/
├── index.ts              # CLI 入口 (commander)
├── config/
│   ├── schema.ts          # Zod 配置 schema
│   └── loader.ts          # YAML 配置加载器
├── codex/
│   ├── types.ts           # 类型定义
│   └── client.ts          # 双模式 Codex 客户端
├── scheduler/
│   ├── cron.ts            # Cron 定时调度 (croner)
│   ├── event.ts           # 文件监听 (chokidar)
│   ├── manual.ts          # 手动触发
│   └── runner.ts          # TaskRunner 执行引擎
├── memory/
│   ├── provider.ts        # MemoryProvider 接口
│   └── file.ts            # JSON 文件存储
├── server/
│   └── index.ts           # Fastify REST + WebSocket
└── utils/
    └── logger.ts          # 日志模块
dashboard/                 # Next.js Dashboard
```

## ⚙️ 配置详解

完整配置示例参见 [`croncodex.example.yaml`](./croncodex.example.yaml)。

### 触发器类型

| 类型 | 说明 | 配置 |
|------|------|------|
| `cron` | 按 cron 表达式定时执行 | `cron: "0 9 * * *"`, `timezone: Asia/Shanghai` |
| `event` (file-watch) | 监听文件变更 | `event.source: file-watch`, `event.path: ./src` |
| `event` (webhook) | HTTP Webhook 触发 | `event.source: webhook`, `event.route: /webhook/demo` |
| `manual` | 仅手动触发 | 无额外配置 |

### Codex 模式

| 模式 | 说明 |
|------|------|
| `sdk` | 通过 `@openai/codex-sdk` npm 包，推荐 |
| `exec` | 通过本机 `codex` CLI 命令，需要预先安装 |

## 🛠 技术栈

- **TypeScript** + **ESM** — 类型安全的模块化架构
- **Zod** — 运行时配置校验
- **croner** — 轻量级 Cron 调度
- **chokidar** — 跨平台文件监听
- **Fastify** — 高性能 HTTP 服务器
- **@fastify/websocket** — WebSocket 支持
- **Next.js 16** — Dashboard 前端框架
- **commander** — CLI 框架

## 📄 License

MIT
