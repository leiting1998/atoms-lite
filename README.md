# AtomsLite

本地体验版：支持 DeepSeek + Pi 真实生成、自包含应用沙箱预览和连续修改。未自动测试，不能视为生产功能验收。

Node.js 24。当前开发/生产命令与 Supabase 配置见文末“云端改造”。使用独立开发库，执行 `npm run db:migrate:dev` 后运行 `npm run dev`；生产构建 `npm run build`，本机生产服务 `npm start`。旧 SQLite 仅保留作历史备份。

打开页面顶部“模型设置”，输入 DeepSeek API Key，点击“保存并测试连接”，随后返回首页创建应用。密钥仅写入本机 data/model-config.json（0600），不会回传或存进 localStorage。测试会向 DeepSeek 发送一次小额请求。默认 deepseek-flash，可修改模型名称。

应用通过 allow-scripts iframe 和禁止外联的 CSP 运行；未自动业务测试，不含 Docker 或独立预览域。云端改造已提供部署入口和轮询，但实际 Vercel/Supabase 验收尚未执行；本版本按受邀访问配置，不能跳过部署保护直接开放付费模型调用。

## React 项目与 Sandpack（Feature 998）

新建项目默认生成 React 多文件工程；旧 HTML 项目继续按 HTML 格式读取和修改，不会自动迁移。Builder 的“代码”页提供完整文件树与只读源码，“预览”页运行项目。React 项目首次启动需要确认联网告知；取消告知仍可查看源码。

本地 Sandpack 使用官方 HTTPS 编译服务（锁定客户端当前实际 iframe 为 `https://2-19-8-sandpack.codesandbox.io/`），会将当前项目源码交给外部编译环境，并在线获取受控 React 依赖。用户已选择允许本地生成应用联网。此路径不等于旧 HTML 的禁止外联 CSP，也不等于自动业务测试通过。平台不向 Sandpack 发送模型密钥、身份 cookie、任务内部上下文或对话记录。

预览 iframe 仅开放 scripts/same-origin（为跨域编译服务工作），不开放顶层导航、弹窗、下载或设备权限；父页面始终与预览跨域。预览内临时数据在重载时清空，文件选择和代码/预览切换不重建运行实例。项目编译/运行错误会保留源码，可重新加载或预填错误后发送给 Builder 修复。

规范 React 工程包含 package.json、index.html、src/main.jsx、vite.config.js 和业务组件/CSS。依赖固定为 React/react-dom 19.2.0 与构建工具 Vite 7.3.8；使用 Node.js 24 安装并构建。`GET /api/projects/:projectId/versions/:versionId`（当前匿名会话 cookie）可取回完整 files；不需要从 Sandpack 模板找隐藏文件。Vercel 账户连接和一键发布不在本轮范围内。

验证：`npm test`；`npm run build`。`npm exec -- tsx scripts/probe-react-project.ts` 会使用已配置模型真实生成测试 React 项目（产生模型调用费用），输出独立工程目录用于构建验证。详细结果与未验项见 Feature 998 implementation/PROGRESS.md。

## History 快照与下载（Feature 997）

工作区顶部可“创建版本快照”和“下载当前版本”（完整已保存工程 ZIP，不含本地草稿）。History 可查看固定快照并恢复；恢复保留全部对话，下一轮基于恢复后的代码，生成任务运行时禁止恢复。新项目仅保留最新代码与固定快照。已有项目保持历史保留模式，暂不自动清理；存量迁移尚未启用。

## 云端改造（Feature 995）

开发与生产命令分开，均使用 Postgres；不再从 SQLite 读取业务数据。本地 `data/atoms.sqlite` 保留但不自动导入。上线范围为受邀访问、部署者提供模型密钥、空库启动。

开发：使用 Node.js 24，复制 `.env.development.example` 为 `.env.development`，填写独立开发库连接；`npm run db:migrate:dev`，然后 `npm run dev` 同时启动 Vite（5173）和 API（3000）。也可分别运行 `npm run dev:web` 与 `npm run dev:server`。开发页保留本机模型配置。

生产本地检查：复制 `.env.production.example` 为 `.env.production`，设置 APP_ORIGIN 为实际访问来源（本地检查可设 http://localhost:3000，但 Secure cookie 仅应在 HTTPS 生产地址使用），执行 `npm run build`、`npm start`。`npm start` 强制 production；生产模型密钥仅读环境变量，页面只读。不要把开发库配置复制到生产。

部署 Vercel：使用仓库根目录，Node 24，build 为 `npm run build`、静态输出 `dist`，入口及重写由 `vercel.json` 配置，开启 Fluid compute 并核实账户支持240秒函数时限。Preview 和 Production 分别配置 APP_ORIGIN、DATABASE_URL、DEEPSEEK_API_KEY、MODEL_ID；Preview 也运行 production 模式，但必须使用独立测试 Supabase 项目。凭据不得使用 VITE_ 前缀。Production 发布前在 Vercel 控制台启用并验证 Deployment Protection 同时覆盖网页和 API；本应用没有额外账户登录和费用配额。

数据库：从 Supabase Connect 复制共享事务池 URL（运行时），迁移使用直连或 session pooler URL；TLS 默认验证证书，必要时配置可信 DATABASE_CA_FILE 并确保文件可被服务端读取。MIGRATION_DATABASE_URL 仅用于部署者本机迁移命令，不放入 Vercel。`npm run db:migrate:prod` 在单个事务中按记录执行尚未应用的 SQL。迁移账户需有 DDL 权限；运行账户应为独立受限角色，部署者先用管理连接设置：

```sql
CREATE ROLE atoms_runtime LOGIN PASSWORD '使用独立随机密码';
GRANT USAGE ON SCHEMA atoms TO atoms_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA atoms TO atoms_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA atoms TO atoms_runtime;
REVOKE ALL ON SCHEMA atoms FROM anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA atoms FROM anon, authenticated;
```

私有 schema `atoms` 不加入 Supabase Data API exposed schemas。连接用户名为 `atoms_runtime.PROJECT_REF`（共享池）；迁移先运行，再配置运行角色权限。后续迁移若新增实体，必须配套授权。部署不要打包 data、环境文件或本地会话。

验证：`npm test` 执行无外部服务的测试，未设置 TEST_DATABASE_URL 时明确跳过数据库及 UI 集成用例；复制 `.env.test.example` 为 `.env.test`，连接专用测试库，再执行 `npm run build && npm run test:integration`。测试账户需允许创建/删除独立 test_* schema，禁止使用生产数据库。UI 测试还需本机 Playwright Chromium。模型会话测试使用离线脚本模型，不产生供应商费用。`PROBE_BASE_URL=https://... node --import tsx scripts/probe-vercel.ts` 检查已部署入口；受保护部署可通过环境变量提供 Vercel automation bypass secret，该值不打印。

上线验收还需真实验证180秒预算、断开浏览器后运行、函数终止后租约回收、跨实例取消、重新部署后的项目/对话/版本持久化。waitUntil 不是可靠队列；未认领任务30秒后失败，运行租约210秒，下一次读取或提交回收；用户可用新幂等键重试。临时 Pi 目录仅存 /tmp，不承诺中断会话恢复。

回退：部署者保留旧部署及 SQLite 备份；本轮新增云端数据只在 Postgres，回退旧 SQLite 版本不会同步这些数据。优先回退到兼容当前 Postgres schema 的代码版本，不删除云库或覆盖本地旧数据。
