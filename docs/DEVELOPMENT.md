# 本地开发

环境和脚本以 [package.json](../package.json)、[.nvmrc](../.nvmrc)、锁文件与配置文件为准。本页记录操作方式，不保存历次测试计数；未完成事项见 [CURRENT](CURRENT.md)。

## 环境与命令

Node.js `>=24.3.0 <25`，`.nvmrc` 为 `24.3.0`；pnpm `11.26.0`。依赖精确版本由 package 与 lockfile 固定，不以整理文档为由升级。基础环境无需 `.env`；可选服务端设置见 [.env.example](../.env.example)。

| 命令 | 用途 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 按锁文件安装，不升级依赖 |
| `pnpm dev` | 开发服务，默认 `http://localhost:3000`，Ctrl-C 停止 |
| `pnpm typecheck` | 生成 Next 路由类型后执行 strict TypeScript |
| `pnpm lint` | ESLint；警告也视为失败 |
| `pnpm test` | Vitest：`tests/unit/` 与 `tests/contracts/` |
| `pnpm exec vitest run <test-file>` | 只运行相关单元或契约测试 |
| `pnpm exec playwright install chromium` | 首次需要浏览器检查时安装 Chromium |
| `pnpm test:e2e` | Playwright，自管 `127.0.0.1:3100` 开发服务；须端口空闲 |
| `pnpm build` | 生产构建，不依赖外部天气或字体请求 |
| `pnpm start` | 运行已有生产构建，默认3000，Ctrl-C 停止 |

按 [AGENTS](../AGENTS.md) 的风险分级选择验证，不必逐条运行上表。文档、文案和纯样式小改动通常只需 diff 检查；视觉/交互任务才按实际风险使用浏览器。

Playwright 配置有宽屏、窄屏触摸和减少动效三个 project，可用 `--project` / `--grep` 定向执行。它通过 `HIKARI_E2E_DIST=1` 与 [独立 tsconfig](../tsconfig.e2e.json) 使用 `.next-e2e/`，不占用普通 `.next/` 服务；不能停止其他会话的进程来释放目录锁。类型生成和构建共享生成文件，避免同时运行。

## 后端图与能力扩展

后端使用精确依赖 `@langchain/langgraph@1.5.3`、`@langchain/core@1.3.0`。现有 SSR/API 经 `createBriefingService` 调用真实主图，`loadSources` 经 `createSourceLoader` 调用真实取数图，`/api/locations` 经 `createLocationSearchService` 调用地点搜索图；无需额外启动图服务、配置模型密钥或启用 LangSmith。

[后端节点图](backend-graph.md)列出全部职责、输入输出、并行汇合、`invoke` / `stream` 示例及异步 `capabilities` 注入方式。新增模型或 agent 能力时优先使用现有题材建议、解释或摘要接口；需要改变拓扑时使用 `createBriefingGraphBuilder`，保持状态通道所有权、公开 schema 和数据来源语义。

改动主图与来源编排时，可定向运行：

```sh
pnpm exec vitest run tests/contracts/briefing-graph.test.ts tests/contracts/briefing-service.test.ts tests/contracts/briefing-entrypoints.test.ts tests/contracts/source-graph.test.ts tests/contracts/source-loader.test.ts tests/contracts/sunset-source.test.ts tests/contracts/location-graph.test.ts tests/contracts/geocoding.test.ts tests/unit/photography-modules.test.ts
```

上述测试使用注入依赖及人工样例，不会自行启用共享缓存或大模型服务。按照实际改动再选择类型检查或构建，避免把整套检查作为局部修改的固定前置。

## 显式人工数据检查

普通命令不会自动启用人工天气。需要确定性浏览器样例时：

```sh
HIKARI_SOURCE_MODE=fixture NODE_OPTIONS='--import=./tests/fixtures/briefing-browser-preload.mjs' pnpm test:e2e
```

preload 提供测试地名，仅用于非生产检查。fixture 明确标记人工数据；生产拒绝此模式，live 失败不回退。可在命令末尾加测试文件、`--project` 和 `--grep` 缩小范围。样例测试不能证明真实源覆盖、准确率、许可或部署可用。

## 服务端来源配置

开关只接受字面 `true` / `false`，不使用 `NEXT_PUBLIC_*`，不提交真实联系方式或密钥。

| 变量 | 默认与作用 |
| --- | --- |
| `HIKARI_SOURCE_MODE` | `live`；`fixture` 仅非 production 可用 |
| `HIKARI_GFS_ENABLED` / `HIKARI_MET_ENABLED` / `HIKARI_CAMS_ENABLED` | `true`；源级启用，MET 还有下方前提 |
| `HIKARI_SUNSET_ENABLED` | `true`；正式ECMWF IFS 9km晚霞空间源，无需密钥；关闭或缺数据时晚霞未知 |
| `MET_NO_USER_AGENT` | 空；须真实项目及可联系入口，缺少或占位值时 MET 禁用 |
| `HIKARI_SOURCE_CACHE` | `disabled`；显式 `vercel` 才可能创建平台缓存客户端 |
| `HIKARI_SHARED_CACHE_VERIFIED` | `false`；真实跨实例、SDK 回退与日志/额度验证后，部署者才可声明为 true |
| Vercel 平台环境 | 还需平台提供 `VERCEL=1`、合法 `VERCEL_PROJECT_ID` 和 `VERCEL_ENV=preview\|production`，不在本地伪造 |

未配置或缓存读取不可用时明确降级：GFS/CAMS/ECMWF晚霞空间源可直接获取，MET 禁用。晚霞使用独立缓存记录，复用同一Vercel配置与项目命名空间；正常1小时重验证、失败冷却15分钟，旧数据年龄最多3小时，遵守更长的Retry-After。`shared-configured` 只表示配置满足，不能写成已经证实共享。平台缓存可能涉及费用，启用前核实用途、套餐与预算。精确时效、条件请求和失败处理见 [来源说明](data-sources.md)；真实平台待验事项见 [CURRENT](CURRENT.md)。

Open-Meteo免费托管API无需密钥，但仅限非商业用途，当前条款要求每日少于10,000次、每小时5,000次、每分钟600次；16点晚霞请求按16个地点计量，不能按一条HTTP请求估算额度。数据的CC BY 4.0许可不替代免费服务的用途与配额限制，见[官方条款](https://open-meteo.com/en/terms)。

不提供部署、数据库迁移或 Cron 命令。微信订阅与调度不属于当前本地运行依赖。原型单独离线运行的方法见 [prototype/README](../prototype/README.md)。
