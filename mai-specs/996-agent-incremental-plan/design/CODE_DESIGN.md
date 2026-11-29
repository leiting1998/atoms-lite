> 已撤回：2026-11-29 用户要求删除自定义规划与预算逻辑，回到技术设计阶段。本文仅作历史记录，不再作为实施依据；新方案待重新设计与评审。

# 供评审的代码设计

[返回技术方案](TECH_DESIGN.md)。以下为拟议 TypeScript/SQL 示意，尚未实现或执行；外围 TypeBox 参数注册、DTO 映射引用主文契约。

## 类型与批准门禁

```ts
type WriteOp = 'create' | 'modify' | 'delete';
type PlanStep = { id: string; op: WriteOp | 'read' | 'check';
  path?: string; dependsOn: string[]; reason: string; verify?: string };
type Plan = { revision: number; steps: PlanStep[]; reason: string };
type Execution = { executionSchema: 1; stage: 'planning'|'draining'|'waiting'|'queuedExecution'|'executing'|'checking'|'finished';
  runEpoch: number; nextAssistantSeq: number; baseRevision: number; planRevision: number; approvedRevision: number | null;
  planHistory: Plan[]; calls: number; activeMs: number };
// 由工具串行执行器调用，紧贴实际写入重读 task；不信任 prompt。
function authorizeWrite(t: Task, s: Execution, op: WriteOp, path: string, expectedEpoch: number) {
  if (s.runEpoch!==expectedEpoch) throw new Problem(409,'STALE_RUN');
  if (!['Running','Validating'].includes(t.status) || !['executing','checking'].includes(s.stage))
    throw new Problem(409,'TASK_NOT_EXECUTING');
  if (s.approvedRevision !== s.planRevision) throw new Problem(409,'PLAN_NOT_APPROVED');
  const plan = s.planHistory.find(p=>p.revision===s.planRevision);
  if (!plan?.steps.some(x=>x.path===path && x.op===op))
    throw new Problem(409,'OPERATION_OUTSIDE_PLAN');
}
```

## 精确编辑：先验证全部，再写工作副本

```ts
function exactEdit(source: string, expectedHash: string,
                   edits: {oldText:string;newText:string}[]) {
  if (hash(source)!==expectedHash) throw new Problem(409,'FILE_CHANGED');
  const ranges=edits.map(e=>{
    if (!e.oldText) throw new Problem(400,'EMPTY_MATCH');
    const start=source.indexOf(e.oldText);
    if(start<0 || source.indexOf(e.oldText,start+1)!==-1)
      throw new Problem(409,'MATCH_NOT_UNIQUE');
    return {start,end:start+e.oldText.length,value:e.newText};
  }).sort((a,b)=>a.start-b.start);
  for(let i=1;i<ranges.length;i++)
    if(ranges[i].start<ranges[i-1].end) throw new Problem(409,'OVERLAPPING_EDITS');
  let result=source;
  for(const r of ranges.reverse()) result=result.slice(0,r.start)+r.value+result.slice(r.end);
  return result; // 仅改变匹配范围，保留其余字符/换行；之后检查尺寸再替换 Map 项
}
```

路径验证在查 Map 前进行，写操作须验证 allowlist/scaffold、已读 hash、批准 op、任务状态；上述函数仅负责单文件变换，不独自授予权限。工具回执只含路径和新 hash，默认不返回完整 diff，避免把源码重复送模型。

## 批准事务与最终提交（伪代码）

```text
approve(taskId, visitor, expectedPlanRevision, expectedBaseRevision):
  BEGIN IMMEDIATE
  task = SELECT tasks WHERE id = taskId
  project = own(task.project_id, visitor)
  require task 未终态
  require task.executionSchema == 1
  require expectedPlanRevision == state.planRevision
  require expectedBaseRevision == state.baseRevision == project.revision
  if state.approvedRevision == expectedPlanRevision AND stage in queuedExecution/executing/checking:
    COMMIT; return 原任务    // 重试不重排任务
  require phase == waiting AND stage == waiting
  set approvedRevision = expectedPlanRevision, stage = queuedExecution, phase = queued
  UPDATE tasks
  COMMIT
  generator.drain()         // 不等待模型执行完成再响应

submitOrRevisePlan(taskId, expectedPlanRevision, candidate):
  同一 Store 事务检查 executing、计划版本、基线及结构/依赖
  验证闭包 runEpoch 与当前 runEpoch 一致
  写 planHistory 的新版本，approvedRevision = null, phase/stage = draining
  COMMIT
  工具返回 pendingApproval；冻结本轮工具队列并取消本轮 timer
  abort 并等待 prompt 退出，归档本轮已接收正文与 usage，dispose
  比较 epoch 后移除 sessions 引用，丢弃工作副本
  CAS(相同 epoch 且 draining 且未取消) 转 waiting
  后续同批工具因为 draining 必须失败；批准只接受 waiting

finalize(taskId, workspace):
  在工具串行队列中读取当前执行状态并检查批准门禁
  对工作副本与原始基线计算实际差异，校验均为批准操作
  对完整合成 Snapshot 执行规范化/引用/尺寸检查
  BEGIN IMMEDIATE
  重新检查 task 未取消、闭包 runEpoch == 当前 runEpoch、approvedRevision == planRevision、项目 revision == baseRevision
  若 diff 为空：终态 Succeeded，outcome=no-change；不插 versions、不改项目指针
  否则：复用 saveGeneratedSnapshot 原子插版本、更新指针、prune
  完成摘要和公开计划状态同事务写入，剔除工作副本
  COMMIT
```

分析阶段 finish_no_change 不需要写批准，但必须没有任何工作副本改动且存在基线；不能让尚未批准的非空差异走此分支。首次创建完成需有完整可验证项目。

## SDK 装配示意

```ts
const allowed = ['list_project_files','read_project_file','search_project',
  'submit_plan','revise_plan','edit_project_file','write_project_file',
  'delete_project_file','validate_project','finalize_project','finish_no_change'];
// customTools 由主文定义的 TypeBox 工具实现，全部闭包绑定本轮 task/workspace。
const {session}=await createAgentSession({
  cwd: sessionDir, agentDir: sessionDir, modelRuntime, model,
  resourceLoader: restrictedLoader, sessionManager: SessionManager.create(sessionDir,sessionDir),
  tools: allowed, customTools,
  settingsManager: SettingsManager.inMemory({compaction:{enabled:false},retry:{enabled:false}})
});
// getActiveToolNames 需集合比对，替换现有“仅一个 save 工具”的断言。
// 初始 prompt 仅目录与任务/计划，任何完整源文件只能由 scoped read 工具提供。
```

allowed 中分析阶段不该使用的工具由状态门禁拒绝；可按阶段收紧 activeTools，但不把 UI/SDK 工具选择作为唯一防护。实际执行前验证无 bash、默认 read/write/edit、第三方扩展或 MCP 逃逸入口。范围修改、审批、并行与 abort 的实际 SDK 行为在 T1 夹具验证。

## 消息分配和旧回调隔离（伪代码）

```text
claim(task):
  BEGIN IMMEDIATE
  require task 可执行 且本进程没有未释放的旧会话
  state.runEpoch += 1
  保存新阶段，COMMIT，返回不可变 token=(taskId,runEpoch)

allocateMessage(token, ordinal):
  BEGIN IMMEDIATE
  require token.epoch == state.runEpoch 且阶段允许消息开始
  key = token.epoch + ':' + ordinal
  若 messageAllocations[key] 已存在：返回对应 seq
  seq = nextAssistantSeq++
  持久化 messageAllocations[key] = seq
  COMMIT，返回 seq

onProgress(token, payload):
  仅相同 epoch 且 planning/executing/checking 时更新公开 progress
  不修改 phase/stage，不用旧 state 整体覆盖最新 state

onTimeoutOrFailure(token):
  BEGIN IMMEDIATE
  若 epoch 不同 或阶段不是 planning/executing/checking：忽略
  否则按失败结束本轮任务
  COMMIT

onFinally(token):
  停止并释放自身 session；仅 sessions[taskId].epoch == token.epoch 时移除引用
  仅相同 epoch 且 draining 且未终态时 CAS 发布 waiting
  不把 waiting/queued 当作模型未提交错误，不删其他轮次目录
```

步骤门禁在 authorizeWrite 之后按主文 stepId 与依赖检查；validate_project 产出 workspaceRevision 证据，任何写入使旧检查失效。所有 callback 都以不可变 token 调 Store 方法，不能从最新 state 获取 epoch 后冒充新轮次。
