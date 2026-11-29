# Feature 995 实施进度

本轮授权：按修订方案实施；用户进一步要求区分开发/生产命令，并确认“受邀访问、部署者提供模型密钥、Supabase 空库启动”。保持原 Phase，不宣称生产发布完成。

## 已实现

- pg 异步 Store、私有 atoms schema、事务迁移与迁移记录；不读取/修改旧 SQLite 文件。
- 数据库项目→任务锁序、幂等请求、活动任务互斥、事件序号、调用预算、版本原子提交与 History 保留规则。
- Pending 30秒期限、运行210秒租约、180秒模型预算、执行 token 门禁；跨实例取消、过期回收、两类成功与失败终态。
- Pi 异步工具/规划门禁与同步订阅串行写队列，临时会话隔离到任务/token目录；订阅结束后禁止终态尾写。
- Fastify 应用工厂、本地启动与 Vercel 入口、waitUntil、函数期限与池生命周期绑定。
- 前端短轮询、生产模型配置只读、运行模式健康检查。
- 开发/生产/测试独立环境示例与命令；Supabase 角色授权、Vercel 部署保护、回退步骤文档。

## 验证记录

- `npm run build`：TypeScript 与 Vite 构建通过（Sandpack 原有 use client 提示、大 chunk 提示）。
- 无外部服务测试通过；Postgres 和 UI 集成场景未配置 TEST_DATABASE_URL 时明确 skip，不计为通过。
- 用户要求优先部署第一版，已停止临时 PostgreSQL 安装并移除该测试工具，不再继续扩充或运行测试；数据库与 UI 集成保留待验。
- `git diff --check` 通过。

## 设计响应与验证范围

R1：Pending 创建即设置数据库时钟期限；详情/创建先定向回收；认领和回收在同锁序事务复核。
R2：改用 pg，事务 helper 全程同一客户端；禁止 URL sslmode 覆盖证书验证策略，查询/锁超时。
R3：异步 tool_call/模型预算/operations 门禁；订阅入队捕获失败，成功前 flush；无变更分支统一成功事务，execution.saved 不再终态尾写。

测试从 SQLite 同步 API 迁移至独立 Postgres schema，旧“成功后仍可追加助手消息”断言改为终态禁止写；取消保护、幂等、History、diff、格式兼容、Pi 规划与路径保护继续覆盖。实际 Supabase 共享池兼容性仍须远端环境验证。

## 待验与接入门槛

1. Vercel Preview 实际部署：Node24、adapter/路由重写、240秒时限、Pi 动态资源、waitUntil 与浏览器断开。
2. 真实 Supabase 开发/生产项目及受限角色权限，迁移运行两次与 TLS、连接池检查。
3. 真实模型生成/连续修改及重新部署后持久化；跨实例故障注入。
4. Vercel 控制台配置部署保护，验证生产网页/API 均受邀可访问；生产凭据仅由部署者配置。

目前未接入账户或填入真实密钥，未发布生产，不把本机验证当作平台验收。评审报告仍保留原结论，未代写复评。

## 第一版部署结果（2026-11-29）

- 按用户优先上线的指示，不再扩充或运行测试套件。
- Supabase atoms-lite 已创建，6 张业务表初始化成功；使用官方根证书连接校验成功。
- Vercel 项目 atoms-lite 已绑定；生产环境变量通过 CLI 写入，配置文件及旧数据不上传。
- 生产地址：https://atoms-lite-jade.vercel.app ，部署状态 READY。
- 部署：https://vercel.com/tings-projects-72220cc8/atoms-lite/FbqKVCJtx5xEmExpgD1HWznxXfmL 。
- 云端构建通过，修复 Vercel 重写查询参数导致 session/health 误触发会话校验的问题。
- 浏览器确认首页可打开、会话初始化正常、模型显示已配置且只读、输入需求后构建按钮可用；未触发真实模型生成。
- Vercel ssoProtection.deploymentType=all，保持所有部署需账号授权访问。
- api.vercel.com 临时连接超时，通过 Vercel 同站 API 完成发布；临时转发脚本仅在 /tmp，不属于生产服务。
- 为快速首版，当前使用部署者提供的 Supabase 默认数据库连接；独立受限运行角色仍待后续收紧。完整业务及故障场景验收保留待验，不标记 Feature 完整验收完成。

## 上线问题修复（2026-11-29）

- 用户报告项目加载 HTTP 500：数据库项目详情可读，部署调整为 hnd1 与 Supabase 东京同区；连接池从1增加到4、获取连接超时从5秒增加到10秒，补充脱敏服务端日志。此为针对连接排队的缓解，旧500因无错误日志不能追溯证明唯一根因。
- 定向重试确认另一生成根因：模型返回“计划：”和“[已完成:1]”，英文限定解析器未识别，导致所有写入 PLAN_READ_ONLY，最终 todos=[] 并拒绝保存。现已兼容中英文标题、完成标记与全角冒号，保持规划只读、取消门禁及完成条件。
- 只执行对应解析器的最小复现检查，不运行整套测试。
- 修复部署：https://vercel.com/tings-projects-72220cc8/atoms-lite/8okjtGEh9cwyVVcfWyLyMKHo7DeP 。
- 浏览器定向复核原计算器项目：详情正常加载，无500；最后一次任务显示已完成，Snapshot/Download 可用，当前版本已保存。首次 Sandpack 联网告知保持给用户处理，未执行计算器业务交互验收。
