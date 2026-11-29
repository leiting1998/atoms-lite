# 技术方案：项目 History 版本管理

> Feature：997 | Profile：simple | 状态：修订版，待复评；存量迁移不在本次启用范围
> 代码基线：当前工作区；仓库尚无 HEAD，源码均未提交。未修改业务源码。
> 模板：`.agents/skills/my-create-design/assets/templates/TECH_DESIGN.simple.tmpl.md`
> 需求来源：[BRIEF](../BRIEF.md) 与 2026-11-29 用户会话；无 PRD。

## 需求依据与验收

当前确定目标是降低每轮对话产生的代码存储，同时允许用户主动保留版本。本设计接续 BRIEF 的 AC 编号，以下为有效 AC 维护位置；BRIEF 改为引用本文。

- AC-01：新项目连续成功生成多轮后，仅保留当前最新代码版本及固定版本；失败、取消、过期提交均不替换或删除当前版本。
- AC-02：用户固定当前版本后，再生成新版本，原固定版本仍可读取完整代码和预览；重复固定不产生副本。
- AC-03：History 展示当前最新与固定版本，标记当前/已固定；历史查看不改变下一轮对话的当前代码基线。

- AC-04：首版支持将固定快照恢复为当前代码；后续对话基于恢复后的代码，快照仍保持固定。恢复不回退或删除任何对话记录。
- AC-05：所有用户与助手对话记录保持原样；源码淘汰只处理生成产物及内部运行副本，不修改 messages。固定、恢复与清理后均校验完整对话内容与顺序不变。

2026-11-29 用户补充确认：对话保留，生成代码只保留最新版与固定快照，首版包含固定及恢复。存量版本的迁移时间与保护方式尚未确定；取消固定暂不纳入首版。此次只更新设计。

## 最小实现方案

### 当前链路与存储证据

`server/store.ts` 的 saveGeneratedSnapshot 与旧 commit 均插入 versions，再更新 projects.current_version_id。create 将当前 files 复制进 tasks.state_json，任务结束未清除。`server/generate.ts` 使用 SessionManager.create 在 data/sessions/<taskId> 持久化模型上下文；finally 仅 dispose，不删除目录。源码片段写入 tasks.state_json.progress.code；events 仅存 phase/message/updatedAt，没有代码或回复文本副本，不新增事件清理分支。

`server/index.ts` 的 projectDetail 输出版本列表，SSE 周期输出相同详情。`src/main.tsx` 向 BuilderWorkspace 传版本数据；其 History 已支持历史查看。复用这些路径，不新增服务或依赖。

### 保留规则与数据模型

在 versions 增加 `is_pinned INTEGER NOT NULL DEFAULT 0 CHECK(is_pinned IN (0,1))`。一个版本可同时是当前版本和固定版本；固定仅修改元数据，不复制 body_json。保留条件为 current_version_id 匹配或 is_pinned=1。

通过 PRAGMA table_info 检测列后执行一次 ALTER TABLE，兼容已有 SQLite。所有 INSERT 改为显式列名，现有测试中的六列位置 INSERT 同步调整。所有 projects/messages 的位置 INSERT 同样改为显式列名。无需新表或后台清理队列。

第一版支持快照固定、查看和恢复，不加入取消固定、命名或版本差异比较。用户可固定多个版本，未指定数量限制。固定版本的空间增长属于用户主动保留。

存量保护采用持久化 `projects.history_policy INTEGER NOT NULL DEFAULT 0 CHECK(history_policy IN (0,1))`：升级已有项目默认为 0；仅此版本之后新建项目在 create 的同一事务内显式写 1。0 表示旧版保留模式，1 表示仅最新与固定。任何启动或普通生成、固定、恢复均不得把 0 改成 1。淘汰入口统一读取该字段，0 直接跳过删除；详情返回 historyPolicy，旧项目界面说明“历史保留模式，尚未迁移”。固定与恢复仍可用，但不会删除旧代码。此为迁移未定期间的保护隔离，不代表用户批准永久保留旧历史；项目切换入口与存量批量删除不在本次范围，等待业务决定后另行设计。重启不改变策略。

为完整归档已展示回复，messages 增加可空 `task_id TEXT REFERENCES tasks(id)` 与 `assistant_seq INTEGER`，并增加部分唯一索引 `(task_id,assistant_seq) WHERE task_id IS NOT NULL AND assistant_seq IS NOT NULL`。历史 messages 原样保留且两列为空；新模型回复用任务内递增序号定位消息。created_at 固定为首次出现时间，显示排序改为 messages.rowid（本项目不删除并重插对话记录），避免同毫秒 UUID 排序打乱用户/助手顺序。task_id/seq 为内部元数据，不对预览环境输出。

### 接口与权限

新增 `POST /api/projects/:id/versions/:vid/pin`，请求体 `{}`，成功返回 `{id,isPinned:true}`。沿用现有 POST 来源和 JSON 校验，以及匿名 cookie 的项目所有权检查。Store 内先 own，再按 project_id 与 vid 联查，跨项目和不存在均 404。重复请求成功，禁止 INSERT 形成副本。

projectDetail.versions 增加布尔 isPinned；GET 单版本仍返回既有完整 Snapshot，可附带 isPinned。列表继续按 created_at,id 排序，页面不以数组下标作为永久版本号，改用保存时间与短 ID，避免删除后 V 编号重排。

固定与成功提交均使用 BEGIN IMMEDIATE。若固定先提交，旧当前版本保留；若生成先提交并删除目标，固定返回 404，UI 提示“版本已更新，请刷新后重试”。固定不改变 projects.revision，避免使运行中的生成任务过期。

### 快照恢复契约

新增 `POST /api/projects/:id/versions/:vid/restore`，请求体 `{expectedRevision:number}`，成功返回 `{currentVersionId,revision}`。在 BEGIN IMMEDIATE 内校验所有权、目标属于该项目且已固定；不存在/跨项目返回 404，未固定返回 409 SNAPSHOT_NOT_PINNED。恢复前验证 Snapshot 可规范化，格式错误返回 422，保持当前状态。

恢复直接把 current_version_id 指向固定快照，不复制代码。revision 加一，updated_at 更新；快照 created_at 保持原保存时间。若已经是当前版本，返回当前指针与 revision，不重复增加 revision，因此响应丢失后的直接重试安全。若目标不是当前版本且 expectedRevision 不匹配，返回 409 STALE_BASE，禁止旧请求覆盖后来的修改。

存在 Pending/Running/Validating 任务时返回 409 PROJECT_BUSY，不自动取消任务。恢复和 create 同用写事务，先恢复则新任务读取恢复后的代码，先创建则恢复被拒绝。生成提交继续沿用 revision 检查。

history_policy=1 的项目恢复成功后同一事务内淘汰旧的未固定当前代码；已固定旧当前仍保留。UI 在恢复前说明“当前未固定代码将被替换，对话记录保留”，允许先固定当前版本；恢复后回到当前预览。下一轮对话使用恢复后的代码，完整对话时间线不回退。恢复本身不新增伪造的助手消息。

### 写入、淘汰与副本清理

成功保存事务顺序：校验 executing、格式和 baseRevision → 插入新版本 → 更新当前指针和 revision → 终态任务写入与事件 → 删除本项目非当前且未固定版本。任一步失败回滚全部变更。saveGeneratedSnapshot 和 commit 共用一个事务内淘汰辅助函数，辅助函数不自行开启事务。

失败、取消不淘汰版本；任务仍保留身份、request_key/hash、进度、计费与结束时间，保证重试幂等。终态 state 压缩只删除生成代码和运行上下文，messages 记录（含文本里的代码）保留；events 保持现状。

### 用户可见回复：先持久化，再展示

不再以 progress.text 作为产品回复的数据源。Generator 对 assistant message_start 分配任务内 seq，text_delta 从 SDK 的累积 text 内容生成完整字符串，绕过现有 80ms 进度节流，先在 SQLite 事务中 upsert messages，再由现有详情/SSE 展示。只提取 text block，不提取 thinking、工具参数或源码保存工具的输出；不使用原有 slice(0,32000) 截断已归档回复。message_end 用最终权威 text 覆盖同一消息，多个 assistant 消息分别递增 seq。空文本不插入行，seq 可以有空档。核心 SDK 事件形状已由本地 modes/json-event.d.ts 核实存在 message_end；实施时用锁定 SDK 事件夹具验证实际 content 字段。

归档更新在单写事务中检查任务状态。Running/Validating 可写；Succeeded 后至模型停止前仍允许归档 message_end/后续助手文本，但这些回调不得修改任务状态、版本或源码。Cancelled/Failed 不再接受新回复，取消/失败事务发生前已展示的文本早已归档，完整保留。每个消息 seq 的 delta 按 SDK 回调顺序同步写入，message_end 最后写入，禁止异步写入乱序覆盖最终文本。持久化失败则停止模型且不展示未落库文本；finally 不将该任务目录标为可清理。

保存工具的 summary 继续作为独立的保存说明保留一次（原有事务确保只有一次成功保存），不拿它代替模型 text；ChatTimeline 从 messages 展示流式增长的那一行，移除 progress.text 的第二份展示，避免重复回复。成功后的文本可能晚于保存说明，显示顺序按首次入库顺序，不将说明冒充模型正文。

成功/失败/取消/启动时 Running、Validating → Failed 均走终态源码压缩。取消时先终态更新阻止代码写入，Generator finally 必须等 abort/dispose 完成再清理会话目录。只有新版创建的任务在初始 state 写 `dialogueArchiveVersion:1`，terminalState 保留它；清理目录还必须检查该标记及“本次归档无持久化失败”。重启仅清理带该标记的终态任务目录：所有可见内容都已先落库，不必从 Pi 文件重放。旧任务无该标记，其会话和 state 保留，避免对历史回复完整性作无法证明的假设；旧任务副本迁移与旧项目历史迁移一并待决。清理失败记录日志，下次启动重试，活跃任务目录不动。路径仅由数据库任务 ID 派生并校验在 data/sessions 内。

SQLite 删除后文件未必立即缩小：页面会复用空闲页，验收比较逻辑源码字节和持续增长，不承诺数据库文件立即变小。离线备份、VACUUM 与存量会话清理待迁移决定后单独操作，禁止每轮 VACUUM。

## 供评审的代码设计（for review check）

以下均为拟议 TypeScript/SQL 示意，未实现、未执行。外围 HTTP 注册及 Snapshot 规范化沿用现有代码；片段展示核心规则，不替代完整实现。

```ts
// server/store.ts：拟新增，调用时无外层事务
pinVersion(projectId: string, versionId: string, visitorId: string) {
  return this.transaction(() => {
    this.own(projectId, visitorId);
    const row = this.db.prepare(
      'SELECT id FROM versions WHERE project_id=? AND id=?'
    ).get(projectId, versionId);
    if (!row) throw new Problem(404, 'NOT_FOUND');
    this.db.prepare(
      'UPDATE versions SET is_pinned=1 WHERE project_id=? AND id=?'
    ).run(projectId, versionId);
    return { id: versionId, isPinned: true };
  });
}
// 仅在允许启用新保留规则的项目成功提交事务内调用。
// 调用方已写入并验证当前版本，projectId 来自任务记录。
private pruneVersions(projectId: string) {
  const p = this.db.prepare(
    'SELECT current_version_id,history_policy FROM projects WHERE id=?'
  ).get(projectId) as {current_version_id: string | null; history_policy: number} | undefined;
  if (!p) throw new Problem(404, 'NOT_FOUND');
  if (p.history_policy !== 1) return; // 旧项目统一保护，恢复和生成均经过此处
  if (!p?.current_version_id) throw new Problem(409, 'CURRENT_VERSION_MISSING');
  const current = this.db.prepare(
    'SELECT id FROM versions WHERE project_id=? AND id=?'
  ).get(projectId, p.current_version_id);
  if (!current) throw new Problem(409, 'CURRENT_VERSION_MISSING');
  this.db.prepare(`DELETE FROM versions
    WHERE project_id=? AND id<>? AND is_pinned=0`
  ).run(projectId, p.current_version_id);
}
```

```ts
// server/store.ts：拟议终态白名单。保持任务幂等元数据在 tasks 原列中。
function terminalState(s: any) {
  return {
    dialogueArchiveVersion: s.dialogueArchiveVersion,
    snapshotSchema: s.snapshotSchema,
    projectKind: s.projectKind,
    baseVersionId: s.baseVersionId, // 仅为历史引用，目标可能已被淘汰
    baseRevision: s.baseRevision,
    calls: s.calls, tools: s.tools, executionMs: s.executionMs,
    repairs: s.repairs, startedAt: s.startedAt, finishedAt: s.finishedAt,
    plan: s.plan,
    progress: s.progress && {
      phase: s.progress.phase, message: s.progress.message,
      updatedAt: s.progress.updatedAt
    }
  };
}
```

Review 重点：所有生成入口是否遵循同一淘汰规则；终态清理是否影响消费者；events/plan/message 是否藏有完整源码；取消后的回调是否仍可能写回代码；旧版本读请求与固定请求遇到淘汰是否正确处理。baseVersionId 和历史成功事件允许指向已淘汰版本，不作为可读取承诺。

```ts
// server/store.ts：拟议恢复逻辑，复用现有 transaction/own/version。
restoreVersion(projectId: string, versionId: string,
               visitorId: string, expectedRevision: number) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    throw new Problem(400, 'INVALID_REQUEST');
  return this.transaction(() => {
    const p = this.own(projectId, visitorId);
    const target = this.db.prepare(
      'SELECT id,is_pinned FROM versions WHERE project_id=? AND id=?'
    ).get(projectId, versionId) as {id: string; is_pinned: number} | undefined;
    if (!target) throw new Problem(404, 'NOT_FOUND');
    if (!target.is_pinned) throw new Problem(409, 'SNAPSHOT_NOT_PINNED');
    if (this.db.prepare(`SELECT id FROM tasks WHERE project_id=?
        AND status IN ('Pending','Running','Validating')`).get(projectId))
      throw new Problem(409, 'PROJECT_BUSY');
    this.version(versionId); // 规范化失败则回滚，不改变指针
    if (p.current_version_id === versionId)
      return { currentVersionId: versionId, revision: p.revision };
    if (p.revision !== expectedRevision) throw new Problem(409, 'STALE_BASE');
    this.db.prepare(`UPDATE projects SET current_version_id=?,
      revision=revision+1,updated_at=? WHERE id=?`
    ).run(versionId, Date.now(), projectId);
    this.pruneVersions(projectId); // 内部统一检查 history_policy
    return { currentVersionId: versionId, revision: p.revision + 1 };
  });
}
```

```ts
// Store 拟议归档骨架：seq 由 Generator 按 message_start 分配并保持到 message_end。
// 在任何 UI 发布之前同步完成；末态正文只允许成功任务继续归档。
archiveAssistant(taskId: string, seq: number, text: string) {
  return this.transaction(() => {
    const t = this.task(taskId);
    if (!['Running', 'Validating', 'Succeeded'].includes(t.status)) return;
    if (!text) return;
    const old = this.db.prepare(
      'SELECT id FROM messages WHERE task_id=? AND assistant_seq=?'
    ).get(taskId, seq) as {id: string} | undefined;
    if (old) {
      this.db.prepare('UPDATE messages SET content=? WHERE id=?').run(text, old.id);
    } else {
      this.db.prepare(`INSERT INTO messages
        (id,project_id,role,content,created_at,task_id,assistant_seq)
        VALUES(?,?,?,?,?,?,?)`
      ).run(uuid(), t.project_id, 'assistant', text, Date.now(), taskId, seq);
    }
  });
}
```

### 前端状态

BuilderWorkspace 的版本条目增加独立“固定”按钮，与查看按钮平级，避免嵌套 button。点击期间禁用重复操作，成功即刷新详情，随后 SSE 收敛；失败展示错误并允许重试。当前且固定显示两个标签。正在生成期间允许固定已保存当前版本。

历史选择 ID 若从新列表消失，清除 historicalId 并回到当前版本，显示提示；fetch 404 同样处理。固定快照提供“恢复”按钮；恢复中禁用重复操作，任务活跃时禁用并说明原因；409 后刷新详情，保留用户选择。恢复仅在服务端成功后更新当前版本。继续沿用对话始终基于当前版本的语义。项目切换清空固定请求状态，迟到响应按 projectId/versionId 校验后才更新 UI。

## 实施任务与验证

| 任务 | 文件/模块 | 关联 AC | 依赖 | 完成条件与验证 |
|---|---|---|---|---|
| T1 数据兼容 | server/store.ts；tests/project-save.test.ts、project-api.test.ts | 01、02 | 无，旧项目固定为 policy=0 | 旧数据库可开，policy 默认 0，新项目显式 1，重启及恢复不改变 policy；messages 原行不改；新字段默认值正确；重复启动无误；位置 INSERT 全部替换 |
| T2 固定链路 | server/store.ts、server/index.ts；tests/project-api.test.ts | 02 | T1 | 固定幂等；未登录、越权、错项目、删除后固定均验证；POST 来源校验有效 |
| T3 成功淘汰 | server/store.ts；tests/store.test.ts、project-save.test.ts | 01、02 | T1 | 连续三轮仅最新；固定后保留两份；两种提交入口；事务注入失败回滚；取消与 stale base 不删除 |
| T4 副本生命周期 | server/store.ts、generate.ts、index.ts、progress.ts；针对性测试 | 01、05 | T3 | 新任务成功/失败/取消/重启均去掉任务源码；旧任务无归档标记不清理；多消息文本先落库再显示，取消、失败、最终文本和重试无丢失重复；包含 SQLite 写入失败与停止模型前后边界；src/components/ChatTimeline.tsx 与 messages 排序同步调整；成功/失败/取消/重启均去掉新任务源码，保留幂等；会话清理失败可重试；活跃目录不删；迟到回调不复活 |
| T5 History 交互 | src/main.tsx、components/BuilderWorkspace.tsx、light-theme.css | 02、03 | T2、T3 | 最新与固定标签、固定后再生成仍能读与预览、404 回退、切项目迟到响应隔离 |
| T7 恢复链路 | server/store.ts、server/index.ts、src/main.tsx、components/BuilderWorkspace.tsx；API/Store 测试 | 04、05 | T1–T3 | 恢复后继续生成使用恢复代码；固定不丢；旧未固定当前被淘汰；重复请求、陈旧 revision、忙碌任务、越权、格式错误与回滚均验证；messages 完整不变 |
| T6 集成验收 | tests/ 与实际浏览器操作 | 全部 | T1–T5、T7 | npm test、npm run build；真实 History 固定→生成→查看→恢复→继续生成；对话内容和顺序始终保留；比较多轮逻辑源码字节与会话目录，无固定时不随轮数线性累积完整代码 |

每阶段测试通过后进入依赖阶段，最终集成另验。现有 tests/project-save.test.ts、store.test.ts、project-api.test.ts 可扩展；没有现成 History 业务自动化，需补集成场景并实际浏览器验收。本文未运行测试，不构成评审或验收通过。

## 关键决定与未决问题

方案保持单 Store、单 versions 表和现有 SSE；一个固定字段的维护成本低于复制固定版本的新表。暂不采用内容寻址、增量压缩、通用版本服务，因为清理默认历史已能满足当前目标。

终态数据白名单引入一处需随前端进度字段维护的契约；以所有终态出口测试约束。会话文件无法与 SQLite 原子删除，采用终态后清理和启动重试，无需任务队列。

用户已确认对话完整保留与首版固定、恢复。仍待确定存量迁移的时间及保护方式（policy=0 项目与无归档标记旧任务当前均受保护），不再询问是否需要恢复。下一步由 my-review-design 审查恢复覆盖提示、revision 并发、数据保护及副本清理；保持 draft。

## 修订记录

2026-11-29：针对首轮评审两个 P1，增加项目持久化淘汰准入与新任务归档标记；将可见回复改为 messages 先写后显，补齐取消/失败/成功后文本、消息去重、旧任务保护和验证任务；修正 events 不含源码的事实。
