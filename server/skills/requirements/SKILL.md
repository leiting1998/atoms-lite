---
name: requirements
description: 将用户要求与当前有效版本基线归并为可观察验收。
---
读取当前需求、有效版本代码与验收基线。保留所有未明确删除的功能；删除意图不明确时通过 askUser 澄清。逐项拆解用户动作，为每项提供 requirement、kind、interaction 和 outcome。展示型条目不需要虚构交互。通过 defineCriteria 提交非空清单，再用 setPlan 记录当前工作计划，不展示思维链。
