# Feature 995 技术方案评审

日期：2026-11-29。结论：**需要修改**。未发现必须增加独立队列、账户系统或 ORM 的依据；Vercel + Supabase 的方向可保留，但当前执行恢复与数据库连接方案尚不足以按原文安全实施。

评审对象：[TECH_DESIGN.md](../design/TECH_DESIGN.md)，Profile standard，基线 6d066c45e663ed756990fe06717d9529f90e32b7。有效需求来源为 BRIEF 与方案 AC-01～06。按默认布局输出，仅写本报告，不改设计、源码、Phase 或 ROADMAP。本次为静态代码和官方资料核验，未运行数据库、平台探针或业务测试。

## 关键发现

### R1 · P1：派发丢失的 Pending 任务没有可判定的过期规则

证据：方案第 2 节 tasks.lease_expires_at 可空；第 3 节和代码设计仅在 Pending 转 Running 时设置租约，第 3 节回收只说明“复核 lease”（方案第 38、52、57、89 行）。

触发：store.create 提交成功后函数在 runTask 认领前终止。该任务永久保持 Pending、lease=NULL；按租约比较不能选中，active_task 唯一索引阻塞后续提交。违反 AC-04，现有测试安排没有给出该状态的回收规则。方案提到该风险但未完成状态设计。

最小修正：创建事务同时设置 Pending 派发截止时间（可复用 lease_expires_at，但明确定义其双阶段语义）；认领时检查尚未到期，并改写执行截止时间。回收明确覆盖 Pending 和 Running/Validating，全部在 project→task 锁序下复核；补认领、回收及失败落库示意，不允许 NULL 被当成有效无限租约。

验证：入队后、认领前故障注入，不重发同请求；超过截止时间后读详情/新提交应回收并允许新任务；同时进行延迟认领，验证仅一个状态转换胜出。

### R2 · P1：postgres.js 与共享事务池的选型存在官方已知兼容风险

证据：方案第 22、97 行规定 postgres.js + transaction pooler，配置只列 prepare:false 和 max:2；核心提交依赖 db.begin。Supabase 当前官方 [Postgres.js 指南](https://supabase.com/docs/guides/database/postgres-js) 明确说明默认 query pipelining 与共享事务池组合可能挂起或返回错配行，且 max_pipeline:0 会破坏 sql.begin，不能把它作为直接修复。此为官方提示的风险，本项目尚未实测复现。

影响：任务、版本提交与所有 API 都建立在该组合上，单纯关闭 prepared statements 不足以覆盖连接兼容性；T1 当前主要验证运行时而没有明确数据库驱动门槛。

最小修正：优先改用没有该 pipelining 问题的驱动（例如 node-postgres，使用同一客户端执行 BEGIN/COMMIT/ROLLBACK），保留共享事务池与服务端私有 schema。若保留 postgres.js，必须先提供实际锁定版本、连接模式与并发事务的验证证据，不能只添加 max_pipeline:0。不必因此引入 ORM。

验证：真实 Supabase 上重复并发读写、事务回滚、连接复用、同项目竞争与跨项目不同返回值核对；设置有界查询超时，防止挂起耗尽函数生命周期。

### R3 · P1：同步执行门禁的异步化设计未覆盖规划扩展与全部终态分支

证据：方案第 53～55 行为 subscribe 设计了串行写队列，但未给出 webPlanMode 的回调契约变更。现有 server/extensions/plan-mode/index.ts 的 guard/publish 类型均为 ()=>void，tool_call 等 handler 同步调用 guard；server/project-tool-operations.ts:9 的 guard/path 同步使用 store.executing。server/pi-builder.ts:19 在模型请求前维护 calls 上限，第 23 行还有“无需修改”直接成功与成功后 execution.saved 事件分支。方案代码只展开生成新版本的提交。

触发：若仅将 Store 返回值改 Promise，而扩展继续按原契约调用，取消/过期检查的 rejection 不会阻止后续 handler，工具可能在检查前运行；调用次数计数也可能未提交便发出模型请求。“无需修改”分支和尾事件若沿用原实现，会绕过新执行权门禁或被终态禁写规则拒绝。

最小修正：设计中登记该扩展文件；明确哪些 Pi handler 能 await，不能 await 的订阅只做本地同步检查和受控排队。工具操作、模型调用预算与两类成功终态必须 await 数据库授权；给出取消失效后的阻断、队列 flush/reject 与无修改成功的代表性分支。事件 execution.saved 合并进成功事务，或明确调整消费者，避免终态尾写。无需展开完整实现，但不能只用“全部 await”代替这些契约。

验证：规划阶段取消、工具前取消、无修改成功、旧 runToken 失败回调、慢数据库与队列 rejection；断言没有额外模型调用、版本提交或终态覆盖，calls 上限维持原行为。

## 保留与可以减去的部分

- 保留单任务 waitUntil、绝对执行期限、数据库执行权校验、事务锁序和短轮询；它们分别处理现有长任务、跨实例取消与函数连接生命周期问题。
- 保留 T1 先探针再整体迁移。Vercel 官方 [waitUntil 参考](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package) 确认其受函数同一时限约束，因此不能用它推导任务必达；方案对此表述正确。
- 不增加自动模型重试、持久队列、Realtime 或双数据库业务实现。当前 AC 允许中断后失败并重新发起，可靠恢复队列没有现成需求依据。
- 旧库导入可继续作为条件范围；未选择迁移前不实施导入工具。HTML 没有展开完整字段关系，暂不能替代 Markdown 作为数据模型评审依据，此点不阻断核心方案。

## 待确认与验证门槛

| 条件 | 责任与通过方式 | 对后续工作的影响 |
|---|---|---|
| 受邀或公开访问、密钥归属、是否迁移旧数据 | 需求负责人选择；回写有效需求源 | 可继续修正文档与平台兼容性探索，不宜直接按未确认假设发布生产。 |
| 实际账户时限、Node/Pi/adapter、资源打包 | 实施者执行 T1，记录部署和任务运行证据 | 探针通过前不承诺当前执行架构可上线。 |
| R1～R3 修订 | 设计负责人补状态/代码契约并复评；数据库选型先完成最小验证 | 通过后再全面迁移 Store 和生成链路。 |

AC 对应关系：AC-01→T1/T4/T5；AC-02→T2/T4/T6；AC-03→T2/T3/T6（受 R3 影响）；AC-04→T3/T6（受 R1 影响）；AC-05→T4/T5/T6；AC-06→T5/T6。T2 的连接正确性受 R2 影响。

业务验证缺口已有 T6 承接；在原安排补上述反例即可，不因缺独立 TEST_PLAN 判定失败。最优先下一步：修订 R1～R3 后复评 Feature 995，同时保留业务待决项和 T1 证据门槛。
