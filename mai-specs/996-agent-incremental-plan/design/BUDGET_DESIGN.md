> 已撤回：2026-11-29 用户要求删除自定义规划与预算逻辑，回到技术设计阶段。本文仅作历史记录，不再作为实施依据；新方案待重新设计与评审。

# Pi Agent 预算与自动收尾设计

> Feature 996 | 2026-11-29 | 状态：待评审，未实现
> 本文为 [技术方案](TECH_DESIGN.md) 的有效修订，替代旧“10 次调用、180 秒、模型主动校验提交”契约。需求依据为 [PRD](../spec/PRD.md) 与本轮用户反馈。下列阈值是建议默认值，非实测结论。

## 1. 问题与决定

当前 server/incremental-generator.ts 每次 streamFunction 调用先检查 calls>=10，且模型结束时只要未成功保存就直接失败。读取、规划、修改、修复、主动检查和主动提交竞争同一预算。实际已出现修改步骤完成、校验尚未触发就终止的任务。工具契约错误产生的重复请求也占用相同额度。

继续使用 Pi 的模型—工具循环，不新增 Agent 框架或 npm 依赖。增加一个任务级 BudgetManager 和平台 FinishController：前者管理有限的模型工作，后者在模型预算用尽后仍能确定性检查和提交完整结果。计划为内部自动执行，用户只看到需求 Todo 与折叠日志，无人工批准。

## 2. 预算模型

| 维度 | 建议默认 | 行为 |
|---|---|---|
| 规划调用 | 软阈值 3；硬阈值 6 | 第 3 次后提醒尽快形成计划，超过 6 次仍无有效计划则明确失败，不开始无计划写入 |
| 构建调用 | 软阈值 min(16,4+2W)；硬阈值 24 | W 为首次有效计划的写文件数；软阈值后停止非必要探索，硬阈值进入自动收尾 |
| 修复调用 | 专用上限 6 | 只在平台校验失败后使用；允许读取、修订内部计划、修改和检查，不复活规划配额 |
| 全任务调用 | 36 次 | 所有阶段、失败请求、会话重建合计，不因重规划清零；构建不得借用 6 次修复保留额度 |
| 模型活动时间 | 软 300 秒；硬 600 秒，其中修复保留 120 秒 | 构建最迟活动 480 秒交回平台；修复时间与次数任一耗尽即停止新请求 |
| 单次模型请求 | 90 秒 | 流超时或长期无响应后 abort；本轮完整工具写入保留，未完成参数不执行 |
| 累计输入 token | 建议 200k，其中修复保留 40k | 每次请求估算本次完整上下文并预占，提供方最终 usage 结算；包含重复上下文与缓存输入，不重复相加缓存子项 |
| 累计输出 token | 建议 32k，其中修复保留 8k | maxTokens=min(阶段默认,剩余额度)，单次默认 8k；首建可在任务总上限内提高到 12k |
| 工具操作 | 200 次，单路径同类相同失败连续 2 次触发纠偏 | 工具不是模型调用次数，但其耗时和回执进入总指标；不无限重试 |
| 平台收尾 | 独立 10 秒墙钟预算 | 规范化、引用/尺寸检查、CAS 保存；不发模型请求，不因模型配额耗尽而跳过 |

这些是任务级硬护栏，不向用户暴露配置中心。模型 token 的估算不是计费精度保证：优先使用 SDK 的可用计数能力；缺少精确 tokenizer 时用 UTF-8 字节数作保守预占，加工具 schema/system/context 开销，校准探针记录误差。未知 usage 不记零，保留 reservation 作保守结算。真实 usage 超过估计时停止下一次请求；不承诺远端费用绝对不超预估。Q-02 效率改善仍需真实全量对比。

## 3. Pi 接入与控制点

已检查本地 SDK：AgentSession.steer、followUp、abort、setActiveToolsByName，模型 StreamOptions.onPayload、message_end usage；不依赖未核验的“内建费用预算器”。

1. streamFunction(model,context,options) 包装层是唯一请求入口。每次请求前在 Store 事务中检查 epoch、取消态、阶段与保留额度，创建 callId/reservation，再发请求；maxTokens 不超过本次预占输出。
2. 软提醒通过 `session.steer` 在工具/轮次边界注入**一次**剩余预算提示，不中断当前模型输出，不额外发一轮 followUp 来说“余额不足”。记录 nudgedAt，不能每个 token 重复提醒。
3. 硬预算拒绝新请求时，记录 stopReason=budget-depleted；它是进入平台收尾的控制信号，不直接调用 fail。SDK 是否传播异常或自行转成错误消息，都由 runner finally 读取 stopReason 后进入同一 FinishController。
4. message_end 用 runEpoch+message ordinal 对 usage 去重；callId 与该响应身份关联，完成时结算 reservation。错误、abort、流结束未发 end 时保守结算，不丢弃已花额度。总预算检查不读取可能过时的闭包 state。
5. abort 先标停止模型写入→等 prompt/工具队列退出→冻结工作区；旧 epoch 回调不能改已冻结结果。取消与故障不是 budget-depleted，按各自分支处理。
6. session 自然结束、显式 finish_work、请求上限和活动时间耗尽均交给平台检查。模型的“做完了”仅表示交回工作区，不授予提交权限。

steer 提醒只能优化行为，不能充当预算防护；activeTools 阶段限制同样不能替代 Store/工具门禁。预算失败不重建会话自动获取新额度。

## 4. 平台自动校验与提交

新增 finish_work 工具替代模型直接保存：模型只提交简短摘要。validate_project 可以保留为模型提前检查工具，finalize_project 过渡为交回收尾的兼容别名，均不得自行更新当前版本。

平台进入 `checking`：对冻结工作区重新计算差异、逐项检查计划范围、必须完成的需求步骤、格式/引用/scaffold/尺寸，然后决定：

- 完整有效且有变更：在事务内复核任务未取消、epoch、原基线 revision 和工作区校验 hash，保存完整 Snapshot，更新 Todo/日志为完成。即使刚好耗尽模型预算，也能成功。
- 无差异：已有项目且需求步骤已处理可 no-change；尚有未完成步骤不能以“文件没变”冒充完成，首建无项目不能成功。
- 结构检查失败：若修复保留额度可用，将具体错误和受影响文件反馈给同一 Pi 会话，进入 repairing；不默认重新读全工程。失效检查步骤重置，修复后再次平台检查。
- 有未完成需求步骤但源码语法有效：不允许发布半成品；剩余修复预算可用于补齐已计划的未完成步骤，保持原需求范围，不趁机增加需求。
- 修复预算耗尽：最后再确定性校验一次，通过且需求完整才保存；否则 Failed，原因区分 validation-failed、work-incomplete、repair-budget-exhausted。
- 用户取消：不自动提交，不自动修复，保留旧当前版本；原子提交若已先完成则按真实已保存结果返回。
- 基线冲突：不自动 rebase 或覆盖。Failed/stale-base，提示重新发送需求。
- SDK/网络故障或单请求超时：冻结后可作诊断检查，但只有需求完整、检查通过才允许自动保存；否则以 interrupted 结束，不把传输失败自动重试成无限循环。

平台维护 check 步骤，不依赖模型专门调用。写步骤状态来自实际工具结果；read 可成功，write 可以 unchanged；不允许模型自己声明所有 Todo 完成。结构校验通过不等于业务验收通过，现有预览说明继续保留。

## 5. 冲突和重复失败的预算治理

read_project_file 返回 hash、完整性与 nextStartLine；写工具省略 hash 时使用最近读取 token，显式错误 hash 必须拒绝。FILE_CHANGED 返回当前 hash 和“重新读取该文件”的行动提示，不返回全文件；未读取与内容已变化分开错误码。

工具错误按类别提供提示，不再给所有错误统一回 React 路径规则。同一路径同类错误连续 2 次：将一条短纠偏消息注入上下文并限制下一步为读取/修订计划；第 3 次无进展则停止该循环并交平台收尾。依赖失败、无效路径、缺失 stepId、模糊匹配分别计数；成功操作和工作区版本变化重置相应计数。重新读过但 hash 仍错不能靠忽略 hash 绕过保护。

读文件和修改文件属于本地工具，不应为读取每 100 行都强制独占一次模型往返：read 支持 paths 批量/范围请求，仍限制总回执字节，优先搜索定位；模型可同轮调用多个独立工具，平台按现有队列和依赖串行应用写入。

## 6. 数据、UI 与日志

tasks.state_json.budget 保存 version、limits、phaseCounters、elapsedMs、reservations、settledCallIds、softWarnings、stopReason；limits 为任务创建时快照，避免部署更新改变正在执行任务的额度。复用 metrics 对外提供摘要，模型/用户不可修改预算。只保留 callId、估算、usage 与状态，不在 budget 保存源码、密钥或完整 prompt。终态压缩保留预算审计。

用户 Todo 显示需求状态；校验是平台真实步骤。耗尽时显示“正在检查已完成的修改”，不是直接把所有项改失败。最终未触发校验显示“未校验”，执行校验不通过显示“检查未通过”，未完成步骤显示“未完成”；其余成功步骤保留成功。

折叠日志记录规划完成、需求步骤开始/完成、软阈值收敛、交回自动检查、检查结果、修复轮次与最终原因；不记录每个 token/每次进度刷新，不展示内部推理和文件列表。技术文件详情仅后台记录。

## 7. 供评审的代码骨架（示意，未实现）

```ts
type BudgetPhase = 'planning'|'building'|'repairing';
type StopReason = 'complete'|'budget-depleted'|'cancelled'|'interrupted';
type Reservation = {callId:string;epoch:number;phase:BudgetPhase;
  inputReserved:number;outputReserved:number;settled:boolean};
// 所有请求从此入口经过；reserve 为单 Store 事务，同时检查阶段和全局余额。
function beforeModelRequest(task: Task, request: EstimatedRequest): Reservation {
  const budget = readCurrentBudget(task.id);
  requireCurrentEpochAndExecuting(task, request.epoch);
  const input = request.conservativeInputTokens;
  const output = Math.min(request.desiredOutputTokens, budget.availableOutput());
  if (!budget.canReserve({input,output,phase:request.phase})) {
    recordStopReason(task.id,'budget-depleted');
    throw new BudgetStop(); // runner 不转成普通生成失败
  }
  return reserveAtomically(task.id,{input,output,phase:request.phase,epoch:request.epoch});
}
```

上述 read/reserve 为拟新增 BudgetManager 的函数职责，不代表已有可运行方法；参数估算与额度均由平台生成。

```text
run(task):
  执行 Pi，收集实际工具结果；捕获预算停止/传输错误等终止原因
  等待工具队列静止并冻结 workspace
  if cancelled: 结束取消，不保存
  loop:
    在平台独立收尾预算内检查 Snapshot、差异、需求步骤和基线
    if 所有检查通过且需求完整:
      CAS 原子保存或 no-change；结束
    if stale-base: 明确失败，结束
    if 修复阶段允许且能原子预占下一次请求:
      注入检查错误与未完成步骤；解冻工作区，仅执行修复
      等待本轮结束再冻结；累计所有消耗；continue
    写入精确终止原因和最终检查状态；保留旧版本；结束
```

若本地 10 秒收尾超限，记录 platform-finalize-timeout，不发布未检结果；SQLite busy_timeout 不得无限重试。修复 loop 每次必须有实际新调用或工作区进展，禁止纯平台空转。call reservation 在发起前扣减，避免多个在途调用重复消费余额。

## 8. 任务与验收

| 任务 | 文件 | 退出验证 |
|---|---|---|
| B1 预算控制 | 新 server/agent-budget.ts；incremental-generator.ts、execution.ts | 阶段与总预算、保留配额、重复 end、未知 usage、缓存统计、并发 reservation、超时与取消 |
| B2 自动收尾 | 新 server/finish-controller.ts；agent-tools.ts、store.ts | 最后一次写入正好耗尽时仍自动校验保存；不完整需求禁止发布；校验失败进入有限修复；取消绝不提交 |
| B3 工具纠偏 | agent-workspace.ts、agent-tools.ts | hash 冲突读取后恢复、错误分类、重复失败停止、批量读回执限流 |
| B4 Todo/日志 | shared 类型、ExecutionPlan.tsx、ChatTimeline.tsx、公开 DTO | checking 不假显示失败；未校验/检查失败/步骤未完成可区分；历史可重读 |
| B5 验收 | 新预算单测、SDK 事件夹具、浏览器与真实样例探针 | 样式/单文件逻辑/跨文件修改各重复 3 次，含失败样本，记录所有 token/时延/成功率；对比旧 10 次限制与新预算；真实服务版本确认 |

必要反例：24 次构建额度不能吃掉修复保留；第 36 次响应完成后仍能提交；规划第 6 次仍无计划应停止；unknown usage 不导致余额凭空恢复；旧 epoch 结算不污染新会话；校验通过但需求不完整不能成功；先取消后收尾不写版本；数据库保存异常原子回滚。

## 9. 未决与评审门槛

默认数字为可调整的首版建议，实施前先以锁定模型及本地 SDK 探针核对可用上下文、输出限制和 usage 字段；不得据此宣称速度或费用改善。阶段保留、自动校验与原子保存为必要设计，预算数字随实验调优但不可取消总上限。此修订改变终止与保存语义，应重新 my-review-design 后实施；旧“审批/手动 finalize”评审通过不覆盖本修订。
