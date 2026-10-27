# AI 实施进度

## Completed

- T01：账户/session、PostgreSQL迁移及所有者锁、账户加密可撤销模型配置、安全HTTPS传输、独立文本/图像/工具probe已实现并复查。a26d907初次83项后，独立审计发现发送竞争并由新Sol/high修正；主代理独立复跑96/96通过，定向ESLint/diff通过。配置worker为Sol/high，实际运行元数据未独立取得。

- T02：无Key图文计划、批注/布局、版本/CAS/幂等、选择性撤销、原图私有保存与历史/辅助引用、删除回执脱敏已实现；主代理独立真实Postgres联测57/57通过，定向ESLint/冻结安装/diff通过。

## Current State

- 需求v1.2完整范围映射T01–T07，T01安全修正已接受；T02实现已提交主代理审查，尚未接受（unaccepted）。保留并完成前上下文schema、002迁移与sharp依赖，新增计划/图片/历史服务和API，003/004增量迁移。
- 用户已有环境，将在本机配置并告知；临时真实Postgres只供本地回归。
- src/server/workspace/README.md规定所有者锁、发送前原子授权、生成结果提交版本检查；模型响应等待不占数据库锁。

## Known Issues

- 真实模型文本/图像/工具、目标环境调度及大陆终端可达性尚无本轮证据。
- 全局typecheck只有既有胶片TS2367与两处TS2322；旧晚霞69样例中12项失败，T07按当前空间契约迁移。

## Next Recommended Task

- 主代理独立审查T02：计划CAS/去重、选择性撤销、资产历史/辅助引用及删除/receipt脱敏；接受后再路由T03。T02不含Agent/UI/调度实现，T05需接入同事务生命周期。
