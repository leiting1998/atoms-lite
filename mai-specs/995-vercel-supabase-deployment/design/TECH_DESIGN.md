# Vercel 部署与 Supabase 持久化技术方案

> [返回 BRIEF](../BRIEF.md) · Profile：standard · 模板：mai-specs/_templates/TECH_DESIGN.tmpl.md · 基线：6d066c45e663ed756990fe06717d9529f90e32b7 · 状态：待评审，含业务取舍待确认。

## 需求依据与验收

有效来源为 [BRIEF](../BRIEF.md) 和本次会话：用户要求将本项目部署到 Vercel，持久化数据库采用 Supabase，直接生成技术方案。无 PRD，本文维护本阶段 AC。以下为建议验收基线，权限及迁移假设尚未获业务确认，不代表上线批准。

| AC | 可判定结果 |
|---|---|
| AC-01 | Vercel HTTPS 地址可打开首页和 Builder，刷新深层路由可用，静态资源与 API 路由互不覆盖。 |
| AC-02 | 创建、连续修改、查看源码、预览、快照、恢复、ZIP 下载正常；冷启动及重新部署后项目、对话、固定版本仍存在。 |
| AC-03 | 同幂等键重复提交只生成一个任务；不同实例同时修改同项目仅一个成功；取消后不能提交版本；失败保持原版本。 |
| AC-04 | 函数超时、进程中止及派发丢失后，任务可收敛到失败并可重新发起，不永久占用项目；不承诺自动继续被中断的模型会话。 |
| AC-05 | 未持有会话者无法读取他人项目；云端不能通过普通访客接口修改共享模型密钥；密钥、数据库连接串不进入前端、日志、下载及 Sandpack。 |
| AC-06 | Preview 与 Production 使用隔离数据库和配置；完成迁移、部署、验证和回退操作说明，明确真实执行结果。 |

建议 MVP：保留匿名 cookie 项目归属；云端模型密钥由部署者通过环境变量配置；上线先限受邀访问；云端数据库从空库开始，本地数据保留备份。公开注册、账户系统、浏览器自带密钥、多模型管理、旧匿名身份跨域迁移、生成应用自身接入 Supabase 均不在建议范围。**这些是方案建议，用户未明确确认；公开访问方式与是否搬迁存量数据须在实施相应部分前确认。**

## 1. 最小方案与关键取舍

Vite 静态资源由 Vercel 托管，同域 Node.js Function 复用 Fastify 路由，Supabase Postgres 保存业务数据。采用 node-postgres（pg）连接共享事务池；使用参数化无 name 查询，不使用命名 prepared statements；数据库只允许服务端访问，放在不暴露给 Data API 的私有 schema，撤销 anon/authenticated 权限。无需前端 Supabase SDK、Realtime、Storage 或 ORM。

生成仍用现有 Pi，保留 180 秒执行预算。新任务提交时用 Vercel waitUntil 注册该任务的运行 promise；不再 drain 整个队列。函数执行上限需覆盖 180 秒模型预算、初始化和落库余量，建议先验证 240 秒配置是否在实际账户可用。waitUntil 延长请求生命周期，但不是可靠队列，不提供无限执行或必达保证。任务派发失败不自动重放模型调用，由租约到期收敛失败；用户重新提交使用新幂等键。若部署验证无法满足执行预算，停止该路径上线，另行设计可靠任务执行设施，不静默缩短已有任务能力。

以 GET 项目详情的短轮询替换无限 SSE：活跃任务每 2 秒查询，后台标签页降低频率，终态停止；网络恢复立即拉取。复用详情快照，避免 100ms 多次全量数据库扫描。暂不引入消息中间件。

新增持续成本：所有数据库调用异步化、任务租约和事件写入顺序需要专门并发测试；Postgres 迁移脚本成为 schema 唯一维护源；不同时维护 SQLite 与 Postgres 两套业务实现。本地开发也连接独立 Supabase 开发库。

## 2. 数据结构与事务

迁移现有 Store 六表，保留 snake_case 字段与 API DTO：

| 表 | 字段（完整迁移集合） |
|---|---|
| visitors | id text PK，token_hash text UNIQUE NOT NULL |
| projects | id text PK，visitor_id text FK visitors，name text，current_version_id text nullable，revision integer default 0，updated_at bigint，history_policy integer default 0 |
| tasks | id text PK，project_id text FK projects，status text，phase text nullable，state_json text，created_at bigint，request_key text，request_hash text；新增 run_token text nullable、lease_expires_at bigint NOT NULL、next_event_seq bigint default 0 |
| messages | id text PK，project_id text FK projects，role text，content text，created_at bigint，task_id text nullable FK tasks，assistant_seq integer nullable；新增 ordinal bigint identity UNIQUE |
| versions | id text PK，project_id text FK projects，body_json text，created_at bigint，restore_key text nullable，request_hash text nullable，changes_json text nullable，is_pinned integer default 0 |
| events | task_id text FK tasks，seq bigint，type text，payload text；PK(task_id,seq) |

保留已有 JSON 字符串格式和时间毫秒，避免同步改快照协议；Postgres bigint 显式转为安全 JS number。tasks UNIQUE(project_id,request_key)，versions UNIQUE(project_id,restore_key)，messages 部分唯一(task_id,assistant_seq)。保留 active_task 部分唯一索引（Pending/Running/Validating）及 0/1 检查。增加 projects(visitor_id,updated_at,id)、tasks(project_id,created_at,id)、messages(project_id,ordinal) 索引；原 rowid 排序改为 ordinal，tasks 用 created_at,id 稳定排序。

事务统一锁序：先 projects 行，再 tasks 行。创建、恢复、提交、取消和过期回收均服从此序；读取任务定位项目后进事务复读任务。事件序号通过 UPDATE tasks SET next_event_seq=next_event_seq+1 RETURNING 分配并在同事务插入，禁止 max(seq)+1。模型调用、文件写入、网络请求不得持有数据库事务。成功提交包含新版本、项目 revision 更新、终态、事件、助手消息及未固定版本清理，全部原子完成。

原全局 Pending 上限 20 使用事务 advisory lock 串行计数和入队；活动唯一索引最终兜底。唯一冲突转换现有 KEY_REUSED/PROJECT_BUSY 语义；同键同 hash 返回原任务，异 hash 拒绝。数据库错误不直接回传 SQL 或连接信息。

## 3. 模块与运行链路

- 修改 server/store.ts：改为 Postgres 异步 Store；清除 SQLite DDL、PRAGMA、rowid 和同步事务。所有生产调用点 await。
- 新增 server/app.ts：应用工厂，注入 Store/配置/任务调度器；server/index.ts 仅承担本地 listen。云端入口拟新增 api/index.ts，具体 Fastify adapter 在最小部署探针验证后固定。
- 修改 server/generate.ts：runTask(id) 单任务认领。创建 Pending 时写入 30 秒派发截止时间；Pending 只有未过期才能原子转 Running，并写随机 run_token 和执行租约；重复派发认领失败则返回。租约覆盖本次最大执行时长及余量，不自动重试过期任务。移除启动时将所有 Running 标 Failed 的逻辑。
- 修改 server/pi-builder.ts：临时目录改 /tmp/atoms/<taskId>/<runToken>，只承载一次执行的 Pi 文件，不作为恢复来源。静态 skills/extensions 随函数打包，验证动态资源路径。每次工具写入、状态更新、最终提交都带 runToken 并检查租约及终态。
- Pi subscribe 是同步回调：引入每任务串行 promise 写队列；回调入队，结束时 await flush 后才提交；失败关闭队列并 abort，禁止未 await 的异步写入和终态后回写。高频 code delta 合并到最多每秒一次，限制已有预览字段大小；序号在写队列分配。
- 取消先在数据库事务写 Cancelled；同实例 abort 仅优化。运行实例每秒检查数据库取消状态并 abort，提交事务最终复核，即使取消检查延迟也不能提交。
- 任务详情/新提交入口先执行受限数量的过期任务回收：锁项目和任务，复核 lease，写 Failed、finishedAt、失败原因与事件。无人访问时允许延后回收，下次访问必须收敛；不需要常驻定时器。
- src 中现有 EventSource 调用端改短轮询，保留 snapshot 渲染语义。请求取消只取消轮询，不能隐式取消生成。

### 供评审代码设计

以下为拟议 TypeScript/SQL 伪代码，尚未实现或验证；省略 DTO 映射和 SQL 参数绑定样板，核心门禁不省略。

```ts
// api/index.ts 的派发语义：具体 adapter 待部署探针验证
const task = await store.create(visitorId, input);
waitUntil(generator.runTask(task.id).catch(error => recordSafeFailure(task.id, error)));
return task; // 重复请求也可派发；认领只有一个胜者

// store.ts：最终提交事务，与 cancel / restore 共用 project -> task 锁序
return transaction(async tx => {
  const project = await lockProject(tx, projectId);
  const task = await lockTask(tx, taskId);
  if (task.run_token !== runToken || task.lease_expires_at <= await nowMs(tx))
    throw new Problem(409, 'EXECUTION_EXPIRED');
  if (!['Running', 'Validating'].includes(task.status) || task.phase === 'waiting')
    throw new Problem(409, 'TASK_NOT_EXECUTING');
  const state = JSON.parse(task.state_json);
  if (project.revision !== state.baseRevision) throw new Problem(409, 'STALE_BASE');
  if (snapshot.kind !== state.projectKind) throw new Problem(409, 'FORMAT_CHANGED');
  const versionId = await insertNormalizedVersion(tx, project, snapshot);
  await updateProjectRevision(tx, project.id, versionId);
  await markSucceededAndAppendEventAndMessage(tx, task, versionId, summary);
  await pruneUnpinnedExceptCurrent(tx, project.id);
  return versionId;
});
```

认领在同锁序事务内仅接受 Pending；设置 runToken 和绝对租约。更新统一执行条件 UPDATE … WHERE id=$id AND run_token=$token AND status IN ('Running','Validating') AND lease_expires_at>$now，零行视为执行权失效。过期失败后旧实例不得重新获得执行权。事件和 archiveAssistant 同样受该门禁约束；原 Succeeded 后归档改为提交前 flush，避免终态尾写。

重点 Review：跨实例取消是否覆盖全部写路径；事务是否混用连接；事件队列是否遗漏 reject；回收与提交竞争是否保留唯一终态；history_policy=0 的旧项目不自动清理。

## 4. 配置、安全与上线

云端 ModelConfig 仅读环境变量 DEEPSEEK_API_KEY、MODEL_ID；GET 仅返回状态，POST 保存和测试接口云端禁用，UI 显示“由部署配置管理”。本地旧文件不打包。APP_ORIGIN 必填且按部署环境精确配置，保留 POST JSON 与 Origin 校验、HttpOnly/Secure/SameSite cookie。匿名 cookie 丢失即失去原项目访问能力，不承诺找回。

DATABASE_URL 只在服务端引用事务池 URL，TLS 验证服务端证书，pg Pool 在模块作用域创建，max:1、connectionTimeoutMillis:5000、idleTimeoutMillis:10000；所有查询使用参数化无 name 配置；迁移使用单独 MIGRATION_DATABASE_URL，不进入函数环境。运行账户只给私有 schema 必要 DML 权限，迁移角色负责 DDL。Preview 使用独立测试库，禁止生产连接串自动继承。缺必需配置应明确不可就绪，不能退回本地 SQLite。

新增 vercel.json 路由、函数时限、区域及资源打包配置；静态 build 输出 dist，API 优先于 SPA fallback。Node 运行版本以实际平台支持和 Pi 探针为准，项目当前 README 要求 Node 24。生产前验证打包不含 data、.env、开发数据库、模型配置及本地会话。

建议先用 Vercel Deployment Protection 限制访问；所选套餐能否提供预期保护需要实际账户验证。若要面向公众开放且部署者付模型费用，必须补充访问授权和用量边界，不能把匿名会话视作付费调用授权。

建议不迁移旧库。若用户要求保留旧数据，另加一次性离线导入：备份 SQLite，以事务按外键顺序保留原 ID/token_hash/版本/消息，旧活动任务导成 Failed，核对行数和快照 hash；匿名 cookie 域改变后不能自然继承身份，需先确定归属领取办法，不能仅导表便宣称迁移完成。回退保留原 SQLite 和旧代码；Postgres 上线后的新数据不会自动反向同步。

## 5. 风险与最小验证

| 风险 | 验证与交付门槛 |
|---|---|
| Pi / Fastify 在函数环境不兼容 | 先部署独立 Preview 探针，验证 adapter、skills 打包、/tmp、流式模型、180 秒任务和断开浏览器后执行；失败先调整设计。 |
| waitUntil 丢派发或硬超时 | 故障注入派发前退出、执行中终止；下一次读/提交能回收，旧 worker 无法写入。 |
| 同步转异步改变事务语义 | 独立连接竞争测试：双提交、取消与提交、恢复与生成、事件序号、幂等重放；不能仅 mock Store。 |
| 公网费用及隐私 | 先确认访问范围，验证保护覆盖 API；密钥扫描 bundle/日志/ZIP，跨 cookie 越权返回 404。 |
| 部署成功但数据丢失 | 实际创建并重新部署，再用原 cookie 验证项目、消息、快照、恢复；核对生产数据库。 |

## 6. 实施任务

| 任务 | 文件与依赖 | 完成条件 |
|---|---|---|
| T1 平台探针 | 新增 scripts/probe-vercel.ts、api/index.ts 探针；先于正式迁移 | 验证实际套餐时限、Node、Fastify、Pi、打包、waitUntil 及 pg 真实事务池并发、回滚、连接复用；记录真实证据。 |
| T2 Postgres Store | 修改 server/store.ts；新增 server/database.ts（pg）、supabase/migrations/001_initial.sql；package.json/lock | await 全部调用；迁移可重复部署且无启动 DDL；AC-02/03 数据测试通过。 |
| T3 任务运行 | 修改 server/generate.ts、server/pi-builder.ts、server/project-tool-operations.ts、server/extensions/plan-mode/index.ts 及全部 Store 调用端 | 租约、串行事件队列、取消门禁和回收覆盖 AC-03/04。 |
| T4 Web 适配 | 新增 server/app.ts；修改 server/index.ts、api/index.ts、src/main.tsx 及实际 EventSource/设置组件 | 同源 API、轮询、配置只读；本地与云端入口共用路由。 |
| T5 部署配置 | 新增 vercel.json；修改 .env.example、README.md、package.json | 环境隔离、迁移步骤、打包排除、回退步骤可执行；落实访问范围决定。 |
| T6 验证上线 | 修改 tests/store.test.ts、tests/project-api.test.ts、tests/history.test.ts 等受影响测试；新增 tests/postgres-concurrency.test.ts | npm test、npm run build，Preview 完整业务验收和重部署持久化验证；Production 验证单独记录。 |

当前业务验证缺口：现有 SQLite 测试不覆盖独立实例、真实函数生命周期及重新部署持久化。建议后续生成针对 AC-01 至 AC-06 的验收计划，本阶段未执行测试或部署。实施前需确认受邀/公开访问、部署者提供模型密钥、是否迁移旧数据；平台凭据及套餐是接入时所需信息，不写入本文。

## 平台依据

2026-11-29 查阅官方资料：[Vercel 函数时限](https://vercel.com/docs/functions/configuring-functions/duration)、[Fluid compute / waitUntil](https://vercel.com/docs/fluid-compute)、[Supabase 连接方式](https://supabase.com/docs/guides/database/connecting-to-postgres)、[连接池](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits)。具体账户能力以 T1 实测为准。


## 7. 本轮评审修订（R1～R3，待复评）

依据 [设计评审](../review/design_review.md)。本节细化前文；不修改 AC，不宣称评审已通过。

### 7.1 Pending 与执行截止时间（R1）

lease_expires_at 在活动状态必须非空，统一使用数据库时钟（以毫秒 bigint 读写）；Pending 表示派发截止，Running/Validating 表示执行权截止。创建写 now+30秒，认领重新写 now+210秒；运行从认领起最多180秒，剩余30秒用于初始化及持久化。Vercel 剩余时限不足210秒时拒绝认领并安全置 Failed，不能开始一个注定无法完成的任务。T1 验证240秒函数上限及真实余量；本地入口使用同一210秒期限。租约到期不续租、不重跑；重复派发只在原 Pending 截止前竞争。

以下为事务内伪代码，lockProjectThenTask 必须按该顺序 SELECT FOR UPDATE，复读所属关系；nowMs 来自锁取得后的数据库 clock_timestamp。所有终态修改、事件和失败消息共用同一事务连接。

```ts
// create：同原入队事务写任务、用户消息和 task.created
await insertPending(tx, { ...input, lease_expires_at: (await nowMs(tx)) + 30_000 });

// claim：失败也提交事务，不能 throw 导致失败标记被回滚
return transaction(async tx => {
  const task = await lockProjectThenTask(tx, id);
  if (task.status !== 'Pending') return { claimed: false };
  const now = await nowMs(tx);
  if (task.lease_expires_at <= now || invocationRemainingMs() < 210_000) {
    await finishFailed(tx, task, 'DISPATCH_EXPIRED');
    return { claimed: false };
  }
  const token = randomUUID();
  await setRunning(tx, task.id, token, now + 210_000);
  return { claimed: true, token };
});

// recover：候选扫描不加行锁，每次最多20条；进入事务后重新判断
await transaction(async tx => {
  const task = await lockProjectThenTask(tx, candidateId);
  const now = await nowMs(tx);
  if (['Pending','Running','Validating'].includes(task.status)
      && task.lease_expires_at <= now) {
    await finishFailed(tx, task, 'EXECUTION_EXPIRED');
  }
});
```

新提交与详情读取先定向回收当前项目过期任务，再做最多20条全局回收，避免全局候选挤占本项目收敛机会。finishFailed 原子写 status=Failed、phase=NULL、finishedAt、安全错误码、失败事件和助手消息，保留 current_version_id；过期 worker 的后续更新全部因 token/终态/租约条件失败。旧导入活动任务直接终态化，无 NULL 活动租约。

### 7.2 数据库客户端与事务边界（R2）

移除 postgres.js 选型，新增依赖 pg 与对应 TypeScript 类型，具体版本在 T1 锁定。运行账户连接私有 schema 时全部使用 schema 限定表名，不依赖事务池外的 SET search_path。锁与 statement 超时用 SET LOCAL；无 session advisory lock。模块级 Pool 设置见第4节，查询不并行复用同一事务客户端。

```ts
// server/database.ts，拟议代码；省略 Pool 配置与应用错误映射
async function transaction<T>(run: (tx: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const value = await run(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { broken = true; }
    throw error;
  } finally { client.release(broken); }
}
```

事务中的 helper 只接收 tx，不访问 pool.query。独立读操作也通过短事务获得 statement_timeout；连接获取5秒超时，事务中无网络、模型调用或文件操作。查询错误回滚，连接异常销毁客户端；COMMIT 回包丢失时不自动重试模型或提交，以数据库终态/幂等键重新读取收敛。Vercel 实例共享模块 Pool，函数响应后不得 pool.end；T1 验证平台挂起时的池生命周期处理。真实数据库并发验证包括不同项目返回值不串行错配、事务回滚、连接复用、取消与提交竞争。

依据：[node-postgres 事务约束](https://node-postgres.com/features/transactions) 要求整个事务使用同一 client；[参数化查询](https://node-postgres.com/features/queries) 的 name 会创建命名 prepared statement，本方案不设置。切换只替换驱动，保留六表、私有 schema 和事务池，不新增 ORM。

### 7.3 Pi 回调、执行门禁与两类成功路径（R3）

已核对锁定 Pi 包本地 types.d.ts 的 ExtensionHandler 支持 Promise，runner 的 tool_call await handler；实施时仍需 T1/T3 以真实 hook 时序测试。职责明确如下：

| 入口 | 目标契约与阻断方式 |
|---|---|
| subscribe / 高频 message_update | 保持同步，只更新本地 plan、检查 localStopped 并入串行队列；订阅不会把 Promise 当同步异常。所有 Promise rejection 有捕获，设置 localStopped、freeze、abort。 |
| webPlanMode tool_call | 改 async handler，await guardAsync；拒绝时返回 block，不依赖 runner 是否吞异常。规划阶段仍拒绝写。 |
| message_end / turn_end / agent_end | 本地状态同步变更后只排队持久化；agent_end 触发 followUp 前由 async guard 检查；后续真正模型请求仍经过预算门禁。 |
| read/access/writeFile/mkdir | 拆开纯路径验证与异步授权，每个 operations 实现 await guardAsync，写入前再看 frozen/phase；不改变文件大小和路径限制。 |
| 模型 streamFunction | flush 队列，await reserveModelCall 后才发请求；同事务复核 token、活动状态、数据库期限和 calls<10 并递增。调用失败仍计数，不自动重试。 |

同步规划回调原 guard:()=>void 改为 guardLocal:()=>void，另传 guardAsync:()=>Promise<void>、publishQueued:(snapshot)=>void。publish 入队时 structuredClone，不读取稍后已改变的可变 plan。队列每次数据库更新先锁项目和任务，复读 state 后按字段更新；禁止将旧 state_json 整体覆盖调用预算或取消状态。

```ts
// 核心队列语义；localStopped 与 freeze 作用于同一次执行
let tail: Promise<void> = Promise.resolve();
let firstError: unknown;
function enqueue(job: () => Promise<void>) {
  if (localStopped) return;
  tail = tail.then(async () => {
    if (localStopped) return;
    await job();
  }).catch(error => {
    firstError ??= error;
    localStopped = true;
    work.freeze();
    void session.abort().catch(() => {});
  });
}
async function flush() {
  await tail;
  if (firstError) throw firstError;
  if (localStopped) throw new Problem(409, 'TASK_NOT_EXECUTING');
}

// 规划扩展：数据库取消在 hook 被阻断；operations 再次检查兜底
pi.on('tool_call', async event => {
  try { await guardAsync(); }
  catch { return { block: true, reason: 'TASK_NOT_EXECUTING' }; }
  if (plan.phase === 'planning' && event.toolName !== 'read')
    return { block: true, reason: 'PLAN_READ_ONLY' };
});

// pi-builder：所有成功统一经过一个受 token 保护的事务
work.freeze();
await flush();
await finishSuccess({ taskId, runToken, snapshot, changed: work.changed().length > 0 });
```

finishSuccess 事务先锁项目/任务，复核 token、活动状态、未过期、baseRevision、plan 完成和 snapshot 格式。不变且已有 baseVersionId：不建新版本、不增 revision，写 Succeeded、finishedAt、助手消息和 task.succeeded（指向现有版本）。有变更或首次生成：执行第3节生成版本提交逻辑。两分支都在同事务附加 execution.saved，事件在终态变更前分配或通过事务内部专用 appendEvent 写入；外部 event/状态更新不允许终态尾写。flush 后关闭订阅入队入口，再提交，清除取消轮询；finally 只释放会话和临时文件。

失败使用 finishFailure(taskId,runToken,error)：按统一锁序，仅在 token 匹配且仍活动、未过期时原子写 Failed/事件/消息；已取消、已成功、token不符则无操作；已过期交 recover 处理。轮询发现取消或过期设置 localStopped 并 abort。工具授权后发生取消仍可能有本地内存操作，但取消后的数据库提交和新预算预留均被拒绝；不承诺撤回已经发送的模型请求。

### 7.4 任务与验证增补

T1 增加 pg 连接池与实际 Supabase 事务探针；T3 明确覆盖规划扩展异步接口、两类成功、失败与尾事件；T6 增加入队后认领前崩溃、延迟认领竞争、规划取消、工具前取消、calls=10、无修改成功、旧 token 失败回调、慢数据库与队列 rejection。断言原版本不变、终态唯一、无未处理 rejection、没有取消后新预留的模型调用。

R1～R3 为本轮设计响应，需复评确认。业务选择（访问范围、部署者密钥、存量迁移）和平台探针继续保持未决/待验证；无源码实现、自动测试或生产发布证据。
