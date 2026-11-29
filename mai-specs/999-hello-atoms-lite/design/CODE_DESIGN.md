# 核心代码设计

[返回技术方案](TECH_DESIGN.md)

以下为拟议 TypeScript 风格伪代码，未实现、未编译；db 为同步 SQLite 事务接口，外围 HTTP/schema 校验和 SQL 参数绑定样板省略。所有状态更新必须走这些事务边界，不能由模型直接调用数据库。

## 类型与模块边界

```typescript
type TaskStatus = 'Pending' | 'Running' | 'Validating' |
  'Succeeded' | 'Failed' | 'Cancelled';
type Phase = 'planning' | 'editing' | 'checking' | 'waiting';
type FileSet = Record<string, string>;
type PlanStep = { id: string; title: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' };
type Criterion = { id: string; requirement: string; originVersionId: string | null;
  kind: 'interaction' | 'display'; interaction: string | null; outcome: string };
type Analysis = { scope: string; criteria: Criterion[]; plan: PlanStep[];
  clarification: string | null };
type Check =
  | { op: 'click'; selector: string }
  | { op: 'fill'; selector: string; value: string }
  | { op: 'check'; selector: string }
  | { op: 'assertText'; selector: string; expected: string };
type TestCase = { criterionId: string; steps: Check[] };
type ValidationReport = { taskId: string; analysisHash: string; candidateHash: string;
  runtimePolicyVersion: string; passed: boolean; buildErrors: string[];
  runtimeErrors: string[]; criteria: { id: string; passed: boolean; evidence: string }[] };
// 单 Agent 使用同一会话，Skill 是被按需加载的可信操作规范。
type SkillId = 'requirements' | 'implementation' | 'verification' | 'repair';
type ToolName = 'setPlan' | 'askUser' | 'defineCriteria' |
  'readFiles' | 'writeCandidate' | 'defineChecks' | 'validateCandidate' | 'finish';
type AgentState = { piSessionPath: string; piSessionId: string; sdkVersion: string;
  skillHashes: Partial<Record<SkillId, string>>; contextVersion: number };
// 运行工具真实执行，不能被 Skill 或模型自报替代。
type Validate = (bundle: string, checks: TestCase[], signal: AbortSignal) => Promise<ValidationReport>;
```

## server/tasks.ts：创建、权限、幂等与互斥

```typescript
function createTask(visitorId, projectId, key, prompt, retryOf) {
  return db.immediateTransaction(() => {
    const project = db.projectOwnedBy(projectId, visitorId);
    if (!project) throw error(404, 'NOT_FOUND');
    const hash = sha256(canonicalJson({ prompt, retryOf }));
    const old = db.taskByIdempotencyKey(projectId, key);
    if (old) {
      if (old.requestHash !== hash) throw error(409, 'KEY_REUSED');
      return old;
    }
    if (db.activeTask(projectId)) throw error(409, 'PROJECT_BUSY');
    if (retryOf && !db.failedOrCancelledTaskInProject(retryOf, projectId))
      throw error(409, 'INVALID_RETRY');
    enforcePersistedRateLimits(visitorId);
    const id = uuid();
    const messageId = db.insertMessage({ projectId, taskId: null, role: 'user', content: prompt });
    const task = db.insertTask({ id, projectId, requestMessageId: messageId,
      baseVersionId: project.currentVersionId, baseRevision: project.revision,
      retryOf, idempotencyKey: key, requestHash: hash, status: 'Pending' });
    db.linkMessageTask(messageId, id);
    appendEvent(db, id, 'builder', 'task.created', {});
    return task;
  });
}
```

初次项目创建在同一事务先查项目 id 归属和同 key 任务，再创建项目与上述记录；不能先创建项目再以第二事务创建首任务。UNIQUE 部分索引兜底并发互斥，约束错误映射 409，不直接泄漏 SQL。

## server/versions.ts：提交与取消竞争

```typescript
function commitCandidate(taskId, candidate, report) {
  if (!report.passed || report.runtimeErrors.length ||
      report.buildErrors.length || !report.criteria.length ||
      report.criteria.some(x => !x.passed)) throw error(409, 'NOT_VALIDATED');
  return db.immediateTransaction(() => {
    const task = db.task(taskId);
    if (task.status !== 'Validating') return { committed: false };
    assertBudgetRemaining(task);
    assertExactCriteriaAndBindings(task, candidate, report);
    const project = db.project(task.projectId);
    if (project.revision !== task.baseRevision) {
      db.setTaskFailed(task.id, 'STALE_BASE');
      appendEvent(db, task.id, 'builder', 'task.failed', { code: 'STALE_BASE' });
      return { committed: false };
    }
    const versionId = uuid();
    db.insertVersion({ id: versionId, projectId: project.id, taskId,
      files: candidate.files, bundle: candidate.bundle, report, baseline: task.analysis.criteria });
    db.updateCurrentVersion(project.id, versionId, project.revision + 1);
    db.setTaskSucceeded(taskId);
    appendEvent(db, taskId, 'builder', 'task.succeeded', { versionId });
    return { committed: true, versionId };
  });
}
function cancelTask(visitorId, taskId) {
  const result = db.immediateTransaction(() => {
    const task = db.taskOwnedBy(taskId, visitorId);
    if (!task) throw error(404, 'NOT_FOUND');
    if (task.status === 'Cancelled') return task;
    if (!['Pending','Running','Validating'].includes(task.status))
      throw error(409, 'ALREADY_TERMINAL');
    db.setTaskCancelled(task.id);
    appendEvent(db, task.id, 'builder', 'task.cancelled', {});
    return db.task(task.id);
  });
  abortControllers.get(taskId)?.abort();
  runner.killTask(taskId);
  return result;
}
```

竞争语义：事务先成功提交的一方生效。取消先提交，后到结果被拒；成功先提交，取消返回已终结。保存失败整笔回滚，旧指针不动，worker 再尝试记录 Failed/SAVE_FAILED；数据库仍不可写时不发送成功，服务恢复启动清理残留。

## server/agent/pi-adapter.ts：受控执行

```typescript
async function build(task, signal) {
  // openControlledPiSession 是产品适配函数，不是 Pi 官方 API 名。
  // 内部调用 createAgentSession，配置显式资源、默认工具禁用和持久 SessionManager。
  const handle = await openControlledPiSession(task);
  const session = handle.session;
  const unsubscribe = session.subscribe(event => {
    handle.persistAllowedProductEvent(event); // 不含 reasoning；先落库再 SSE
  });
  // 适配器监听数据库已提交的 waiting 通知，不在 askUser 内等待 abort。
  const unwatchWaiting = handle.onWaitingRequested(() => {
    handle.scheduleAbortAfterToolReturns();
  });
  const stop = () => { void session.abort(); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) throw cancelledError();
    await session.prompt(handle.buildUserInput());
    const state = loadTask(task.id);
    if (state.status === 'Succeeded' || state.status === 'Cancelled') return;
    if (state.phase === 'waiting') {
      await handle.ensurePersistedAndIdle();
      return;
    }
    failAndSettleIfActive(task.id, 'NO_VALID_RESULT');
  } catch (error) {
    // 已成功提交不可因 Pi/文件清理失败回写 Failed。
    if (loadTask(task.id).phase !== 'waiting') handle.failIfStillActive(error);
  } finally {
    signal.removeEventListener('abort', stop);
    try {
      await session.abort(); // 工具返回后等待停止；禁止把 waiting 当普通失败
      if (loadTask(task.id).phase === 'waiting') {
        await handle.ensurePersistedAndIdle();
        markWaitingReadyIfSameRound(task.id, handle.waitRound);
      }
    } catch (error) {
      failWaitingIfSameRound(task.id, handle.waitRound, 'SESSION_UNAVAILABLE');
    } finally {
      unwatchWaiting();
      unsubscribe();
      session.dispose();
    }
  }
}
```

worker 捕获 schema、超时、取消及运行异常并调用 failIfActive；Cancelled 不再写 Failed。所有持久化方法检查活跃态，防止被取消后写回执行状态；repair_count 只在实际进入下一修复轮时递增。模型格式纠正也受模型调用总数限制。

## 恢复版本与澄清幂等补充

恢复在 versions 增加 `restore_key nullable text`、`restore_request_hash nullable text`，唯一索引 `(project_id, restore_key) WHERE restore_key IS NOT NULL`；这是主文 versions 表的两项附加字段，解决响应丢失后恢复重试重复创建版本的问题。恢复事务先查 key 和 hash，再检查归属、活跃任务、expectedRevision，复制已验证历史文件及报告，设置 restored_from，插入版本并更新当前指针/revision。重复 key 同 hash 返回该次版本；不同 hash 返回 409。

澄清在 tasks 增加 `clarification_key nullable text`、`clarification_hash nullable text`，每任务仅一个待回答澄清轮；第二次分析若仍信息不足可更新问题并清空该轮 key，轮号存在 clarification_json。请求携带 clarificationRound，服务端先检查已完成轮的幂等记录（在 clarification_json.answers 中保留 key/hash/round），再校验当前 waiting 和 round。旧轮不同请求返回 409，防止重复恢复队列。消息、回答记录、状态重回 Pending 和事件同事务提交。

## 审查关注点

- 确认所有写路径均复用权限与事务边界，包括恢复、澄清和 SSE 读取。
- 确认测试方案仅可操作页面，不能注入代码；生成内容从未进入平台 DOM 或测试宿主环境。
- 确认取消先于提交时不会被任何角色、异常处理或 SSE 回调恢复为成功。
- 数据字段附加项实施时必须合并到同一个 001.sql，不建立两套契约。

## 覆盖集合与报告绑定（拟议伪代码）

```typescript
function assertCompleteCases(criteria, cases) {
  assertValidCriteria(criteria);
  const expected = new Set(criteria.map(c => c.id));
  const actual = new Set(cases.map(c => c.criterionId));
  if (actual.size !== cases.length || actual.size !== expected.size ||
      [...actual].some(id => !expected.has(id)) ||
      cases.some(c => !c.steps.some(s => s.op === 'assertText')) ||
      criteria.some(c => c.kind === 'interaction' &&
        !cases.find(x => x.criterionId === c.id)?.steps.some(s =>
          ['click', 'fill', 'check'].includes(s.op))))
    throw candidateError('INCOMPLETE_TEST_COVERAGE');
}
function assertExactCriteriaAndBindings(task, candidate, report) {
  const expected = new Set(task.analysis.criteria.map(c => c.id));
  const ids = report.criteria.map(c => c.id);
  if (ids.length !== expected.size || new Set(ids).size !== ids.length ||
      ids.some(id => !expected.has(id)) ||
      report.taskId !== task.id || report.analysisHash !== task.analysisHash ||
      report.candidateHash !== task.candidateHash ||
      candidate.binding.candidateHash !== task.candidateHash ||
      report.runtimePolicyVersion !== RUNTIME_POLICY_VERSION)
    throw error(409, 'REPORT_BINDING_MISMATCH');
}
```

Builder 不控制 report；可信 runner 逐条验证 expectedCriteria、实际断言证据及运行结果，任何未执行项填 passed=false。报告的哈希绑定来自可信调用方，不读取模型自报值。

## 持久预算入口（拟议伪代码）

```typescript
// 在 Pi 实际模型请求边界调用，不在 session.prompt 外自建模型循环。
// 此为产品 callback；Pi 对应注入位置与类型须在 T01 锁版验证。
function reservePiModelRequest(taskId) {
  return db.immediateTransaction(() => {
    const task = requireExecutingTask(taskId); // Running/Validating 且非 waiting
    const used = task.usage.executionMs + elapsedActiveSegment(task.usage);
    if (task.usage.modelCallCount >= 10 || used >= 180000)
      throw error(409, 'BUDGET_EXHAUSTED');
    db.incrementModelCallCount(taskId);
    return { timeoutMs: Math.min(60000, 180000 - used) };
  });
}
```

Pi 受控请求入口合并任务取消和超时；每次实际调用均需先执行 reservePiModelRequest。时间段结算与进入 waiting/终态同事务；启动恢复对残留段封顶结算并失败，不重置。版本恢复复制 baseline_json；需求归并检查旧 id 全覆盖，删除无明确用户依据时进入澄清。

DR-01–05 修订后仍为设计示意，尚未实现、编译或运行验证。运行策略和预算细则以主文 §6 为共同契约，不建立第二份可配置规则。

## 产品工具门禁（Pi 自定义工具扩展）

拟议伪代码：执行器只接受白名单工具。Skill 正文不扩展工具权限。

```typescript
async function executeGuardedTool(taskId, call, signal) {
  const task = requireExecutingTaskAndBudget(taskId); // waiting 一律拒绝
  switch (call.name) {
    case 'setPlan': return persistReadOnlyPlan(task, call.args);
    case 'askUser': {
      const result = settleAndPersistWaiting(task, { ...call.args, ready: false });
      notifyAdapterWaitingCommitted(taskId, result.round); // 非阻塞，不 await abort/idle
      return { kind: 'waiting', round: result.round };
    }
    case 'defineCriteria': return reconcileAndInvalidateReport(task, call.args);
    case 'readFiles': return readBoundProjectFiles(task, call.args);
    case 'writeCandidate': {
      chargeRepairAttemptIfRepairMode(task);
      invalidateReportAndChecks(task.id);
      return persistAndBundleCandidate(task, call.args);
    }
    case 'defineChecks': {
      requireCandidateAndCriteria(task);
      assertCompleteCases(task.analysis.criteria, call.args.cases);
      return persistChecksAndInvalidateReport(task, call.args);
    }
    case 'validateCandidate': {
      const input = requireCurrentCompleteValidationInput(task);
      const report = await runner.validate(input, signal);
      persistBoundReportIfActive(task.id, report);
      if (!report.passed) throw candidateError('VALIDATION_FAILED', report);
      return { kind: 'data', report };
    }
    case 'finish': {
      const candidate = requireLatestPassingCandidate(task);
      transitionToValidatingIfActive(task.id);
      const result = commitCandidate(task.id, candidate, task.latestReport);
      if (!result.committed) throw error(409, 'TASK_NOT_COMMITTED');
      return { kind: 'committed', versionId: result.versionId };
    }
    default: throw error(400, 'UNKNOWN_TOOL');
  }
}
```

recordCandidateFailureAndCheckRepairLimit 在首次失败设置修复模式；repair_count=2 的候选再次失败则终结。writeCandidate 在修复模式每次先原子检查剩余名额并增加次数，不能用反复编辑逃避上限。工具调用记录和预算事务持久化；数据库故障、取消和额度超限不作为候选错误返回模型循环。guarded tool 的具体 SQL 与运行策略引用主文，不由模型实现。

## Pi 适配配置契约

openControlledPiSession 仅封装官方 createAgentSession / SessionManager / ResourceLoader 和产品工具扩展，不维护第二个模型循环。其配置必须显式绑定 task 私有 cwd/agentDir、会话路径、模型配置、内存 settings（关闭自动 retry/compaction）、受控 ResourceLoader、空默认工具集合和产品扩展。四个 Skill 元数据由 Pi 资源接口提供，正文由受限 read 工具读取，不再实现 loadSkill 协议。

受限 read 独立于产品源码 readFiles：前者只允许受控 Skill 目录且检查真实路径，后者只读取 task 绑定项目的数据库文件。默认 bash/write/edit 等不能存在；调用 getActiveToolNames 检查白名单，不通过则销毁 session 并终结任务。具体工具注册签名和所有关闭开关由 T01 编译探针核实，不能假定 tools=[] 已排除扩展自动工具。

askUser 的持久等待记录与 Pi session 落盘分两步，恢复必须核验文件；工具执行开始前校验状态并计工具预算，产品终态优先于 Pi 生命周期。SessionManager 是模型上下文真源，SQLite 是业务任务与版本真源。此附录为设计伪代码，尚未安装 Pi 或编译运行。

## DR-06：等待屏障与恢复（拟议伪代码）

```typescript
function requireExecutingTask(taskId) {
  const t = db.task(taskId);
  if (!['Running', 'Validating'].includes(t.status) || t.phase === 'waiting')
    throw error(409, 'TASK_NOT_EXECUTING');
  return t;
}
function resumeClarification(visitorId, taskId, input) {
  return db.immediateTransaction(() => {
    const t = requireOwnedTask(visitorId, taskId);
    const old = findClarificationAnswer(t, input.round, input.key);
    if (old) return verifyHashAndReturn(old, input);
    if (t.phase !== 'waiting' || !t.clarification.ready ||
        t.clarification.round !== input.round) throw error(409, 'WAIT_NOT_READY');
    verifyPersistedSessionReceipt(t); // 路径、session id、版本、可恢复记录匹配
    persistAnswerAndQueueSameTask(t, input); // 消息、幂等记录与 Pending 同事务
    return db.task(taskId);
  });
}
```

askUser 事务同时结算执行段、保存问题/round、设置 ready=false；全局 worker 执行槽仍由适配器持有。通知仅请求停止，工具立即返回。适配器必须保证通知送达即使订阅回调丢失（每次工具完成亦查询 phase）。同一响应后续工具和模型请求先查 requireExecutingTask；即使尚未 abort 也不能继续。真正执行工具内部的各持久化点仍复核 waiting，防止晚到写入。

scheduleAbortAfterToolReturns 通过 Pi 锁定版本的工具完成边界在外层触发，不在工具 execute 内 await。await prompt 的拒绝在 waiting 时视为预期停止，不写 Failed。abort/idle、最终工具消息与会话落盘全部完成后，适配器对同 round CAS 设置 ready=true，再释放执行槽；ready=true 事件才使 UI 开放回答。提前回答返回可重试 WAIT_NOT_READY，不保存或排队。崩溃留下 ready=false 的任务启动时标 SESSION_UNAVAILABLE；不把“文件能解析”当成等待轮次已落盘。

## DR-07：验收最小约束（拟议伪代码）

```typescript
function assertValidCriteria(criteria) {
  if (!criteria.length || new Set(criteria.map(c => c.id)).size !== criteria.length)
    throw candidateError('INVALID_CRITERIA');
  for (const c of criteria) {
    if (!c.id.trim() || !c.requirement.trim() || !c.outcome.trim() ||
        !['interaction', 'display'].includes(c.kind) ||
        (c.kind === 'interaction' && !c.interaction?.trim()))
      throw candidateError('INVALID_CRITERIA');
  }
}
```

defineCriteria 在持久化前调用本约束。每项用户明确动作必须在交互类 criterion 单独描述操作与预期结果；只读数字、标题等可声明 display。操作断言仍须覆盖结果，不能只点击成功就算通过。runner 在可信报告为每项追加 executedActions、assertions 和 evidence，未执行或未断言结果为失败。提交端再次验证非空清单及绑定，防止其他路径写入空基线。

schema 仅能防空值、缺动作和缺断言，不能证明语义完整。验证 Skill 要逐条映射用户要求，E01–E08 对照用户要求人工检查漏项；任务管理必须分别验证新增、删除、完成，不能以“标题存在”作为整体成功。display 无需人为加入无意义点击。
