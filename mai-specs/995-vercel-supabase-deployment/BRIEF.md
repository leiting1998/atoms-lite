# 995: Vercel 部署与 Supabase 持久化

| 项 | 值 |
|---|---|
| Phase | draft |
| Profile | standard |
| 优先级 | P1 |
| 负责人 | 雷挺 |
| 目标日期 | 待填 |
| 涉及子系统 | 部署配置、服务端运行适配、数据库持久化、环境变量与密钥配置 |

## 一句话描述

将 AtomsLite 部署到 Vercel，并使用 Supabase 作为持久化数据库。

## 背景

项目目前通过本地 Node.js 服务运行，使用 SQLite 和本地文件保存数据及模型配置，尚未交付公开部署。作为项目上线的最后一步，需要适配 Vercel 运行环境，将数据库持久化迁移到 Supabase，并验证部署后核心生成、修改与版本管理流程。现有数据迁移范围、模型密钥存储、访问控制及长任务运行方式在后续设计中明确。

## 关键决策

方案建议：Vercel Node.js Function + Supabase Postgres；访问范围、部署者模型密钥及旧库迁移待确认。

## 技术设计

- [技术方案与实施任务](design/TECH_DESIGN.md)（有效 AC 维护位置，待评审）
- [HTML 审阅版](design/TECH_DESIGN.html)
- 当前仍为 draft；平台兼容性需实施前探针验证。

## 上下文索引

- [素材索引](context/_INDEX.md)

## 设计修订记录

- 2026-11-29：依据评审 R1～R3 修订派发期限、pg 驱动与 Pi 异步门禁，方案待复评；保留 draft 与业务待决项。
