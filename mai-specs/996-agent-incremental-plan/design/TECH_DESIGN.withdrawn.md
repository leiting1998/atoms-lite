> 已撤回：2026-11-29 用户要求删除自定义规划与预算逻辑，回到技术设计阶段。本文仅作历史记录，不再作为实施依据；新方案待重新设计与评审。

> 当前预算与收尾规则以 [预算管理设计](BUDGET_DESIGN.md) 为准：内部自动计划、阶段预算、修复保留、平台自动校验保存；本文旧审批与固定 10 次限制为历史描述，不适用于新修订。预算修订待评审，尚未实施。

> 2026-11-29 最新决定（覆盖下文旧审批描述）：计划为 Agent 内部执行计划，不需要用户确认。提交或调整有效计划后自动执行；保留范围校验、任务取消、完整校验及原子保存。旧审批协议仅作历史兼容，不再作为产品流程。

# Agent 反思规划与增量代码更新技术方案

> Feature：996 | Profile：standard | 状态：修订版，设计复评通过；实现与探针未执行
> 模板：mai-specs/_templates/TECH_DESIGN.tmpl.md | 代码基线：de79c92 加当前工作区
> 有效需求：[PRD](../spec/PRD.md)，AC-01～09；2026-11-29 用户明确选择“等待用户确认计划后再执行”。

[返回 BRIEF](../BRIEF.md)

## 需求依据与验收

PRD 为唯一 AC 维护源。本方案实现按需读取→文件级计划→用户批准→增量编辑→完整校验→原子保存。首建项目同样先批准计划；计划范围变更必须重新批准。不展示内部推理。Feature 997 完整快照、对话、下载与旧项目保护保持。

## 1. 方案概述

### 1.1 最小方案与依赖取舍

保留现有 Pi SDK 1.7.0 单 Agent、TypeBox 自定义工具和 SQLite Store。新增任务内虚拟文件工作区，只向模型提供目录、文件大小、必要依赖元数据及用户需求，不再默认 JSON.stringify(state.files) 到 prompt。模型通过工具按需读取，实际改动只覆盖工作副本；最终由平台合成完整 Snapshot。

不新增模型服务、LangChain 或其他编排框架，不升级 Pi。SDK 本地 core/sdk.d.ts 证实 customTools、tools allowlist、excludeTools；core/tools/edit.d.ts 证实精确替换与 operations 可替换；agent-session.d.ts 证实 setActiveToolsByName。当前 SDK 的 createEditTool 默认触及真实文件系统，且涉及自动规范化与输出 diff；本次使用小型受限自定义工具，避免把 cwd 误当访问沙箱。SDK 内建工具是可复用备选，只有经过路径、换行保持、计划门禁与模型输出成本探针后再替换；不为复用而增加适配复杂度。

用户允许考虑新增依赖，评估后本版无需增加 npm 包。精确文本替换足以覆盖局部修改；不引入模糊 patch 库，冲突时返回明确错误并重新读取。若真实实验表明精确替换失败显著影响 AC-08，再对比 SDK edit adapter 与专用补丁库，不提前引入。

### 1.2 模块职责

- `server/generate.ts`：创建 Pi 会话、区分分析与执行阶段、挂载工具、预算与取消；移除“完整业务文件且只保存一次”的旧工具契约。
- 拟新增 `server/agent-workspace.ts`：绑定 task/project/baseRevision，读取基线、执行文件操作、计算实际差异；不暴露宿主目录。
- 拟新增 `server/agent-tools.ts`：工具 schema 与授权门禁，计划提交、读取、编辑和最终验证。
- `server/store.ts`：计划/批准与任务状态原子更新，最终 CAS 保存、无变更完成；复用版本保留规则。
- `server/index.ts`：批准 API、公开计划与历史执行摘要。
- 拟新增 `shared/execution-plan.ts`、`src/components/ExecutionPlan.tsx`：统一公开类型及确认交互，复用现有 SSE/ChatTimeline。

### 1.3 关键取舍

文件级完整 write 与块级 edit 同时提供：新文件用 write，局部改动用 exact edit，大幅重写单个文件可 write。平台按最终差异判定真实变更，不靠模型声称完成。读取按文件或行范围，搜索只返回路径、行号和有限片段，不默认整库内容。

计划审批是实际执行权限边界；“看过计划”不等于批准。批准与执行分两次 Pi 会话，避免会话长时间驻留。批准后新会话只接收需求、批准计划、目录与状态摘要，相关源码重新按需读取，全部重复输入纳入成本测量。

## 2. 详细设计

### 2.1 数据结构与持久化

复用 tasks.state_json，增加：`executionSchema:1`、`stage`、`runEpoch`、`nextAssistantSeq`、`messageAllocations`、`usageSeen`、`stepResults`、`planRevision`、`planHistory`、`approvedRevision`、`changedPaths`、`metrics`。计划版本含 stepId、操作 read/create/modify/delete/check、path（check 可空）、依赖 stepId、理由、验证说明；校验 stepId 唯一、路径操作不冲突、依赖无环、至少一个检查步骤。修改和删除前须读过目标基线；计划本身可以先读取后提交。

不新增任务 status：Pending/Running/Validating/Succeeded/Failed/Cancelled 沿用；等待确认用 `status=Running,phase=waiting`。当前 active_task 索引和 PROJECT_BUSY 检查自然阻止同项目第二任务及快照恢复。任务 `stage` 决定 planning/draining/waiting/queuedExecution/executing/checking/finished，不由 SDK 文案推断。

批准后 status 仍为 Running，phase=queued；调度器扩展为选择 Pending 或 phase=queued 的任务，原子 claim 并排除 phase=waiting；server 启动对非 waiting/draining 的活跃任务按现有失败策略终止；draining 且持久化完整有效新计划的任务，启动时在无旧会话的前提下转 waiting，waiting 保留并可批准/取消。批准到 claim 间重启则标失败，提示重新发起，不自动重放半执行任务。

终态现有 update 会移除源码；保留计划历史、批准版本、文件路径/动作/摘要、指标和完成原因，不能把 workFiles、oldText/newText 塞进 planHistory。当前 plan 数组是旧格式，公开 DTO 用 executionSchema 区分，旧任务按原 UI 读取。

每轮工作副本放内存；等待确认前必须未写任何代码。范围变更时丢弃全部暂存编辑，先进入 draining，再返回 waiting：新计划必须完整描述从原基线执行的累计操作，而非只审批新增几项。重新批准后从原基线重新执行。重做成本纳入指标，避免持久化全套临时代码；当前小型项目上代价可接受，真实高频调整再评估增量草稿持久化。

### 2.2 任务状态流与审批

1. create 固定 baseVersionId/baseRevision，初始仅目录与需求进入模型。
2. planning 只允许 list/read/search/submit_plan/finish_no_change；所有操作验证 task 执行态和项目边界。submit_plan 校验后写 planHistory，phase/stage=draining；后续工具被门禁拒绝，停止并清理当前会话后才发布 waiting 并释放调度器，不能占着 while 循环等待用户。
3. 浏览器显示精确版本计划，批准提交 planRevision+baseRevision。Store 在 BEGIN IMMEDIATE 中检查所有权、phase=waiting、计划版本、当前项目 revision，写 approvedRevision 后排队执行。
4. 重新建立执行会话，仅批准计划内写入有效。范围变化使用 revise_plan，撤销批准、丢弃工作副本、重新进入 waiting，不允许“先写后补计划”。修改结果没有变化时可无变更完成。
5. finalize 不接收完整 files；平台检查实际差异、所有步骤结果、Snapshot 规范化和依赖，失败返回文件/原因供当前批准范围内修复。跨范围修复重新审批。成功调用现有 Store 提交事务，复核 executing、approvedRevision、project revision。
6. 取消（包括等待中）沿用 cancel；取消后任何工具/批准/迟到回调均禁止提交。失败不改变当前版本。

等待用户的时间不计执行时限；分析和执行累计模型时长、调用数及工具数跨会话持久化，不因批准或计划修订清零。继续沿用模型最多 10 次调用、执行累计 180 秒，新增工具最多 100 次作为防无限循环常量；实施探针若不够再提出有证据的预算变更，不静默放宽。

### 2.2.1 执行轮次与停止交接（替代旧 run 生命周期）

Store 在原子 claim 内递增持久化 runEpoch，所有工具、消息、usage、progress、timeout/fail 和 finally 闭包携带 `{taskId,runEpoch}`，不得执行时重新绑定成数据库最新轮次。进程内 sessions 改为映射 `{epoch,session}`，移除时比较 epoch。新的会话目录使用 taskId/runEpoch 子目录，清理新轮次以前不得误删旧轮次之外的目录。

submit/revise_plan 在工具串行队列内验证并写入新计划，同时 stage/phase=draining、撤销批准；此时 UI 展示“正在准备计划确认…”，禁止批准（409 PLAN_NOT_READY）。冻结本轮工具队列并取消定时器，abort/await 当前 prompt 退出、dispose、按 epoch 清理会话引用，丢弃工作副本，最后 Store 以原 epoch+draining CAS 转 waiting。若取消已先发生则 CAS 不转换。重启发现 draining，可因旧进程不存在而校验持久化计划并转 waiting；无完整计划则失败，不能凭空批准。

progress 只写 public progress 字段，不得更新 tasks.phase/stage；draining/waiting/queued 时旧进度全部忽略。timeout/fail 只对相同 epoch 且 planning/executing/checking 生效，draining 是正常交接，不当作模型未保存或失败。工具仅在相同 epoch 的活动阶段可执行；finalize 事务同样检查 epoch。取消请求仍可终结所有未终态阶段；清理回调仅比较 epoch 移除自身引用，不改变新阶段。批准只接受 waiting，因此新轮次 claim 前旧会话已完成停止。预算跨轮次累计，计时器回调也检查 epoch。

### 2.2.2 跨会话正文与 usage 身份

保留现有 messages(task_id,assistant_seq) 唯一键。新增 state 中 nextAssistantSeq（初值取现有任务最大 seq+1）及 messageAllocations：在每次 assistant message_start 的 Store 事务分配持久化 seq，键为 `runEpoch:localMessageOrdinal`。同轮 start/delta/end 使用同一消息对象映射，不能在 delta/end 临时分配；重复事件复用映射。消息写入检查 epoch，允许相同轮次 active、draining 与成功后的收尾文本更新；waiting/queued/其他 epoch/失败/取消的迟到事件拒绝。draining 在会话停止前把已接收权威正文落库，才发布 waiting，完整对话不靠 progress.text。

seq 是跨轮次单调的，批准和重规划不清零；ordinal 是 SDK 消息身份适配器在本轮分配的本地序号，重复回调通过消息对象/已知 message ID 解析到原 ordinal，不把每次回调计成新消息。SDK 的实际重复事件形状在 T1 夹具验证。messageAllocations 仅含身份映射，不含源码；终态保留 nextAssistantSeq，取消后不再归档新文本，之前已展示内容仍在 messages。

usageSeen 使用同一 `epoch:ordinal` 键，在 message_end 归档正文的事务中去重并累计 usage；正文/usage 允许状态分别校验，失败取消后的同轮最终 usage 可补记但不得恢复任务或发布新正文。启动时未收到 usage 的已发起调用维持 unknown；waiting 发布前结算已收到的本轮 usage，旧轮次回调不能再改新轮次计数。

### 2.2.3 步骤依赖与状态所有权

stepResults 以 `(planRevision,stepId)` 定位，由平台工具执行器维护 pending/running/completed/failed/cancelled，completed 另带 outcome=changed/unchanged/checked。工具携带 stepId 并核对 path/op 与依赖全部 completed；读取依赖可由批准后重新读取完成，分析阶段读记录不能自动让执行阶段步骤完成。额外只读探索允许不带 stepId，不改变计划步骤状态。

成功 read/write/edit/delete 由实际回执更新步骤；修改无字节变化可 completed/unchanged。新增 validate_project 工具执行平台规范化与引用校验，关联 check 步骤，只能标记实际支持的结构检查，不能把模型声明的业务测试标通过。校验记录带 workspaceRevision；任何后续写入使所有 check 完成状态失效并回 pending，依赖其结果的步骤不得凭旧校验结束。finalize 必须所有步骤 completed，所有 check 对应当前 workspaceRevision，并重新校验完整 Snapshot。步骤可在依赖满足时重试 failed，不直接跳过；不需要的步骤必须修订计划重新批准。重规划保留旧步骤结果用于历史展示，新计划结果全新 pending。

### 2.3 工具与错误契约

| 工具 | 输入/输出摘要 | 门禁 |
|---|---|---|
| list_project_files | 返回允许范围的路径、字节大小、只读标志 | 无源码、无宿主路径 |
| read_project_file | path、startLine、limit；返回行片段、总行数、内容 hash；截断明确标记 | 只查 task 内 Files；每次最多 16KiB，允许分段 |
| search_project | literal、最多 20 条匹配；返回路径、行号、短片段 | 不支持任意 shell/正则执行；输出最多 8KiB |
| submit_plan / revise_plan | 完整计划、短理由、expectedPlanRevision | 等待批准前不写代码；旧计划版本 409 |
| edit_project_file | path、expectedHash、edits:[oldText,newText] | 批准 modify；唯一精确匹配，整批先验证再写 |
| write_project_file | path、content、expectedHash（修改时） | 批准 create/modify；新文件须不存在，修改须读过 |
| delete_project_file | path、expectedHash | 批准 delete；须存在且读过 |
| validate_project | stepId | 平台结构校验，检查绑定当前 workspaceRevision |
| finalize_project | summary | 不接收代码；校验合成结果并原子提交 |
| finish_no_change | reason | 仅无实际改动时完成；现有项目不产生版本，不增加 revision；首建无项目代码不可声称成功生成 |

工具参数由 TypeBox 验证，工具内部 Store 状态检查不可省。React 写路径沿用 project-validation.ts 的业务文件 allowlist，scaffold 只读；HTML 仅 index.html。所有路径必须是目录清单中的规范相对路径或允许新增路径，拒绝绝对路径、反斜杠、空字节、..、平台配置及未知项目 ID。从 Object.create(null)/Map 构建文件映射，拒绝 __proto__ 等危险键。

单文件/项目/文件数限制复用当前 128KiB/512KiB/32 个；HTML 复用当前 512KiB。空匹配、歧义匹配、hash 过期、路径未授权、计划不匹配、缺依赖分别返回稳定错误码，工具错误可在预算内修正，不能调用 shell 兜底。

### 2.4 HTTP、UI 与历史

新增 `POST /api/tasks/:id/approve-plan`，body `{planRevision,baseRevision}`；沿用 cookie 所有权及 POST Origin/JSON 校验。仅接受 waiting；重复批准同版本且已 queued/executing 返回原状态，不重复入队；已终态返回 409。版本不符 409 PLAN_CHANGED/STALE_BASE，前端刷新计划并要求重新确认。取消继续使用现有接口。批准动作不调用 requireGeneration 的“创建新任务”逻辑，但需验证当前模型可用，否则保持 waiting。

projectDetail 的公开任务增加 executionPlan、stage、approvedRevision、metrics 摘要；state 不输出源码或工具实参。当前仅返回最近任务，因此额外在 messages 对应轮次映射计划摘要：GET 项目详情增加 `executions`（任务 ID、created_at、公开计划历史、最终变更、阶段），从该项目 tasks 投影读取，不能返回 state_json 原文。按 task_id 将计划挂到对应轮次；旧无 task_id 用户消息的兼容用 task.created_at 分组只限旧展示，新增用户消息明确写 task_id。无需新表或另造消息正文作为计划真源。

ExecutionPlan 使用 details/summary 默认展开当前任务，历史默认收起；waiting 显示“确认并执行”“取消任务”。审批前提示将执行哪些新增/修改/删除；按钮请求中禁用，失败保留计划并提示刷新。计划变化后必须再次点击确认，不自动沿用批准。刷新重进可从 DTO 重建 waiting。保留当前 Preview/Code/History/Snapshot/Download，等待期间仍可查看当前代码。

### 2.5 完整校验、无变更与版本兼容

React：对工作副本去除 scaffold 得到 candidate，再 canonicalizeReact(candidate)，复用 Babel/PostCSS/引用校验，normalizeSnapshot 保障 scaffold 未变；不把全量 files 再送模型。HTML：复用旧格式解析和尺寸检查，生成 legacy-html Snapshot。结构校验与项目业务测试明确区分。

Store.saveGeneratedSnapshot 在原事务内新增批准断言，不让旧 commit 绕过新 schema 任务门禁；旧 executionSchema 缺失任务仍走原路径，仅作为过渡，前端不得伪造 schema。no-change 独立事务复核执行态、批准/分析阶段权限和 baseRevision，再结束任务及消息；不调用版本插入或 prune，不更改当前指针。任务幂等键仍返回原任务。

### 2.6 资源指标与最小探针

metrics 累计 analysis/execution 各阶段 modelCalls、input/output/cache token、readBytes、submittedCodeBytes、toolResultBytes、activeMs、approvalWaitMs、changedFileCount。SDK message_end 按 §2.2.2 的持久化身份去重计 usage；中断无 usage 的调用标 unknown，不记 0；所有模型调用计入 calls，缓存 token 单列，usage 数值未知不能宣称降低。readBytes 不等于模型累计输入：历史工具结果会随 Pi 上下文重复发送，以提供方 usage 为准。

拟新增 scripts/probe-incremental.ts，用固定样式/逻辑/跨文件样例与相同模型基线比较；旧全量路径保留为脚本对照，不提供生产开关。每个样例重复 3 次，记录成功率和中位 token/耗时，失败也入报告；调用收费只在获用户运行授权后执行。先做无模型工具与 SDK 事件夹具验证。Q-02 降幅阈值仍待基线，当前不虚构百分比；未取得实测不满足 AC-08。

### 2.7 供评审的代码设计

详见同目录 [CODE_DESIGN.md](CODE_DESIGN.md)。关注：批准版本与计划版本、读取/写入权限统一、精确替换原子性、终态门禁、跨会话预算和最终 CAS。片段为设计示意，尚未实现或运行。

## 3. 风险评估

| 触发与影响 | 对策与验证 |
|---|---|
| 同轮并行工具造成写入乱序 | 工作区写工具串行队列，每次执行重新检查任务状态及 hash；read/search 与写也取同一序列视图；多工具并发夹具 |
| submit_plan 后同批工具试图编辑 | waiting /draining 先持久化，所有工具即刻拒绝；不能只切换 activeTools；测试同一响应包含提交计划和编辑 |
| 用户确认的是旧计划 | expectedPlanRevision/baseRevision 比对；UI 刷新后重新确认 |
| 计划调整频繁导致重复读取消耗 | 显示修订原因、累计全部成本；预算不重置；真实样例实验判定，不宣称必然节省 |
| 复用旧任务清理丢失计划/指标 | terminalState 白名单保留公开计划和指标，剔除暂存源码；终态刷新对照测试 |
| 服务仍为旧版 | 发布后健康信息带协议版本，验收实际运行端批准 API/工具协议；不能只以 dist build 成功为上线证据 |

## 4. 兼容与实施门槛

已保存 Snapshot 与数据库表结构保持；新任务写 executionSchema=1，旧任务无该字段按旧行为展示。部署时先后端再前端并重启实际进程；无活跃生成时切换，waiting 的新任务可跨重启保留。回滚旧服务前需取消/结束全部新 waiting 任务，不能让旧代码把其当普通 Running 任务处理。

Q-01 已按用户选择明确为人工批准。Q-02 与实际 Pi 工具调度/预算探针仍待验证，不影响方案评审，影响量化结项。需要方案评审后再实施；本次无生产代码变更。

## 5. 任务分解与验收

| 任务 | 文件 | 依赖 | 退出条件与 AC |
|---|---|---|---|
| T1 工具/SDK 契约探针 | 拟新增 tests/agent-tools.test.ts、scripts/probe-incremental.ts | 无 | 禁止宿主工具；多会话 start/delta/end 重复事件身份、usage 去重、并行/abort 夹具与预算验证；AC-02/04 |
| T2 计划与工作区 | 新 shared/execution-plan.ts、server/agent-workspace.ts、agent-tools.ts | T1 | 读写路径、精确匹配、hash、原子编辑、步骤依赖、无变更完成、检查失效与重试；计划累计与修订撤销批准；AC-01～04 |
| T3 审批与调度 | store.ts、generate.ts、index.ts | T2 | draining 不可批准、旧进度不改控制阶段、旧 timeout/finally 不影响新轮次、三轮消息与等待重启不覆盖；waiting 无写入、确认幂等、同批越权拒绝、取消与重启、最终批准 CAS；AC-04/09 |
| T4 合成与保存 | project-validation.ts、store.ts | T3 | React/HTML、无关文件不变、no-change、固定快照集成；AC-01/03/06/07/09 |
| T5 计划 UI/历史 | 新 ExecutionPlan.tsx；ChatTimeline.tsx、main.tsx、light-theme.css、index.ts | T3 | 确认前后与修订重新确认、历史轮次可重读、窄屏/键盘/SSE；AC-05 |
| T6 度量与集成 | generate.ts、工具模块、探针脚本、API/UI 测试 | T4/5 | npm test/build；真实已启动服务端到端；相同样例全量对比报告，Q-02 决策；AC-08 与全量集成 |

实际测试未执行，工具设计与 HTML 不作为业务通过证据。复杂的新批准/重规划旅程需要补业务验收用例，建议后续 my-create-test-plan 覆盖“等待→刷新→批准→修订→再次批准→完成/取消”，不重复已有快照/download 用例。阶段通过不等于整体通过。

## 修订记录

2026-11-29：根据首轮评审补充 runEpoch、draining 停止屏障、跨轮次正文/usage 身份，以及步骤状态与 workspaceRevision 检查；T1/T2/T3 增加对应验证门槛。仅修改方案，未实现。
