# AI 实施进度

## Completed

- T01：账户/session、PostgreSQL迁移及所有者锁、账户加密可撤销模型配置、安全HTTPS传输、独立文本/图像/工具probe已实现并复查。a26d907初次83项后，独立审计发现发送竞争并由新Sol/high修正；主代理独立复跑96/96通过，定向ESLint/diff通过。配置worker为Sol/high，实际运行元数据未独立取得。

- T02：无Key图文计划、批注/布局、版本/CAS/幂等、选择性撤销、原图私有保存与历史/辅助引用、删除回执脱敏已实现；主代理独立真实Postgres联测57/57通过，定向ESLint/冻结安装/diff通过。

- T03：30条原创CC BY 4.0知识、导入/版本/撤回、适用检索、三题材同源短文/全文及受限校验/局部回退已实现；主代理独立59/59通过，worker相关聚合153/153，定向ESLint/diff通过。模型transport为明确注入，真实模型质量仍未验收。

- T04a：内部坐标目标与显式目标日期/跨日事实服务已实现，保留原小时/精确重叠、来源/旧值/分歧与风险；空气值不能掩盖天气执行失败。主代理独立86/86通过，worker相关聚合139/139，定向ESLint/diff通过。

## Awaiting Acceptance

- **T04b（unaccepted）**：反馈实际记录、严格模型候选提取/显式采纳/所有者与适用条件优先检索、私人记忆/地点/机位增改删合并及事务计划复用已实现。来源纠正删除撤回派生资料、照片引用与嵌套候选回执；合并只撤回来源贡献，保留独立手动目标。生成元数据和选定成片范围持久保存。继任服务/API/评估kind约定见workspace README。配置worker为spec-worker-sol-high / gpt-6.1-sol / high；实际运行元数据未独立取得。无对话Agent、调度、UI、提交或部署。
- 验证：`HIKARI_TEST_DATABASE_URL=postgresql://jay@127.0.0.1:55439/hikari_ai_test pnpm exec vitest run tests/contracts/workspace-library.test.ts tests/contracts/workspace-plans.test.ts tests/contracts/workspace-foundation.test.ts tests/contracts/workspace-advice.test.ts` **146/146通过**（其中T04b 30项，真实Postgres/原图解码，模型transport明确注入）。首次定向回归暴露级联/回执外键与触发器更新问题，已由保持既有迁移不可变的006–010增量迁移修正，最终聚合通过。
- `pnpm exec tsc --noEmit` 未通过：仅既有`film-illustration.ts:16`和`prototype-adapter.test.ts:78`共3处胶片类型错误，T04b无新增错误；真实用户模型/图像质量、部署环境和大陆终端仍未验证。未运行浏览器或构建。
- 定向静态命令：`pnpm exec eslint src/domain/workspace/library.ts src/server/workspace/library.ts src/server/workspace/private-records.ts src/server/workspace/feedback.ts src/server/workspace/feedback-extraction.ts src/server/workspace/library-routes.ts src/server/workspace/plans.ts src/server/workspace/advice-policy.ts src/app/api/workspace/library/route.ts 'src/app/api/workspace/plans/[id]/feedback/route.ts' tests/contracts/workspace-library.test.ts --max-warnings=0`通过；`git diff --check`通过。

- T04b：无Key反馈、模型候选/采纳/实际私人检索、地点机位CRUD/显式合并/计划复用、来源撤回和私有图片/回执历史清理已实现。worker146/146通过；主代理独立空白Postgres迁移及计划/私人库57/57通过，定向ESLint/diff通过。

## Current State

- T01–T04b已接受并阶段提交。接下来T04 Agent→T05调度→T06a/b/主UI→T07联合验收，全部范围保留。
- 用户尚未提供私有.env/模型，已有本地隔离真实Postgres供回归；没有真实模型或发布验收。
- 工作区README记录全部服务/API及资料/图片/回执删除边界。T04需要复用真实检索和统一计划事务，不把历史快照恢复成当前已撤回偏好。

## Known Issues

- 原生子代理工具返回agent thread limit reached，已停止遗留待初始化会话后仍不可新建；后续如仍不可用，由主代理在授权内直接执行并如实记录，保持任务/验收/提交边界。
- 真实模型文本/图像/工具及内容人工复核、目标调度/大陆终端仍缺证。
- 全局typecheck仅既有3处胶片错误；旧晚霞12项断言迁移及独立命令.env加载归T07。

## Next Recommended Task

- T04：实现有限工具Agent、持久对话、选区图像/批注与实际计划操作/建议采纳/并发。
