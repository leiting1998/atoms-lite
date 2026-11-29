# Feature 998 技术方案评审

> 日期：2026-11-29 | Profile：standard | 结论：需要修改
> 审查对象：当前 TECH_DESIGN.md、CODE_DESIGN.md、PRD 与工作区实现。仅新增本报告；未修改其他规格、实现、Phase 或 ROADMAP。

## 总体结论

React 完整工程作为唯一持久源码、Sandpack 纯适配、旧 HTML 双读及复用 Pi/SQLite 的方向合理，没有必要新增服务端构建平台、通用 IDE、发布系统或迁移框架。

发现 1 项 P1 和 1 项 P2。P1 涉及完整 Vite 工程的校验契约矛盾，建议修正后再扩展实施；P2 可一并消除默认控件导致的数据清空路径。无有证据支持的 P0。方案未完成 T01 接入探针，不能无条件宣布可运行或权限安全已通过。

## 关键发现

### DR-01 · P1：运行依赖校验与可信构建配置没有划分，完整工程可能被整体拒绝

**证据**：[主文 §2.2](../design/TECH_DESIGN.md) 第 81 行将 vite.config.js 纳入可信 scaffold；[代码设计](../design/CODE_DESIGN.md) 第 55–58 行合并 scaffold 后对全部 files 调用 validateStaticModuleGraph；第 64 行明确“解析每个 js/jsx”，bare specifier 仅允许 react、react-dom/client。

**触发**：可信 vite.config.js 采用常见的 `import { defineConfig } from 'vite'`，或后续可信配置使用 Vite 插件。按当前文字规则，vite 在白名单外，canonicalizeReact 在保存前报错。即使 scaffold 选用不 import vite 的配置，当前契约仍未说明为什么构建配置不参与浏览器图；实施者可能选择完全不同的规避方案。

**影响**：所有生成 React 项目可能在结构校验阶段失败，或为了通过校验向浏览器导入白名单放入 vite，进一步模糊运行/构建边界。其影响直接关联 AC-01/07，不能留给不明确的辅助函数自行决定。

**最小修正**：明确两类校验：可信 scaffold 按 profile 固定内容/哈希校验；从 src/main.jsx 及候选源码检查浏览器运行依赖图，拒绝业务文件导入 vite.config/package 等构建文件。Vite 仅允许在可信 devDependencies 与本地独立构建配置出现。不要仅通过扩大全局 allowedImports 解决。代码设计传入 runtime root/可信配置边界，而不是笼统检查所有 files。

**验证**：含 defineConfig 的完整规范工程可保存并干净 build；模型组件 import vite 或相对 import vite.config 被拒绝；任何改写 scaffold 的输入被拒绝；Sandpack 不加载构建依赖。以上均为待实施验证，尚未实际运行。

### DR-02 · P2：Sandpack 默认刷新入口会绕过临时数据丢失告知

**证据**：PRD §5、CP-11 要求重新加载前说明临时数据清空；主文 §2.3 第 101 行、附录第 127 行要求确认后递增 nonce。附录第 116–117 行只关闭 showOpenInCodeSandbox/showOpenNewtab。已查阅官方 Preview 源码：showRefreshButton 默认 true，且调用内部 refresh；showRestartButton 也默认 true。

**触发与影响**：用户点击 Sandpack 自带刷新，直接清空预览内任务、表单或其他内存状态，绕过工作台自建确认。隐藏外部分享按钮不能约束这个独立入口。属于可局部修正的交互契约遗漏，不需要重新设计沙箱架构。

**最小修正**：BoundPreview 明确关闭 showRefreshButton/showRestartButton；只保留工作台统一的重载入口，先呈现 CP-11，再由受控操作增加 nonce。核查其他自带重启/错误恢复控件，确保同样遵循确认，不必关闭正常应用内动作。

**验证**：实际 UI 不出现未受控刷新/重启按钮；取消重载确认不清空输入和应用状态；确认后只重建预览，不发起模型任务或更改版本。关联 AC-06。

## 实施前条件与待验证事项

| 条件 | 当前证据与判断 | 完成标准 / 责任 |
|---|---|---|
| 完全 customSetup 与 Vite 工程映射 | 文档支持 custom entry/setup，但版本未锁定，未实测 | T01 实施者固定依赖，枚举实际送入 bundler 文件，排除隐藏业务模板；同一规范工程 Sandpack 与独立 build 均正常 |
| 宿主 React 19 与 Sandpack peerDeps | 现有平台 React 19，未安装目标包 | T01 构建与真实挂载，不为假设降级宿主 |
| hosted iframe 权限 | 已读 main 源码的 Preview JSX 未直接声明 sandbox/allow，不能据此证明最终 client 运行权限；后续 client 可能设置属性 | T01 检查实际 iframe/响应头并执行父页读取、导航/弹窗、网络/权限反例，形成满足/不满足明确结论 |
| 源码外传与第三方服务 | 主文已有先告知、点击启动、网络域名登记 | consent 前不创建 client 或发出源码请求；记录实际 bundler/registry/CDN，不能仅凭来源跨域宣称禁止外联 |
| 旧项目兼容与请求晚到 | dual union、绑定版本、DTO/取消事务已在设计体现 | fixture+端到端验证旧 HTML 修改仍为旧格式、新 React 不被旧响应覆盖 |

这些条件已被方案安排，不作为“缺少实现”的重复缺陷。尤其不把第三方 iframe 等同于旧 srcDoc CSP；若真实权限不满足，按主文停在该接入路径并提交最小调整，不能静默降低 PRD 安全要求。无需现在预建自托管集群。

## 保持与减法建议

- 保留现有数据库表和 body_json union；应用层格式版本足以覆盖当前演进，不增加迁移服务。
- 保留一个 Provider、只读代码和规范文件缓存，不加 Monaco/编辑同步/额外工作区状态框架。
- 保留取消、revision 和归属复核；在当前可运行应用与多项目场景有必要，不是过度建设。
- 当前文件名限制是 MVP 技术约束，先在模型提示及错误说明中复用 profile；不提前支持任意资产、包或 TS 项目。

## 证据、覆盖与下一步

已读取现有 server/generate.ts、store.ts、progress.ts、index.ts、src/main.tsx 和包配置；当前无 HEAD 提交、未安装 Sandpack，代码骨架未编译。对照了 [官方 Usage](https://sandpack.codesandbox.io/docs/getting-started/usage) 和 [Preview 源码](https://github.com/codesandbox/sandpack/blob/main/sandpack-react/src/components/Preview/index.tsx)；main 分支不是本项目锁版运行证据。

覆盖 PRD 的生成→保存→预览→修改→恢复主链路；未进行浏览器运行、真实模型生成、外部源码上传、独立工程 build 或安全攻击测试。新增验证限于上述 DR-01/02，其他沿用方案 T01/T06 与 AC-01–11，不重复追加基础设施或验收体系。

下一步建议修正 DR-01/02、同步 HTML 后复评；T01 探针可先行开展，但结果未齐前不把 hosted 预览作为已获批准的安全实现。
