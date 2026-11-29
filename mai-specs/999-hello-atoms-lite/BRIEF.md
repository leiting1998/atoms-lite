# 999: Hello AtomsLite

| 项 | 值 |
|---|---|
| Phase | draft |
| Profile | standard |
| 优先级 | P1 |
| 负责人 | 雷挺 |
| 目标日期 | 待填 |
| 涉及子系统 | 产品需求定义、自然语言需求输入、真实 AI 应用生成、浏览器应用运行、产品原型 |

## 一句话描述

定义 atoms-lite CodingAgent 的产品需求并完成原型开发：用户输入一句自然语言需求，系统通过真实 AI 生成能够在浏览器中运行的应用。

## 背景

以自然语言驱动应用构建，验证 atoms-lite CodingAgent 从用户需求、真实 AI 生成到浏览器运行应用的核心闭环；本 Feature 覆盖产品需求定义与原型开发。

## 关键决策

本阶段完成 PRD 与离线 HTML 交互原型；用户本次要求的分析、开发、测试三角色协作覆盖原始材料的单 Agent 边界。有效需求维护源为 spec/PRD.md；Phase 保持 draft，待评审。

## 上下文索引

- [素材索引](context/_INDEX.md)

## 产品规格与原型

- [PRD](spec/PRD.md)
- [设计体系](spec/DESIGN_SYSTEM.md)
- [HTML 交互原型](prototype/index.html)
- [运行与验证说明](prototype/README.md)

- 2026-11-29：根据三张参考图，将原型调整为首页、构建工作台、我的项目三页路由；PRD 新增 FR-15/16 与 AC-17–19，Phase 不变。

## 技术设计

- [技术方案](design/TECH_DESIGN.md)
- [HTML 图解审阅版](design/TECH_DESIGN.html)
- [核心代码设计](design/CODE_DESIGN.md)
- 本次完成设计阶段，引用 PRD 最新修订；实施任务与待验证环境已登记，Phase 保持 draft，尚未技术评审或实现。

- 根据 DR-01–05 修订技术方案、代码附录及 HTML：验收覆盖和报告绑定、共享运行策略、错误分类修复、持久预算、版本功能基线；尚待独立复评与运行验证，Phase 不变。

- 最新架构决定：单 Builder Agent + 按需内置 Skills + 可信工具，替代内部多 Agent；PRD 与技术方案已同步，需对新循环和工具门禁复评。Phase 保持 draft。

- 当前 Harness 决策：采用 Pi TypeScript SDK，移除自建 Agent 循环和重复 Skill 加载；产品仍负责项目权限、预算、运行验证及原子版本提交。SDK 锁版和接入探针待实施，Phase 不变。

- DR-06/07 已完成设计修订：waiting 停止屏障、ready/round/checkpoint 恢复、非空交互验收约束；HTML 同步，未复评或运行验证。
