> 当前结论以 [Pi plan-mode 重新审查](pi_plan_mode_review.md) 为准：需要修改。以下为已撤回旧方案的历史评审。

# 当前复评结论：通过（设计阶段）

2026-11-29：复核修订后的 TECH_DESIGN.md、CODE_DESIGN.md 及主文与附录一致性。首轮两个 P1 和一个 P2 均在设计层面关闭，未发现新增需阻止实施的问题。通过不代表实现、SDK 探针、真实模型资源对比或业务验收通过；Q-02 数字目标仍待实验与用户决定。Phase 保持 draft。

| 发现 | 修订证据 | 复评 |
|---|---|---|
| P1-01 回复跨会话覆盖 | §2.2.2 持久化 nextAssistantSeq 与 epoch:ordinal 分配表；start/delta/end 复用 seq；usageSeen 同身份去重；附录给出事务分配 | 已关闭 |
| P1-02 旧回调污染新阶段 | §2.2.1 不可变 runEpoch、draining 停止屏障、停止 timer 与会话后才开放批准；progress 不改控制阶段；timeout/finally/token 门禁与取消 CAS | 已关闭 |
| P2 步骤状态不明确 | §2.2.3 平台维护 stepResults，依赖完成才运行；无变化可完成；校验绑定 workspaceRevision，写后失效，finalize 重新校验 | 已关闭 |

失败时序复核：submit_plan 后同批工具在 draining 被拒绝；旧进度无法破坏 waiting；旧会话停止前批准返回 PLAN_NOT_READY；取消先到则 finally 不再发布 waiting；进入新轮次后旧 epoch 的进度、失败与工具均无效。新消息序号不随批准/重规划重置，等待重启仍使用持久化计数；重复 end 仅更新本消息并去重 usage。以上为静态推演，没有冒充运行证据。

实施准入与后续验证：按 T1/T2/T3 验证实际 SDK 消息身份适配、abort 后事件顺序、重复 end、三会话正文、同批提交计划后工具、取消与 finally 竞争、draining 重启、步骤依赖与校验失效。若实际 SDK 行为不满足 token/身份假设，先修订适配设计，不能削弱隔离。T6 仍须相同场景全量与增量的真实成本对比，未完成不得宣称节省目标通过。

HTML 已同步规则及代码骨架，但尚未完成浏览器视觉验证。方案保持单 Pi Agent、现有 Store 与小型工具层，不新增工作流服务或 npm 包；新增身份与状态字段直接对应本次真实生命周期风险，复杂度合理。

下一步：按 Feature 996 技术方案实施，优先 T1 契约探针；实施后代码评审并进行审批/重规划业务验收。

---

# Feature 996 技术方案评审

首轮结论（历史）：**需要修改**。方向合理，发现两个 P1，均由本次引入的“同任务多会话”触发。修改后再复评；暂不建议直接进入实现。未发现需要新增 Agent 框架或补丁依赖的证据。

评审日期：2026-11-29。范围：[PRD](../spec/PRD.md)、[技术方案](../design/TECH_DESIGN.md)、[代码骨架](../design/CODE_DESIGN.md)，以及当前 Store、Generator、progress 和 Pi SDK 本地类型定义。用户已决定等待确认后执行。本次仅静态审查与失败时序推演，未调用真实模型、运行方案探针或验收测试；不修改规格、代码、Phase 和 ROADMAP。

## P1-01：跨会话回复序号未定义，可能覆盖此前对话

证据：方案 §1.3、§2.2 规定分析、批准执行及重规划后重新创建 Pi 会话，但 §2.1 新字段与代码附录没有跨会话消息身份约定。当前 `server/generate.ts` 在每次 run 内将 assistantSeq 初始化为 -1；`server/store.ts` 的 archiveAssistant 按 `(task_id,assistant_seq)` 找已有行并 UPDATE content。

触发：同一 task 分析阶段产生 seq=0 的回复，等待用户批准；执行阶段重新 run 后又从 seq=0 写入。现有归档逻辑会用执行文本覆盖分析文本，后续重规划继续覆盖，违反完整对话保留和 AC-05/07。不能因任务生命周期未结束就假设回复身份仍唯一。

修正：明确采用任务内持久化单调消息序号，或以持久化 session/run ID 加本地消息 ID 形成唯一归档键；message_start、delta、end 必须引用同一分配结果，重启后继续保持唯一。同样明确 usage 去重的身份范围，不能仅使用会话内序号。允许沿用现有表，只需给出一个实际可执行的分配与更新契约，不要求通用消息框架。

验证：分析→批准执行→扩大范围→再次批准，至少三个会话的全部正文保持原文和顺序；重复 end 不新增或覆盖其他消息；等待重启后继续执行仍不冲突。

## P1-02：等待到批准的交接缺少会话隔离，旧回调可能污染新阶段

证据：方案 §2.2 先持久化 waiting 并对 UI 开放审批，再 abort 当前会话；附录 authorizeWrite 只看 task/stage/planRevision，没有当前会话的执行身份。当前 `server/progress.ts` 的 progress 只按 Running/Validating 放行，会覆盖 tasks.phase；当前 Generator 的 timeout/fail 对 Running/Validating 直接置 Failed，finally 按 taskId 移除 sessions。方案没有写明这些旧生命周期出口的本次修改契约。

触发时序 A：submit_plan 写 waiting 后旧会话的 tool_execution_end/text 更新进入 progress，因为 status 仍 Running，phase 被改为 saving/responding；批准接口要求 phase=waiting，用户无法确认。时序 B：用户快速批准使任务进入 queuedExecution/executing，而旧会话的 timeout/fail/finally 仍在；旧回调可将任务标失败、清理当前会话映射，或凭新批准状态通过仅基于 task 的门禁。单 Generator 的 running 标志可以避免两个 drain 同时执行，却不能隔离异步回调，也不能保证旧进度不覆盖 waiting。

修正：明确持久化或受控分配的执行轮次标识，工具、progress、错误、timer、消息及 finally 均闭包绑定并验证；同时定义等待转换时停止旧定时器、progress 不再修改业务 phase、旧失败不会终结 waiting/新轮次、批准排队只在旧轮次释放后 claim 的具体顺序。可采取“先停止并清空旧会话、再发布可批准状态”的最小交接，仍需保证进度状态与控制状态分离。不能只靠 activeTools 切换或 prompt。

验证：同一模型响应中 submit_plan 后还有工具/进度、批准发生在 abort 结束前、旧超时与批准竞争、重复 drain、取消后迟到 finally。waiting 应可批准，新会话不得被旧事件写状态、写代码或清理。

## P2：步骤依赖与完成状态的维护责任尚不明确

方案验证依赖图、要求最终检查所有步骤，但附录只按 path/op 校验写授权，未定义哪个操作维护 step 状态及何时判定依赖完成。若只据模型报告标记，UI 可能提前显示已完成；若要求所有计划步骤必须产生差异，无需修改的步骤又可能无法结束。

建议：在既有工具执行器内明确 read/edit/check 对应 stepId 与状态更新，区分“步骤已处理但无变化”和“未执行”，由平台的实际工具结果与校验决定完成；不必加工作流引擎。补充步骤失败/跳过/重新规划用例。

## 可保留与减法结论

- 保留现有 Pi SDK 单 Agent 与受限自定义工具；虚拟 Files 工作区解决当前项目隔离需求，新增宿主文件工具或其他 Agent 框架没有必要。
- 精确唯一文本替换、hash 冲突、同批原子编辑和保留未涉及文件，均能支持局部变更；失败重新读取比引入模糊 patch 更容易控制。
- 批准绑定计划版本及代码基线、扩大范围后重新确认、最终 CAS 和完整 Snapshot 保存应保留。
- 计划调整丢弃工作副本是清晰的 MVP 取舍，但重复读取和执行必须计入资源实验；既定预算能否完成典型场景仍待 T1 验证。
- Q-02 的数字阈值尚未确定，不据此要求立即增加依赖；AC-08 仍须真实全量对比，不能以设计推断替代。

## 验证缺口与下一步

现有测试主要覆盖全量保存、快照与正文归档，无法证明新审批链路。已有 T1/T3/T5 应加入上述跨会话消息与回调竞争夹具，并安排“分析→等待→刷新→批准→修改→重新审批→完成/取消”的真实 UI 验收。无需因缺少独立测试计划文件单独阻断，但这些场景必须有证据。

下一步：修订 Feature 996 技术方案，解决两个 P1，并补齐步骤状态契约后复评。报告只提出修正要求，不代写实现或前序规格。
