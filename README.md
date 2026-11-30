# AtomsLite

## 1. 项目概要

### 1.1 技术栈

- **前端**：React + TypeScript + Vite，使用 Sandpack 运行应用预览。
- **后端**：Node.js + TypeScript + Fastify，提供项目、任务和版本管理 API。
- **AI**：DeepSeek 模型 + Pi Agent，完成需求规划与代码生成、修改。
- **数据库**：Supabase Postgres，保存项目、对话、任务及工程版本。
- **部署**：Vercel 托管前端静态资源与后端 Node.js Functions。
- SDD项目管理：https://github.com/shanggqm/my-ai-infra  具体的 feature文档访问根目录 mai-specs

### 1.2 关键取舍

- **harness底座的取舍：**基于 pi-coding-agent 的技术底座来实现，而非手搓一个 harness 底座，考虑到需要后续增加多 agent 协作等等功能，需要把控可观测性、安全等问题，选择一个干净简洁的底座来实现，方便后续扩展
- **前后端项目的取舍：** 考虑到基于vercel的部署，采用react为基础的前后端语言。
- **部署的平台：**因为vercel 和 Supabase 有免费额度，成本比较低，所以选择基于他们实现
- **为什么没有加 redis ？** 本轮主要是demo，暂时没有考虑高并发和高性能问题，可以留到后续再做改造

### 1.3 项目访问地址

访问地址：https://atoms-lite-jade.vercel.app/

## 2. 完成程度

### 2.1 本阶段已实现功能

以下为当前已实现的主要功能；功能实现不等同于完整生产验收通过，验证范围见后文架构边界说明。

| 主要功能 | 实现范围 |
|---|---|
| 1、自然语言生成应用 | 输入需求后调用 DeepSeek 与 Pi Agent，自动规划并生成 React 多文件前端工程，通过结构校验后保存 |
| 2、对话式持续修改 | 在已有项目中继续提交需求，基于当前版本读取、编辑和新增业务文件，保存修改结果；失败或取消保留原版本 |
| 3、项目管理与持久化 | 提供项目列表、项目详情与重新打开能力，使用 Postgres 保存项目、对话、任务和工程版本，通过匿名会话隔离项目归属 |
| 3、Builder 工作区 | 集成对话、需求 Todo、执行进度与日志、工程源码查看和应用预览，支持任务取消 |
| 4、应用在线预览 | 使用 Sandpack 编译运行 React 工程，提供联网告知、加载与错误反馈、重新加载及错误修复需求预填；兼容旧 HTML 项目 |
| 5、历史快照与工程导出 | 支持固定版本快照、查看与恢复历史代码，以及下载当前已保存工程的 ZIP 文件 |
| 6、模型配置 | 本地支持 DeepSeek 密钥配置与连接测试；生产通过服务端环境变量管理，页面只读展示配置状态 |
| 7、云端运行与任务保护 | 提供 Vercel 部署入口及 Supabase 持久化，包含任务幂等、同项目互斥、调用预算、取消门禁与过期任务回收 |

### 2.2 后续待实现功能

| 主要功能                                                    | 实现范围                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------ |
| **1、 前后端一体的项目开发**                                | 默认输出代码采用 nextjs 支持预览前后端一体的项目             |
| **2、关联 vercel github supabase 实现 nextjs 项目自动部署** | 当前生成为简单的前端项目，只支持本地下载生成的代码，需要实现生成的项目一键化自动部署 |
| **3、两种开发模式：自动模式与多agent模式**                  | （1）全自动模式，按照指定的设计风格、需求开发等 （2）可手动变更的多agent模式，实现需求、设计、开发、测试允许自主变更 |
| **4、多Agentx协作**                                         | 蒸馏一个服务于独立站需求的工作覆盖，从开发、市场调研、测试等，到广告投放、SEO优化、数据分析的一条龙服务，<u>分可以各自治理，合可以一条龙服务</u> |
| **5、race 模式**                                            | 第一个版本部署CC 等 cli 项目调用生成指定项目（高成本，易实现）。第二个阶段，尝试采用自建harness基座来实现，支持多个模型开发同一个项目，用户可以拿到多个版本的代码 |
| 6、SEO、广告、开发、测试、设计知识自进化设计                | 在跟供应商、用户、工单的沟通中，持续完成 skill 的集合，领域知识的rag知识库和工作流<u>，有价值的并非实现代码本身，而是可以迭代、可以进化的知识资产和数据资产</u> |

### 2.3 一些自己做完demo的反思

**1、变更底层技术底座，采用hermes来做底座：**如果项目需要短期立马看到一个非常好的效果，我会选择代码生成部分采用 hermes 来做重新的设计，因为现在的coding agent 的基础建设已经很完善了，没有必要手搓，但是如何考虑到过程更可控还是可以考虑自己做一个harness

**2、如果需要快速演示一个很完整的效果：**其实 demo 版本更适合采用更高的封装级别来做，通过skill 控制设计、需求调研、SEO、AD，可以快速的实现完整的效果演示。

**3、商业化的改造考量：**如果考虑到商业化，agent 还是需要拆分，蒸馏出每个领域特有的 skill 合集与 rag 知识库，产品既可以组合，也可以拆分来卖

4、**需要考虑知识和数据资产的自进化：** 我能看到的只有表面的 agent，也许内部还有更多 agent 来做知识和数据的自进化。



## 3. 系统架构

```mermaid
flowchart TB
    User[用户浏览器]
    subgraph Web[React / Vite 前端]
        Pages[首页 / 项目列表 / Builder]
        Timeline[对话 / Todo / 执行日志]
        Files[工程源码 / History / ZIP 导出]
        Adapter[Sandpack 适配层]
        Pages --> Timeline
        Pages --> Files
        Pages --> Adapter
    end
    subgraph Cloud[Vercel]
        Static[静态资源 dist]
        Entry[api/index.ts<br/>Node Function / waitUntil]
        API[Fastify 应用工厂<br/>会话 / 项目 / 任务 / 版本 API]
        Generator[Generator<br/>单任务认领与执行]
        Builder[Pi Builder / AgentSession]
        Plan[plan-mode 扩展<br/>规划只读 → 自动执行]
        Operations[受控 read / edit / write<br/>项目内存 Files]
        Validate[工程规范化与结构校验]
        Store[Store / pg Database<br/>事务与执行权门禁]
        Entry --> API
        API --> Generator
        API --> Store
        Generator --> Builder
        Builder --> Plan
        Builder --> Operations
        Builder --> Validate
        Builder --> Store
        Validate --> Store
    end
    DB[(Supabase Postgres<br/>私有 atoms schema)]
    Model[DeepSeek API]
    Sandbox[官方 Sandpack 编译服务<br/>跨域 iframe 运行应用]
    User --> Static
    Static --> Web
    Pages -->|同源 JSON API / 短轮询| Entry
    Builder -->|服务端模型请求| Model
    Store -->|pg / TLS| DB
    Adapter -->|仅项目源码与受控依赖| Sandbox
```

前端负责交互、状态展示和预览，服务端负责模型调用、项目归属、任务执行与持久化。浏览器不直接访问数据库，也不持有生产模型密钥。Supabase 在这里提供 Postgres 存储，不作为生成应用的业务后端；当前没有使用前端 Supabase SDK、Realtime 或 Storage。

云端入口复用 Fastify 路由，以 `waitUntil` 注册任务执行；本地入口由 `server/index.ts` 启动同一应用。Vercel 配置为 Node.js 24、hnd1 区域、240 秒函数上限，静态文件输出到 `dist`。配置表达的是部署目标，完整平台故障验收仍未完成。

## 4. 代码模块与职责

| 模块 | 主要文件 | 职责 |
|---|---|---|
| 页面与状态 | `src/main.tsx`、`src/components/` | 会话初始化、项目页面、轮询、对话与版本交互 |
| 工程预览与下载 | `src/sandpack-adapter.ts`、`src/preview-events.ts`、`src/download-project.ts` | 规范工程到 Sandpack 的适配、预览事件、已保存工程 ZIP 导出 |
| HTTP 层 | `server/app.ts` | 归属及请求校验，暴露项目、任务、版本和模型配置接口 |
| 运行入口 | `server/index.ts`、`api/index.ts` | 本地监听与 Vercel Function 适配 |
| 任务调度 | `server/generate.ts` | 认领任务、传递执行 token、管理本实例取消句柄 |
| Agent 集成 | `server/pi-builder.ts`、`server/extensions/plan-mode/` | Pi 会话、模型调用预算、计划提取、执行进度和收尾 |
| 文件操作与校验 | `server/project-tool-operations.ts`、`server/project-validation.ts` | 受控内存文件访问、路径及大小约束、完整工程校验 |
| 数据访问 | `server/store.ts`、`server/database.ts` | 业务事务、幂等、锁、租约、版本提交与 pg 连接池 |
| 共享协议 | `shared/` | 快照格式、工程 profile、文件变化及校验规则 |
| 数据库迁移 | `supabase/migrations/`、`scripts/migrate.ts` | 私有 schema、表与索引的版本化维护 |

## 5. 生成与连续修改时序

```mermaid
sequenceDiagram
    actor U as 用户
    participant W as Builder 前端
    participant A as Fastify API
    participant S as Store / Postgres
    participant G as Generator / Pi Builder
    participant M as DeepSeek
    participant F as 内存 Files / 校验器
    participant P as Sandpack
    U->>W: 提交新需求或继续修改
    W->>A: POST 项目或任务（幂等键）
    A->>S: 校验归属，回收过期任务，事务创建 Pending
    S-->>A: taskId
    A->>G: 派发 runTask（云端 waitUntil）
    A-->>W: 返回任务信息
    G->>S: 原子认领，写 runToken 与运行租约
    S-->>G: 当前代码及执行权
    G->>F: 初始化本轮项目 Files
    G->>M: 规划请求（仅开放 read）
    M-->>G: 可见 Plan 清单
    G->>G: 解析计划，开启 read/edit/write，自动继续
    loop 执行工具与模型轮次
        G->>S: 检查执行权 / 预留模型调用预算
        G->>M: 执行请求
        M-->>G: 文本、工具调用及完成标记
        G->>F: 受控读取 / 精确编辑 / 写入
        G->>S: 串行持久化公开进度与消息
    end
    G->>G: 冻结工作区，等待持久化队列完成
    G->>F: 检查 Todo 完成与完整工程结构
    alt 校验通过且仍拥有执行权
        G->>S: 事务提交版本、当前指针、消息及 Succeeded
    else 失败、取消或执行权失效
        G->>S: 按门禁收敛终态，保留原代码版本
    end
    W->>A: GET 项目详情（活跃时每 2 秒）
    A->>S: 读取权威快照
    A-->>W: 任务状态、对话、版本元数据
    W->>A: GET 指定版本完整工程
    A-->>W: Snapshot / files
    W->>P: 用户确认联网后加载工程
    P-->>U: 展示应用运行结果
```

规划和执行复用同一 Pi AgentSession，当前没有人工逐项批准流程。read/edit/write 操作绑定内存 Files，不向 Agent 开放宿主 Bash 或任意文件系统访问；React scaffold 受保护。任务结束后由平台检查完整快照，模型输出的 DONE 标记仅作为进度证据。

生成没有改变代码且已有基线版本时，成功路径复用原版本；有变更或首次生成才创建新版本。`Succeeded` 表示平台校验并保存成功，不代表应用已通过自动业务测试。

前端活跃任务每 2 秒轮询，后台标签页降为 10 秒，网络错误后约 5 秒重试；终态停止持续轮询，恢复联网或可见性变化会重新读取。模型侧仍使用流式事件，只是浏览器通过持久状态快照获取进度。

## 6. 数据模型与 ER 图

数据库的六张业务表位于私有 `atoms` schema。模型会话临时目录不作为业务数据源，完整工程保存在 `versions.body_json`。

```mermaid
erDiagram
    visitors ||--o{ projects : owns
    projects ||--o{ tasks : runs
    projects ||--o{ messages : contains
    projects ||--o{ versions : stores
    tasks o|--o{ messages : associates
    tasks ||--o{ events : emits

    visitors {
        text id PK
        text token_hash UK
    }
    projects {
        text id PK
        text visitor_id FK
        text name
        text current_version_id "逻辑指针，未声明外键"
        integer revision
        bigint updated_at
        integer history_policy
    }
    tasks {
        text id PK
        text project_id FK
        text status
        text phase
        text state_json
        bigint created_at
        text request_key "项目内联合唯一"
        text request_hash
        text run_token
        bigint lease_expires_at
        bigint next_event_seq
    }
    messages {
        text id PK
        text project_id FK
        text role
        text content
        bigint created_at
        text task_id FK "可空"
        integer assistant_seq
        bigint ordinal UK
    }
    versions {
        text id PK
        text project_id FK
        text body_json
        bigint created_at
        text restore_key "项目内联合唯一，可空"
        text request_hash
        text changes_json
        integer is_pinned
    }
    events {
        text task_id PK,FK
        bigint seq PK
        text type
        text payload
    }
```

`projects.current_version_id` 逻辑上指向本项目的当前版本，当前 SQL 没有为此字段声明外键，因此图中不把它画成数据库强制关系。项目归属与版本绑定由 Store/API 检查。

关键约束如下：

- `tasks(project_id, request_key)` 联合唯一，配合请求 hash 区分重复请求与幂等键误用。
- 活跃任务部分唯一索引保证同项目最多一个 Pending、Running 或 Validating 任务。
- `messages(task_id, assistant_seq)` 部分唯一，防止助手消息重复归档；`ordinal` 提供稳定顺序。
- `events(task_id, seq)` 为联合主键，事件序号由任务行事务内递增分配。
- 新项目保留当前版本与固定快照；旧项目 `history_policy=0` 保持历史保留行为，未自动迁移清理。

React 快照采用 `schemaVersion=2`、`kind=react-vite`，包含完整 files、manifest、summary 与未自动测试标记；旧 HTML 快照规范化为 `legacy-html`。数据库保留 JSON 字符串格式，未拆成逐文件表。

## 7. 快照恢复时序

```mermaid
sequenceDiagram
    actor U as 用户
    participant W as History
    participant A as 版本 API
    participant S as Store / Postgres
    U->>W: 选择固定快照并确认恢复
    W->>A: POST restore（expectedRevision）
    A->>S: 校验访客归属与版本所属项目
    S->>S: 锁项目，检查 revision 与活跃任务
    alt 无活跃任务且基线一致
        S->>S: 事务恢复当前代码并更新 revision
        S-->>A: 返回恢复结果
        A-->>W: 刷新当前版本
    else 正在生成或 revision 已变化
        S-->>A: 拒绝恢复
        A-->>W: 提示冲突并重新读取
    end
    Note over W,S: 对话记录保持，下一轮生成基于恢复后的代码
```

查看历史版本只切换展示，不改变生成基线。固定快照标记已有版本，不复制完整工程；恢复属于写操作，受任务互斥和 revision 检查保护。下载在浏览器端根据当前已保存版本生成 ZIP，不包含本地草稿。

## 8. 执行可靠性与安全边界

任务状态包含 Pending、Running、Validating、Succeeded、Failed 和 Cancelled。Pending 派发期限为 30 秒，认领后运行租约为 210 秒；Pi 执行预算为 180 秒，模型调用最多 10 次。云端函数剩余时限不足认领要求时拒绝开始任务。

事务统一按项目、任务顺序加锁；数据库事务不跨模型或网络调用。最终保存复核 runToken、活动状态、租约和项目 revision，版本写入、当前版本更新、消息归档和成功事件原子完成。取消先写数据库终态，本实例 abort 用于加快停止，跨实例依靠数据库检查和最终提交门禁阻止迟到写入。

`waitUntil` 不是可靠队列。当前没有独立 Worker、自动重放或中断续跑；过期任务在后续读取或提交时回收，无人访问时可能延迟收敛。失败保持原版本，用户可重新提交。

匿名 cookie 用于项目归属，生产模型密钥仅从服务端环境变量读取；本地开发允许通过模型设置保存到本机文件。受邀访问依赖 Vercel Deployment Protection，尚无完整账号、用户配额和计费系统。

Sandpack 接收项目源码并联网获取受控依赖，iframe 与平台跨域，限制顶层导航、弹窗、下载及设备权限。旧 HTML 预览使用禁止外联 CSP。两种预览的网络能力不同，不能把 Sandpack 路径描述为离线沙箱。

## 9. 当前边界与文档依据

当前已实现生成、连续修改、预览、版本管理和 Postgres 持久化，并有首版 Vercel 部署记录。完整云端业务回归、跨实例故障注入、独立代码评审和受限数据库运行角色仍待完成。显式文件删除、失败后自动修复、生成应用后端接入与一键发布也未构成完整交付能力。

架构以源码为准，以下文档用于追溯设计和实施变化：

- [Feature 995：Vercel / Supabase 技术设计](mai-specs/995-vercel-supabase-deployment/design/TECH_DESIGN.md)与[实施记录](mai-specs/995-vercel-supabase-deployment/implementation/PROGRESS.md)：当前部署、数据库与任务租约架构。
- [Feature 996：Pi plan-mode 技术设计](mai-specs/996-agent-incremental-plan/design/TECH_DESIGN.md)与[实施记录](mai-specs/996-agent-incremental-plan/implementation/PROGRESS.md)：自动规划执行，旧审批方案已撤回。
- [Feature 997：History 技术设计](mai-specs/997-history-management/design/TECH_DESIGN.md)：版本保留、固定与恢复语义；其中 SQLite 实现细节已由 Postgres 替代。
- [Feature 998：Sandpack 技术设计](mai-specs/998-sandpack-builder-preview/design/TECH_DESIGN.md)：工程快照和预览边界；其中旧生成工具与 SSE 描述需结合后续实现理解。

## 10. 本地运行

使用 Node.js 24 和独立开发 Postgres，参考 `.env.development.example` 配置 `.env.development`：

```bash
npm install
npm run db:migrate:dev
npm run dev
```

开发页面可配置 DeepSeek 模型。生产使用服务端环境变量，参考 `.env.production.example`；本地生产启动为 `npm run build` 后执行 `npm start`。

验证命令为 `npm test` 和 `npm run build`。数据库/UI 集成需要配置专用 `TEST_DATABASE_URL` 并运行 `npm run test:integration`，未配置时相关用例会跳过。旧 SQLite 文件仅作备份，不会自动导入。
