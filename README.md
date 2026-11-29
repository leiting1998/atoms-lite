# AtomsLite

本地体验版：支持 DeepSeek + Pi 真实生成、自包含应用沙箱预览和连续修改。未自动测试，不能视为生产功能验收。

Node.js 24。安装 `npm install`，运行 `npm run build && npm start`，访问 http://localhost:3000 。前后端开发分别 `npm run dev` 和 `npx vite`；开发代理使用同一浏览器来源时将 APP_ORIGIN 配为该来源。环境变量参见 .env.example（不会自动加载 .env）。

`npm test` 验证幂等、项目隔离、取消后禁止提交与验收覆盖；`npm run probe:pi` 检查锁定 Pi 接入。SQLite 位于 data/，勿删除或上传真实数据。

打开页面顶部“模型设置”，输入 DeepSeek API Key，点击“保存并测试连接”，随后返回首页创建应用。密钥仅写入本机 data/model-config.json（0600），不会回传或存进 localStorage。测试会向 DeepSeek 发送一次小额请求。默认 deepseek-flash，可修改模型名称。

应用通过 allow-scripts iframe 和禁止外联的 CSP 运行；未自动业务测试，不含 Docker 或独立预览域。公开部署、SSE、版本恢复 UI、澄清恢复仍未交付，不能将此本地模式直接对外开放。

## React 项目与 Sandpack（Feature 998）

新建项目默认生成 React 多文件工程；旧 HTML 项目继续按 HTML 格式读取和修改，不会自动迁移。Builder 的“代码”页提供完整文件树与只读源码，“预览”页运行项目。React 项目首次启动需要确认联网告知；取消告知仍可查看源码。

本地 Sandpack 使用官方 HTTPS 编译服务（锁定客户端当前实际 iframe 为 `https://2-19-8-sandpack.codesandbox.io/`），会将当前项目源码交给外部编译环境，并在线获取受控 React 依赖。用户已选择允许本地生成应用联网。此路径不等于旧 HTML 的禁止外联 CSP，也不等于自动业务测试通过。平台不向 Sandpack 发送模型密钥、身份 cookie、任务内部上下文或对话记录。

预览 iframe 仅开放 scripts/same-origin（为跨域编译服务工作），不开放顶层导航、弹窗、下载或设备权限；父页面始终与预览跨域。预览内临时数据在重载时清空，文件选择和代码/预览切换不重建运行实例。项目编译/运行错误会保留源码，可重新加载或预填错误后发送给 Builder 修复。

规范 React 工程包含 package.json、index.html、src/main.jsx、vite.config.js 和业务组件/CSS。依赖固定为 React/react-dom 19.2.0 与构建工具 Vite 7.3.8；使用 Node.js 24 安装并构建。`GET /api/projects/:projectId/versions/:versionId`（当前匿名会话 cookie）可取回完整 files；不需要从 Sandpack 模板找隐藏文件。Vercel 账户连接和一键发布不在本轮范围内。

验证：`npm test`；`npm run build`。`npm exec -- tsx scripts/probe-react-project.ts` 会使用已配置模型真实生成测试 React 项目（产生模型调用费用），输出独立工程目录用于构建验证。详细结果与未验项见 Feature 998 implementation/PROGRESS.md。

## History 快照与下载（Feature 997）

工作区顶部可“创建版本快照”和“下载当前版本”（完整已保存工程 ZIP，不含本地草稿）。History 可查看固定快照并恢复；恢复保留全部对话，下一轮基于恢复后的代码，生成任务运行时禁止恢复。新项目仅保留最新代码与固定快照。已有项目保持历史保留模式，暂不自动清理；存量迁移尚未启用。
