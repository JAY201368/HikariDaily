# V09 实体手册外观及翻页

2026-10-24，主对话直接实施。最初按仓库规则派发spec-worker-sol-high后，用户明确要求不用worker，立即中断；worker没有文件修改，全部实现/生成/验证由主对话完成，不宣称观察到worker模型运行元数据。

## 实现与验收

- 新生成深蓝压纹、橙黄光圈封皮，保留DOM标题和日期。封壳、圆角包边、书脊、层叠纸边、接触投影独立构造；新资产与完整提示词见 [PROVENANCE](../../public/PROVENANCE.md)。
- 桌面开封后封面仍在纸块下面，不再display:none。开封与题材翻页使用缓入缓出，双面纸页投影随角度变化。原纸页与克隆用显式左右属性保持书沟、边框和背景一致。
- 街拍右页到纸单副本用源CSS宽高排版，再施加与原书一致的相机缩放；仅在下一叶开始转动时接管显示，纸单同步藏在下面。避免重新排版和提前遮挡。
- adapter及解释层没有修改，内页字句、内容选择、图示、详情全文保持。手机横滑、静态/减少动效、正反翻页及订阅预览保留。
- 查看关闭、开封、展开、转页、街拍及纸单代表截图，以及窄屏和减少动效。截图在 `/tmp/hikari-v09/`，不入Git。桌面1440×1000、1366×900；窄屏390×844。检查两次翻页正反30个采样点、固定纸面与六页边界；街拍副本宽高和字体与源页一致，文本相同；开封边界正反采样封面保持渲染。

## 实际命令及结果

- `pnpm typecheck`：通过；最终修改后再次通过。
- `pnpm exec eslint src/components/prototype-frontend/runtime.ts src/components/prototype-frontend/template.ts tests/e2e/prototype-frontend.spec.ts --max-warnings=0`：通过。
- `pnpm exec vitest run tests/unit/prototype-adapter.test.ts`：23/23通过。
- 浏览器均显式前缀 `HIKARI_SOURCE_MODE=fixture NODE_OPTIONS='--import=./tests/fixtures/briefing-browser-preload.mjs'`。
- `pnpm test:e2e --grep 'manual stays|printed advice|native reversible'`：首次6通过、3失败。失败为旧长文测试仍定位左页完整建议按钮，当前adapter在右页提供入口；未改产品内容，只将测试定位改为右页。
- `pnpm test:e2e --grep 'printed advice'`：纠正后3/3通过，含三题材长文详情/归焦，宽窄及减少动效。
- `pnpm test:e2e --grep 'physical handbook'`：新增回归3/3通过。视觉复核发现静止街拍页提前露出纸单，随后修复纸单显露时机并增加断言。
- 最终 `pnpm test:e2e --grep 'physical handbook|native reversible'`：6/6通过（10.6秒，0跳过），覆盖最终修复后的纸单隐藏/完整抽出、开封持续渲染、街拍尺寸和正反交接。已通过的固定纸面/长文检查未重复扩大全量。
- 工作流结构校验通过（脚本识别原12张T任务）；V09按补充卡人工核对。本地文档链接与`git diff --check`通过。

L2有界验证；未跑全量测试、全量E2E或build，没有更改打包依赖、服务器或数据契约。人工fixture/本机Chromium不代表真实设备或上游服务验证；本轮未部署、推送。保留用户`.gitignore`与两处原型`.DS_Store`改动。
