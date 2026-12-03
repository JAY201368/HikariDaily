# 观测与历史预报案例集

本页记录 T03 的观测与预报数据准备。现行研究结论见 [T09 定量结果](T09-RESULTS.md)，方法、样本和冻结复现入口见 [T09 方法](T09-METHODS.md)。[T03 交付记录](RESULTS.md)反映准备阶段的覆盖。

`evaluation/` 内旧版本协议与生成产物保留原路径和字节，供摘要核验。协议中的相对引用沿用冻结时的研究根目录，即本 README 所在目录。

## 重建

原始数据缓存默认 `/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/`，也可用 `HIKARI_EVALUATION_CACHE` 指定已有足够空间的目录。对象按 SHA-256 寻址，清单中的 `cachePath` 相对于缓存根。准备程序在每次大块读取前核实可用磁盘并保留系统 1 GiB；实际缺空间会写失败状态，不改抽样目标。

```sh
python3 -m venv /Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/pip install -r scripts/interpretation-evaluation/requirements.txt
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/prepare.py freeze
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/prepare.py metadata
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/prepare.py acquire --workers 3
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/gfs.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/sflux.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/derive_radiation.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/cams.py submit
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/cams.py collect
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/cams.py decode
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/spatial.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/cams.py submit --spatial
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/cams.py collect --spatial
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/cams.py decode --spatial
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/review.py --start 0 --count 4
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/review.py --geometry
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/label.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/intervals.py freeze
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/annotate_intervals.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/verify_obstructed_geometry.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/calibrate_geometry.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/annotate_intervals.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/summarize.py --freeze-labels
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/export_evidence.py --all
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/export_evidence.py --all --spatial --sampling-plan research/interpretation/spatial-sampling-plan.json
pnpm exec tsx scripts/interpretation-evaluation/validate_exports.ts
pnpm exec tsx scripts/interpretation-evaluation/validate_exports.ts --spatial
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/validate_support.py
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/compact.py --release-global-grib
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/prepare.py audit --full-hash
/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/venv/bin/python scripts/interpretation-evaluation/test_data.py
```

`collect`仅在ADS出件时下载，尚排队需等待后重试，`decode`在下载后执行。`spatial.py`应在释放全球块前运行；若此前已经释放，按原URL/Range与SHA重建原消息再提取，不能把单站裁剪外推为空间场。几何helper记录原公开方位残差，`calibrate_geometry.py`单独建立并核对修正。上述标注物化命令复用本次已审阅的决定与回执；新案例必须实际审阅后另记决定。

依赖只装入研究 venv，产品 package/锁文件未变。`acquire` 完成初始队列；补充队列使用 `--expansion` 并保留冻结顺序。重新运行成功案例不再下载；失败案例可重试。网络请求最多三次并递增退避，HTTP 400/401/403/404 不盲重试，Range 未满足、截断、ZIP CRC 错误都会失败。GFS 每个原始消息有独立下载回执，中断后复用已校验内容。

`review.py` 产生的接触表需要实际审阅后才能写 `review-decisions.json`。不得用“接触表已生成”代替“已审阅”。`label.py` 仅把已记录决定转换为定位到真实帧/摘要的标签，拒绝标注证据帧不在审阅回执中的情况。标注细则见 [RUBRIC](RUBRIC.md)，许可与署名见 [SOURCES](SOURCES.md)。

## 文件与时间语义

| 路径 | 内容 |
| --- | --- |
| cohort.json / cohort.sha256 | 调参前固定的全部初始与扩充顺序，站点和日期跨 split 均隔离 |
| selection-policy.json | 主代理确认的最低覆盖、补充与停止规则 |
| stations/*.json | 相机配置有效时间、坐标、OCam 参数、原始 YAML/mask 摘要与来源 |
| cases/*.json.gz | 每例完整目录/Range 证据、原始帧摘要、UTC/本地/北京时间、曝光与缺帧记录 |
| forecasts/*.json.gz | 每个原始 NOAA 对象的起报/有效/提前量、历史 Last-Modified、原始 idx/GRIB 消息与裁剪场 |
| forecast-receipts/ | 可中断恢复的逐 GRIB 消息下载回执 |
| pairings.json | 逐观测例与预报对象的明确关联；失败对象不冒充有效输入 |
| reviews/*.json | 实际生成接触表的摘要、原始帧定位与缩略变换 |
| review-decisions.json / labels/ | 记录的视觉判定及其物化标签，校准与独立分别存放 |
| geometry-validation.json | 像素方向与天文太阳位置的真实检查 |
| input-support-audit.json | 最终209点、12层配对、整窗时间支持、预报可得性和冻结摘要检查；不运行预测 |

影像以 UTC 原始时间配对，观测日采用站点当地 `Europe/Berlin`，产品 `Asia/Shanghai` 另保存投影。日落为 Astral 3.2 计算，保留算法标识及站点高度。预报选择起报至少早于日落12小时的最近 GFS 6小时周期，保存整个105分钟窗口两侧的3小时间隔场。起报时间不代替发布时间：每个原始 S3 对象的 Last-Modified 必须早于观测起点；现时重取的 Date 仅是获取时间。

初始站点裁剪保留49–58°N、1°W–14°E的原始0.25°规则网格及坐标、GRIB单位、压力层和有效区间；新增空间支持另列下文。`adapt.py` 提供显式双线性插值（缺角传播null、禁止外推）、同起报同累计起点的降水差分、按原始均值区间计算辐射能量。不会把6小时平均辐射改称3小时平均，直射/散射来自原sflux同上下文波段和。GFS原始场与当前 Open-Meteo gfs_seamless 的差异保存在每个对象中。

区域数值以 `extractedInput` 引用缓存中的确定性 gzip JSON；仓库清单保存完整 GRIB 元数据和摘要。`compact.py --release-global-grib` 可在校验后释放可按原URL/Range重取的全球 GRIB 块，保留其SHA-256、ETag和字段Range；已提取的实际输入不释放。释放后的 `retention=remote-reconstructible-original-range` 不声称字节仍驻留本机。未完成对象可根据逐消息回执重新取得并核对原摘要。

补充队列的整窗负例筛选可运行 `preflight.py`：只按冻结顺序与目录缺口/真实原帧欠曝判定该指标是否可评价；部分正例及其他指标的证据不会被改成负例或整例删除。预筛合格者仍需要完整序列和实际视觉审阅。初始64例全部处理前该命令拒绝启动。

## CAMS 与完整输入状态

历史550nm AOD已由用户完成ADS本机配置及许可接受后，从 [CAMS原始预报档案](https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts) 下载。32个00UTC起报、15/18/21/24小时提前量共128场，实际GRIB为fc/paramId210207/aod550/instant/0.4°、无量纲。全部64例已通过实际WeatherEvidenceSchema，含3,702条series与1,460个保留原始统计区间的sample。凭据和签名下载地址不入清单。2021-10-13官方运行政策版本40规定00UTC运行10UTC前可用；这是当时运行政策上界，不是逐起报的实测分发回执，详见cams/publication-policy.json。

物理模型新增全天空双路径合同后，补取同日期/提前量的40–66°N、16°W–32°E CAMS原始预报；GFS从已缓存全球原消息提取208个真实原生点（41–65°N每2°、14°W–31°E每3°）。同一请求点的不同产品仍分别保留各自nativeCell，不复制站点AOD到空间场。研究实际矩形计划见spatial-sampling-plan.json，每例再追加精确observer站点的真实原生格，共209点；空间输出单独放exports-spatial/，站点输出仍保留。该新增提取只根据输入覆盖合同进行，未读模型输出或改变标签/分组。

扩区128场已下载并解码，64例空间导出共773,718条series、305,140个原统计区间sample，全部通过正式WeatherEvidenceSchema。逐例209点/12压力层的160,512组云量与高度具有同源、同run、同格点和同时间支持；云高、地形和AOD覆盖完整105分钟观测窗。128场站点AOD和128场扩区AOD的历史运行政策可得性上界，以及146个GFS对象的原Last-Modified均早于所配观测。最终完整哈希审计为18,882个资产、2,614,693,225bytes，无站点/日期泄漏。详细证据见RESULTS.md、input-support-audit.json与inventory.json。

## 连续可判区间和实际标签

冻结84段连续合格区间、7,635帧；按任一质量标记或超过两倍原生采样间隔断开，至少两帧与一个15/30秒采样周期。全部区间在同一规则下进入baseline与新模型评估。校准42段：20正、20负、2语义未知，分别18/18个正/负站点日；独立42段：19正、14负、9语义未知，分别18/14个正/负站点日。非零等级实际仅1/2。整窗各split均18真、0假、14未知，整窗混淆矩阵不可计算。整窗起止/峰值与强度最大值有删失，不能用区间代表帧替代。

全部84段均实际审阅六个均匀帧加两个图像颜色候选，四个阴性候选另外审阅全部合格原采样帧。标签为Agent/model-assisted，尚无独立真人复核。详见RUBRIC.md与intervals/。模型和参数校准由T09负责，本数据准备没有运行产品模型。

## 几何和辐射适配

9个相机配置均有太阳星历参照。OLDLR_20220422公开方位存在约10.59°固定偏差；原标定保留，geometry-corrections.json记录四张窗外太阳盘拟合的+10.588°方位修正与第五张未参与拟合的太阳盘验证。修正后留出参照角残差0.852°。2°是工程容差，并非统计置信区间或全相机误差界。原几何标签副本保留于labels/published-geometry-original/，最终方向标签在T09运行前另行摘要冻结，发生/强度/时间/分组不变。

sflux的VBDSF/VDDSF/NBDSF/NDDSF是水平面向下能流，已含太阳余弦；不能称为DNI。UV+VIS和NIR是RRTMG波段分区，合计约0.2–12.2µm，并非相机可见光专用能量。仅相同run/grid/unit/统计区间的直射两带相加为directRadiationHorizontal，散射两带相加为diffuseRadiation。73个对象对DSWRF闭合最大残差0.028W/m²，无重归一化。原生Gaussian sflux网格与0.25°pgrb2网格分别保留。3/6小时均值与累计不制造小时降水风险、降水概率或区间DNI。

## 其余管线命令

下列python指研究venv中的解释器；ADS任务创建后重跑collect可按同job查询及取回，原生fields解码后再导出。

```sh
python scripts/interpretation-evaluation/sflux.py
python scripts/interpretation-evaluation/derive_radiation.py
python scripts/interpretation-evaluation/cams.py submit
python scripts/interpretation-evaluation/cams.py collect
python scripts/interpretation-evaluation/cams.py decode
python scripts/interpretation-evaluation/spatial.py
python scripts/interpretation-evaluation/cams.py submit --spatial
python scripts/interpretation-evaluation/cams.py collect --spatial
python scripts/interpretation-evaluation/cams.py decode --spatial
python scripts/interpretation-evaluation/intervals.py freeze
python scripts/interpretation-evaluation/annotate_intervals.py
python scripts/interpretation-evaluation/calibrate_geometry.py
python scripts/interpretation-evaluation/annotate_intervals.py
python scripts/interpretation-evaluation/export_evidence.py --all
python scripts/interpretation-evaluation/export_evidence.py --all --spatial --sampling-plan research/interpretation/spatial-sampling-plan.json
pnpm exec tsx scripts/interpretation-evaluation/validate_exports.ts
pnpm exec tsx scripts/interpretation-evaluation/validate_exports.ts --spatial
python scripts/interpretation-evaluation/validate_support.py
python scripts/interpretation-evaluation/summarize.py --freeze-labels
python scripts/interpretation-evaluation/compact.py --release-global-grib
python scripts/interpretation-evaluation/reconstruct.py gfs-2022040206-f009 653
```

实际覆盖与验证以RESULTS.md和summary.json为准；样本仅德国西北部，中国地域表现没有观测评估。

T09交接：观测范围为Astral含相机高度的日落-60/+45分钟；T05默认海平面SunCalc范围为-45/+45分钟。评估运行前先固定足够覆盖的参数，在双方共同实际支持上比较，并保留原观测窗及原天气步长。标签、区间、方向修正摘要已冻结，重算summary时使用不带`--freeze-labels`的命令；独立标签只在参数冻结后用于报告。
