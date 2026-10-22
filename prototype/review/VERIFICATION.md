# T01 验证记录（主代理已验收）

主代理于 2026-10-21 独立复核代码与关键画面，并重跑下列四项语法检查、本地检查和浏览器脚本：**185 项通过，0 页面错误，0 HTTP(S) 请求**。独立输出位于 `/tmp/hikari-review-final/`。本视觉原型里程碑已接受；不代表生产功能或素材许可通过验证。以下保留 worker 交接时的原始证据与当时状态。

2026-10-21，重开任务的独立 worker 完成文档与局部数据一致性修正；未重建视觉布局。配置：`spec-worker-astra-high`、`openai-codex/gpt-6-astra`、thinking `high`。本次 `PI_PROVIDER` / `PI_MODEL` / `PI_REASONING_LEVEL` 环境变量报告相同值；这不是服务端模型执行的独立核验。

## 环境与实际命令

仓库根目录执行；观察到 Node **v24.3.0**、Playwright **1.64.1**、Google Chrome **155.0.8059.85**。以下绝对路径只描述本次机器；可移植用法见 [README](../README.md)。

```sh
node --check prototype/app.js
node --check prototype/data.js
node --check prototype/check-local.cjs
node --check prototype/check-browser.cjs
node prototype/check-local.cjs

PLAYWRIGHT_MODULE='/Users/jay/Desktop/SE/课题/photo-or-not/node_modules/playwright' \
CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
REVIEW_DIR='/tmp/hikari-t01-reopen' \
node prototype/check-browser.cjs

for f in weather-meter.webp barometer-watch.png solar-radiometer.png gps-receiver.png paper-texture.webp riverside-film.webp; do
  cmp "prototype/assets/$f" "temp/refs/gpt-prototype/assets/$f" && printf 'IDENTICAL %s\n' "$f"
done
```

- 四项语法检查：均退出 0。
- 本地检查：**PASS，14 个本地资源引用**，24 个唯一小时、09／16／18 差异、全天温度范围、日落输入、五级／三题材、凌晨／白天／晚间文案及气压舍入样例通过。
- 浏览器最终运行：**PASS，185 项检查**；1440×960、390×844 触摸模拟及减少动态；0 页面错误、0 HTTP(S) 请求。直接加载 `file://`，没有启动服务器。
- 六项 `cmp`：均相同，参考素材原件未更改。
- 首次运行新增浏览器测试时失败：`.pressure-device [data-value="pressure-trend"]` 同时匹配皮包和已关闭模态框的器材副本，触发 Playwright strict mode。测试定位器改为 `.devices .pressure-device …` 后重新执行上述全部语法／本地／浏览器检查通过；不是产品运行报错，也未跳过断言。

原 `browser-results.json`（113 项）及 JPG 全部保留，不冒充本次结果。本次结果保存为 [browser-results-reopen.json](browser-results-reopen.json)；全套新截图在 `/tmp/hikari-t01-reopen/`（临时目录可能被系统清理），只将两张新增气压截图归档至本目录，避免重复保存未改版式的图像。

## 验收项逐项证据

| T01 条目 | 观察与证据 |
| --- | --- |
| 1. 编辑网格与手机重排 | 桌面报头／四栏／页脚层级清晰；手机标题 28px、单栏纵向阅读而非整版缩小。脚本验证无整页横向溢出、桌面栏位不压页脚；`desktop-newspaper.jpg` / `mobile-newspaper.jpg`。 |
| 2. 皮包与四器材 | 截图可见弧形肩带、双扣带、黄铜环、缝线、暗衬与前后软袋遮挡；四件参考器材使用 DOM LCD 与整件按钮，没有纸签。`desktop-bag.jpg` / `mobile-bag.jpg`，09／16／18 四仪器键盘开详情检查；素材出处见 [PROVENANCE](../assets/PROVENANCE.md)。 |
| 3. 连续可逆动作 | 桌面两轴折叠、入袋、同一书 DOM 抽出／打开、页片翻转均有关键帧；10 个采样点反向 transform 与正向完全一致。手机交接位置差小于 2px，真实 CDP 触摸事件横滑通过，题材导航到第三页通过。参见下方索引。 |
| 4. 小时与异常一致 | 24 小时按钮、LCD 与标签、注解、气压箭头及详情端点全遍历；09／16／18 四仪器模态小时一致，全天／太阳／手册／晚霞上下文未改写。缺失为破折号及独立未知，旧数据保留 13:00，分歧保留 A/B，五级释义可达。 |
| 5. 三题材与可信文案 | 逐页人工阅图及检查 `data.js`：风光 16:35–17:32、人像 15:30–16:30、街拍 14–16 时，各有理由、计划、替代与限制；通用胶片类别。不输出虚假 EV／曝光值／品牌胶卷／霞色概率；固定夹具、US EPA / CAMS、能见度独立均明确。未验证真实天气效果。 |
| 6. 非发送订阅预览 | 空值／纯空格不登记；只有 07:00／12:00；输入 HTML 作为纯文字显示、不产生图片节点；明确不会发送，编辑回焦点、停止反馈均通过。无 QR、身份输入或外部请求。 |
| 7. 可访问与离线 | Enter 开四器材，Tab 保持模态内、Escape 返回焦点；转场区域 inert，折叠副本无 ID；静态模式所有题材可达，减少动态仍可选小时开详情，手机仍保留横滑。file:// 引用与 0 网络请求通过。不等同完整无障碍认证。 |
| 8. 多视口与证据 | 上述 185 项和截图涵盖指定视口、减少动态、折叠／入袋／抽册／开册／翻页中间态及逆向；原文件保留，局部新增截图与失败记录归档。许可与环境限制见末节。 |

本次新增回归：00–05 时不再写「自然光窗口已结束」，改为日出前／早蓝调语境；18–23 时才提示当日结束。气压变化以**已显示的一位小数夹具端点**相减，再保留一位小数：03:00 的 1015.5 → 06:00 的 1015.3 为 **−0.2 hPa**；03:00 对 00:00 为 −0.3 hPa。00–02 不借用前日数据、箭头显示「—」。读数同步更新，不添加随机或异步数字动画。

## 截图关键帧索引

下列未注明「新增」的文件来自保留的原评审批次；本次命令也在临时目录重新生成了同名截图。版式与时间轴未改，仅气压小图由装饰线改为真实差值箭头。

| 视图／进度 | 本目录文件 |
| --- | --- |
| 桌面日报 | `desktop-newspaper.jpg` |
| 竖折 .175 / 横折 .25 / 入袋 .365 | `fold-vertical.jpg` / `fold-horizontal.jpg` / `insertion.jpg` |
| 皮包 .46 / 抽册 .61 / 开册 .72 | `desktop-bag.jpg` / `extraction.jpg` / `opening.jpg` |
| 风光 .785 / 翻页 .84 / 人像 .875 / 街拍 .96 | `desktop-handbook.jpg` / `page-turn.jpg` / `desktop-portrait.jpg` / `desktop-street.jpg` |
| 详情／缺失／订阅 | `desktop-modal.jpg` / `desktop-missing.jpg` / `desktop-subscribe.jpg` |
| 手机日报／折叠 .1／入袋 .28／皮包 .43 | `mobile-newspaper.jpg` / `mobile-fold.jpg` / `mobile-insertion.jpg` / `mobile-bag.jpg` |
| 手机抽册 .65／开册 .82／交接 .999→1 | `mobile-extraction.jpg` / `mobile-opening.jpg` / `mobile-handoff.jpg` / `mobile-handoff-end.jpg` |
| 手机手册／详情／订阅 | `mobile-handbook.jpg` / `mobile-modal.jpg` / `mobile-subscribe.jpg` |
| 减少动态桌面／手机 | `reduced-newspaper.jpg` / `reduced-bag.jpg` / `reduced-handbook.jpg` / `mobile-reduced.jpg` |
| **新增** 00 时无前日区间／06 时 −0.2 差值 | [desktop-predawn-pressure.jpg](desktop-predawn-pressure.jpg) / [desktop-pressure-rounded.jpg](desktop-pressure-rounded.jpg) |

本次 worker 人工打开检查了临时目录中的桌面／手机日报和皮包、六张桌面动作中间态、三个题材、手机折叠／入袋／抽册／开册／交接前后／手册／模态／订阅、桌面与手机减少动态手册，以及两张新增气压截图。未见新增文案或箭头挤破布局；手机小器材 LCD 仍很小，读数索引及放大说明补充阅读。手机长版报纸在装饰折叠中有离屏部分，完整阅读仍在转场前正常文档流中。

## 限制与影响

- 仅 Chrome 桌面引擎和触摸模拟；未测试 Safari／Firefox／实机手机、屏幕阅读器、缩放矩阵、帧率／低端 GPU、完整视频逐帧连续性或打印。反向测试是 10 点几何采样，不是整条动画的像素证明。
- Python HTTP 预览命令已文档化，但本轮未执行该预览路径；file:// 已实际测试。Node／Playwright 默认解析路径与 bundled Chromium 路径未单独测试，本轮使用明确环境变量。
- 不存在生产构建、后端、真实气象／星历计算、地理编码、推送或部署验证；夹具测试不证明预测质量或外部平台可用性。没有新增依赖、生产接口、数据迁移或运行环境变量要求，测试环境变量只用于检查工具。
- 资产许可未核实，仅限本地评审；历史造型线索继承参考稿、未独立核验。系统字体可能造成跨机差异。
- 无剩余实现阻塞；**T01 未验收**，由主代理独立复核与决定接受。不修改 TASKS 勾选、根 README、需求／规格／架构／设计文档或原参考文件。
