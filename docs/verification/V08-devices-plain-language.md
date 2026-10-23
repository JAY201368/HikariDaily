# V08 器材、24 小时明细与手册白话化

2026-10-24。执行依据为 [V07 第二阶段计划](../plans/V07-phase2.md)，第一阶段基线 `0e71994` 已获用户认可。V08A/V08B已完成主 agent 验收，当前到第一轮截图复核点。

## 实现范围与执行顺序

| 任务 | 内容 | 当前状态 |
| --- | --- | --- |
| V08A | 太阳位置、风与光线小字、每小时 2–3 句 | 已验收 |
| V08B | 四件器材屏幕、表盘读数与读屏标签 | 已验收 |
| 截图复核 1 | 器材屏幕与读数 | 实际截图已生成并审查，待用户过目 |
| V08C | 四种相关详情与 24 格走势 | 待第一轮用户复核 |
| V08D | 24 小时表、原始数据迁入出处 | 待 V08C |
| 截图复核 2 | 明细表、手机横滑 | 待展示 |
| V08E | 印刷手册与残留措辞 | 待第二轮用户复核 |
| V08F | 全站扫描、实况矩阵与最终交接 | 待 V08E |

解释层继续随 `Briefing` 返回，schema 为 `"2"`，规则为 `photo-rules-v0.1`。保留固定物件尺寸、双折入包、抽册翻页、小时/题材交互与详情焦点。订阅预览中的“北京时间 · Asia/Shanghai”依照计划第六节保留。

## 证据与配置

- V08A 配置：`spec-worker-sol-high` / `gpt-6.1-sol` / `high`，全新干净上下文，单任务执行。运行工具未提供独立的 model/effort 元数据。
- V08B 配置：新的 `spec-worker-sol-high` / `gpt-6.1-sol` / `high` 专用 worker，运行 model/effort 元数据未提供。B 结束后再派发新的同配置 V08A 纠正 worker，保持单实施 worker 串行。
- 主 agent 维护契约、任务验收、截图复核和本地提交。现有 `.gitignore` 与两处原型 `.DS_Store` 改动保留。
- 根工作流校验器通过，识别 12 张 T 系列卡；额外结构核对覆盖 8 张 V 系列卡及 V08A–V08F 串行依赖。

## 命令和结果

### V08A

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 首次 exit2，测试构造缺显式题材键；修正后 exit0 |
| `pnpm lint` | exit0 |
| `pnpm test` | 487/487，13 文件，无跳过，exit0 |
| `pnpm build` | exit0 |
| `TZ=UTC pnpm exec vitest run tests/unit/interpret.test.ts` | 93/93，exit0 |
| 主 agent：`pnpm exec vitest run tests/unit/interpret.test.ts tests/unit/schemas.test.ts` | 107/107，exit0 |
| `git diff --check` | exit0 |

主 agent 已逐条审读五场景的当前小时与 12 时共 10 组短句，核对太阳边界、推荐排除 D0、风险优先及缺失状态。`wind.short` 在阵风/气温/湿度全部缺失时允许空字符串；其他新增文字均必填。

### V08B 固定数据与展示验证

四件器材直接消费解释层；SSR 也输出选中小时标签与短句。旧光线/阶段映射已删除，保留单测所用的数字读取工具。`aria-live` 与原型动作钩子保留，拨针读屏标签采用小时、天色、光线。

| 命令 | worker 最终结果 |
| --- | --- |
| `pnpm typecheck` | exit0 |
| `pnpm lint` | exit0 |
| `pnpm test` | 489/489，无跳过，exit0 |
| `pnpm build` | exit0 |
| `HIKARI_SOURCE_MODE=fixture NODE_OPTIONS='--import=./tests/fixtures/briefing-browser-preload.mjs' pnpm test:e2e` | 54/54，0 跳过，exit0，41.4 秒 |
| `git diff --check` | exit0 |

浏览器新增检查遍历 24 小时，逐项核对四件器材、选时文字、指针、2–3 句与读屏标签；覆盖长空气等级、12 级风、蓝调长句及 ready/其他状态。首轮人工截图发现记录卡底部出处超出约 2px，已收紧留白并补整卡及底部内边距断言；显示窗取消 `overflow:hidden`。既有正反折叠、入包、翻页和详情焦点套件全部通过。

主 agent 的首轮实时采集完成 18 组 LCD/读数检查，桌面报纸 1120×760。上海某次 SSR 上游缺天气，而随后独立 API 已恢复，最终截图采集改为观察页面真实刷新响应并逐句核对同一简报后拍摄。

### 实时短句复核发现

主 agent 于北京时间 02:27 通过正式同源 API 核对两地当日预报：均为 HTTP200/partial，GFS 与 CAMS 可用，MET 关闭。上海 12/18/22 时天气码提示毛毛雨、小时雨量为 0，首句出现“毛毛雨，无雨”；乌鲁木齐 0 时平均风 2 级、阵风 3 级，第二句仍只解释平均风。V08A 重新打开，以新的专用 worker 补边界用例和文字选择；B 前端继续直接消费解释结果。源响应仅存 /tmp。纠正已验收：降水天气与零雨量首句保留天气类型；已知较强阵风优先用于解释影响。

### V08A 实时纠正与主 agent 最终复验

| 命令 | 结果 |
| --- | --- |
| `pnpm exec vitest run tests/unit/interpret.test.ts -t 'keeps precipitation code\|wind impact for average\|keeps the light effect'` | 修前13失败、9通过、93按筛选未运行，复现降水型天气与较强阵风问题 |
| `pnpm exec vitest run tests/unit/interpret.test.ts --update` | 修后116/116，新增两地4组短句快照，原五场景不变 |
| `pnpm typecheck` | 首次新增快照天气码类型扩宽导致exit2；加 `as const` 后exit0 |
| `pnpm lint` | exit0 |
| `pnpm test` | 512/512，0跳过，exit0；主 agent 独立重跑同结果 |
| `pnpm build` | exit0 |
| `TZ=UTC pnpm exec vitest run tests/unit/interpret.test.ts` | 116/116，exit0 |
| 主 agent：`HIKARI_SOURCE_MODE=fixture NODE_OPTIONS='--import=./tests/fixtures/briefing-browser-preload.mjs' pnpm test:e2e` | 54/54，0跳过，exit0，40.3秒 |

主 agent 已读完原五场景当前小时/12时共10组短句，以及新增两地4组短句。新增测试覆盖9种降水码、缺阵风/缺平均风、较弱/同级阵风与风力较小的边界。

## 第一轮实际截图

北京时间 02:43:24–02:43:48，`pnpm dev` 实时模式下，上海 `geonames:1796236` 和乌鲁木齐 `geonames:1529102`：

- 桌面1440×900、手机390×844、减少动效390×844；每种视口检查12时、日落所在小时（上海17时、乌鲁木齐19时）和22时，共18组。主 agent 已逐张查看。
- 每次通过页面真实刷新响应取得同一份简报，逐句核对渲染结果后截图；均HTTP200/partial、无人工演示标记，GFS/CAMS可用，MET关闭。
- LCD及整张记录卡的scroll/client、出处底部、2–3句、禁用词均通过；字号和物件外框按既定尺寸。桌面报纸1120×760，满足1120×760上限。
- 读屏标签如“12 时，毛毛雨，柔光”“19 时，毛毛雨，黄金时刻”“22 时，雪，天黑”；指针与所选小时同步。
- 截图为 `/tmp/hikari-v08-gate1/{shanghai,urumqi}-{desktop,mobile,reduced}-{day,sunset,night}.png`；同目录 `results.json` 保存逐项几何和文字证据，城市简报JSON仅存 /tmp。
- 3200开发服务已按计划以SIGINT（Ctrl-C信号）停止，端口关闭；Playwright自管3100服务随套件结束关闭。

当前保留第一轮截图复核，用户过目后开始V08C。V08C器材相关详情、V08D明细表及原始数据迁移、V08E手册和V08F完整交接继续按卡执行。

## 待验证

- V08C–V08F 的实现与验收按上表推进；两处用户截图复核依次完成。
- 完整截图矩阵：上海与乌鲁木齐，1440×900、390×844 和减少动效；白天、日落前后、夜间器材，四详情、24 小时表和三题材印刷页。
- VoiceOver/NVDA 人工实测按计划另行安排；本阶段检查语义结构、读屏标签与文字标记。
