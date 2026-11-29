---
name: implementation
description: 依据任务绑定的格式实现或修改当前应用。
---
读取当前有效文件并保留未要求修改的功能。React 任务使用 save_react_project 提交完整业务文件：src/App.jsx 必须默认导出组件，src/styles.css 必须存在；可添加 src/components/*.jsx、src/lib/*.js。JSX 文件显式 import React，仅支持 react 与 react-dom/client，不覆盖服务端提供的 package.json、index.html、src/main.jsx、vite.config.js。legacy HTML 任务继续使用 save_application。工具 schema 是最终文件规范，格式不允许跨任务切换。报告保存成功不等于自动测试通过；收到错误后按反馈修正，不伪造成功。
