# Pi plan-mode 最小离线验证

2026-11-29：执行 `node --import tsx scripts/probes/pi-plan-mode.mjs`，通过。

实际使用 Pi SDK 的 AgentSession、扩展加载/事件、工具模式切换、sendMessage 自动后续执行、SessionManager、原生 read/edit/write 工具定义及 operations 适配。直接复用锁定安装包 examples/extensions/plan-mode/utils.ts 的 Plan 提取与 DONE 更新；扩展工厂是摘取这些机制的无 UI 最小适配，不是原样加载完整 TUI 示例。

模型流由脚本模拟，共 5 次离线响应，不访问外网、不使用真实密钥、不产生模型费用。临时目录和内存 SQLite，结束清理，不改用户项目数据或运行服务。

通过项：规划阶段 edit 不在活动工具中，模拟提前写入被拒绝；无 UI 自动进入执行；同一会话原生 read/edit 改变标题；未涉及 CSS 字节保持；路径越界拒绝；平台 canonicalizeReact 后 Store 成功保存；缺失引用不保存；取消后迟到保存拒绝；原当前指针保持。

关键发现：createAgentSession 初始 tools 必须注册 read/edit/write 整个候选集合，再由 session_start 收紧到 read；若装配时仅给 read，后续扩展 setActiveTools 不会凭空补上缺失 edit。此探针验证了该 SDK 真实行为，而非假定切换即可生效。

边界：Todo 的 DONE 仅表示 Agent 进度，最终成功由平台校验和保存独立判定。未验证真实模型的计划质量、token 节省、流式 UI 或完整项目需求正确性。本探针不构成 Feature 实施完成，也未恢复自定义规划/预算系统。后续以此装配方式完善技术方案并复评。
