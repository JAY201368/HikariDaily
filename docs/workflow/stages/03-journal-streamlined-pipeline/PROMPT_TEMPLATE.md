# 阶段 03 · 单卡派发模板

- 仓库根目录 `/Users/jay/Desktop/SE/课题/HikariDaily`。派发时附该根目录下的指令、当前映射、设计、架构、决策及阶段文件绝对路径。[指令](../../../../AGENTS.md) · [映射](../../current.md) · [设计](../../../JOURNAL_PIPELINE_V2_DESIGN.md) · [架构](../../../ARCHITECTURE.md) · [决策](../../../DECISIONS.md)
- 附 [TASKS.md](TASKS.md) 中完整的单张卡、负责路径、排除范围、已验收的依赖证据和验证方案。首卡 T01 无前置，计划角色为 spec-worker-sol-high，gpt-6.2-sol / high。后续使用对应卡角色及实际基线。
- 工作者共享工作区，保留他人编辑、本地资料及历史记录。负责单卡实现和卡内验证。主代理负责共享流程、架构、接受决定及提交。真实模型或外部付费调用前由主代理按既有边界另行申请确认。
- 返件列出卡号、改动路径、各验收结果、检查命令与环境、代码状态、证据适用条件、未完成项和发现的跨卡合同。分别报告配置的角色与实际运行元数据。禁止嵌套派发。

## 实现约束

1. **绝不再发明内部机器编码协议**：不得要求模型填写任何二进制掩码、游程数组、`q0.1` 数字指针、条件证据集合或 `[{fact},{claim},{text}]` 拼接数组。给模型看人类能一眼读懂的中文简报，收自然中文 JSON。
2. **严守 Prompt 前缀字节稳定性**：`system` + `user` 前半段（`CompactBrief` + `EditorialPlan`）必须对同一轮的 4 个编辑组、4 个组审、跨组审及全部单栏返修**逐字节完全一致**，切忌在前缀中混入 `groupId`、`requestId`、当前时间或按批过滤的局部字典，否则 Prompt Cache 会再次归零。
3. **绝不再把 `z.toJSONSchema` 原文塞进 `user` 提示词**：在 `text` / `json_object` 模式下，仅在提示词末尾附 5–10 行极简 JSON 结构示例即可；仅在显式 `json_schema` 模式下将精简 Schema 放入 `response_format`。
4. **绝不再写中文语义正则表达式**：`validate.ts` 只允许做 JSON 结构、长度、安全文本（防控制字符/HTML/URL/提示注入）和 ID 集合校验；任何涉及否定、条件、地表观测、时态含义和防御性免责声明的判断全部交由聚焦的组内语义轻审模型处理。
5. **严禁因为 1 条审查项微瑕而整包作废审查回执**：审查响应解析必须逐条验证 `sectionId` 与 `category`，非法项记录告警后跳过，有效项照常路由返修。
6. **绝不恢复“静态最坏估时提前自杀”**：去掉 `estimateEditionTimeline` 和前置校准测量表，严格以 15 分钟真实墙钟截止时间 + SSE 60s 空闲超时 / 180s 总超时 + 明确重试次数上限控制运行边界。
7. **边缘降级必须有硬红线保护**：只有 6 类手册分项（`timing/light/composition/operation/film/alternative`）允许在 2 次返修耗尽后进入 `FALLBACK_READY`，且单期最多允许 3 栏；总览 5 栏、三题材 `advice`、所有动态 `goal:*` 永不降级；降级模板文案同样须通过安全校验且不含防御性免责尾句。
8. **不动冻结领域模型**：`src/domain/photography/`（含 `evidence-analysis.ts`、`evidence-windows.ts`、`sunset-physics/`、`fusion/`）保持冻结边界，仅在 `src/server/journal/generation/v2/` 做候选聚合与结果回填映射。

组内轻审与跨组主线审各最多三轮。后两轮组审仅传前缀和当轮改动栏目，跨组仅随总览或题材 `advice` 变动触发。最终 AI 稿，包括使用升级模型的二修稿，须完成同版适用审查。硬校验与语义审查共用两次返修额度，确定性降级栏只执行硬校验与降级计数。
