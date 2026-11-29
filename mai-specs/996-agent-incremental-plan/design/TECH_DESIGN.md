# Feature 996：Pi plan-mode 网页适配技术方案

> 有效版本：2026-11-29 | Profile standard | 待复评 | 模板：mai-specs/_templates/TECH_DESIGN.tmpl.md
> 来源：[PRD](../spec/PRD.md)、用户最新连续授权、[离线验证](../implementation/PI_PLAN_MODE_PROBE.md)

[返回 BRIEF](../BRIEF.md)

## 有效范围

内部计划自动执行；用户看到中文需求 Todo 与折叠日志。基于 Pi 1.7.0 plan-mode 示例的 Plan/DONE 提取及扩展事件适配，单 AgentSession 完成。旧 submit_plan、stepId 审批与阶段预算管理全部停止使用。旧方案存 TECH_DESIGN.withdrawn.md。

## 核心模块与约束

server/extensions/plan-mode 复用示例 utils，session_start 只启用 read；agent_end 从可见 text 提取 Plan，appendEntry 持久化，setActiveTools 开 edit/write，sendMessage 自动执行。turn_end 从可见正文解析 DONE，不读取 thinking，不用 allStepsComplete 兜底。初始化时注册全部候选工具再收紧，已由 SDK 探针证实。

server/project-tool-operations.ts 使用 Pi createReadToolDefinition/createEditToolDefinition/createWriteToolDefinition 与 operations；所有路径解析到本轮内存 Files，绝不访问宿主。React scaffold 只读，业务路径沿用现有 allowlist；HTML 仅 index.html。operations 每次检查 Store.executing 与当前模式，写入前检查单文件/总量，关闭后拒绝任何回调。不开放 Bash/真实文件工具，删除先不开放（本版不能满足显式删除场景，AC-03 部分保留待实现，不能整体结项）。

Generator 仅把目录/需求交给模型。Pi 产生 Plan 后仍在单会话执行，模型结束且全部 Todo 标记完成后冻结工作区，由平台 canonicalizeReact/HTML 校验、Store CAS 保存；没有完成标记或模型异常不保存半成品。结构失败本轮明确失败，不新增修复预算；模型可先用原生工具自行修正。取消绝不保存，基线过期拒绝。已有10次调用/180秒限制暂保留，不恢复预算管理器，不承诺真实成本改善。

网页 DTO 从 state.planMode 投影 Todo、phase、保存结果，任务历史以 task_id 映射用户消息；SSE 使用现有快照。DONE 只是进度证据，任务成功仅在校验保存后；失败时未完成项标未完成，不能滞留进行中。工具开始/完成/失败日志留在对应任务；模型过程文字归档但不刷屏，隐藏 DONE 控制标记。

## 代表性逻辑（设计示意）

```text
session_start: setActiveTools([read])
agent_end(plan): parse visible Plan; persist; mode=execute; enable read/edit/write;
                sendMessage(hidden execution context, followUp, triggerTurn=true)
turn_end(execute): parse visible DONE; persist Todo; never commit
prompt resolved: freeze tools; require execution phase & all todos done;
                 validate full workspace; executing + revision CAS save
catch/cancel: no save; preserve base snapshot and stored conversation
```

消息序号单会话递增，每任务独立；不引入多会话状态机。公开日志不含工具源码或内部思考。平台写入仅同步内存，异步 Pi 编辑最终 write operations 再检查取消态。任何模型调用/工具异常都不能绕过校验。

## 任务、验证与边界

1. 完善真实 SDK 探针覆盖无UI、只读拒绝、原生edit/new write、取消、越界与无关文件。
2. 接入扩展与operations、平台收尾，移除旧完整save工具；保留快照API协议。
3. Todo/日志/SSE、刷新、历史与中文文案，明确进度不等于保存。
4. npm test/build，浏览器Todo与恢复下载回归，实际服务协议核对。

新方案不替代完整业务验收。真实模型质量、费用对比、显式删除与失败后自动修复仍未完成，AC-03/08不能宣称通过。需要进一步缩小完整交付范围时由用户决定，本版保留缺口，不改低AC。
