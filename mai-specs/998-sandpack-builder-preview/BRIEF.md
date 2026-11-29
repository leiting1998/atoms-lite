# 998: Sandpack Builder 文件与项目预览

| 项 | 值 |
|---|---|
| Phase | draft |
| Profile | standard |
| 优先级 | P1 |
| 负责人 | 雷挺 |
| 目标日期 | 待填 |
| 涉及子系统 | Builder、生成文件查看、项目运行预览、Sandpack 沙箱集成 |

## 一句话描述

采用 Sandpack 作为 Builder 的沙箱管理工具，支持查看生成的文件与运行预览生成的项目。

## 背景

承接 Feature 999 的本地 Builder：当前通过单个自包含 HTML 和 iframe 提供预览，文件查看与项目运行体验需要升级；用户明确希望引入 Sandpack 管理沙箱，支持生成文件查看及项目预览。具体支持的项目类型、依赖、运行边界和旧 HTML 兼容策略由后续规格与技术设计明确。

## 关键决策

新生成应用采用 React；Builder 集成 Sandpack 进行多文件查看与项目预览，为后续 Vercel 部署准备可独立构建源码。有效需求源为 spec/PRD.md；PRD 已随本轮界面与交互反馈增量维护，Phase 保持 draft。

## 上下文索引

- [素材索引](context/_INDEX.md)

## 产品规格

- [PRD](spec/PRD.md)

## 技术设计

- [技术方案](design/TECH_DESIGN.md)
- [核心代码设计](design/CODE_DESIGN.md)
- [HTML 审阅版](design/TECH_DESIGN.html)
- 本次完成设计阶段；需评审并在 T01 验证入口映射、宿主兼容、网络和沙箱权限。该条为设计阶段记录；当前主体已实现，实际验证及待验项见 implementation/PROGRESS.md，Phase 保持 draft。

- DR-01/02 已完成设计修订：构建 scaffold 与浏览器运行图分离校验，Sandpack 默认刷新/重启显式关闭并统一重载确认；HTML 同步，待复评/运行验证。

## 本轮调整与实施

- [样式与功能调整清单](spec/CHANGELOG.md)
- [实施记录与验证状态](implementation/PROGRESS.md)
- PRD 新增 FR-11–17 / AC-12–18，明确浅色视觉、树目录本地草稿、打字机、SSE、成功自动预览及站内确认；尚待统一浏览器回归，未推进 Phase。
