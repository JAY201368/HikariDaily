# 阶段 03 验收账本

## INIT-03 · 流程初始化

2026-11-23 用户确认阶段 02 收尾及阶段 03 实施。代码基线为 `079ae4c`，归档提交 `8ebe031`。主代理核对移交范围、R01–R08 对应的七张任务卡、依赖、验收和外部调用授权边界。初始化验收覆盖流程文档。Maestro 结构检查通过（7 张卡），核对 57 条本地链接路径。

历史能力证据可按影响复用。[阶段 02 交接](../../archive/02-journal-block-pipeline/HANDOFF.md) · [01/T15 交接](../../archive/01-interpretation-shared-journal/HANDOFF.md)

## REV-03-01 · 返修与增量审查轮次

2026-11-23 用户确认组内和跨组各最多三轮审查，二修版本须通过适用语义终审。第二、第三轮仅按变动范围复核，硬校验与语义审查共用两次返修额度。确定性降级模板只作硬校验和降级计数。实施证据由 T03 A5、T04 A3 和 T05 A1 补齐。

## 任务验收

每卡记录实际命令、代码状态、运行环境与结果，关联对应验收点。记录跳过、失效条件和真实外部验证边界。当前 4/7。

### T01-E1 · SSE 传输与命名模型档案

- **A1。** 协议替身覆盖 SSE 分片 UTF-8、CRLF、`[DONE]`、结束原因和缓存用量，独立验证空闲与总超时、取消、断流、错帧及 256 KiB 上限。非 SSE 的 400、402、429、500 和 `Retry-After` 按原合同分类，未知用量保留空值。
- **A2。** 隔离库经管理员 CLI 保存、读取和切换含分阶段参数与同源升级模型的档案。新档案只需基础连接参数，默认并发 4，拒绝越界值。旧 028 并发 31 记录原样保留并以有效上限 8 读取。未授权模型覆盖在派发前被拒；获准覆写复用同一端点与凭证。
- **A3。** 三种模式发送同一显式 `system` 与 `user` 文本，Schema 仅在 `json_schema` 的 `response_format` 中配置。原整期调用保持既有信封。主代理核对固定 DNS/TLS、禁止重定向、活动版本撤权、Codex 隔离和响应有界的差异，复用相关契约回归。

```sh
HIKARI_TEST_DATABASE_URL="$ISOLATED_T01_DATABASE_URL" pnpm test:workspace tests/contracts/journal-model-profiles.test.ts tests/contracts/journal-model.test.ts tests/contracts/journal-codex-runtime.test.ts tests/contracts/workspace-transport.test.ts
pnpm typecheck
git diff --check
```

四个测试文件 141/141 通过，类型和空白检查通过。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、macOS arm64、本机回环临时 PostgreSQL 18.4 与协议替身。基线 `76bb71d`，主代理核对九个受测文件的差异 SHA-256 为 `a0a45bfb6818cf44b995b77aa51ec0d564d44439aa81c5e187c04fea2bf1d72e`。配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，未提供实际运行模型与档位记录。供应商真实 SSE 和耗时由 T05 验证。证据适用于同版传输、档案、数据库权限和隔离运行依赖。

### T02-E1 · 精简简报与冻结融合

- **A1。** 普通、多窗口、缺测样本的简报分别为 3,308、6,068、2,443 UTF-8 字节，覆盖全天光线、天气及来源分歧、时段状态、风险、未知和晚霞。多窗口样本 33 个机会、33 个窗口中有 12 个可评价候选，保留 31 个编辑栏。
- **A2。** 验证全量事实、证据及适用知识绑定，空证据沿用真实空集，非法或重复目标、越权窗口、撤回后的知识键和未知晚霞升级均被拒绝。窗口偏好保留模型顺序供内部审计，公开选择沿用冻结融合的评分、风险、资格与平局处理。真实 `PublicJournalContentSchema` 和 `renderJournalCopy` 验证栏目的消费和分析理由展示范围。T03 可按 `authoredRationales` 将详情中的 AI 生成理由分配到对应组审。
- **A3。** 冻结领域目录与旧分块实现差异为零。用六种编辑、审查及返修后缀核对前缀一致，检查点 JSON 重建的字节相同。多窗口前缀 8,066 字节，摘要 SHA-256 为 `9b82fad9f2abd91a98139c248f228dced3ba881dfb3a0de98c1093557c9eb16c`。

```sh
pnpm exec vitest run tests/unit/journal-v2-analysis.test.ts
pnpm typecheck
pnpm exec eslint src/server/journal/generation/v2/{contracts,brief,analysis,checkpoint-port}.ts tests/unit/journal-v2-analysis.test.ts --max-warnings=0
git diff --exit-code HEAD -- src/domain/photography src/server/journal/generation/blocks
git diff --check
```

13/13 单测及列出的检查通过。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、Darwin arm64，基线 `21b66d1`。主代理核对按 contracts、brief、analysis、checkpoint-port、测试文件顺序，以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `723c7a8153cd0d715eeef473a04c39c4e6b756ee7cef8bbe517206f47a2e5910`。配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，未提供实际运行模型与档位。验证使用冻结样本与本地夹具，语义审查、数据库恢复及供应商实测由后续卡取证。

### T03-E1 · 分组编排、三轮审查与增量恢复

- **A1。** 普通、多窗口 31 栏及缺测样本经正式编排和协议替身生成。程序绑定事实与知识，实际 `renderJournalCopy` 逐栏可读。验证主题拆组、共享前缀逐字节一致及公开详情的分析理由审查证明。
- **A2。** 单栏硬错和四类语义问题分别定位返修。重复键、越权键和无效审查项不能覆盖合格版本，混合回执保留合法发现及非法项诊断。无有效判断的异常审查回执无法形成通过证明。
- **A3。** 第二次返修按档案使用同源升级模型。核心耗尽阻断，合格边缘模板降级有告警，第四栏阻断。覆盖 429 降并发、10/30/60 秒共享技术重试、较长 Retry-After、Codex 串行及 900 秒硬截止。取消、租约及配置失效拒绝迟到回包。
- **A4。** 内存检查点恢复保留原截止、审查轮次、已用返修与供应商退避。已完成的栏目和审查零重派。同一失败身份保持关闭。无持久回执的待办可重发原逻辑尝试，原用量保留未知。
- **A5。** 三轮覆盖一修复审仍失败、升级二修、针对改动栏终审通过或耗尽。验证核心阻断、确定性模板无新增模型审查、硬错与语义问题共用返修额度、总览和题材建议触发跨组增量审查，以及缺失或过时的最终证明拒绝组装。

```sh
pnpm exec vitest run tests/unit/journal-v2-engine.test.ts tests/unit/journal-v2-analysis.test.ts
pnpm typecheck
pnpm exec eslint --max-warnings=0 src/server/journal/generation/v2/{checkpoint-port,groups,prompts,validate,review,fallback,engine,memory-store}.ts tests/unit/journal-v2-engine.test.ts
git diff --exit-code HEAD -- src/domain/photography src/server/journal/generation/blocks
git diff --check
```

46/46 项通过（T03 33、T02 13），类型、定向 ESLint 和空白检查通过。早轮发现再次预留时覆盖已有审查诊断，修复后复验通过。配置为 `spec-worker-sol-xhigh`、gpt-6.2-sol / xhigh，未提供实际模型与档位。Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、Darwin arm64。主代理核对按命令所列八个源文件及测试文件顺序，以 UTF-8 仓库相对路径、NUL、文件内容、NUL 连接，SHA-256 为 `1f5da6deb69e14aade8c6dc1c97968ffabbb167b060847f4d15a3af95ea0582d`。隔离数据库与真实语义模型证据由 T04/T05 取证，正常出刊证据由 T06/T07 取证。

### T04-E1 · 迁移 029 与事务检查点

- **A1。** 用数据库迁移入口验证全新与 028 升级，复跑迁移入口及 029 SQL。核对旧配置、档案、证据、任务和新增记录，删除运行时级联删除所属栏目状态。
- **A2。** 隔离库双连接证明同组不同栏独立写入、精确回执幂等、整组过期写入无部分提交，以及旧租约和过时存储/内容版本被拒。主代理审阅按已绑定身份限制运行访问、一条语句读取运行及栏目快照、事务先校验任务/配置/知识再锁检查点的顺序。
- **A3。** 重领读回原运行 ID、截止、冻结分析、已接受及降级结果、审查修订、累计用量、共享重试和退避时间。精确失败身份继续关闭，配置或知识改变独立触发新身份，旧原始 ID 和非公开或篡改的载荷被拒。

```sh
HIKARI_TEST_DATABASE_URL=postgresql://hikari_checkpoint@127.0.0.1:55973/hikari_journal_v2_test pnpm test:workspace tests/contracts/journal-v2-checkpoints.test.ts
pnpm typecheck
pnpm exec eslint src/server/journal/store/v2-checkpoints.ts tests/contracts/journal-v2-checkpoints.test.ts --max-warnings=0
git diff --check
```

7/7 项通过。初次类型检查发现测试夹具的覆盖枚举值不匹配，修正后通过。验证环境为 Darwin arm64、Node 24.3.0、pnpm 11.26.0、Vitest 5.0.5、临时回环 PostgreSQL 18.4，基线 `85fff49`。主代理按迁移、适配器、测试顺序以 UTF-8 相对路径、NUL、文件内容、NUL 连接，核对 SHA-256 为 `c53687c64db4d8f8e09b06eb3e68286d562a0dc3c5c79beb691b3af3a781a080`。工作者配置为 `spec-worker-sol-high`、gpt-6.2-sol / high，未提供实际运行模型和档位。验证仅覆盖隔离库，T05 组合取证。
