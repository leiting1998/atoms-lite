# Sandpack Builder 文件与项目预览技术方案

> Feature：998 | Profile：standard | 状态：待评审 | 日期：2026-11-29
> 模板：mai-specs/_templates/TECH_DESIGN.tmpl.md
> 有效需求：[PRD](../spec/PRD.md)，FR-01–10、AC-01–11。
> 代码基线：当前工作区，无 HEAD 提交；本文基于已读取源码，不以 Feature 999 历史技术方案替代现状。

[返回简报](../BRIEF.md) · [核心代码设计](CODE_DESIGN.md)

## 需求依据与验收

目标：真实生成 React 多文件项目，在 Builder 中只读查看目录/源码并通过 Sandpack 体验应用，继续对话修改、重开恢复和处理错误；提供脱离 Sandpack 的完整工程输入，为未来 Vercel 衔接准备。

本期不做直接编辑、终端、任意包安装、自动业务测试、Vercel 授权/发布、旧 HTML 自动迁移。Sandpack 编译成功不等于业务验收通过，任务成功仅表示代码结构校验后保存，运行结果属于浏览器会话状态。

## 1. 方案概述

### 1.1 当前事实与最小变更

- `server/generate.ts` 以 Pi 1.7.0 单 Builder 调用 `save_application({html,summary})`；固定主机模型接入、受控工具、取消/预算已存在。当前 Skill 是四份可信文档内联指导，并非另一个 Agent 系统。
- `server/store.ts` 实际使用 Node `node:sqlite` DatabaseSync；版本 `body_json` 保存 files/bundle/report，任务 state_json 保存 files/baseRevision。虽然 package.json 仍列 better-sqlite3，运行代码不使用它。本期不顺带清理无关依赖。
- `src/main.tsx` 为单文件三页 React UI，预览来自 srcDoc，源码整段展示；每 1.5 秒轮询详情。`server/progress.ts` 只识别 save_application 的 HTML 流。
- `server/index.ts` 已有归属校验，但详情当前将整个任务 state_json 返回。新增投影必须显式选取公开字段，避免把任务内部上下文交给 Sandpack。

推荐新增 `@codesandbox/sandpack-react`，React 包装层复用 SandpackProvider/Preview/CodeViewer 与状态钩子；简单文件树用原生按钮自己渲染，不引入 Monaco。保持 Fastify、SQLite、Pi 与现有轮询；不增加数据库表、容器服务、服务端构建农场或自动修复平台。

### 1.2 整体架构

```mermaid
flowchart LR
 accTitle: React 项目生成与沙箱预览
 U[用户对话] --> G[Pi Builder]
 G --> T[受控保存工具]
 T --> V[项目规范化与结构校验]
 V --> D[(SQLite versions.body_json)]
 D --> A[归属检查与公开 DTO]
 A --> F[文件树与只读源码]
 A --> M[确定性 Sandpack 适配]
 M --> C[联网告知与启动确认]
 C --> S[跨域 Sandpack 预览]
 S --> E[会话级运行状态与错误]
 E --> U
 D --> L[旧 HTML 预览分支]
```

### 1.3 关键决策

| 决策 | 最小方案及理由 | 代价、备选与退出条件 |
|---|---|---|
| 规范 React 工程 | React + JavaScript/JSX + CSS，完整 Vite SPA 文件 | 不支持 TS/SSR；出现明确需求再加，不通过 Sandpack 模板隐藏必要文件 |
| 一个完整快照 | 文件与 package 清单保存在现有 body_json 内，附 schemaVersion/kind | 重用事务，没有文件系统双写；大项目有实际容量证据再拆对象存储 |
| 固定少量依赖 | 第一版仅 react、react-dom；Vite 为构建 devDependency | 不生成任意依赖/安装脚本；图表先用 HTML/SVG/CSS，白名单扩展另行验证 |
| 适配而非双工程 | 持久化 Vite 项目，预览时仅重写入口 HTML 的模块脚本和包清单 | 多一个纯映射函数与回归样例；不保存 Sandpack 改写文件为用户源码 |
| 先 hosted bundler | 使用锁版 SDK 默认 HTTPS bundler，同意后才挂载预览 | 源码经外部编译环境处理，需联网；不先部署 bundler/proxy 集群；不可满足隐私或权限时暂停该路径并评审最小自托管方案 |
| 每快照一个 Provider | projectId/versionId/reloadNonce 为 key，文件选择不参与 key | 新快照和重载丢失运行内存；隐藏标签不卸载预览，切文件不重启 |

## 2. 详细设计方案

### 2.1 唯一持久模型与格式兼容

不改 SQLite 列结构。新增 TypeScript discriminated union，对 `versions.body_json` 做应用层版本化。新快照字段：

| 字段 | 类型与规则 |
|---|---|
| schemaVersion | 固定 2 |
| kind | react-vite 或 legacy-html；新建默认 react-vite |
| files | Record<相对路径, UTF-8 文本>，完整规范工程，非 patch |
| manifest | projectProfile=react-vite-js-v1、依赖版本、入口与构建命令；由可信服务端生成 |
| summary | 用户可读变更摘要 |
| report | verification=not-automatically-tested，结构检查可另记结构结果，不设业务 passed=true |
| legacy bundle | 仅 legacy-html 存在，用于原 srcDoc，不为 React 拼接虚假 bundle |

归一化：旧无 schemaVersion 记录，只有匹配既有 files['index.html'] / bundle 字符串且两者一致才识别 legacy；旧记录仅一个来源时使用该来源。存在两份冲突、未知 kind/version 时返回 VERSION_FORMAT_UNSUPPORTED，不猜测并覆盖。只读规范化，不批量写迁移。版本 id、归属和时间仍由表字段返回，不能由模型正文覆盖。

任务创建新增 state.projectKind、snapshotSchema、baseVersionId，继承旧项目格式；新项目固定 react-vite。修改中工具按绑定 kind 注册：React 只暴露 save_react_project；legacy 仍只暴露 save_application。工具不能改变格式，新建项目才切 React。绑定 current_version_id/revision 在创建时读取，执行期间不重新选择其他版本。

新增快照唯一提交函数 `Store.saveGeneratedSnapshot(taskId, snapshot)`，复用当前生成工具内事务：检查执行态/取消、baseRevision，插版本、更新指针和 revision、写成功消息/事件。现有 Store.commit 仅用于验证通过的旧设计路径，不能直接调用绕过本地未测试模式；将现有工具内保存逻辑移入上述函数后两种格式共用它。结构校验失败不写版本，浏览器编译失败不回滚已经保存的新源码，也不删除旧版本。

### 2.2 React 工程规范与 Sandpack 映射

服务端可信 scaffold 提供 package.json、index.html、src/main.jsx、vite.config.js；模型返回 src/App.jsx、src/styles.css 以及可选 src/components/*.jsx、src/lib/*.js。不允许模型覆盖 scaffold。结构校验成功后合并保存所有文件，文件树包含 scaffold，独立构建不依赖平台隐式内容。

建议初值：至多 32 个文件（含 scaffold），UTF-8 总计 512 KiB、单文件 128 KiB；路径只允许 POSIX 相对路径，无 ..、空段、反斜线、绝对路径、.env、node_modules、大小写碰撞或 NUL。仅 js/jsx/css，加上可信 scaffold 的 html/json。相对 import 必须解析到集合内文件；拒绝 remote import、动态 import、require、Worker 和 package 外部入口。使用解析器检查浏览器源码依赖图，可信构建配置单独按 profile 校验，不进入该运行图；解析器不是最终运行权限边界。

profile 只支持 react/react-dom 包导入，JSX 使用 React 显式导入避免不同转译器自动 runtime 差异。版本在 T01 用已核验可用的 React/react-dom 同版本与 Vite 组合起验；具体 release 的可用性、安全性和锁定 SDK peerDeps 需在 T01 确认，不猜测未经验证版本。通过后将实测组合固化到 project-profile.ts，模型不能选版本。

Sandpack 不直接运行 Vite dev server。`toSandpackFiles` 将相对路径加前导 /；从可信 index.html 确定性移除 Vite 的 `<script type="module" src="/src/main.jsx">`，保留 root 容器，Sandpack customSetup.entry 指向 /src/main.jsx；使用 customSetup.environment=react 和运行依赖 react/react-dom，不加载 Vite scripts/devDependencies，预览文件中剔除 vite.config.js，只保留浏览器运行文件和确定性适配的 HTML/package。浏览器代码、组件及 CSS 内容一字不改，生成预览清单不反写快照。

不用默认 react 模板补入 App.js/index.js 等用户未保存文件；Provider 的实际版本支持完全 customSetup 的配置方式必须在 T01 对照锁定源码核实。适配输出文件集合与额外虚拟文件必须可枚举；启动时断言不存在隐藏业务入口。保留可信 package/scaffold 在文件树查看；预览 package 视为运行适配信息而不是用户工程 package 被编辑。

独立构建验证从完整规范 files 写入临时目录，由工程开发验证命令安装受控依赖并运行 build/preview；不是平台服务端执行模型脚本。生产构建产物 dist 可供后续 Vercel 使用。本期不增加发布入口或 ZIP 导出界面。

### 2.3 前端组件与事件生命周期

新增 BuilderWorkspace、ReactWorkspace、LegacyWorkspace、FileBrowser、PreviewStatus。从 main.tsx 只抽出工作台区域，不重写首页/设置。ReactWorkspace 持有一个常驻 SandpackProvider：预览标签隐藏时仍挂载但视觉隐藏；源码采用 SandpackCodeViewer 与自有文件树，文件选择只更新 activeFile。preview 和 code CSS 切换不创建第二 Provider。

进入代码可直接查看服务端规范 files，不需先启动 Sandpack，也不以网络成功为前提；未同意联网时用本地只读代码展示，避免导入组件隐式发起 bundler 请求。点击同意后创建 Provider，再用同一 Provider 的只读查看组件。明确设置 showRefreshButton=false、showRestartButton=false，所有会清空预览临时状态的工作台重载操作统一先展示 CP-11；确认后才增加 reloadNonce，取消则不执行。禁止编辑、Open in CodeSandbox、新窗口和默认分享按钮；不把“打开外部站点”作为正常恢复动作。

运行状态属于 `{projectId,versionId,attemptId}`，状态为 idle/starting/ready/error。未有真实 SDK 细分事件时统一显示“正在准备预览”，不推测下载百分比。标准化 Sandpack 回调为 load/compileError/runtimeError，SDK 事件名、clientId、listener cleanup 在 T01 核实；来源校验交给 SDK client，再做本实例绑定，不自行接收所有 window.message。

切换 project/version 或重载时销毁旧 client 监听并产生新 attemptId；所有异步回调比对绑定，旧事件丢弃。同一版本 ready 后 runtimeError 可转 error；网络慢设置 30 秒无就绪 watchdog 为“无法加载预览”，不改任务状态。重载展示 CP-11，确认后仅增加 nonce，不调用模型。错误不无限积累，最新 20 条、每条 2000 字，去控制字符，不渲染 HTML/堆栈链接为可执行内容。

修复入口将“当前 versionId + 错误摘要”填入输入框，用户修改并发送后才创建新任务。服务端重新验证 versionId 是否当前版本；过期返回 409 PREVIEW_VERSION_CHANGED，请用户刷新，避免依据旧错误修改新代码。普通不带来源版本的修改维持现状。

生成时保留上个保存快照；只有成功保存新版本后更换 provider key。实时文件片段不输入 Sandpack，代码区可另设“生成中的片段”，明确不等于已保存文件；progress.ts 按 save_react_project 返回已接收的文件名/字符数及活动片段，不重复日志、不传模型推理。

### 2.4 API、权限与外部服务边界

| 接口 | 最小变更 |
|---|---|
| POST /api/projects | 新建固定 React，不由浏览器任意选择格式；保持幂等键 |
| POST /api/projects/:id/tasks | 增加可选 sourceVersionId，错误修复请求检查当前指针；任务继承已保存格式 |
| GET /api/projects/:id | 显式 DTO 返回项目、消息、公开任务进度、versionId/kind；不再直接返回整个任务 state |
| GET /api/projects/:id/versions/:versionId | 新增，归属 join 校验，返回规范完整 snapshot/files，供工作台外取回；404 不泄露其他访客数据 |

所有接口复用 cookie、Origin/JSON 写入校验及 Store.own；URL 里的 versionId 必须验证属于同一 project，不能仅查 version()。前端每快照只取一次 files，轮询详情不得重复传 512 KiB 全部文件；缓存按 project/version，路由变化清空展示绑定但可复用正确缓存。

采用官方 hosted HTTPS bundler，域名形式及 registry/CDN 子资源以锁版实际网络记录为准：官方文档默认为版本化 sandpack.codesandbox.io；未经探针确认不写死具体运行子域。实施 T01 必须列出 bundler、包资源和源码处理的域名，形成运行说明。首次每浏览器会话需用户点击“同意并启动预览”，此前不挂载 Provider、不传源码给第三方；拒绝后仍可看文件、使用模型生成。告知服务来源变化时重新确认。浏览器只保存不含源码的 consent 标记。

Sandpack iframe 的源站与平台分离，平台不传 cookie/密钥/auth header，不启用代理转发平台 API。postMessage 只发送当前 files 和依赖元信息；不得发送任务 state、业务消息或模型配置。宿主不注入生成 HTML，不执行生成脚本。阻止平台 API 的跨域写入仍由已有 Origin 检查承担。

**关键限制**：hosted bundler 控制响应 CSP，平台无法凭增加父页面 meta CSP 精确限制子 frame 内 fetch。依赖白名单与 AST 校验也不能证明任意脚本不可外联。当前 PRD 要求明确运行权限，T01 必须验证 sandbox flags、父 DOM/cookie、顶级导航/弹窗和应用外联行为；不得为跑通盲目扩大 iframe 权限或宣称继续禁止所有网络。若 hosted 路径无法达到已定安全约束，暂停预览接入，交负责人选择最小自托管 CSP 方案或明确调整产品外联策略。该风险不阻塞编写方案，但阻塞未经验证上线；不自动扩大为自托管平台建设。

不额外授予生成应用相机、麦克风、定位、剪贴板等权限；SDK 默认 iframe flags 不符合时在可支持 API 上收敛并实测，无法收敛交评审。当前本地个人服务范围保持，不直接开放公网上线。

### 2.5 供评审代码设计

见同目录 [CODE_DESIGN.md](CODE_DESIGN.md)，包含 union 归一化、路径/工程校验入口、快照事务、客户端运行状态和 UI 生命周期骨架。均为拟议 TypeScript，不向源码写入实现。审查重点：新旧格式不得混写；元信息不能覆盖 DB 归属；仅保存完整快照；切标签不销毁运行；旧 client 事件不污染新版本。

## 3. 风险与最小验证

| 风险 | 验证与最小措施 |
|---|---|
| Vite 与 Sandpack 入口/JSX 不一致 | T01 用同一 files 跑 Sandpack 和干净 Vite build；验证组件相对 import、CSS、表单和 React hooks；不靠默认模板补文件 |
| Sandpack peerDeps 与宿主 React 19 冲突 | T01 查询锁版包类型与 peerDeps、构建宿主；不预先降级整个平台 React；若确需变更依赖交评审 |
| hosted bundler 不可达/源码传输/权限不符 | 明确 consent 和域名、离线反例及权限探针；失败保持代码可看；安全不满足暂停受影响接入 |
| 新版本可保存但编译失败 | 页面明确当前新版本错误，旧版本仍保留；通过对话修复，不把当前指针悄悄切回旧结果 |
| 旧客户端生成 HTML 与新格式冲突 | 服务端按绑定任务格式注册工具，schema 含 kind；先发布双读能力再开放 React 创建；上线期间停止旧 worker 并保留任务记录 |

## 4. 兼容与配置

初始无 SQL 数据迁移，保留原数据文件，不把升级测试在真实库上破坏性执行。未知 snapshot schema 拒绝读取/修改，显示格式不支持；未升级客户端遇到 React 不能继续用 version.bundle 报空结果，服务端/静态资源成套发布，保留 body_json 兼容分支。正式持久化 JSON 变更须有 fixture 测试，不能以没有 SQL ALTER 宣称无兼容风险。

项目依赖版本、scaffold 和映射规则只维护在 shared/project-profile.ts，不散落到提示词、工具和前端。新增前端 preview service 配置只允许固定官方 HTTPS bundler 或受控部署值，模型/用户不能任意填 URL。未配置时使用 T01 已锁定默认值；不添加密钥或 Vercel token 配置。原有模型设置、timeout 和取消规则保持。

## 5. 实施任务与验收映射

| 任务 | 拟修改/新增文件 | 依赖 | 验收与交付 |
|---|---|---|---|
| T01 Sandpack/Vite 探针 | scripts/probe-sandpack.tsx、测试样例；package.json/lock 按实测加依赖 | 无 | 固定 React/Sandpack/Vite 组合；入口映射、只读/切文件不重载、网络及权限、独立构建结果；AC-02/07/09；不通过先回传证据 |
| T02 快照规范与兼容 | shared/project-snapshot.ts、shared/project-profile.ts、server/project-validation.ts、tests/snapshot.test.ts | T01 映射确定 | legacy fixtures 双读、未知格式拒绝、路径和依赖校验；AC-08/09 |
| T03 React 真实生成与保存 | server/generate.ts、server/store.ts、server/progress.ts、server/skills/implementation/SKILL.md、verification/SKILL.md、tests/project-save.test.ts | T02 | 格式绑定工具、完整快照事务、失败/取消不覆盖，真实两类生成；AC-01/03/11 |
| T04 Builder 文件/运行面板 | src/components/{BuilderWorkspace,ReactWorkspace,LegacyWorkspace,FileBrowser,PreviewStatus}.tsx、src/sandpack-adapter.ts、main.tsx/style.css | T01/02 | consent、只读源码、常驻 Provider、状态与修复输入；AC-02/05/06/10 |
| T05 接口与恢复集成 | server/index.ts、src/api.ts、tests/project-api.test.ts | T03/04 | 显式 DTO、按版本缓存、文件读取归属与晚到保护、sourceVersion 校验；AC-04 |
| T06 端到端与构建交付 | tests/e2e/sandpack.spec.ts、scripts/verify-generated-project.ts、README.md、Feature 实施记录 | T01–05 | AC-01–11 实际结果；Sandpack 不可达、重载、legacy 修改、React 多轮回归和干净生产构建 |

现有 tests/progress.test.ts 假设流里只有 html，需要定点扩展；存储测试保留，新增 union/新旧混读与取消写竞争。没有完整业务测试计划，需补以上缺口，但不为缺少独立文件额外阻断方案。不能仅通过前端 build 就声称生成项目 build 通过。

## 参考与交付状态

已查阅 [Sandpack Usage](https://sandpack.codesandbox.io/docs/getting-started/usage)、[Components](https://sandpack.codesandbox.io/docs/advanced-usage/components)、[Client](https://sandpack.codesandbox.io/docs/advanced-usage/client)、[Hosting](https://sandpack.codesandbox.io/docs/guides/hosting-the-bundler)、[Preview 源码](https://github.com/codesandbox/sandpack/blob/main/sandpack-react/src/components/Preview/index.tsx)。据资料可选 custom entry/setup、只读组件和隐藏分享入口；具体 SDK 版本未锁定，尚未实测。

本次只交付设计：不安装依赖、不调用真实模型、不上传项目源码到 Sandpack。待评审与 T01 验证，Phase 保持 draft。

### 产物检查记录

本地链接及 HTML 占位符、脚本语法检查通过；Feature 路径校验用于确认设计文件登记，不代表内容评审或运行验收。未执行 Sandpack 安装、浏览器渲染、Mermaid 实际绘制或 Vite 样例构建。内置浏览器此前拒绝本地 file 协议，本次不绕过该限制；HTML 保留离线可读首屏和图源，CDN 可达时绘图。

## 评审修订 DR-01/02（当前有效）

### DR-01：可信构建文件与浏览器源码分开校验

PROFILE.scaffold 是可信完整工程基线。package.json、index.html、src/main.jsx、vite.config.js 按固定内容逐字或哈希校验，不能由模型覆盖；manifest 同步与 profile 比对。vite 仅属于可信 package 的 devDependencies 和可信 vite.config.js，不进入 allowedRuntimeImports。

浏览器运行校验从 src/main.jsx 出发，并逐个检查所有候选 js/jsx/css 文件（包括暂未被入口引用的文件），只允许相对引用 src/ 内运行文件。即使路径解析后存在，引用 vite.config.js、package.json、index.html 或其他构建文件也必须拒绝；bare specifier 仅 react、react-dom/client。Vite 配置可正常使用 import { defineConfig } from 'vite'，因为其内容是可信 profile，不参与模型运行图。不要通过把 vite 加入全局导入白名单解决。

Sandpack 映射不发送构建配置及构建 devDependencies；规范工程文件树和独立构建仍包含这些文件。读已有 React 快照同样检查 scaffold 内容/manifest，不能因记录来自数据库就绕过约束。

验证要求：可信 defineConfig 工程可保存并独立构建；候选 import 'vite'、相对 import '../vite.config.js' 和 model 覆盖 scaffold 均被拒绝；预览映射不包含 vite.config.js 或 Vite 依赖。T02 增加这些单元 fixture，T01/T06 实测构建与运行。

### DR-02：统一重载入口

BoundPreview 显式禁用 Sandpack 的 refresh/restart、Open in CodeSandbox 与新窗口入口；不得依赖 SDK 默认值。工作台“重新加载预览”先说明 CP-11 的临时数据清空后果，确认后只递增 nonce；不调用模型、不更新版本。错误浮层、SDK 错误恢复控件若存在独立 reload 路径，也须隐藏或接入同一确认函数；错误摘要保留在工作台，由统一按钮恢复。应用自身业务操作不受此规则影响。

T04/T06 检查默认成功态及错误态均无未受控刷新/重启；取消确认时输入、页面状态和 provider key 不变；确认后重建预览而任务/版本保持原值。锁版探针仍须核实组件可配置性；不支持则用受控 client 包装，不静默跳过确认。

本次为设计修订，尚未实现或独立复评；Phase 不变。

## 实施同步：用户授权的本地联网预览

本轮用户明确选择“接受本地预览联网，使用官方 Sandpack”，取代本地 React 预览禁止所有外联的假设；官方编译服务与应用外联均可用，不宣称沿用 legacy CSP。平台仍保护身份/密钥与父页面，iframe 不开放顶层导航、弹窗、下载和设备权限。已验证 Sandpack React 2.20.0 的 customSetup environment 实际类型为 create-react-app，完整自定义配置不合并模板；映射仅发送 src/、预览 index.html 和运行 package，不发送 Vite 配置。规范文件/依赖已固定到 project-profile。只读查看采用本地基础高亮组件，避免将适配文件当原始代码，也能在未同意联网时查看。实施证据与待验项见 ../implementation/PROGRESS.md；原评审不据此自动标记通过。
