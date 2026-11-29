# Feature 999 实施记录

状态：进行中，非完整交付。Phase 未变。未创建提交、推送或部署。

## 当前产物

- Node/TypeScript、React/Vite、Fastify、SQLite 工程和 package-lock；Pi SDK 固定 1.7.0。
- 三页深色 UI：极简首页、项目列表、Builder 布局。未实现完整对话执行、版本恢复、SSE 或移动设备预览。
- Store 实现事务创建、访客归属、请求幂等、同项目互斥、取消和有效版本提交。API 当前开放匿名会话、项目读取、取消及静态资源。
- 验收清单最小约束及测试覆盖校验；四份内置 Skill 正文。
- Pi 离线探针使用显式 ResourceLoader，无活动工具，验证 streamFunction 可替换与 abort/dispose；不是完整模型接入。

## 实际验证

- npm run build：TypeScript + Vite 生产构建通过。
- npm test：5 项通过，涵盖幂等/互斥/归属、取消后禁止提交、空/重复验收、交互不能仅标题、有效动作结果覆盖。
- npm run probe:pi：离线配置探针通过；未调用真实模型。
- npm start：本地监听 localhost:3000；HTTP 首页 200、匿名 cookie 会话、空项目列表和未就绪 health 响应已验证。
- npm install：完成；安装报告存在 2 moderate / 1 high 依赖告警，尚未逐条在线复核。offline audit 没有有效在线公告依据，不能据此宣称无漏洞。
- 浏览器视觉、真实生成、runner 和线上部署未验。

## T01 门槛与环境缺口

未发现 docker 或 podman；未取得用户选择的模型供应商/model ID 和服务端 MODEL_API_KEY 配置。已向用户请求接入信息（不要把密钥放入聊天）。

Pi 1.7.0 源码发现 before_provider_request handler 的异常被捕获记录后返回原 payload，不能作为 fail-closed 预算门禁。session.agent.streamFunction 为公开可替换边界，但当前探针只验证可替换，不证明供应商底层重试都经过门禁。需以锁版 transport/真实请求计数验证后才能通过 T01；等待恢复与工具停止屏障仍需探针。

依照方案 §7.5，在此门槛未通过前不启用在线生成。/api/projects 创建与 task 生成明确返回 503 GENERATION_NOT_READY；UI 按 health 禁用生成，不返回模板、固定应用或虚构 Agent 事件。这是开发期间显式未完成状态，不能作为产品验收完成。

## 待实施任务

T01 部分：真实模型请求预算与工具/等待恢复、Docker sandbox 验证。
T02 部分：迁移文件、备份、IP 限额与持久预算集成待完成。
T03 未完成：真实 Pi 适配与全部工具、生成/验证链路。
T04 部分：页面骨架已实现，SSE、真实对话和列表分页/排序待完成。
T05 未完成：澄清、修复、恢复版本与导出全链路。
T06 未完成：容器、部署、E01–E08 真实评测和业务验收。

保留上述缺口，不能将基础存储测试视为全量 AC 已通过。下一步先完成 T01 接入条件再继续核心生成链路。

## 本地 DeepSeek 体验增量

用户授权先采用浏览器沙箱预览、暂不自动测试。已新增顶部模型设置、服务端 0600 密钥存储、状态读取/清除/真实连接测试；接入 Pi 的 save_application 工具实现生成、保存与连续修改，失败保留旧版本。未提供密钥，因此真实 DeepSeek 调用尚未验收；默认模型依据官方当前 API 文档为 deepseek-flash。当前 6 项测试和生产构建通过。原先“生成入口永久禁用”的记录为本次增量前状态。

此切片不声称自动测试通过，不覆盖等待澄清/自动修复/独立预览域及全部原始 AC。生成采用内联 Skill 指导，按需 Skill 读取仍待完成。

## 本地故障修复

实测原服务因 better-sqlite3 原生 Statement 清理触发 Node 24 原生断言崩溃，留下 Running 任务。已将 Store 替换为 Node 内置 node:sqlite DatabaseSync，保留数据库文件与 SQL schema，事务采用 BEGIN IMMEDIATE/COMMIT/ROLLBACK。真实 DeepSeek Todo 生成已达到 Succeeded 并保存应用，6 项回归测试通过；应用交互仍需浏览器验收，不能视为自动业务测试通过。

## Builder 执行反馈

新增受控 Pi 事件到持久 progress/执行记录的映射；前端沿现有 1.5 秒轮询显示阶段、耗时和请求次数，默认折叠日志。只展示连接、模型开始响应、代码生成和工具保存等真实事件，不传递推理、工具参数或模型密钥。构建和 8 项测试通过；尚未新增浏览器端实测，未改成 SSE。
