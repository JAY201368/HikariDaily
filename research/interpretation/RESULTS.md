# T03 真实观测与历史输入交付证据

本文件记录数据准备实际状态。T03只修改`scripts/interpretation-evaluation/`、`research/interpretation/`和外部研究缓存；没有运行模型调参、修改应用代码或共享流程记录。最终验收由主代理决定。

## 当前结果

64个站点日、德国西北部四站、2022年4–7月；校准/独立各32例，站点与日期均隔离。原始帧11,303张，按UTC保存，另保留Europe/Berlin观测日与Asia/Shanghai产品日。完整观测窗105分钟，起点为Astral3.2含站点高度的日落前60分钟、终点后45分钟；它与产品海平面SunCalc日落约1–2分钟的差异单列保留，不移动原影像时间。

原始影像许可CC BY-SA3.0，署名DLR Eye2Sky/Schmidt et al.(2024)，来源和变换见[SOURCES](SOURCES.md)。校准、mask、原始ZIP目录和Range、JPEG摘要均可定位。图像颜色不调亮、不调色。84段连续合格区间、7,635帧在标注和模型运行前按统一质量规则冻结；全部区间进入两个模型的同一评价范围。

| split | 区间 | 正 | 负 | 语义未知 | 正站点日 | 负站点日 | 全部位于日落后的负区间 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| calibration | 42 | 20 | 20 | 2 | 18 | 18 | 10 |
| independent | 42 | 19 | 14 | 9 | 18 | 14 | 9 |

已实际审阅84段每段六个均匀帧及两个全序列图像颜色候选，另对四个阴性站点日全部合格帧做密集审阅。标签为Agent/model-assisted，无独立真人复核。只出现强度1和2；3/4没有观测标签。整窗每split18真、0假、14未知，整窗混淆矩阵不可计算。区间代表峰值证据不是完整事件峰值，完整起止/峰值和最大强度存在删失。聚类与统计以站点日为单位。

配置profile为spec-worker-sol-high、model为gpt-6.1-sol、reasoning effort为high；没有工具独立回报的运行时模型元数据，observedRuntimeAgentMetadata保持null。

## 原始天气与空间支持

NOAA原始GFS的73个pgrb2对象及73个sflux对象共3,285条GRIB消息全部取得。逐对象原始S3 Last-Modified早于观测，保留ETag/idx/Range/SHA。压力层为1000/925/850/700/600/500/400/300/250/200/150/100hPa，每层真实TCDC/HGT同源同run/valid；地形高度取原产品HGTsurface。pgrb2输出网格0.25°，sflux为原生Gaussian。研究每3小时抽取不宣称原生产品只有3小时步长。

原始3/6小时平均辐射、降水累积等保留实际startStep/endStep。sflux的UV+VIS/NIR直射与散射为含余弦的水平面能流；同上下文波段和分别导出directRadiationHorizontal/diffuseRadiation，不能由某个瞬时太阳角换算区间DNI。73对象与DSWRF闭合最大残差0.028W/m²，没有重归一化。波段约0.2–12.2µm，源程序跨界分带规则和版权声明保留，详见radiation-physics-source.json。小时降水风险、WMO天气码、降水概率、区间DNI等未取得字段保持缺失，不由不相等的物理量补造。

CAMS初始区域原始fc/instant/aod550(210207)/0.4°共128场，32个00UTC运行、lead15/18/21/24h，已全部解码并进入64例站点导出。历史可得性采用2021-10-13官方运行政策版本40：00UTC运行10UTC前可用。这是同时期运行政策上界，逐起报分发回执没有取得；当前下载时间不作2022年发布时间。

T05双路径新合同需要更广空间支持。按该输入合同独立补提取208个真实网格点（41–65N每2°、-14–31E每3°），GFS所有3,285消息均已保存独立spatialExtractedInput。每例空间导出另追加精确站点observer点，使用初始区域内真实原生格；固定矩形与observer共209点。不同产品的真实nativeCell分别保留，AOD不复制站点值生成空间场。CAMS同32日期/4lead扩区40–66N/-16–32E的job见cams/spatial.json，已下载3,080,448bytes原始GRIB并解码全部128场。主代理完成接收、解码和64例空间导出；本次接续worker核验其最终产物，共773,718条series、305,140个原统计区间sample。

## 方向标定

9个配置都有实际太阳星历参照。OLDLR_20220422的公开外方位参数与前配置相同，但2022-04-23四张窗外白天太阳盘测得方位偏差-10.515/-10.661/-10.536/-10.641°。保留公开原参数，以单独版本的+10.588203°固定方位修正物化方向。第五张同日10:43UTC太阳盘未参与拟合，修正后角残差0.852431°。记录每帧日期、位置、原图摘要、拟合与核对残差；2°是工程容差，不是统计置信区间或全镜头/全时间误差界。

原方向标签映射保存在labels/published-geometry-original/。修正后发生/强度/时刻/分组/证据帧均逐项断言不变，只有几何派生范围更新。labels/freeze.json冻结整窗标签、区间标签、区间选取和方向修正摘要，供T09参数调优前使用。

## 验证与保留策略

定向L2验证，无应用全套测试、typecheck、build、浏览器或模型预测。以下`python`均为`/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python`，实际环境macOS15.7.5 arm64、Python3.12.11；完整依赖版本在summary.json。本次接续worker在全部扩区导出完成后运行：

- `python scripts/interpretation-evaluation/test_data.py`：22项全部通过，9.213s，无skip；涵盖实际GRIB/CAMS、时间泄漏、冻结/分组、区间覆盖、单位/统计区间、CRC/损坏/Range拒绝、真实208点、扩区AOD非复制及几何修正不变性。
- `pnpm exec tsx scripts/interpretation-evaluation/validate_exports.ts`：64例、3,702条series、1,460个统计区间sample，通过应用实际WeatherEvidenceSchema及必需字段/来源失败断言。
- `pnpm exec tsx scripts/interpretation-evaluation/validate_exports.ts --spatial`：64例、773,718条series、305,140个统计区间sample，通过同一正式schema、209点observer坐标、AOD真实格点/数值差异和全部必需字段检查。
- `python scripts/interpretation-evaluation/validate_support.py`：全部64例209点与12层的160,512组云量/高度同源、同起报、同nativeCell、同时间支持；各点压力层格点一致、地形已取得、云高与AOD覆盖完整105分钟观测窗。146个GFS对象真实Last-Modified、两组共256个CAMS记录的历史政策可得性上界均早于所配观测。逐例资产摘要和检查结果见input-support-audit.json。此检查只读输入合同，不调用物理预测或读取标签值；另核对既有标签/几何冻结文件摘要未变。
- `python scripts/interpretation-evaluation/prepare.py audit --full-hash`：18,882个仍引用资产、2,614,693,225bytes摘要全部匹配；64例acquired，站点/日期无泄漏，清单写入inventory.json。
- `python scripts/interpretation-evaluation/summarize.py`：刷新实际CAMS/空间导出/支持审计和资产状态，acceptanceGaps为空；不带`--freeze-labels`，保留原冻结摘要。

原worker有效证据继续复用：影像/接触表与标签实际视觉审阅、9配置太阳参照、OLDLR四拟合一留出修正；`compact.py --release-global-grib`释放3,285个全球块，保留原URL/ETag/Range/SHA及实际区域输入；`reconstruct.py gfs-2022040206-f009 653`真实重取DSWRF原Range，原SHA与保留区域坐标/数值一致；适配器重建OLUOL-2022-04-02站点输出SHA与已验证输出一致。本次未重新下载全球块或重做标注，不将原worker的视觉检查冒称为本次或真人审阅。

原worker曾修正旧pgrb2清单缺product键、旧提取缺gridType兼容问题，站点输出SHA保持一致。本次最终检查无失败。`git diff --check`和新研究文本尾空白检查结果见final-verification.json。

## 验收范围与T09交接

A1证据为站点/日期/许可、原始质量及mask清单、明确标注者的64整窗与84区间标签、原始帧摘要和视觉审阅回执。A2证据为146个原始GFS对象、CAMS两组各128场、run/valid/lead/原始区间、历史可得性证据及两组正式输入导出。A3证据为冻结cohort/区间/标签摘要、独立日期及站点、148补充候选失败/排除理由、下载回执、Range重建与完整缓存哈希。工程覆盖门槛满足；提交主代理验收，worker不自行标记接受。

数据准备无剩余外部阻塞。模型/融合校准和独立定量对照归T09：先固定足够覆盖的窗口参数，记录T05默认SunCalc海平面-45/+45与观测Astral相机高度-60/+45分钟差异，再在共同实际支持上比较。所有84区间与语义未知都进入分母，按站点日聚类；全窗混淆表仍不可计算、完整事件起止/峰值仍删失、强度3/4无观测标签、中国地域无观测验证。CAMS历史可得性是当时运行政策上界，逐run分发回执未取得。上述范围不因本次返件而改变。

结果以summary.json、inventory.json、input-support-audit.json、labels/freeze.json和原始回执为准。样本、标签、split、原日期及产品模型参数均未改变。
