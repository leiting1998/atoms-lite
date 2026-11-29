# Pi plan-mode 替代方案方向

> 状态：候选方向，待详细设计及复评；非实现完成
> 有效依据：[重新审查报告](../review/pi_plan_mode_review.md)、用户最新选择：改用 Pi 提供的 plan-mode，计划内部自动执行，不恢复自定义规划和阶段预算。

Pi 核心 README 明确没有内置默认 plan mode；本路线基于 SDK 1.7.0 的 examples/extensions/plan-mode 扩展示例做最小产品适配。

## 目标调用链

当前需求与文件目录 → Pi plan-mode 只读探索 → 从用户可见 text 提取 Plan: Todo → 自动切换执行模式 → Pi read/edit/write 操作受限项目工作区 → 平台检查完整 Snapshot → 复用 Store 原子保存 → 网页显示结果。

保持一个 Pi 会话，用扩展 context 注入与 sendMessage 进入执行，复用其步骤标记与持久化。网页以需求 Todo 展示，不显示文件清单；文件操作后台记录。移除终端选择、快捷键和 TUI widget，改为回调公开状态投影。将 ctx.hasUI 判断限制在终端渲染，不阻断服务端流程。

## 文件责任与依赖

| 拟议位置 | 职责 |
|---|---|
| server/extensions/plan-mode/index.ts、utils.ts | 基于固定版本示例复制并记录来源；复用计划提取和进度，替换终端审批、工具集合和持久化状态投影 |
| server/project-tool-operations.ts | Pi read/edit/write operations 的项目 Files 适配，拒绝平台路径及 scaffold 写入，取消态复核 |
| server/generate.ts | 加载扩展、保持单会话、初始目录上下文、阶段工具能力、模型事件与最终平台保存 |
| server/store.ts、index.ts | 公开计划摘要与结果、现有 CAS 和版本接口；不新增批准 API |
| src/components/ChatTimeline.tsx | 展示需求 Todo 与折叠事件，不展示 DONE 控制标记 |

不新增 Agent 框架；Pi 工具来自现有依赖。是否需要直接声明示例的类型/运行时依赖，要在移除 TUI Key 等不需要的导入后依据实际 import 清单决定，不盲目 npm install。

## 明确边界

工具范围与数据提交属于平台职责；Plan/DONE 解析属于 Pi 扩展。二者不互相冒充：Agent 说完成不等于平台保存成功。平台校验与保存不再强制多一次模型请求，但完整性判定、结束控制与异常分支的代表性代码仍须详细设计；此文不伪装为可直接实施的完整方案。

旧 TECH_DESIGN/CODE_DESIGN/BUDGET_DESIGN 均保持历史撤回状态。新的有效技术方案尚未建立，实施准入未通过。先解决重新审查报告的三项 P1，并核实无 UI 自动执行、受限 Pi 工具装配和平台收尾的 SDK 事件顺序，再形成完整代码设计。
