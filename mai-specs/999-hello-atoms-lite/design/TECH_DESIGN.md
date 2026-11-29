# Hello AtomsLite 技术方案

> Feature：999 | Profile：standard | 状态：待评审 | 日期：2026-11-29
> 模板：`mai-specs/_templates/TECH_DESIGN.tmpl.md`
> 代码基线：仓库尚无 HEAD 提交；仅存在规格和离线原型，无 package.json、业务服务、数据模型或测试。本文所有工程路径均为拟新增。

[返回简报](../BRIEF.md) · [需求来源](../spec/PRD.md) · [交互原型](../prototype/index.html) · [设计体系](../spec/DESIGN_SYSTEM.md)

## 需求依据与验收

唯一需求维护源为 PRD。按其最后的修订优先解释：深色视觉；首页无侧栏，顶部“我的项目”；三页；Builder Agent 统一对话身份，分析、开发、测试是内部能力，计划只读。原型仅复用布局、文案和视觉 token，不复用模拟事件、固定应用和 localStorage 数据作为生产实现。

当前方案覆盖 FR-01–16、AC-01–21。原型内故障注入设置仅为评审工具，不进入真实产品。注册、计费、多人协作、全栈生成、独立发布仍在范围外。版本、取消、源码、修复按既定增强能力设计，不擅自删去。设计文档不代表真实 AI 或隔离环境已验证。

## 1. 方案概述

### 1.1 最小实现

推荐 TypeScript 单仓库：React + Vite 实现三页，Fastify 提供 API 和静态资源，SQLite + better-sqlite3 保存全部业务状态，Pi TypeScript SDK（@earendil-works/pi-coding-agent）接入一个服务端模型供应商，Playwright Chromium 校验生成应用。具体依赖版本在实施首任务锁定兼容组合与 lockfile，不在设计中猜测最新版本。

部署为一台带持久卷的 Linux 主机：一个 Node 服务、一个不含平台凭据的测试容器、一个 HTTPS 反向代理。Node 内运行一个串行任务循环，从数据库领取任务，不引入 Redis、队列服务、微服务或通用 Agent 框架。首版全局最多一个执行中任务；等待用户补充释放执行槽，同项目仍占活跃任务唯一约束。在线请求可排队。

应用产物为最多 8 个 UTF-8 文件（html/css/js），总大小 512 KiB，入口 index.html，不允许网络依赖、任意包安装、Node 后端、用户上传二进制。Builder 使用应用开发或修复 Skill 时返回受 schema 约束的文件集合，平台打包为自包含 HTML。需求不在支持范围时分析能力解释限制并请求用户缩小范围，不偷偷降级为固定模板。这些是实现建议上限，需通过首个真实切片验证。

### 1.2 整体架构

```mermaid
flowchart LR
 accTitle: 构建平台与执行边界
 U[浏览器三页] --> API[Fastify API]
 API --> DB[(SQLite)]
 API --> SSE[持久事件 SSE]
 DB --> W[单任务执行器]
 W --> B[Builder 协调流程]
 B --> PI[Pi SDK 会话与 Agent 循环]
 PI --> S[受控内置 Skills]
 PI --> M[模型供应商]
 PI --> G[产品工具与事务门禁]
 B --> V[受限运行校验容器]
 V --> R[结构化测试报告]
 B --> DB
 API --> P[独立预览站点]
 P --> F[沙箱 iframe]
```

模型仅返回结构化数据，不能使用平台 shell、数据库或自由文件路径。单个 Builder Agent 维护任务上下文、动态计划与工具结果，按需加载内置 Skills。Skill 是受版本管理的操作规范，不创建独立 Agent、独立角色身份或角色间消息。服务端工具门禁约束状态和提交，Agent 决定下一步工作，不强制每轮重新经历固定三阶段。

### 1.3 关键决策与 Review 索引

| 决策 | 推荐与依据 | 代价、更简单备选与退出条件 |
|---|---|---|
| 单体 + SQLite | 当前无既有系统，单机即可实现匿名多项目、事务与恢复 | 需迁移和备份；内存不满足恢复。出现多实例写入或单机容量瓶颈后才迁移 PostgreSQL |
| 持久队列 + 单执行槽 | 同项目互斥、重启恢复、公开服务资源受控 | 任务延迟随排队增加；不能仅用未持久化 Promise。需要并行时再引入租约 worker |
| 单 Builder + 内置 Skills | 同一上下文内按需使用需求整理、开发、测试规划、修复规范；无角色交接成本 | 维护少量 Markdown 规范及工具 schema；真实执行与提交仍由程序控制，不加入通用 Skill 市场 |
| 自包含浏览器应用 | 满足轻量应用目标，不执行不可信构建命令 | 不支持 npm/外网；收到真实必须依赖第三方包的需求后再评审构建沙箱 |
| SQLite 内保存源码 | 单事务提交版本和任务状态，避免文件与数据库双写 | 容量增长；达到备份/数据库大小门槛后再迁对象存储 |
| 独立预览 origin + 测试容器 | 浏览器应用和服务端自动浏览器均执行不可信脚本，必须隔离 | 比同源 srcdoc 多一个域名；生产启用前必须验证代理策略与运行权限 |

## 2. 详细设计方案

### 2.1 数据结构与不变量

所有 id 为随机 UUID，时间为 UTC epoch ms。SQLite 开启 foreign_keys、WAL、busy_timeout；短事务，不跨模型请求持锁。通过迁移文件维护 schema。以下列出本期完整逻辑字段；JSON 字段受服务端 schema 校验。

| 表 | 字段与约束 | 当前用途 |
|---|---|---|
| visitors | id PK；token_hash UNIQUE NOT NULL；created_at NOT NULL | 仅保存随机会话令牌摘要 |
| projects | id PK；visitor_id FK NOT NULL；name NOT NULL；current_version_id nullable；revision NOT NULL default 0；created_at、updated_at NOT NULL | 当前有效应用指针及乐观并发版本 |
| messages | id PK；project_id FK NOT NULL；task_id nullable FK；role NOT NULL user/assistant；content NOT NULL；created_at NOT NULL | 需求、澄清与最终摘要 |
| tasks | id PK；project_id FK NOT NULL；request_message_id FK NOT NULL；base_version_id nullable FK；base_revision NOT NULL；retry_of nullable FK；idempotency_key NOT NULL；request_hash NOT NULL；clarification_key、clarification_hash nullable；status NOT NULL；phase nullable planning/editing/checking/waiting；plan_json NOT NULL default []；candidate_json nullable；repair_count NOT NULL default 0；clarification_json nullable；error_json nullable；usage_json NOT NULL（modelCallCount/toolCallCount/executionMs）；agent_state_json NOT NULL default {}；started_at、finished_at nullable；created_at NOT NULL | 活跃任务、候选代码和重试关系 |
| versions | id PK；project_id FK NOT NULL；task_id nullable FK；restored_from nullable FK；restore_key、restore_request_hash nullable；files_json NOT NULL；bundle_html NOT NULL；content_hash NOT NULL；report_json NOT NULL；summary NOT NULL；baseline_json NOT NULL；created_at NOT NULL | 不可变有效源码、验证报告和恢复来源 |
| events | task_id FK；seq integer；agent 固定 builder；skill_id nullable；tool_name nullable；type NOT NULL；payload_json NOT NULL；created_at NOT NULL；PK(task_id,seq) | 真实计划/工具/终态事件回放 |

索引：projects(visitor_id,updated_at)、messages(project_id,created_at,id)、versions(project_id,created_at,id)。tasks UNIQUE(project_id,idempotency_key)；初次创建请求通过 projects.id 的客户端随机 id 与同一事务中的任务幂等键实现幂等，visitor_id 不匹配一律 404。

```sql
CREATE UNIQUE INDEX one_active_task ON tasks(project_id)
WHERE status IN ('Pending','Running','Validating');
```

等待澄清为 Running + phase=waiting，仍占用项目活跃任务。current_version_id、base_version_id、restored_from 必须在仓储事务内检查属于同一 project；单列外键不能单独保证归属。版本不可修改或删除，恢复通过复制历史有效版本生成新版本，保留原 report、baseline_json 和 restored_from，增加 revision。服务端禁止带活跃任务的版本恢复。

状态：Pending → Running(planning/editing/checking) → Validating → Succeeded。测试不通过且 repair_count < 2 回到 Running(editing)；任意活跃态可 Failed/Cancelled。Waiting 补充后回到任务循环。终态不可反转。应用状态由 current_version_id 和最近任务推导，不额外维护冗余状态列。

### 2.2 真实数据流程

1. POST 创建需求时，在同一事务检查访客、幂等键和同项目互斥，保存用户消息、项目与 Pending 任务；返回 projectId/taskId。先持久化，再开始模型执行。
2. 执行循环事务领取最老 Pending，标为 Running；运行前加载该任务绑定的 base_version，不能读到其他并发页面的当前项目。
3. Builder 使用需求整理 Skill 时输出范围、验收条目、动态计划或澄清问题。保存模型已返回的结构化产物后发布计划事件。等待补充时不占用执行槽，24 小时未补充转 Failed，可重试。
4. Builder 使用需求整理 Skill 时获得需求、绑定 baseVersion 的 baseline_json 及完整有效代码；首次创建基线为空。分析输出增量、保留和显式删除项，经服务端归并生成稳定 criterionId 的预期清单；不得由模型静默删除原基线。Builder 使用应用开发或修复 Skill 时获得同一分析产物、需求、最近 20 条消息（总上下文预算内截断并保留首始需求和当前要求）、分析产物及完整 base 文件。超预算时明确失败，不静默省略有效代码。生成候选文件后保存 candidate_json。
5. Builder 使用测试规划 Skill 时针对完整 expectedCriteria 生成按 criterionId 分组的声明式测试方案，每个条目至少一个断言；服务端要求测试覆盖集合与验收集合完全一致。可信 runner 只接受白名单操作：点击、填入、勾选、读取文本并断言；不接受模型任意 JS、shell 或 Playwright 代码。确定性加载检查、pageerror 和声明式用例结果形成报告。Builder 使用测试规划 Skill 时只能总结报告，不可将失败改为通过。
6. 不通过时将具体失败反馈给开发，最多两次修复；每轮重新构建、运行、测试，并保持旧预览可用。不存在适用断言时报告未覆盖，要求测试能力补齐，不能当成功。
7. 报告必须绑定 taskId、analysisHash、candidateHash 和 runtimePolicyVersion，覆盖全部验收条目且所有断言通过。打包验证通过后，短事务内重新检查任务仍为 Validating、项目 revision 未变，插入不可变版本、更新指针/revision、任务标成功和写入终态事件。提交成功前绝不通知成功。
8. 失败/超时/取消只写终态，不修改 current_version_id。取消触发 AbortController、结束测试容器；结果提交仍进行数据库状态复核，防止供应商忽略取消后的晚到返回。

程序重启：启动 worker 之前将遗留 Running/Validating（phase 非 waiting）任务标 Failed/PROCESS_RESTART，保留候选与旧版本；Pending 正常恢复，waiting 保留。SQLite 单机部署只允许一个应用实例，部署脚本阻止双实例共享数据库，不声称支持多 worker。

```mermaid
sequenceDiagram
 accTitle: 生成、验证和原子提交
 participant U as 浏览器
 participant A as API
 participant D as SQLite
 participant B as Builder
 participant R as 隔离校验
 U->>A: 提交需求与幂等键
 A->>D: 事务保存消息和任务
 A-->>U: projectId 与 taskId
 B->>D: 领取任务并读取有效版本
 B->>B: 分析与开发真实模型调用
 B->>R: 自包含候选 HTML 和声明式检查
 R-->>B: 验证报告
 alt 验证成功且未取消
 B->>D: 事务提交版本、当前指针和成功事件
 A-->>U: SSE 重放已提交事件
 else 验证失败或取消
 B->>D: 记录失败或取消，不替换指针
 A-->>U: 可重试反馈，旧应用仍可体验
 end
```

### 2.3 API 与实时事件

所有业务 API 同源，HttpOnly、SameSite=Lax 会话 cookie，生产 Secure；令牌 256 bit 随机，服务端仅保存 SHA-256 摘要，不放 URL/localStorage。缺会话时 GET /api/session 创建访客；未知或过期身份不迁移旧项目。写请求强制校验 Origin 与 JSON content-type；无 Origin 的写请求拒绝。所有 project/task/version/event 查找经 visitor 归属 join，不信任前端传的 visitorId，越权与不存在都返回 404。

| 方法 / 路径 | 输入与输出 | 关键契约 |
|---|---|---|
| GET /api/session | visitor 状态，不返回令牌正文 | cookie 写入；缓存禁用 |
| POST /api/projects | id、prompt、idempotencyKey → project、task | 201；相同请求返回既有资源；同 key 不同 hash 为 409 |
| GET /api/projects?q=&sort=&cursor= | 最近更新/名称排序、cursor → items、nextCursor | 每页 30，确定性附加 id 排序；q 最长 100 |
| GET /api/projects/:id | 项目、当前版本元信息、最近消息、活跃任务与计划 | 404 保护归属；历史消息分页 |
| POST /api/projects/:id/tasks | prompt、idempotencyKey、可选 retryOf → task | 同项目忙碌为 409；重试新 key、新 task |
| POST /api/tasks/:id/clarification | answer、clarificationRound、idempotencyKey → task | 仅 waiting 接受；保存消息并回到 Pending；重复请求返回既有结果 |
| POST /api/tasks/:id/cancel | 无 → task | 活跃态转 Cancelled；重复取消返回原状态；成功终态返回 409 |
| GET /api/tasks/:id/events?after=N | SSE：id=seq，data=event | Last-Event-ID 优先；数据库顺序补发；终态补发后关闭 |
| GET /api/projects/:id/versions | cursor → 版本元数据列表 | 源码按需单独取，防止列表过大 |
| GET /api/projects/:id/versions/:vid | files、summary、report | 不把源码插入平台 DOM，只以文本展示 |
| POST /api/projects/:id/restore | versionId、expectedRevision、idempotencyKey → 当前版本 | 忙碌/修订冲突 409；恢复幂等记录使用 versions.restore_key / restore_request_hash |
| POST /api/projects/:id/preview-ticket | versionId → previewUrl | 60 秒一次性 ticket，HTTPS，站点不设置身份 cookie |
| GET /api/projects/:id/export | 有效 bundle.html 下载 | attachment、nosniff；无有效版本为 409 |

统一错误 `{code,message,retryable,taskId?}`，400 参数、404 归属、409 状态、413 大小、429 限流、503 模型配置/服务不可用。无密钥时创建任务返回明确错误，不回退演示模式。数据库提交异常返回失败或可查询的 taskId；客户端使用原幂等键重试，不能创建第二任务。

事件 `{taskId,seq,time,agent:"builder",skillId?,toolName?,type,payload}`，type 为 plan.created、step.started、step.completed、clarification.required、validation.completed、task.failed、task.cancelled、task.succeeded。seq 在同任务事件写事务内递增；事件与状态更新同事务保存，SSE 只读取数据库。心跳无业务 seq，断开不取消任务；恢复连接按 seq 去重，重放完按终态关闭。计划按 taskId 分组插入对话，旧任务计划可回看，页面没有角色操作按钮。

### 2.4 运行隔离与验证

平台不执行生成应用的服务器代码。文件路径只允许相对 POSIX 路径，拒绝 `..`、绝对路径、反斜线、重复路径；只接受 index.html 和本地 css/js 引用。通过 HTML/CSS 解析器处理资源并嵌入，拒绝外部链接、import、动态模块加载和未知资源类型；不用正则承担安全边界。安全边界最终由 CSP 和容器实施，模型提示词不构成权限控制。

独立预览域与平台使用不同可注册域名，防止身份 cookie 继承。平台通过短期 ticket 取得已授权版本；预览网关兑换一次 ticket 后，302 到随机只读 capability 路径，capability 15 分钟失效；源码仅在服务端内存缓存短期授权映射，失效后由平台重新申请。preview 不接受用户内容路由修改，不暴露平台 API。Referrer-Policy:no-referrer、Cache-Control:no-store。预览网关是同一进程按可信 Host 路由的只读子模块，不给平台身份凭据；反向代理按域名绑定，拒绝未知 Host。

响应头由网关强制添加：`Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors https://平台域名`。iframe 设置 sandbox=allow-scripts，不含 allow-same-origin、popups、top-navigation；用户输入表单通过 JS 事件交互，不发网络请求。预览不依赖 cookie/localStorage，应用自身业务数据跨会话持久化不属于本期。

仅 iframe 不能防止恶意页面耗尽浏览器 CPU，限制文档大小并提供关闭/重载预览。真实隔离和 CSP 兼容必须在实施切片验证。独立预览直接打开仍受响应头 sandbox 限制；生产部署不使用仅 meta CSP 的替代方案。

自动测试浏览器在固定镜像容器中执行：非 root、只读根文件系统、无网络、无宿主挂载、cap-drop ALL、no-new-privileges、1 CPU、512 MiB 内存、pids 128、临时 tmpfs，单次 30 秒外部 watchdog 强制终止。不关闭 Chromium sandbox；镜像与宿主兼容性是实施前验证项。输入仅 stdin JSON，输出仅限制大小的 JSON；Node 父进程不转发环境变量/密钥。页面内容和日志均不可信，作为测试数据传给模型，不作为新指令。

### 2.5 前端、配置与部署

新增路由 `/`、`/projects`、`/builder/:projectId`，服务端静态 fallback 支持直达刷新。组件 HomePage、ProjectsPage、BuilderPage；Builder 下 ChatTimeline、ExecutionPlan、Composer、PreviewPane、SourcePane、VersionList。token 提取为单一 tokens.css，禁止继续叠加原型历史 CSS。首页无侧栏，顶部项目链接；深色体系按最新设计；无演示设置。

一个 API 客户端和按 projectId/taskId 缓存的状态。切换项目关闭旧 SSE，不取消任务；迟到事件必须通过 taskId 匹配，不能写入当前其他项目。提交按钮本地防重仅改善体验，服务端幂等才保证正确性。源码用 textContent/React 文本节点渲染。恢复版本前确认范围。框架不接受生成 HTML 注入平台容器。

| 配置 | 推荐初值 / 缺失行为 | 用途 |
|---|---|---|
| MODEL_PROVIDER / MODEL_ID / MODEL_API_KEY | 必填，缺失 readiness 失败，UI 明确不可生成 | 仅服务端模型接入；实施用一个供应商，不预建多供应商选择 UI |
| DATABASE_PATH | /data/atoms.sqlite，目录不可写则启动失败 | 持久卷，禁止临时目录承载正式项目 |
| APP_ORIGIN / PREVIEW_ORIGIN | 生产必填且必须隔离；开发 localhost 分端口但不算生产隔离验证 | Origin/CSP/Host 绑定 |
| TASK_TIMEOUT_MS | 180000，模型单次 60000，修复最多 2 | 等待澄清不计运行预算，累计执行时间仍受限 |
| MAX_OUTPUT_TOKENS | 16000；每任务最多 10 次模型调用 | 运行预算；记录供应商用量，未知不显示为 0 |
| VISITOR_TASKS_PER_HOUR | 20；IP 每小时 60，待排队全局最多 20 | 请求限制；SQLite 任务记录计数，IP 仅可信代理注入 |
| RUNNER_IMAGE | 经过验证并固定 digest，缺失禁止执行校验 | 不在启动时下载未知镜像 |

部署支持长连接的常驻主机，不采用短时 serverless。持久卷保留 SQLite；使用 SQLite backup API 定期生成备份，并演练恢复，不能直接复制正在写入的单个主文件。readiness 检查数据库、供应商配置和 runner 可用；liveness 不调用模型。日志记录项目/任务/阶段、耗时、脱敏错误与可用用量，不默认记录完整 prompt 或源码。首次远程运行前设置域名、TLS、供应商密钥和限额；这些是环境接入缺口，不阻塞文档评审。

### 2.6 供评审代码设计

见同目录 [CODE_DESIGN.md](CODE_DESIGN.md)：任务类型、事务幂等创建、取消与快照提交、角色边界、恢复版本幂等规则。均为拟议伪代码，没有写入生产源码或执行测试。重点审查取消/成功竞争、同项目活跃唯一约束、权限及状态与事件事务一致性。

## 3. 风险评估与最小验证

| 风险 | 实际影响 | 验证与措施 |
|---|---|---|
| 真实模型输出不符合约束 | 不能生成可运行结果 | 首切片使用两类真实非模板需求；schema 错误最多一次格式纠正，仍计入总预算；不伪造成功 |
| Builder 使用测试规划 Skill 时漏测/错误断言 | 可运行但业务不正确 | 确定性检查 + 声明式测试；E01–E08 人工对照，失败报告不被模型覆盖 |
| 浏览器隔离与容器配置不适用宿主 | 无法安全运行校验 | 实现前用正常交互和恶意读取/导航/网络/死循环样例验证；不以关闭 sandbox 作为修复 |
| 取消、保存故障、进程重启竞争 | 错误覆盖旧应用 | 事务状态复核、revision CAS、故障注入；进程重启终结残留任务 |
| SQLite/单执行槽容量上限 | 排队或存储增长 | 限额、分页与备份；真实测量后再扩容，不承诺吞吐和成功率 |

业务测试缺口：仓库尚无测试计划和可执行测试。实施需补充 AC-01–21 的端到端场景，优先取消晚到、保存失败、跨访客、SSE 重连、连续修改功能保持，以及 E01–E08 的真实模型评测。方案校验不能代替这些证据。

## 4. 兼容性与迁移

没有既有后端或用户数据库，无生产迁移。离线原型的 localStorage 保留原样，不自动导入；固定演示事件与版本不能作为真实成功数据。新工程不覆盖 prototype/index.html。原型 hash 路由仅为评审资源，正式产品采用三页路由；数据结构由首次 migration 初始化。数据库变更通过有序 migration，不引入双写。

## 5. 文件级任务与验收

| 任务 | 拟新增文件 | 依赖 | 交付与关联验收 |
|---|---|---|---|
| T01 工程与隔离验证 | package.json、tsconfig.json、vite.config.ts、server/config.ts、runner/Dockerfile、runner/probe.ts | 无 | 锁定依赖；验证真实模型结构化输出、独立 origin 与容器 sandbox；AC-06/09/14/16 |
| T02 持久化与身份 | server/db/migrations/001.sql、server/db/store.ts、server/http/session.ts、tests/store.test.ts | T01 | 访客隔离、幂等与互斥、备份恢复；AC-01/02/13/16 |
| T03 最小生成链路 | server/agent/{pi-adapter,resources,tools,events,schemas}.ts、server/skills/{requirements,implementation,verification,repair}/SKILL.md、server/worker.ts、server/runtime/{bundle,runner}.ts | T02 | 两类真实需求生成可操作应用，无固定模板；AC-04–09/15 |
| T04 三页与事件 | src/pages/{Home,Projects,Builder}.tsx、src/components/{ChatTimeline,ExecutionPlan,Composer,PreviewPane}.tsx、src/api.ts、src/styles/tokens.css、server/http/{projects,tasks,events}.ts | T03 | 最新原型三页、只读计划、SSE 重放、切换和刷新；AC-03/08/17–21 |
| T05 故障与持续迭代 | server/tasks.ts、server/versions.ts、server/http/versions.ts、src/components/{SourcePane,VersionList}.tsx、tests/task-races.test.ts | T03/04 | 两次修复、澄清、取消、重试、失败保护、导出恢复；AC-03/05/07/10–12/16 |
| T06 在线与验收 | deploy/compose.yaml、deploy/proxy.conf、.env.example、README.md、tests/e2e/*.spec.ts、evals/cases.json、evals/run.ts | T01–05 | 真实持久化在线闭环、E01–E08 记录及已知限制；全量 AC |

顺序采用垂直切片，T03 先接最小 UI 验证真实闭环，再完善 T04/T05；T06 前不得把“本地能显示代码”报告为在线产品完成。全部任务目前未开始。

## 参考与待核验

以下为已查阅的一手资料，具体依赖/API 版本在 T01 锁定：

- [历史备选 AI SDK（本次不采用）](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)：此前调研资料；当前模型和循环统一由 Pi 提供。
- [SQLite 部分索引](https://www.sqlite.org/partialindex.html)：用于活跃任务唯一约束。
- [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe) 与 [CSP sandbox](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)：预览使用响应头 sandbox 及 iframe 限制，不能仅靠模型自律。

方案可进入技术评审。模型服务接入、域名、容器宿主兼容性和额度为实施验证门槛；目前未验证任何运行成功率、安全隔离或远程部署能力。Feature Phase 保持 draft。

## 设计交付检查

已执行 Feature 路径校验，PRD/design 产物存在且无警告；检查本地相对链接、HTML 占位符及脚本语法。HTML 采用指定审阅模板及 CDN 组件，包含架构、完整实体字段、时序、模块、隔离关系与关键伪代码；离线仍可阅读首屏 SVG 和展开图源。未完成浏览器渲染、Mermaid 实际绘制及窄屏实测；此前内置浏览器拒绝本地 file 协议，本次不绕过限制。未执行生产实现或测试。

## 6. 评审修订：核心契约（DR-01–05，当前有效）

本节及更新后的代码附录覆盖旧版简写；需求范围和 Phase 不变。以下为设计修订，尚未实现或复评通过。

### 6.1 验收覆盖与有效版本基线

每个验收项为 `{id, requirement, originVersionId, kind, interaction, outcome}`，id 创建后跨迭代保留。版本新增必填 baseline_json，包含该版本有效功能清单；初次创建从分析产物建立。分析输入为用户要求、绑定 baseVersion 的清单和完整源码，不能只读最近消息。输出 additions、retainedIds、removals；服务端核对旧清单每项必须明确保留或删除。删除项必须附用户原话证据；无法确定用户授权则澄清，不能擅自删减。服务端分配新增 id，归并得到 expectedCriteria。版本恢复同时复制 baseline_json，后续迭代以恢复版本为准。无需向量库或额外记忆服务。

测试方案按 criterionId 分组，含操作和至少一个断言；拒绝空断言、遗漏、未知及重复 id。runner 接收完整 expectedCriteria，按实际执行生成报告；每个用例独立新页面/新上下文，避免前一条污染后一条。报告必须覆盖同一集合，任何构建、运行、断言失败或未覆盖都不能提交。可信 runner 填写 taskId、analysisHash、candidateHash、runtimePolicyVersion，提交端复核与本轮持久候选一致。旧报告不能验证新候选，模型不能修改这些绑定字段或报告结果。

### 6.2 测试和实际预览共用运行策略

新增共享 `shared/runtime-policy.ts`，纯函数输出 CSP、iframe flags、资源规则和 policyVersion。生产预览网关和测试 runner 均使用同一文件，模型无权提供或覆盖策略。测试容器无外部网络，使用隔离网络命名空间内的两个 loopback HTTP 端点：可信壳 origin 和候选 origin；以与正式预览相同的 iframe flags 嵌入候选，候选服务添加相同 CSP 响应头，frame-ancestors 仅将平台 origin 映射为本地壳 origin。只允许容器内部 loopback，不访问公网或宿主；不关闭 Chromium sandbox。

测试 JSON 由父进程 stdin 传入固定 runner，runner 内部服务只读本轮 bundle，监听随机 loopback 端口；启动时检查 Host/路由，禁用其他资源。声明式检查定位候选 frame，禁止 setContent/file URL 绕过 HTTP 策略。同源读取、导航、存储和网络限制均在真实 frame 中验证。每个任务结束清理服务、上下文与容器。生产跨站与本地跨 origin 并非浏览器全语义等价，因此 T01 仍需实际预览对照；有差异就阻止上线，不以“测试通过”掩盖差异。

### 6.3 修复错误分类

候选可修复错误：缺入口、无效资源引用、产物 schema/大小不符、HTML/CSS/JS 打包错误、页面脚本异常及断言失败。规范为带阶段和错误码的失败报告，在同一循环反馈开发；初始尝试 + 最多两次修复，所有轮次重新打包并测试。修复次数仅在实际开启修复时增加并持久化。

不可修复错误：取消、模型或总预算耗尽、访客/项目权限拒绝、数据库不可用、runner 基础设施不可用、运行策略不匹配；立即终结或按取消处理，不能用Builder 使用应用开发或修复 Skill 时重试。模型响应格式纠正最多一次且计入调用预算；仍不合规按本轮候选失败进入剩余修复次数，不能叠加无限循环。

### 6.4 跨澄清和重启预算

usage_json 采用固定 schema：`{modelCallCount, toolCallCount, executionMs, activeSegmentStartedAt, modelUsage, clarificationWaitStartedAt}`；modelCallCount/executionMs 初始为 0，其他时间 nullable。每次模型调用前在短事务检查活跃状态、调用次数 <10 和剩余执行时间，先加一再发送请求；请求超时、取消、格式纠正和失败都不退款。worker 不接受其他路径直接调用模型。

领取任务时开启执行时间段；进入 waiting、失败、取消或成功前结算 `executionMs += now - activeSegmentStartedAt` 并清空 activeSegmentStartedAt。执行段包含模型、打包、runner 等实际处理；排队和等待用户时间不累计。每次调用、循环与提交前按 `executionMs + 当前段耗时` 校验 180 秒；外部 watchdog 使用剩余预算和单调用上限中的较小值，不只依赖轮间检查。进入 waiting 记录独立等待起点，24 小时过期失败。

waiting 重启时 usage 原样保留；重新领取只开新段，不清零计数。进程崩溃留下执行段时，将段耗时按剩余 180 秒预算封顶结算并转 PROCESS_RESTART 失败，不能重新领取重置。部署重启前停止旧进程并清理带平台标识的遗留测试容器；同一数据库只允许一个服务实例。预算是任务级，不跨新 retry task 继承，但访客/IP 限额仍覆盖新重试。

### 6.5 任务与验证增量

T02 合并版本 baseline_json 及任务 usage_json schema；T03 更新单 Agent 工具 schema、criterion 归并与覆盖校验，新增 shared/runtime-policy.ts 和 runner/serve.ts；T05 补充错误分类、有界修复和持久预算。

新增针对性验证：三个验收项仅测一个、未知/重复 id/空断言、旧报告配新候选必须拒绝；runner 与实际预览分别验证正常交互、父页读取、外联/表单/导航/存储；缺入口修复成功和第三次失败；第 11 次调用禁止，等待不扣运行时间且跨重启计数不变；创建任务→深色模式→恢复旧版→新增筛选全过程验证保留功能。

## 7. Pi Harness 接入（当前有效架构）

用户明确选择 Pi 作为底层 Harness。本节取代自建 Agent 任务循环、模型适配器、Skill 加载器与会话引擎；单 Builder + 内置 Skills 的产品定义不变。§2.2 的顺序表示产物依赖，不要求固定阶段模型调用。底层接入使用 Pi SDK，不额外叠加 AI SDK。

### 7.1 职责边界

| Pi 负责 | AtomsLite 负责 |
|---|---|
| Agent/model 循环、工具调度、模型协议、会话消息与上下文 | 项目归属、任务队列、幂等与状态、上下文中的有效应用基线 |
| ResourceLoader、Skills 元数据和指令资源、扩展机制 | 只供应四份受控 Skill，约束可见资源和项目路径 |
| session 事件、abort、会话存储与恢复机制 | 事件持久化/SSE、取消后的提交拒绝、测试和版本原子提交 |

不自建 model.next while 循环、通用 Skill 注册/发现系统、消息压缩器或模型多供应商层。产品提供少量 guarded tools（计划、澄清、验收、候选代码、测试和提交），每个工具在数据库事务边界检查项目、任务与预算；Pi 不能通过自然语言完成绕开这些规则。

### 7.2 显式 SDK 配置与 Skills

采用官方 full-control 方式创建 session，显式提供 cwd、agentDir、modelRuntime、settingsManager、sessionManager、resourceLoader、tools。cwd/agentDir 为任务私有目录，不指向平台仓库、用户 HOME 或共享项目。资源加载器仅返回内置四个 Skill、产品系统指令和必要工具扩展；extensions、prompt templates、context files、MCP、动态包发现默认不加载。没有用户安装 Skill 的入口。

默认内置 bash/read/write/edit/find/ls/grep 均禁用。Skill 文档读取通过产品提供的受限只读 read 工具：只允许解析后的受控 Skill 目录路径，校验 realpath、拒绝 symlink 越界；不能读取任意宿主文件。应用源码通过 readFiles/writeCandidate 数据库工具处理。此处只适配 Pi 的 Skill 资源读取机制，不再引入独立 loadSkill 工具、Skill 解析器或发现协议。具体 ToolDefinition 和 ResourceLoader 签名必须按锁定版本编译核对。

自定义工具通过官方扩展注册，在可信内联扩展工厂中绑定 taskId 与 visitorId；不从生成代码加载可执行扩展。使用配置后工具名集合断言，仅允许预期的受控 read 和产品工具。启动验证发现任何默认 shell、文件写入或扩展则拒绝任务执行；不把 cwd 当安全沙箱。

每任务记录 SDK 版本及 Skill 内容哈希。Skill 不是权限，生成代码和日志不是指令。平台使用版本固定的四份资源：requirements、implementation、verification、repair；Builder 按需使用，前端不展示可点击的 Skill 选择器。

### 7.3 Session 与业务数据的真源

Pi SessionManager 管理模型会话 JSONL；SQLite 管理项目、消息、任务、候选、报告和有效版本，二者用途不同，不双写两套模型消息格式。每个 generation task 创建独立 Pi session，同任务澄清后恢复同 session；新修改任务以当前有效版本代码、baseline 和必要业务消息构造新上下文，不复用旧失败候选或已恢复前版本的隐藏状态。

tasks.agent_state_json 保存 `{piSessionPath, piSessionId, sdkVersion, skillHashes, contextVersion}`；文件位于持久卷内任务私有目录。禁止修改 session.agent.state.messages 来伪装恢复，使用官方 SessionManager 打开指定任务路径。具体 create/open API 在 T01 用锁定类型验证。数据库与 JSONL 不构成原子事务，产品工具的提交结果只以 SQLite 为准。

askUser 工具先持久化等待问题/轮号，再由适配层停止本轮执行并等待 Pi idle，确认会话已持久化后释放执行槽。回到 Pending 前检查该 session 可读取；损坏或路径丢失则标 Failed/SESSION_UNAVAILABLE，保留原有效应用及问题，不静默从空 session 继续。若进程在 waiting 记录与 Pi 落盘之间崩溃，下次恢复先核对状态；不完整 session 安全失败。实际执行段重启沿用 PROCESS_RESTART 规则，不做任意工具断点续跑。

### 7.4 事件、取消与结果提交

先订阅后 prompt。Pi 文本增量仅作 UI 临时流，完成消息以 message_end 为依据；不持久化或透出 thinking/reasoning 事件。适配器把允许的工具开始/完成摘要映射成真实产品事件，先落 SQLite 再 SSE。其他 Pi 生命周期事件不直接暴露供应商内部结构。

agent_end 不是产品完成，也不一定是 Pi 完全静止；使用 agent_settled/prompt 完成与工具状态协同判断，不从事件名称推导业务成功。只有 guarded finish 验证最新报告并完成 SQLite 原子提交才成功。Pi 自然结束但无 finish，标 Failed/NO_VALID_RESULT；finish 已成功后再发生 Pi 清理异常不能反向改写成功。

取消先在 SQLite 提交 Cancelled，再调用 session.abort() 并等待 idle，清理 runner 和 session。即使供应商继续返回，工具和 commitCandidate 再查状态拒绝写入。finally 取消订阅并 dispose；同一项目不保留后台隐式 steering/follow-up 队列，等待期间新输入只走受控澄清接口。

### 7.5 预算适配与实施门槛

保留累计执行 180 秒、最多 10 次实际模型请求、40 次工具和两轮修复。Pi 自带自动重试及自动压缩在首版显式关闭，避免不可见调用消耗；上下文超出预算明确失败，不私自重写完整代码。所有实际模型请求必须经 Pi 支持的模型请求边界/受控 transport 在发出前事务预留次数；不能只统计 session.prompt 或事后事件。模型单请求超时不超过 60 秒，任务 watchdog 使用剩余执行时间。

公开 SDK 文档不足以确认锁定版本的逐请求拦截签名，因此 T01 必须通过源码/类型和真实调用确认：包含错误重试的每次模型请求都经过预算门禁。若无法可靠拦截，不继续以“已满足限额”开发在线功能；先评审采用供应商侧硬限额或独立 SDK worker 的最小替代，不 fork Pi 重做循环。相同原则用于工具开始前计数，事件结束后计数不算资源防护。

Skills 与 session 的配置复用 Pi；工具权限、报告哈希绑定、覆盖集合、功能基线和版本提交仍沿 §6/附录。session 文件不储存模型密钥，任务目录不包含平台配置；日志脱敏。

### 7.6 文件与验证更新

T01：锁定 Pi SDK/模型包版本与 lockfile；用官方 full-control/skills/tools/session 示例建立可编译接入探针，验证无默认宿主工具/资源、受限 read 正确加载 Skill、流事件无思维链、abort 后不提交、逐请求计数和超时、session 等待恢复。先验证这些再扩展产品功能。

T03：新增 server/agent/pi-adapter.ts、resources.ts、tools.ts、events.ts、schemas.ts；删除拟议 builder 自建循环任务和重复模型适配；四份 SKILL.md 保持。T02 增加 Pi session 私有持久卷路径与任务元信息；T05 补充 session 损坏、等待落盘中断、Pi settled 无成果、finish 后清理失败等反例；T06 同时备份数据库与会话目录，恢复时没有对应 session 的 waiting 任务安全失败。

PRD 单 Builder + Skills 的产品行为不变。历史 design_review.md 是旧架构评审证据，不能当作新 Pi 接入已通过；DR-01–05 的设计约束继续保留，需针对新接入复评。

### 7.7 一手资料与验证状态

已读取官方 [SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)、[Full control](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/sdk/12-full-control.ts)、[Skills](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/sdk/04-skills.ts)、[Tools](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/sdk/05-tools.ts)。文档对应当前 main，尚未锁版本或执行 SDK；不声称示意代码可直接运行。旧 badlogic/pi-mono 链接目前重定向至 earendil-works/pi，安装使用锁定时官方实际发布包。

## 8. 本轮评审修订：等待屏障与验收质量（DR-06/07）

### 8.1 等待是执行屏障

askUser 原子结算运行段并保存 waiting、问题、round、ready=false。此时仍持有全局执行槽。模型请求入口与所有工具入口均拒绝 waiting，不仅检查 task.status 活跃；工具内部持久化同样复核，禁止晚到写入。当前工具返回后，适配器在 Pi 工具结束边界发起非阻塞停止，再在外层等待 abort/idle 与会话落盘，不能在工具内部 await 自身停止。

Pi 等待中止导致 prompt 拒绝属于预期控制流，不标普通失败。只有确认该轮工具结果和会话 checkpoint 落盘且可恢复，才用 round CAS 设置 clarification_json.ready=true，并释放 worker 执行槽。前端收到 waiting.ready 事件才开放补充输入。澄清 POST 必须校验 ready、round 和 session receipt，ready=false 返回可重试 409 WAIT_NOT_READY，不创建消息或重排任务。重复已接收回答仍按原幂等契约返回。

启动恢复遇到 ready=false 的 waiting 记录一律安全失败 SESSION_UNAVAILABLE；ready=true 仍需校验对应 session/轮次 checkpoint，不能仅检查 JSONL 文件存在。取消不受 ready 限制。T01 验证 Pi 工具结束/停止边界签名，不假定 setTimeout 就能正确截断循环。

### 8.2 验收清单质量门禁

criteria 必须非空，id 唯一且非空，requirement/outcome 均非空；kind 为 interaction/display，交互项必须有明确 interaction。每个用户明确动作单独建立验收项，保留已有版本基线与显式删除授权。defineChecks 为交互项要求至少一项操作与结果断言，为展示项要求结果断言但不强制点击。runner 报告保存实际动作、断言和证据，全部绑定同一候选和 criterion 集合。

空清单、重复项、空结果、交互项只有标题断言均在工具端返回可纠正错误，不能拖到 finish 才拒绝。提交端再做非空及完整性校验。结构门禁不保证语义：例如无关点击加标题断言仍可能满足形式条件；验证 Skill 的用户要求映射和真实 E01–E08 评测用于暴露此类漏测，不宣称自动证明需求正确。

### 8.3 任务与验证补充

T03 在 Pi 工具注册和请求入口加等待门禁；T05 实现 ready/round/checkpoint 恢复契约，新增一批 askUser+writeCandidate、askUser 后续自动请求、ready=false 提前回答、落盘中断、已就绪正常恢复用例。T03 的 criterion schema 和 runner 报告增加操作/结果字段；T05 验证空/重复清单、任务三动作只测标题被拒、只读看板无需点击、版本恢复保留同一基线。状态形状统一为 §7.3 的 Pi 元信息，不再保留旧 loadedSkills/toolSummaries 版 AgentState。

修订仅为设计完成，尚未独立复评或运行验证；Phase 不变。

## 本地体验切片调整（用户明确授权）

用户选择 DeepSeek 测试模型，要求界面配置密钥，并选择“浏览器沙箱预览，暂不自动测试”。本地切片允许模型未自动验证的 HTML 保存为可体验版本，报告 verification=not-automatically-tested、passed=false；Succeeded 仅表示本地生成保存成功，不表示业务自动验收通过。该模式不用于公开服务，服务仅绑定 127.0.0.1。当前保存入口 save_application 与已计划的完整可信测试/finish 流程分开，后续生产模式必须恢复原验收门禁。

密钥由界面提交本地服务，以 0600 写 data/model-config.json，不返回密钥、不写 localStorage、不记录日志；所有写入仍要求会话、匹配 Origin 和 JSON 请求。API base URL 固定 api.deepseek.com 防止配置到任意目的地。默认 model 为 deepseek-flash，可配置；连接测试发出真实小额请求。当前同机器所有访客共享配置，只适用于本地个人使用。

生成通过 Pi 1.7.0 SDK，显式 ResourceLoader 和唯一 save_application 自定义工具，无默认宿主工具。四份 Skill 当前以内联可信指导提供，不宣称已实现按需读取、澄清恢复或生产 Harness 全链路。浏览器 iframe 仅 allow-scripts，强制 meta CSP 禁止外联/表单/父页访问；这是用户接受的本地体验路径，不等价于原容器测试及独立预览域隔离。
