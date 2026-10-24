# 原始数据到界面文字：完整解释层规则

> 核对日期：2026-10-24。基于当前工作树；基线提交 `303f077`。公开契约 `schemaVersion = 2`，摄影规则 `rulesVersion = photo-rules-v0.1`。
>
> 本文记录已经实现的行为，包括现有边界和表达局限；不新增规则，不调整阈值。正文用于理解和评审，附录保留完整规则源码与文案，便于逐条复核。后续修改实现时应同步更新本文；有差异时以当前运行源码为准。

## 阅读索引

1. [实现方式与数据流](#1-实现方式与数据流)
2. [输入、时间与缺失语义](#2-输入时间与缺失语义)
3. [单项天气读数](#3-单项天气读数)
4. [太阳与光线](#4-太阳与光线)
5. [风险](#5-风险)
6. [三题材时段评分与筛选](#6-三题材时段评分与筛选)
7. [晚霞五级判断](#7-晚霞五级判断)
8. [三题材完整建议与胶片](#8-三题材完整建议与胶片)
9. [一天的分段与天气变化](#9-一天的分段与天气变化)
10. [总体结论、标题与导语](#10-总体结论标题与导语)
11. [接下来、小时句子与标记](#11-接下来小时句子与标记)
12. [仪表解释与数据说明](#12-仪表解释与数据说明)
13. [简报状态、汇总与摘要复用](#13-简报状态汇总与摘要复用)
14. [前端仍执行的文字规则](#14-前端仍执行的文字规则)
15. [现有边界、维护与验证](#15-现有边界维护与验证)
16. [附录：完整规则与文案快照](#16-附录完整规则与文案快照)

## 1. 实现方式与数据流

当前采用确定性的规则、分档文案、数值插入和句子组合，没有调用大模型。单项指标可以分档，但整份简报并非从五篇预写文章中任选一篇。

```text
服务端加载来源 → normalizeSources → 标准化的当天24小时
                                   ＋ calculateSolarEvents
                                   ↓
                           analyzePhotography
                           ├─ 小时光线、逐源风险
                           ├─ 晚霞机会
                           ├─ 三题材时段与完整建议
                           ├─ createInterpretation
                           │  ├─ 指标读数、太阳位置、仪表说明
                           │  ├─ 全天分段、风险合并
                           │  ├─ 总体状态、标题、导语、接下来
                           │  └─ 小时句子、标记、题材摘要、数据说明
                           └─ createSummary
                                   ↓
                          BriefingSchema 校验
                                   ↓
                       SSR/API → 报纸、仪表、手册
```

摄影分析及文字函数本身为纯函数，显式传入地点、日期数据、太阳事件和 `now`；服务端负责调用及组装。浏览器切小时读取已有的24份解释，切题材读取已有建议。

三个责任层：

| 层 | 主要位置 | 作用 |
| --- | --- | --- |
| 判断 | `src/domain/photography/`、`src/domain/solar/` | 判断光照、风险、时段评分、晚霞机会 |
| 表达 | `src/content/interpret/`、`src/content/advice.ts`、`summary.ts`、`film-types.ts` | 用中文解释规则结果，生成文字字段 |
| 展示 | `src/components/prototype-frontend/adapter.ts`、`runtime.ts` | 排列文字、格式化读数、决定印刷页短文和详情入口 |

下文覆盖所有摄影判断和文字解释分支。上游请求、缓存和归一化是输入前置条件，完整数据处理另见[数据来源说明](data-sources.md)和[数据能力清单](BACKEND_DATA_CATALOG.md)，不在本文重复其网络协议。

## 2. 输入、时间与缺失语义

- 时间统一为 `Asia/Shanghai`；当天00:00到次日00:00，共24个连续小时。
- 所有区间为左闭右开 `[start, end)`：`now >= end` 为已过，`now < start` 为未来，其余为当前。
- `present(metric)`：状态不是 `missing`，值非null且为有限数。`stale`、`conflict` 的有效值仍可参与判断，并附限制。
- 冲突：状态为 `conflict`，或 notes 包含“分歧／冲突”。这保留了被 stale 状态遮住的冲突事实。
- 缺失保留null／unknown，不按0处理。AQI、PM浓度、能见度分别读取，互不换算。
- 主源有效值优先，缺字段才用兼容备用值；不做多源平均。温差≥5°C、平均风差≥4m/s、总云差≥30个百分点，或一源降水≥1mm且另一源≤0.1mm，标记分歧并保留对比值。
- 风险保留每个可用来源独立输入；晚霞只取主源完整、同定义分层云等字段。
- 瞬时气象取小时起点；降水、概率、阵风对应所示小时区间；小时光照和太阳位置使用小时中点。时段评分切片使用切片中点。

## 3. 单项天气读数

每项一般返回 `label`（短标签）、`detail`（完整解释）、`key`（语义标识）；风和光线另有 `short`。完整逐档原句见附录 `levels.ts`。

### 3.1 风力与风向

风速先四舍五入到0.1m/s，再按下表从小到大匹配上限：

| 风级 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 上限m/s | 0.2 | 1.5 | 3.3 | 5.4 | 7.9 | 10.7 | 13.8 | 17.1 | 20.7 | 24.4 | 28.4 | 32.6 | 超过32.6 |

0–1级“几乎无风”；2级树叶轻动；3级头发衣角会乱；4级脚架长曝光易抖；5级提示压重；6级器材防倒；7级不建议架脚架；≥8级提示户外危险。

平均风缺失显示“风力不明”，但 short 仍可保留阵风、温度、湿度。平均风≥2级且风向有效才在标签前加风向。阵风风级大于平均风级时，在 detail 追加“阵风可到×级”。

风向先归一到0–360°，除45°后四舍五入，映射北、东北、东、东南、南、西南、西、西北。风力 short 顺序为阵风、整数温度、整数湿度，用“ · ”连接。

### 3.2 小时降水

雨量分档先保留一位小数；无雨判断使用原值 `mm <= 0`。

| 条件 | 类别 | 主要解释 |
| --- | --- | --- |
| 原值≤0 | 无雨 | 根据概率细分 |
| 原值>0且舍入值<0.1 | 零星雨点 | 地面可能微湿 |
| 舍入值0.1–1.5 | 小雨 | 带伞、擦镜头 |
| >1.5且≤6.9 | 中雨 | 防雨罩、积水倒影 |
| >6.9且≤14.9 | 大雨 | 户外难拍，远离低洼处 |
| >14.9 | 暴雨 | 别出门拍摄 |

无雨时：概率缺失→“预报这一小时不下雨”；概率<20→“基本不会下雨”；20≤概率<50→“可能飘点雨”；≥50→“雨随时可能落下，带上伞”。有降水时附雨量和已知概率。

雪码 `{71,73,75,77,85,86}` 且雨量类别非none时，读数改为“下雪”，量按融化后的水量解释，附防滑和电池保暖。雨量缺失直接“雨情不明”。天气类型与小时累计各自保留，后续句子处理它们的采样差异。

### 3.3 天色

优先使用有效天气码：95/96/97/99雷雨；雪码见上；56/57/66/67冻雨；80/81/82阵雨；61/63/65雨；51/53/55毛毛雨；45/48雾；3阴、2多云、1少云、0晴。

没有可识别天气码时按总云量：≤20%晴，≤50%少云，<85%多云，其余阴；云量也缺失则“天气不明”。有总云量时 detail 前加“云量约×%”。各类型再附固定的摄影影响句，例如多云对应忽明忽暗、雾对应朦胧感、雷雨对应避开空旷和高处。

### 3.4 能见度

| 米 | 标签 | 解释方向 |
| --- | --- | --- |
| ≥20000 | 很通透 | 远山、天际线清楚 |
| ≥10000 | 通透 | 远景清楚，层次拉开 |
| ≥5000 | 远处发灰 | 远景层次变浅 |
| ≥1000 | 朦胧 | 近景、朦胧氛围 |
| <1000 | 有雾 | 雾里的树、建筑剪影 |
| 缺失 | 远景不明 | 现场查看 |

距离格式：≥10000米取整数公里；≥1000米取一位小数公里；<100米写“不到100米”；其余按百米四舍五入。仪表字段另用公里保留一位小数，见第12节。

### 3.5 空气质量

使用美国EPA参考AQI，先四舍五入为整数：≤50良好、≤100中等、≤150对敏感人群不健康、≤200不健康、≤300非常不健康、其余有害。每级附户外停留建议，detail 明示“美国标准AQI”，另说明空气质量和远景清晰度独立。缺失为“空气不明”。

### 3.6 温湿度

温度标签取整数°C；缺失为“气温不明”。湿度≥90%时提示空气潮及镜头起雾；其余有效湿度只显示数值；缺失明确没有湿度预报。温度缺失但湿度存在时保留湿度。

## 4. 太阳与光线

### 4.1 天文事件

SunCalc 1.9.0，在目标北京时间日期的中午求事件，观察高度为0，不用地点海拔。清晨蓝调−6°到−4°，清晨黄金−4°到+6°；傍晚黄金+6°到−4°，傍晚蓝调−4°到−6°。日出日落使用SunCalc自身事件。

无效日期／坐标返回全空；无效事件或不在目标日内的事件标空；相邻有效事件顺序异常时将两者标空。一个区间须两个端点均有效才输出。太阳方位由SunCalc转换为北0°顺时针；高度相对地平线。

### 4.2 光线判断顺序

太阳阶段依次匹配：高度缺失→unknown；高度<−6°→night；在蓝调区间→blue；在黄金区间→golden；高度≥0°→day；其余unknown。

光质单独判断：高度缺失、太阳在地平线下、或总云缺失→unknown；总云≤25%→direct直射；≥75%→diffuse柔光；中间→variable忽明忽暗。直射再以太阳高度>30°区分硬光和斜射光。

用户读数先按阶段：夜间“天黑”；蓝调“蓝调时刻”；黄金“黄金时刻”；白天根据光质显示“硬光／斜射阳光／柔光／忽明忽暗”，缺云量时“白天”；其余“光线不明”。黄金期厚云优先说明暖色可能透不出；太阳低于地平线时描述日出前或日落后余光。光线 short 取 detail 第一个完整句。

光线句子中的早晚通常以方位<180°判断；太阳位置读数若给了小时起点，则按北京时间12点前后判断早晚。太阳位置：高度≥0°显示“离地平线×°”；−6°≤高度<0°显示“快日出了／刚落山，天还亮”；更低显示“还没出来／已落山”。

## 5. 风险

逐源先判断，只处理来源状态ok/stale；风险阈值使用原值，不使用前述展示分档的舍入值。

| 风险码 | 触发条件 | 排除常规户外时段 |
| --- | --- | --- |
| thunderstorm | 天气码95/96/97/99 | 是 |
| heavy-rain | 小时降水≥5mm | 是 |
| strong-wind | 平均风或阵风≥17.2m/s | 是 |
| air-quality | 美国参考AQI≥151 | 否，附停留限制 |

同小时同类风险合并来源；有输入且可判断的来源中，若有一家未触发，消息追加“按更危险的一家算”的分歧说明。合并主值正常不会消除备用源危险。

解释层按雷雨、强雨、强风、空气逐类合并连续小时。同一风险连续出现才合并。未过风险排前、已过排后；同组空气排后，再按开始时间。已过风险后缀“已经过去”，未来或当前附行动提醒。

风险数值展示取合并后的公开小时值峰值；若该值未达到风险阈值，使用“可能有较大的雨／可能起大风／空气可能变差”，避免用主值否定逐源风险。时间标签：全天；单小时“16时”；多小时“16–17时”（尾数为最后一个小时起点）；跨午夜长段“22时到午夜”。

## 6. 三题材时段评分与筛选

### 6.1 候选切片

每小时先排除非空气风险，再按蓝调／黄金区间端点切片。切片中点计算光线。总云、平均风、降水、天气码任一缺失则不评分；风光另须能见度。太阳高度缺失或<−6°、phase为night/unknown也不评分。

### 6.2 四个分量

按顺序匹配，分量为0/1/2：

| 分量 | 2 | 1 | 0 |
| --- | --- | --- | --- |
| D降水 | 雨≤0.1mm且概率已知<40% | 否则，雨<1mm且概率缺失或<70% | 其余 |
| W风 | 平均风≤3m/s | ≤6m/s | >6m/s |
| V能见度 | ≥20km | ≥10km | <10km |

V缺失对非风光可为null。L光线按题材：

- 风光：总云<75%且处于blue/golden取2，其余1。
- 人像：golden且总云<75%，或day且diffuse取2；否则blue、直射且高度≤30°、或variable取1；其余0。
- 街拍：golden且总云<75%，或day且（直射高度>30°或variable）取2；其余1。

### 6.3 权重、理由与筛选

| 题材 | 内部评分（0–100） |
| --- | --- |
| 风光 | 40×L/2 + 30×V/2 + 15×D/2 + 15×W/2 |
| 人像 | 50×L/2 + 25×D/2 + 25×W/2 |
| 街拍 | 60×L/2 + 30×D/2 + 10×W/2 |

评分同时产生理由原句和 `reasonCodes`：`题材:L档`、`phase:阶段`、`D档`、`W档`，风光再加`V档`。理由数组依次为光线、雨、风、风光能见度。

相邻切片仅在理由码集合完全相同、时间连续、合并后≤2小时时合并；合并分数取最差切片，来源／理由／限制去重。候选不因单片短而提前删除。

推荐须评分≥50、结束晚于now；把开始裁到now后，剩余≥15分钟；按分数降序、同分开始时间升序；依次取互不重叠时段，最多3段。公开结果去掉内部score。

时段限制包括旧值／分歧、降水概率缺失、AQI缺失和风险。这里的50分门槛与晚霞五级分数相互独立。

## 7. 晚霞五级判断

### 7.1 允许判断的前提

必须有有效日落；找到日落所在小时；主天气源状态ok/stale、fetchedAt非空且距now≤3小时，有效覆盖完整日落小时；主源低／中／高云、能见度、小时降水全部有效。任一失败返回unknown、level=null、confidence=null，并说明具体缺失／过旧原因。无需第二家源才可判断，但多源分歧会限级。

### 7.2 评分

`T = max(中云%, 高云%)`。

| 分项 | 条件→分值 |
| --- | --- |
| 可染色云T | <10→0；<30→15；≤70→35；≤90→25；>90→10 |
| 低云 | ≤20→35；≤40→25；≤65→10；>65→0 |
| 能见度 | ≥20km→20；≥10km→15；≥5km→5；其余0 |
| 雨量 | ≤0.1mm→10；≤0.5mm→5；其余0 |

总分<20为1级很低；<40为2级偏低；<60为3级一般；<80为4级较高；其余5级很高。这是启发式内部评分，未校准成概率。

限级依次执行：T<10%、低云≥80%、或雨≥1mm，最多2级；总云／降水存在多源冲突，或主源／任一评分指标为旧值，最多3级，confidence=low；其余confidence=medium，当前没有high分支。

### 7.3 文案

理由包括高处云、低云遮光、能见度、降水四段，插入实际数值；如有旧值／分歧继续追加。首段概述按顺序：雨≥1→下雨无望；低云≥80→厚云挡光；T>90→依据最终等级讲地平线云缝；T<10→缺少可染色云；其余按最终等级≥4、=3、<3选择。

固定限制：只看头顶附近的云，西边远处云缝和地平线遮挡需现场看；日落已过时增加历史条件说明。`interpretation.sunset.title` 为“等级/5 标签”或“暂时判断不了”；line取第一个理由，已过日落时前置具体日落时间。其他摘要中的晚霞语气也依据是否已过切换。

## 8. 三题材完整建议与胶片

### 8.1 代表时段与时机

`createGenreAdvice` 先生成所有时段和推荐。代表时段取 `recommended[0]`（评分最高，未必最早），否则取第一个尚未结束的候选。光线文字在代表时段开始时计算；机会描述所用小时取该开始时刻所在小时；没有代表时段时依次取未来第一个白天小时、当前／接下来的小时、全日最后一小时。

时机文字四分支：有推荐→当前到几点／最值得拍的具体区间＋题材提示；有未来候选→条件一般但可以试；只剩过去候选→说明最后一段已过；全无候选→说明缺云雨等数据或白天有风雨风险。

固定题材提示：风光先看远处和地形；人像侧光或逆光并避脸部浓影；街拍找有光影的街角等行人。

### 8.2 光线、机会、限制与替代

光线按代表时段：蓝调；黄金（厚云／变化云／普通暖光）；直射（高于30°／低角度）；柔光；变化云；缺云。无代表时段时提示查看光线时刻。

| 题材 | 机会分支 |
| --- | --- |
| 风光 | 能见度≥10km→远景与云／地形层次；低于10km→近处轮廓与雾；缺失→现场判断远近。另按晚霞是否可评估、日落是否已过生成一条晚霞建议 |
| 人像 | diffuse优先→均匀受光；否则golden→逆光轮廓；其余→调整朝向／找树荫。平均风>3m/s→头发衣服受风；其余（含缺失）→“风不大，人物站得住；冷热要看现场” |
| 街拍 | direct→光带与楼影；variable→等人和光斑；其余→色彩、招牌、人物关系。雨>0.1mm→屋檐、骑楼、雨伞倒影；其余→条件句“如果街面是湿的” |

首条短限制按顺序：未来首个风险（无则全日首个风险）→核心字段缺失→未来天气旧值→未来天气分歧→一般预报提醒。核心字段含云、风、雨、天气码，风光另含能见度。然后追加全日风险、所有候选限制、具体缺字段和代表小时旧值／分歧并去重。

固定替代方向：风光改拍近景／纹理／雾感，雷雨强风大雨取消户外；人像找树荫楼影，天气不好改允许拍摄的有遮挡室内或改天；街拍找有遮挡处，雨停确认防滑再拍反光。

### 8.3 胶片

stable要求代表小时存在，云／雨／风三项无旧值和冲突，且降水有效≤0.1mm。

选择顺序：街拍直射且高度>30°→黑白负片／中感；否则白天直射且stable→风光彩色反转片／低感，其他题材彩色负片／低感；其余彩色负片，街拍或蓝调取较高感，其他中感。无light时用现场调整句；反转片加宽容度小及测光提醒；所有选项允许数码采用类似风格。完整理由原句见附录。

## 9. 一天的分段与天气变化

### 9.1 六段边界

固定名称：天亮前、清晨、上午、下午、傍晚、入夜。日出日落任一缺失时，用 `[0,5,8,12,17,19,24]`。

否则依次计算：0；清晨蓝调开始（缺失则日出−0.5h）；日出+2h；日出日落中点；日落−1.5h；傍晚蓝调结束（缺失则日落+0.5h）；24。内部边界四舍五入到整小时，限制0–24并保持非递减；零长度段省略。

### 9.2 每段摘要

主天色取出现次数最多的已知类型；同次数按雷雨、雪、冻雨、雨、阵雨、毛毛雨、雾、阴、多云、少云、晴的顺序。降水取最强类别；`wet` 从light小雨开始，零星雨点不算wet。雷雨／雪／冻雨优先命名，其次显著降水（阵雨保留阵雨），否则用天色；有降水但词中无雨／雪则追加。段内平均风最大风级≥4时追加风级。

温度使用已知小时值的最小／最大并取整数；全缺失则null。sky和rain均unknown时摘要“没有天气预报”。状态用段区间与now计算。

`weatherLine` 合并连续相同天气短语：全日相同→“全天×”；否则“上午×，下午转×”；相邻同天气名称连成“清晨到上午”。

### 9.3 全天概述 dayLine

先取非天亮前／入夜的小时（为空才用全天），计算已知降水中wet占比。≥70%→“阴雨／雷雨／雨雪一整天”；命名优先雪，再雷雨，再普通雨。峰值至少中雨、多个时段有雨且仅一段达到峰值时，加“××雨最大”。

未达到70%时，从全天非降水型天色取主天气作前缀，加有雨时段名称及雨／雷雨／雪。无wet时，阴为“阴了一整天”，其余晴好／少云／多云／雾，或“天气平稳”。全无天气和雨量读数则“天气预报暂缺”。

## 10. 总体结论、标题与导语

### 10.1 总体状态（按顺序，首次命中生效）

| 条件 | tone | 界面标签 |
| --- | --- | --- |
| 全日所有sky和rain均unknown | unknown | 暂时无法判断 |
| 存在未过的非空气风险 | poor | 不太适合 |
| 傍晚蓝调已结束（缺失用日落+30分钟） | done | 自然光已结束 |
| 存在不含D0的推荐时段 | go | 值得出门 |
| 任一题材还有未结束候选 | maybe | 看情况 |
| 其余 | poor | 不太适合 |

总体摘要的时段集合：收集三题材推荐并剔除D0，按开始时间排列；重叠时把题材并到先出现的那一项，保留其原区间，不计算交集。取该集合最早一项用于标题与行动句。

### 10.2 标题

unknown用固定缺预报句。存在未过非空气风险时优先风险时间和行动句。done拼接dayLine与自然光结束，超过28个JS字符串长度单位时用独立结束句。go根据当前／未来、D1带伞／其他，拼dayLine与具体出门时间。maybe与poor分别接条件一般／不适合久拍。

普通拼接超过28时舍弃前面的dayLine，保留完整行动短句并去开头逗号／分号，不截断句子。Briefing schema也限制headline最长28。

### 10.3 导语

先概括白天光线：soft/hard/low-sun/mixed按出现次数取最多（同次数保留遇到顺序）；soft小时平均云≥90%时描述厚灰柔光；mixed描述变化；hard/low-sun都归为阳光充足、影子清楚。再加晚霞语句：未过日落分≥4、3、2、1；已过分≥4、3、≤2；unknown单独说明。

行动部分按顺序：风险提醒；go的时间＋题材＋光线解释，D1追加带伞；maybe按是否还有雨选择有遮挡拍摄／条件一般；done按未来雪、雨、平稳选择夜拍建议；其余按有无雨建议有遮挡近景。unknown直接返回缺天气但天文计算仍可用的完整说明。

## 11. 接下来、小时句子与标记

### 11.1 接下来 nextUp

依次收集：未过风险前2项；第一条雨雪变化；最早可取的非D0推荐；日落未到时的日落时间和晚霞等级。最终只取前3条。unknown用恢复后再显示变化的固定句；没有任何条目时用固定“今天剩下的时间不会下雨，也没有需要特别留意的变化”。

雨雪变化从当前小时向后扫，与当前小时降水类别比较，跳过unknown：不湿→湿报开始下雨／雪；湿→不湿报停；湿→更大且至少中雨报转大。只返回首个变化。当前湿且无变化时写持续到午夜；当前unknown不生成变化。

### 11.2 小时白话句子

每小时2–3句：

1. 天色／雨＋温度。降水型天气码但小时雨量none时保留天色；雨／毛毛雨／雪且有对应雨量时避免重复；全缺失说明没有天气与降水，温度另按有无处理。
2. 平均风或阵风≥3级时说风，较强阵风优先；否则能见度<10km说远景；其余用光线第一个完整句。
3. 有风险按雷雨、强雨、强风、空气顺序列行动提醒；无风险且与非D0推荐有严格正长度重叠时，列适合的题材。两者都无则不生成第三句。

标记独立输出：过去／当前／未来；“好时段 · 题材”；风险标签。推荐必须与小时有正长度交集，D0不标好时段；风险标签也须重叠。

### 11.3 题材短摘要

优先取非D0推荐中最早开始的一段（区别于完整建议的最高分第一段），状态now/upcoming，文字由题材×光线7类矩阵选取，完整21条见附录 `genres.ts`。时段reasonCodes内golden/blue优先于小时中点光线。

没有合格推荐但有未来候选：maybe，按D0/D1、W0/非街拍W1、V0、L0/风光L1依次取最多2项限制，接“可以试试，别抱太大期望”。只有过去候选：passed，已入夜用题材夜拍建议，否则剩余不太适合。全无候选：none，依次检查未来天色缺失、全日非空气风险、自然光已结束、其余无合适自然光。

## 12. 仪表解释与数据说明

四种仪表均输出 `fields`（读数）、`meaning`（含义）、`notices`（不足）、`reference`（参考）、`trend`（走势语义）。

| 仪表 | 字段／解释 |
| --- | --- |
| 风 | 平均风作主读数；补阵风、风向、温度、湿度；较强且≥3级阵风优先解释；趋势取平均风级 |
| 太阳位置 | 方位、高度；北0°顺时针和地平线解释；缺失事件逐项列出；趋势取太阳高度 |
| 光线 | 总／低／中／高云及光线detail；附柔光、硬光、变化光的固定词义；趋势使用光线key |
| 天色与空气 | 天色、雨、概率、能见度、AQI、PM2.5、PM10；分别解释天气、远景、空气；趋势使用天色key |

云层词义仅用于表达：<25%“少”，25–75%“有一些”，>75%“很多”，后附百分比。它与天色20/50/85、光质25/75、评分阈值分别使用。

数值通常保留一位小数并去尾零；温度°C、浓度μg/m³，能见度公里，0–100米间写“不到0.1公里”；缺失字段为“—”。风字段格式为风级。

走势数值：风用平均风级，太阳用高度；光线和天色有效时为1、未知为null，用key表示类别。前端风柱高为风级/12（最小2%），太阳柱以地平线50%为中心、高度绝对值/90×50（最小2%），其他类别整格显示。缺失不画有效柱；这些图形比例不参与评分。

每项notice可同时包含缺失、旧值和分歧。分歧除hasConflict外也看alternatives存在，能列数值时写“一家说×，另一家说×”。天气码缺失但云量可用时，天色来源notice改用云量；天气码和总云都有时兼顾总云notice。

`dataNote` 按顺序组合：主天气失败；备用天气failed/disabled只剩单源；空气failed/disabled；任一来源stale；未来核心气温／雨／云／风／能见度缺失（主天气failed时不重复列缺字段）。用分号连接，全无为null。该字段不汇总所有冲突，冲突主要在逐项notice和其他limitations里。

## 13. 简报状态、汇总与摘要复用

服务端状态按顺序：

1. 全天天气和空气没有任何非null值→unavailable。
2. 合并字段有stale，或逐源风险输入含stale来源且有非null字段→stale。
3. 有来源failed/disabled、核心字段缺失、或晚霞unknown→partial。
4. 其余ready。

核心缺失检查温度、天气码、降水、平均风、总云、能见度和全部空气字段。unavailable仍可携带天文信息，HTTP503及WEATHER_UNAVAILABLE；其他正常简报HTTP200。服务配置／组装异常返回稳定错误，完整入口见附录。

`summary.headline` 直接复用解释层headline。changes按六时段生成，包含时间、已过／现在／接下来、摘要和温度；opportunities为三题材timing；limitations包括温度覆盖不足24小时、空气／能见度缺失、旧值、分歧。温度范围保留原始有效值最小／最大和覆盖小时数。

未来消息摘要 `buildBriefingSummary` 复用同一Briefing：headline、最优先未过风险、指定题材第一段未过推荐及理由、地点日期与回站链接。它不发送、不订阅、不定时；它的推荐选择没有额外剔除D0。当前消息能力仍属后续阶段。

## 14. 前端仍执行的文字规则

解释层尚未包含所有界面文案。当前展示差异需保留：

- `visibleDataNote` 按分号拆分，精确删除“这份预报只来自一家天气模型，没有经过第二家核对”；原始Briefing和技术出处仍保留。各可见数据不足说明使用过滤后结果。
- `selectedHourSummary` 保留服务端句子，在最后一句前插入“光线：× · 远景：×”和空气标签。
- 时间空值“—”，来源时间空值“未知 / 未提供”；跨次日00:00的区间加“（次日）”。
- 报纸当前天气大字：天色和雨均unknown→暂无预报；雨none/unknown→天色；其余→雨标签。温度缺失不拼温度。风险仅直接列未过项。
- 报纸“接下来”剔除与直接风险全文相同的条目；剔完为空则回退原nextUp第一条。unknown不显示分段列表。
- 人工数据标识从warnings检测“演示数据”，报纸优先显示人工合成说明；不自动生成真实天气。
- 24小时表八列：时、天色、气温、雨、风、远景、空气、光线。表内温度单位简化成°；当前、推荐、风险均使用已有marks。
- 小时详情把7项detail、小时sentences、四仪表notices按完整字符串去重；详细原始字段、状态、来源、对比值集中在出处。
- 晚霞详情前端仍有固定五级名称、评分原理概括，以及confidence=low时的解释。太阳详情保留固定蓝调／黄金定义；报纸也有简短词义。
- 题材完整详情展示timing、light、opportunities、推荐和所有时段、limitations、alternatives、film，不重新评分。
- 印刷手册先压缩空白并去首尾空格，再按Unicode码点计数；只印完整原句或入口提示，不截句。时机≤52字、光线≤44、首条机会≤44、胶片理由≤45、首条限制≤28、首条替代≤28；超限／空串分别显示“打开完整建议，看看什么时候拍／怎么用光／能拍什么／胶片怎么选／要注意什么／怎么调整”。完整正文仍在详情。
- 手册时间优先 `recommendedWindows[0]`，没有时用题材短摘要when；题材固定标题、图解和标签属于编辑内容，不随天气改变。当前 `bookHtml` 没有额外根据Briefing.state插入手册状态短句；器材数据说明在ready或过滤后为空时隐藏。
- “现在”和时段状态基于简报生成时间及注入now；仅选择小时不会把生成时间更新为设备时钟。
- 所有Briefing字符串和属性插入HTML前转义；运行时更新文字用安全文本操作。

前端完整适配规则见附录；固定模板的装饰和导航用语不是气象解释推断，源码入口为 [template.ts](../src/components/prototype-frontend/template.ts)。

## 15. 现有边界、维护与验证

### 15.1 阅读规则时要保留的差异

- 展示风级先舍入，危险风阈值用原值；小时“中雨”从舍入后>1.5mm开始，但户外排除阈值为原值≥5mm，两者用途不同。
- 云量有天色、光质、云层词义、摄影评分、晚霞五套边界；不能统一为一套档位。
- 最高分推荐、最早推荐和最早候选用于不同文字，可能显示不同时间；正文已分别标明。
- `decideTone` 的unknown检查全日，题材缺失检查未来；风险排序、当前光线和全天主天气也有各自取样范围。
- 风光评分用20/10km，机会文案只用10km；V缺失在人像／街拍评分中可接受。
- 当前部分固定句概括较强：人像风数据缺失也可进入“风不大”分支；nextUp无条目用“不会下雨”的固定兜底；golden非厚云读数可能直接写暖光。本文如实记录，不把这些句子视为新增证据或经过校准的预测。
- 完整题材建议中的光线在代表段开始算，候选评分在切片中点算，小时仪表在:30算。三者可能受边界影响。
- 规则是摄影启发式；本文未做准确率、气象标准有效性、医学建议或实时来源覆盖核验。列出的标准名称是当前代码注释的出处，不新增外部核验结论。

### 15.2 如何修改

改表达：优先修改 `src/content/interpret/` 对应模块；完整建议改advice，胶片改film-types。改推荐策略／阈值：修改domain/photography并同步规格、规则版本决策和针对性验证。改前端短页限制：同时核对完整详情保留路径。

现有对应测试：[解释层](../tests/unit/interpret.test.ts)、[摄影规则](../tests/unit/photography.test.ts)、[界面适配](../tests/unit/prototype-adapter.test.ts)、[服务契约](../tests/contracts/briefing-service.test.ts)、[入口契约](../tests/contracts/briefing-entrypoints.test.ts)。它们是查阅入口；本文编写没有重新执行这些测试。

本次只新增规则文档及README入口，按L0检查本地链接、源码附录一致性和 `git diff --check`；没有修改运行逻辑、依赖、环境或服务契约，不运行构建、浏览器或测试套件。

## 16. 附录：完整规则与文案快照

下面按执行责任列出完整源码，保存所有条件、原句和拼接细节。正文表格的“解释方向”是摘要；逐字文案以本附录为准。每项附源码链接与SHA-256，可核对快照是否过期。此处不引入第二份运行实现。

### A01. src/domain/solar/index.ts

[查看当前源码](../src/domain/solar/index.ts) · SHA-256 `3ff2611e53ae8d4a18e4418d97ef10ff0669e1117f082bd3a880730c305f984b`

```ts
import SunCalc from "suncalc";
import { CoordinatesSchema, LocalDateSchema } from "../schemas/primitives";
import type { SolarEvents } from "../types";
import { shanghaiDate, shanghaiIso, shanghaiNoon, toEpoch } from "../time";

const MORNING_MINUS_FOUR = "hikariMorningMinusFour";
const EVENING_MINUS_FOUR = "hikariEveningMinusFour";
// SunCalc 1.9.0 exposes its event table; checking it also protects module reloads.
const times = (SunCalc as typeof SunCalc & { times: [number, string, string][] }).times;
if (!times.some(([angle, morning, evening]) => angle === -4 &&
  morning === MORNING_MINUS_FOUR && evening === EVENING_MINUS_FOUR)) {
  SunCalc.addTime(-4, MORNING_MINUS_FOUR, EVENING_MINUS_FOUR);
}

const LIMITATION = "太阳事件按地点坐标与北京时间日期计算。";
const EVENT_KEYS = ["dawn", MORNING_MINUS_FOUR, "sunrise", "goldenHourEnd",
  "goldenHour", "sunset", EVENING_MINUS_FOUR, "dusk"] as const;

function emptyEvents(reason: string): SolarEvents {
  return { sunrise: null, sunset: null, morningBlue: null, morningGolden: null,
    eveningGolden: null, eveningBlue: null, notes: [reason, LIMITATION] };
}

/** One target-day noon call, observer height 0 (location elevation is not used). */
export function calculateSolarEvents(
  localDate: string,
  coordinates: { latitude: number; longitude: number },
): SolarEvents {
  if (!LocalDateSchema.safeParse(localDate).success) return emptyEvents("目标日期无效，无法计算太阳事件。");
  if (!CoordinatesSchema.safeParse(coordinates).success) return emptyEvents("地点坐标无效，无法计算太阳事件。");
  const raw = SunCalc.getTimes(new Date(shanghaiNoon(localDate)), coordinates.latitude,
    coordinates.longitude, 0) as unknown as Record<string, Date>;
  const notes = [LIMITATION];
  const events: Record<string, string | null> = {};
  for (const key of EVENT_KEYS) {
    const value = raw[key];
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      events[key] = null;
      notes.push(`${key} 无有效事件，可能不适用该地点或日期。`);
    } else if (shanghaiDate(value.getTime()) !== localDate) {
      events[key] = null;
      notes.push(`${key} 不在目标北京时间日期内，已标为缺失。`);
    } else {
      events[key] = shanghaiIso(value.getTime());
    }
  }
  // Validate the complete chronological chain before mutating any event values.
  const valid = EVENT_KEYS.filter((key) => events[key] !== null);
  const invalid = new Set<string>();
  for (let index = 1; index < valid.length; index += 1) {
    const before = valid[index - 1];
    const after = valid[index];
    if (Date.parse(events[before]!) >= Date.parse(events[after]!)) {
      invalid.add(before);
      invalid.add(after);
      notes.push(`${before} / ${after} 事件顺序异常，已标为缺失。`);
    }
  }
  invalid.forEach((key) => { events[key] = null; });
  const range = (startKey: string, endKey: string) => {
    const start = events[startKey];
    const end = events[endKey];
    return start && end ? { start, end } : null;
  };
  return {
    sunrise: events.sunrise, sunset: events.sunset,
    morningBlue: range("dawn", MORNING_MINUS_FOUR),
    morningGolden: range(MORNING_MINUS_FOUR, "goldenHourEnd"),
    eveningGolden: range("goldenHour", EVENING_MINUS_FOUR),
    eveningBlue: range(EVENING_MINUS_FOUR, "dusk"), notes,
  };
}

/** SunCalc: south=0 toward west; public bearing: north=0 clockwise. */
export function toNorthClockwiseDegrees(radians: number): number | null {
  if (!Number.isFinite(radians)) return null;
  const degrees = (radians * 180 / Math.PI + 180) % 360;
  return (degrees + 360) % 360;
}

export function calculateSolarPosition(instant: string | number, coordinates: { latitude: number; longitude: number }) {
  const missing = { altitude: null, azimuth: null, notes: ["无效时刻、坐标或太阳位置，暂无法计算。"] };
  if (!CoordinatesSchema.safeParse(coordinates).success) return missing;
  let epoch: number;
  try { epoch = toEpoch(instant); } catch { return missing; }
  const position = SunCalc.getPosition(new Date(epoch), coordinates.latitude, coordinates.longitude);
  const altitude = position.altitude * 180 / Math.PI;
  const azimuth = toNorthClockwiseDegrees(position.azimuth);
  if (!Number.isFinite(altitude) || altitude < -90 || altitude > 90 || azimuth === null) return missing;
  return { altitude, azimuth, notes: [LIMITATION] };
}
```

### A02. src/domain/photography/shared.ts

[查看当前源码](../src/domain/photography/shared.ts) · SHA-256 `826cddf413a992663768fba97529f700145906f30f59efd2d4d613f90bba56bb`

```ts
import type { Metric, RecommendedWindow } from "../types";
import { shanghaiIso } from "../time";

export const unique = <T>(values: T[]): T[] => [...new Set(values)];
export const present = (metric: Metric<number>): metric is Metric<number> & { value: number } =>
  metric.state !== "missing" && metric.value !== null && Number.isFinite(metric.value);
export const hasConflict = (metric: Metric<number>) => metric.state === "conflict" ||
  metric.notes.some((note) => /分歧|冲突/.test(note));
/** Plain notes only; raw per-metric notes stay on the metric for the source detail view. */
export function metricLimitations(metrics: Metric<number>[]): string[] {
  return unique([
    ...(metrics.some((metric) => metric.state === "stale") ? ["部分预报是几小时前存下的旧缓存，最新变化可能没跟上。"] : []),
    ...(metrics.some(hasConflict) ? ["两家天气预报在这段时间说法不一（有分歧），参考价值打折扣。"] : []),
  ]);
}
export function timeLabel(instant: string): string { return shanghaiIso(instant).slice(11, 16); }
export function rangeLabel(range: Pick<RecommendedWindow, "start" | "end">): string {
  return `${timeLabel(range.start)}–${timeLabel(range.end)}`;
}
```

### A03. src/domain/photography/light.ts

[查看当前源码](../src/domain/photography/light.ts) · SHA-256 `366e5f86735eb436f7ee8d88bb50606159b7b431fe3dec340990d41c2133649f`

```ts
import { calculateSolarPosition } from "../solar";
import { toEpoch } from "../time";
import type { LightAssessment, Location, Metric, SolarEvents } from "../types";
import { metricLimitations, present } from "./shared";

type Position = ReturnType<typeof calculateSolarPosition>;
const inRange = (epoch: number, range: { start: string; end: string } | null) =>
  range !== null && epoch >= Date.parse(range.start) && epoch < Date.parse(range.end);

/** P6.2: a condition assessment, never a light-meter measurement. */
export function assessLightAtPosition(instant: string | number, position: Position,
  cloud: Metric<number>, solar: SolarEvents): LightAssessment {
  const epoch = toEpoch(instant);
  const { altitude, azimuth } = position;
  const phase: LightAssessment["phase"] = altitude === null ? "unknown" : altitude < -6 ? "night"
    : [solar.morningBlue, solar.eveningBlue].some((range) => inRange(epoch, range)) ? "blue"
    : [solar.morningGolden, solar.eveningGolden].some((range) => inRange(epoch, range)) ? "golden"
    : altitude >= 0 ? "day" : "unknown";
  const cloudKnown = present(cloud);
  const character: LightAssessment["character"] = altitude === null || altitude < 0 || !cloudKnown ? "unknown"
    : cloud.value <= 25 ? "direct" : cloud.value >= 75 ? "diffuse" : "variable";
  const phaseText = { night: "天黑了，没有自然光。", blue: "蓝调时刻（太阳在地平线下不远，天空深蓝），光很暗。",
    golden: "黄金时刻（太阳很低，光偏暖、影子长）。", day: "白天。", unknown: "太阳位置暂时算不出来。" }[phase];
  const characterText = character === "direct" ? `阳光直射${altitude! > 30 ? "，明暗反差较强，影子浓" : "，光从侧面来，影子拉得长"}。`
    : character === "diffuse" ? "云层很厚，是柔光，影子很淡。"
    : character === "variable" ? "云时开时合，光线忽明忽暗，可以等云缝里漏下来的光。"
    : altitude !== null && altitude < 0 ? ""
    : !cloudKnown ? "没有云量预报，光是软是硬要到现场看。" : "";
  return { phase, character, altitude, azimuth, description: `${phaseText}${characterText}`,
    reasons: [
      ...(cloudKnown ? [`云量约 ${Math.round(cloud.value)}%。`, ...(["blue", "golden"].includes(phase)
        ? [cloud.value >= 75 ? "云很厚，可能遮挡天边的颜色，效果会打折。" : "云的位置会改变天边的颜色，到现场再看。"] : [])] : [])],
    limitations: [...(altitude === null ? position.notes : []), ...metricLimitations([cloud])],
    sourceIds: cloud.sourceIds };
}
export function assessLight(instant: string | number, location: Pick<Location, "latitude" | "longitude">,
  cloud: Metric<number>, solar: SolarEvents): LightAssessment {
  return assessLightAtPosition(instant, calculateSolarPosition(instant, location), cloud, solar);
}
```

### A04. src/domain/photography/risks.ts

[查看当前源码](../src/domain/photography/risks.ts) · SHA-256 `4d56f0d16506bed1325b9c09f6ba0c276291e1b8b1987e2555f29f1fdfcb46e7`

```ts
import type { NormalizedHour, SourceRiskInput } from "../normalization";
import type { RiskNote } from "../types";
import { present, unique } from "./shared";

const round1 = (value: number) => String(Math.round(value * 10) / 10).replace(/\.0$/, "");

const THUNDER_CODES = new Set([95, 96, 97, 99]);
type Range = Pick<NormalizedHour, "start" | "end">;

/** P6.2: assess a source before combining; merged primary values never veto backup hazards. */
export function assessSourceRisks(input: SourceRiskInput, range: Range): RiskNote[] {
  if (input.source.status !== "ok" && input.source.status !== "stale") return [];
  const { weather: w, air } = input;
  const results: RiskNote[] = [];
  // Callers may pass a full hour; TypeScript's Pick does not strip runtime keys.
  const add = (code: RiskNote["code"], message: string) => results.push({
    start: range.start, end: range.end, code, message, sourceIds: [input.source.id],
  });
  if (present(w.weatherCode) && THUNDER_CODES.has(w.weatherCode.value)) add("thunderstorm", "可能有雷雨，这段时间别安排户外拍摄，别在空旷处和高处停留。");
  if (present(w.precipitation) && w.precipitation.value >= 5) add("heavy-rain", `雨势较大（约 ${round1(w.precipitation.value)} 毫米/小时），这段时间别安排户外拍摄。`);
  if ((present(w.windSpeed) && w.windSpeed.value >= 17.2) || (present(w.windGust) && w.windGust.value >= 17.2)) {
    add("strong-wind", "风很大（8 级或以上），这段时间别安排户外拍摄，别架三脚架。");
  }
  if (present(air.referenceAqi) && air.referenceAqi.value >= 151) {
    add("air-quality", `空气不健康（美国标准 AQI ${Math.round(air.referenceAqi.value)}），户外尽量缩短停留。`);
  }
  return results;
}

export function assessHourRisks(hour: NormalizedHour): RiskNote[] {
  const perSource = hour.riskInputs.map((input) => assessSourceRisks(input, hour));
  return unique(perSource.flat().map((risk) => risk.code)).map((code) => {
    const matches = perSource.flat().filter((risk) => risk.code === code);
    const sourceIds = unique(matches.flatMap((risk) => risk.sourceIds));
    // Only compare sources that actually supply this hazard's inputs.
    const evaluable = hour.riskInputs.filter((input) => (input.source.status === "ok" || input.source.status === "stale") &&
      (code === "thunderstorm" ? present(input.weather.weatherCode)
        : code === "heavy-rain" ? present(input.weather.precipitation)
        : code === "strong-wind" ? present(input.weather.windSpeed) || present(input.weather.windGust)
        : present(input.air.referenceAqi)));
    const disagreement = evaluable.some((input) => !sourceIds.includes(input.source.id));
    return { ...matches[0], sourceIds,
      message: `${unique(matches.map((risk) => risk.message)).join(" ")}${disagreement ? " 两家预报对这一点有分歧，按更危险的一家算。" : ""}` };
  });
}
export const excludesOutdoor = (risks: RiskNote[]) => risks.some((risk) => risk.code !== "air-quality");
```

### A05. src/domain/photography/windows.ts

[查看当前源码](../src/domain/photography/windows.ts) · SHA-256 `5c6863218c0dbfd685155abe0472826f31934d79eb2a62d99ef079fee8f12f46`

```ts
import type { NormalizedDay, NormalizedHour } from "../normalization";
import type { Genre, LightAssessment, Location, RecommendedWindow, RiskNote, SolarEvents } from "../types";
import { shanghaiIso, toEpoch, windowStatus } from "../time";
import { assessLight } from "./light";
import { assessHourRisks, excludesOutdoor } from "./risks";
import { metricLimitations, present, unique } from "./shared";

export type Components = { D: number; W: number; V: number | null; L: number };
/** Internal score only; never included in the public RecommendedWindow. */
export type ScoredWindow = RecommendedWindow & { score: number };
export const GENRES: Genre[] = ["landscape", "portrait", "street"];

/** P6.3 ordered predicates are intentionally explicit, including unknown probability. */
export function scoreConditions(genre: Genre, hour: NormalizedHour, light: LightAssessment):
  { score: number; components: Components; reasonCodes: string[]; reasons: string[] } | null {
  const w = hour.weather;
  if ([w.cloudTotal, w.windSpeed, w.precipitation, w.weatherCode].some((metric) => !present(metric)) ||
    (genre === "landscape" && !present(w.visibility)) || light.altitude === null || light.altitude < -6 ||
    light.phase === "night" || light.phase === "unknown") return null;
  const probability = present(w.precipitationProbability) ? w.precipitationProbability.value : null;
  const rain = w.precipitation.value!;
  const D = rain <= 0.1 && probability !== null && probability < 40 ? 2
    : rain < 1 && (probability === null || probability < 70) ? 1 : 0;
  const W = w.windSpeed.value! <= 3 ? 2 : w.windSpeed.value! <= 6 ? 1 : 0;
  const V = present(w.visibility) ? w.visibility.value >= 20000 ? 2 : w.visibility.value >= 10000 ? 1 : 0 : null;
  const golden = light.phase === "golden" && w.cloudTotal.value! < 75;
  const blue = light.phase === "blue";
  const day = light.phase === "day";
  const lowDirect = light.character === "direct" && light.altitude <= 30;
  const strongDirect = light.character === "direct" && light.altitude > 30;
  const L = genre === "landscape" ? (w.cloudTotal.value! < 75 && (blue || light.phase === "golden") ? 2 : 1)
    : genre === "portrait" ? golden || (day && light.character === "diffuse") ? 2
      : blue || lowDirect || light.character === "variable" ? 1 : 0
    : golden || (day && (strongDirect || light.character === "variable")) ? 2 : 1;
  const score = genre === "landscape" ? 40 * L / 2 + 30 * V! / 2 + 15 * D / 2 + 15 * W / 2
    : genre === "portrait" ? 50 * L / 2 + 25 * D / 2 + 25 * W / 2
    : 60 * L / 2 + 30 * D / 2 + 10 * W / 2;
  const lightReason = genre === "landscape" ? L === 2 ? "太阳低、天色有变化，远景层次最好。" : "自然光够用，可以拍远景和地形。"
    : genre === "portrait" ? L === 2 ? light.phase === "golden" ? "暖光从侧面照来，人物轮廓好看。" : "柔光均匀，人物肤色干净。"
      : L === 1 ? "光线一般，要调整人物朝向，控制脸上的明暗。" : "阳光太硬，人物脸上会有浓重的影子，最好找阴影处拍。"
    : L === 2 ? "光影对比强，适合拍街头的明暗和影子。" : "光线平和，可以多留意街头的色彩和人物关系。";
  return { score, components: { D, W, V, L },
    reasonCodes: [`${genre}:L${L}`, `phase:${light.phase}`, `D${D}`, `W${W}`,
      ...(genre === "landscape" ? [`V${V}`] : [])].sort(),
    reasons: [lightReason, D === 2 ? "基本不会下雨。" : D === 1 ? "可能会飘点雨，带上伞。" : "会下雨，拍摄受影响。",
      W === 2 ? "风不大。" : W === 1 ? "有点风，头发、衣角和树叶会动。" : "风大，手持和三脚架都不稳。",
      ...(genre === "landscape" ? [V === 2 ? "空气很通透，远山和天际线清楚。" : V === 1 ? "远景还算清楚。" : "远处发灰，可以改拍近景或雾里的层次。"] : [])] };
}

function windowLimitations(hour: NormalizedHour, risks: RiskNote[]) {
  return unique([...metricLimitations([...Object.values(hour.weather), ...Object.values(hour.air)]),
    ...(!present(hour.weather.precipitationProbability) ? ["没有下雨概率的预报，下不下雨只能看雨量。"] : []),
    ...(!present(hour.air.referenceAqi) ? ["这段时间没有空气质量预报。"] : []),
    ...risks.map((risk) => risk.message)]);
}

/** Retain even short slices here: adjacent blue slices can form a useful window. */
export function createScoredSlices(day: NormalizedDay, solar: SolarEvents, location: Location,
  genre: Genre, now: string | number): ScoredWindow[] {
  toEpoch(now);
  const boundaries = [solar.morningBlue, solar.morningGolden, solar.eveningGolden, solar.eveningBlue]
    .flatMap((range) => range ? [Date.parse(range.start), Date.parse(range.end)] : []);
  return day.hours.flatMap((hour) => {
    const risks = assessHourRisks(hour);
    if (excludesOutdoor(risks)) return [];
    const start = Date.parse(hour.start), end = Date.parse(hour.end);
    const cuts = unique([start, ...boundaries.filter((epoch) => epoch > start && epoch < end), end]).sort((a, b) => a - b);
    return cuts.slice(0, -1).flatMap((from, index) => {
      const to = cuts[index + 1];
      const light = assessLight((from + to) / 2, location, hour.weather.cloudTotal, solar);
      const scoring = scoreConditions(genre, hour, light);
      if (!scoring) return [];
      return [{ start: shanghaiIso(from), end: shanghaiIso(to), status: windowStatus(from, to, now),
        score: scoring.score, reasons: scoring.reasons, reasonCodes: scoring.reasonCodes,
        limitations: windowLimitations(hour, risks),
        sourceIds: unique([...(genre === "landscape" ? [hour.weather.visibility] : []), hour.weather.cloudTotal,
          hour.weather.precipitation, hour.weather.precipitationProbability, hour.weather.windSpeed,
          hour.weather.windGust, hour.weather.weatherCode, hour.air.referenceAqi].flatMap((metric) => metric.sourceIds)) }];
    });
  });
}

/** P6.3: exact reason SET equality; worst slice score survives merging. */
export function mergeScoredWindows(slices: ScoredWindow[], now: string | number): ScoredWindow[] {
  const merged: ScoredWindow[] = [];
  for (const slice of [...slices].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const previous = merged.at(-1);
    const codes = unique(slice.reasonCodes).sort();
    if (previous && Date.parse(previous.end) === Date.parse(slice.start) &&
      Date.parse(slice.end) - Date.parse(previous.start) <= 2 * 3600000 &&
      JSON.stringify(unique(previous.reasonCodes).sort()) === JSON.stringify(codes)) {
      previous.end = slice.end;
      previous.score = Math.min(previous.score, slice.score);
      previous.status = windowStatus(previous.start, previous.end, now);
      previous.reasons = unique([...previous.reasons, ...slice.reasons]);
      previous.limitations = unique([...previous.limitations, ...slice.limitations]);
      previous.sourceIds = unique([...previous.sourceIds, ...slice.sourceIds]);
    } else merged.push({ ...slice, reasonCodes: codes, status: windowStatus(slice.start, slice.end, now),
      reasons: [...slice.reasons], limitations: [...slice.limitations], sourceIds: [...slice.sourceIds] });
  }
  return merged;
}

export function selectRecommendedWindows(windows: ScoredWindow[], now: string | number): ScoredWindow[] {
  const current = toEpoch(now);
  const eligible = windows.filter((window) => window.score >= 50 && Date.parse(window.end) > current)
    .map((window) => ({ ...window, start: shanghaiIso(Math.max(Date.parse(window.start), current)),
      status: windowStatus(window.start, window.end, now) as RecommendedWindow["status"] }))
    .filter((window) => Date.parse(window.end) - Date.parse(window.start) >= 15 * 60000)
    .sort((a, b) => b.score - a.score || Date.parse(a.start) - Date.parse(b.start));
  const selected: ScoredWindow[] = [];
  for (const window of eligible) {
    if (selected.every((other) => Date.parse(window.end) <= Date.parse(other.start) || Date.parse(window.start) >= Date.parse(other.end))) {
      selected.push(window);
      if (selected.length === 3) break;
    }
  }
  return selected;
}
export function publicWindow(window: ScoredWindow): RecommendedWindow {
  return { start: window.start, end: window.end, status: window.status, reasons: window.reasons,
    reasonCodes: window.reasonCodes, limitations: window.limitations, sourceIds: window.sourceIds };
}
```

### A06. src/domain/photography/sunset.ts

[查看当前源码](../src/domain/photography/sunset.ts) · SHA-256 `4c3c80d0a5c662111059ee9dfd7cc7099b083203aea5ea950c601a2cdbf60000`

```ts
import type { NormalizedDay } from "../normalization";
import { SOURCE_IDS } from "../normalization";
import { toEpoch } from "../time";
import type { Opportunity, SolarEvents } from "../types";
import { hasConflict, metricLimitations, present, unique } from "./shared";

export const SUNSET_LIMITATION = "只看了头顶附近的云，西边远处有没有云缝、地平线有没有遮挡，要到现场看。";
/** Internal uncalibrated components, exposed for threshold regression tests only. */
export function scoreSunsetConditions(low: number, mid: number, high: number, visibility: number, rain: number) {
  const T = Math.max(mid, high);
  const cloudScore = T < 10 ? 0 : T < 30 ? 15 : T <= 70 ? 35 : T <= 90 ? 25 : 10;
  const lowScore = low <= 20 ? 35 : low <= 40 ? 25 : low <= 65 ? 10 : 0;
  const visibilityScore = visibility >= 20000 ? 20 : visibility >= 10000 ? 15 : visibility >= 5000 ? 5 : 0;
  const rainScore = rain <= 0.1 ? 10 : rain <= 0.5 ? 5 : 0;
  const score = cloudScore + lowScore + visibilityScore + rainScore;
  const level = (score < 20 ? 1 : score < 40 ? 2 : score < 60 ? 3 : score < 80 ? 4 : 5) as 1 | 2 | 3 | 4 | 5;
  return { T, cloudScore, lowScore, visibilityScore, rainScore, score, level };
}
function sunsetSummary(T: number, low: number, rain: number, level: number): string {
  if (rain >= 1) return "日落前后在下雨，晚霞基本没戏。";
  if (low >= 80) return "低云很厚，夕阳照不进来，晚霞基本没戏。";
  if (T > 90) return level >= 3 ? "高处的云铺满了天、低处没什么云；西边地平线要是有缝，整片云底可能被染红，没缝就会很暗。"
    : "天上几乎全是厚云，夕阳照不进来。";
  if (T < 10) return "天很干净，但没有能被染色的云，日落会比较素。";
  return level >= 4 ? "高处有云、低处不挡光，傍晚有机会出晚霞。" : level === 3 ? "云的条件一般，晚霞有一点机会。" : "云的条件不太好，晚霞机会不大。";
}
/** P6.4: strict primary inputs, ordered caps, independent unknown state. */
export function assessSunsetOpportunity(day: NormalizedDay, solar: SolarEvents, now: string | number): Opportunity {
  const current = toEpoch(now);
  const targetTime = solar.sunset;
  const limitations = [SUNSET_LIMITATION,
    ...(targetTime && current >= Date.parse(targetTime) ? ["今天的日落已经过去，这里是当时的条件。"] : [])];
  const unknown = (reason: string): Opportunity => ({ status: "unknown", level: null, confidence: null,
    label: "暂时判断不了", targetTime, reasons: [reason], limitations, sourceIds: [] });
  if (!targetTime || !Number.isFinite(Date.parse(targetTime))) return unknown("今天的日落时间算不出来。");
  const sunset = Date.parse(targetTime);
  const hour = day.hours.find((item) => Date.parse(item.start) <= sunset && sunset < Date.parse(item.end));
  const primary = day.sources.find((source) => source.id === SOURCE_IDS.weather);
  if (!hour || !primary || !["ok", "stale"].includes(primary.status) || primary.fetchedAt === null ||
    current - Date.parse(primary.fetchedAt) > 3 * 3600000 || primary.validFrom === null || primary.validTo === null ||
    Date.parse(primary.validFrom) > Date.parse(hour.start) || Date.parse(primary.validTo) < Date.parse(hour.end)) {
    return unknown("日落那一小时的天气预报太旧或没有覆盖到，暂时判断不了。");
  }
  const w = hour.primaryWeather;
  const metrics = [w.cloudLow, w.cloudMid, w.cloudHigh, w.visibility, w.precipitation];
  if (metrics.some((metric) => !present(metric))) return unknown("日落那一小时缺少云、能见度或降水的预报，暂时判断不了。");
  const [low, mid, high, visibility, rain] = metrics.map((metric) => metric.value!);
  const { T, cloudScore, lowScore, visibilityScore, level: baseLevel } = scoreSunsetConditions(low, mid, high, visibility, rain);
  let level = baseLevel;
  const reasons = [
    T < 10 ? "高处几乎没有云，天上没有能被夕阳染色的云。" : T > 90 ? `高处的云几乎铺满（约 ${T}%），${low <= 40 ? "要靠西边地平线的缝把光漏进来" : "光不容易透过来"}。`
      : `高处有约 ${T}% 的云，${cloudScore >= 25 ? "有足够的云能被夕阳染色" : "能被染色的云不多"}。`,
    low >= 80 ? `低云很厚（约 ${low}%），夕阳多半照不进来。` : `低云约 ${low}%，${lowScore >= 25 ? "不太挡光" : "可能挡住夕阳"}。`,
    `能见度约 ${(visibility / 1000).toFixed(visibility >= 10000 ? 0 : 1)} 公里，${visibilityScore >= 15 ? "空气通透" : "远处偏灰，颜色会淡一些"}。`,
    rain > 0.1 ? `日落前后有雨（约 ${Math.round(rain * 10) / 10} 毫米/小时），颜色会被冲淡。` : "日落前后基本不下雨。"];
  if (T < 10 || low >= 80 || rain >= 1) {
    level = Math.min(level, 2) as typeof level;
  }
  // A stale enum can conceal conflict: normalization keeps the latter in notes.
  const conflict = [hour.weather.cloudTotal, hour.weather.precipitation].some(hasConflict);
  const stale = primary.status === "stale" || metrics.some((metric) => metric.state === "stale");
  if (conflict || stale) {
    level = Math.min(level, 3) as typeof level;
    reasons.push(...(conflict ? ["两家天气预报对日落时的云和雨说法不一，这个判断要打折扣。"] : []),
      ...(stale ? ["日落时的预报是早些时候存下的，这个判断要打折扣。"] : []));
  }
  reasons.unshift(sunsetSummary(T, low, rain, level));
  return { status: "assessed", level, label: ["很低", "偏低", "一般", "较高", "很高"][level - 1],
    targetTime, confidence: conflict || stale ? "low" : "medium", reasons,
    limitations: unique([...limitations, ...metricLimitations([...metrics, hour.weather.cloudTotal, hour.weather.precipitation])]),
    sourceIds: unique([...metrics.flatMap((metric) => metric.sourceIds),
      ...(conflict ? [hour.weather.cloudTotal, hour.weather.precipitation].flatMap((metric) =>
        [...metric.sourceIds, ...(metric.alternatives ?? []).map((alternative) => alternative.sourceId)]) : [])]) };
}
```

### A07. src/content/advice.ts

[查看当前源码](../src/content/advice.ts) · SHA-256 `512d2225571b6568e9fcb7978e0d8e3c1813f074bd1e05cb75bba37f6255b9d8`

```ts
import type { NormalizedDay } from "../domain/normalization";
import type { Genre, GenreAdvice, Location, Opportunity, SolarEvents } from "../domain/types";
import { assessLight } from "../domain/photography/light";
import { createScoredSlices, mergeScoredWindows, publicWindow, selectRecommendedWindows } from "../domain/photography/windows";
import { assessHourRisks } from "../domain/photography/risks";
import { hasConflict, metricLimitations, present, rangeLabel, timeLabel, unique } from "../domain/photography/shared";
import { toEpoch } from "../domain/time";
import { suggestFilm } from "./film-types";
import { distanceText } from "./interpret/levels";

const GENRE_HINT: Record<Genre, string> = {
  landscape: "先看远处是否清楚，再用云和地形拉开层次",
  portrait: "让人物侧对或背对光，避免脸上出现浓重的影子",
  street: "找一处有光影的街角，等行人走进光里",
};
const FIELD_NAMES: Record<string, string> = { cloudTotal: "云量", windSpeed: "风", precipitation: "降水", weatherCode: "天气类型", visibility: "能见度" };

/** P6.3/P6.5: copy is derived from this genre's actual windows and field availability. */
export function createGenreAdvice(day: NormalizedDay, solar: SolarEvents, location: Location,
  genre: Genre, now: string | number, sunset: Opportunity): GenreAdvice {
  const current = toEpoch(now);
  const all = mergeScoredWindows(createScoredSlices(day, solar, location, genre, now), now);
  const recommended = selectRecommendedWindows(all, now);
  const future = all.filter((window) => Date.parse(window.end) > current);
  const representative = recommended[0] ?? future[0];
  const hourAt = (epoch: number) => day.hours.find((item) => Date.parse(item.start) <= epoch && epoch < Date.parse(item.end));
  const hour = representative ? hourAt(Date.parse(representative.start)) : undefined;
  const light = hour && representative ? assessLight(Date.parse(representative.start), location, hour.weather.cloudTotal, solar) : null;
  const upcoming = day.hours.filter((item) => Date.parse(item.end) > current);
  // Without a window, describe the next daylight hour (or now) instead of declaring visibility unknown.
  const daylight = upcoming.find((item) => {
    const mid = (Date.parse(item.start) + Date.parse(item.end)) / 2;
    return solar.sunrise !== null && solar.sunset !== null && mid > Date.parse(solar.sunrise) && mid < Date.parse(solar.sunset);
  });
  const lookHour = hour ?? daylight ?? upcoming[0] ?? day.hours.at(-1);
  const last = all.at(-1);
  const timing = recommended.length
    ? `${recommended[0].status === "current" ? `现在到 ${timeLabel(recommended[0].end)} 就是好时段` : `最值得拍的时间是 ${rangeLabel(recommended[0])}`}；${GENRE_HINT[genre]}。`
    : future.length ? `今天剩下的时间条件一般，${rangeLabel(future[0])} 可以试试，但别抱太大期望。`
    : last ? `今天适合拍的时间已经过去（最后一段是 ${rangeLabel(last)}）。`
    : "缺少云量、降水等预报，或者白天都有风雨风险，今天排不出具体时间。";
  const riskNotes = day.hours.flatMap((item) => assessHourRisks(item));
  const risks = unique(riskNotes.map((risk) =>
    `${rangeLabel(risk)}${Date.parse(risk.end) <= current ? "（已经过去）" : ""}：${risk.message}`));
  const missingFields = ["cloudTotal", "windSpeed", "precipitation", "weatherCode", ...(genre === "landscape" ? ["visibility"] : [])]
    .filter((name) => upcoming.some((item) => !present(item.weather[name as keyof typeof item.weather])));
  // A complete short first sentence fits the printed page; full facts stay below it.
  const firstRisk = riskNotes.find((risk) => Date.parse(risk.end) > current) ?? riskNotes[0];
  const shortLimit = firstRisk
    ? `${rangeLabel(firstRisk)}：${{ thunderstorm: "有雷雨", "heavy-rain": "雨势大", "strong-wind": "风很大", "air-quality": "空气差" }[firstRisk.code]}，${Date.parse(firstRisk.end) <= current ? "已经过去" : firstRisk.code === "air-quality" ? "户外别久留" : "户外停拍"}。`
    : missingFields.length ? "部分小时缺预报，已跳过这些时间。"
    : upcoming.some((item) => Object.values(item.weather).some((metric) => metric.state === "stale")) ? "部分预报是早些时候存下的，留意云雨变化。"
    : upcoming.some((item) => Object.values(item.weather).some(hasConflict)) ? "两家预报有分歧，拍前再看云雨变化。"
    : "时段按逐小时预报挑选，留意云雨变化。";
  const limitations = unique([shortLimit, ...risks, ...all.flatMap((window) => window.limitations),
    ...(missingFields.length ? [`接下来有几个小时缺少${missingFields.map((name) => FIELD_NAMES[name]).join("、")}预报，这些时间没有参与挑选。`] : []),
    ...(upcoming.some((item) => !present(item.air.referenceAqi)) && !all.length ? ["接下来有几个小时没有空气质量预报。"] : []),
  ]);
  const visibility = lookHour?.weather.visibility;
  const rain = lookHour?.weather.precipitation;
  const wind = lookHour?.weather.windSpeed;
  const sunsetPassed = solar.sunset !== null && Date.parse(solar.sunset) <= current;
  const opportunities = genre === "landscape" ? [
    visibility && present(visibility)
      ? visibility.value >= 10000 ? `能见度约 ${distanceText(visibility.value)}，远景清楚，可以用云和地形拉出前后层次。`
        : `能见度约 ${distanceText(visibility.value)}，远处发灰，适合拍近处的轮廓和雾里的层次。`
      : "这段时间没有能见度预报，先看远处清不清楚，再决定拍远还是拍近。",
    sunset.status === "assessed" ? sunsetPassed ? `今天的日落已经过去，当时出晚霞的机会${sunset.label}。` : `晚霞机会${sunset.label}，日落前后留意西边的天空。`
      : "晚霞暂时判断不了，不建议专门为它等。",
  ] : genre === "portrait" ? [
    light?.character === "diffuse" ? "柔光让人物脸上受光均匀，选个简洁的背景，注意眼睛够不够亮。"
      : light?.phase === "golden" ? "太阳很低，可以让人物背对太阳拍逆光轮廓，注意脸别太暗。"
      : "按实际光向安排人物朝向；阳光太硬就找树荫或楼影，天暗了让人物站稳。",
    wind && present(wind) && wind.value > 3 ? "有风，人物的头发和衣服会乱，拍摄和等待时间都短一点。" : "风不大，人物站得住；冷热要看现场。",
  ] : [
    light?.character === "direct" ? "阳光下街上的楼影和行人影子很清楚，找一条光带，等人走进去。"
      : light?.character === "variable" ? "云一开一合，街面忽明忽暗，等人和光斑凑到一起再按快门。"
      : "光线柔和或天色偏暗，可以多拍街上的招牌、色彩和人物关系，手持注意拿稳。",
    rain && present(rain) && rain.value > 0.1 ? "有雨，找有遮挡的骑楼或屋檐，拍街面的倒影和打伞的人。" : "如果街面是湿的，可以拍路面的反光。",
  ];
  const alternatives = genre === "landscape" ? ["远处看不清，就拍近处纹理和雾感。", "遇到雷雨、大风或大雨，取消户外安排。"]
    : genre === "portrait" ? ["阳光太硬就转到楼影或树荫下。", "天气不好就改去有遮挡、允许拍摄的室内，或者改天再拍。"]
    : ["不适合久走的话，就找有遮挡、允许拍摄的地方。", "雨停后确认路面不滑，再去拍地面反光。"];
  const stable = Boolean(hour && ![hour.weather.cloudTotal, hour.weather.precipitation, hour.weather.windSpeed]
    .some((metric) => metric.state === "stale" || hasConflict(metric)) && present(hour.weather.precipitation) && hour.weather.precipitation.value <= 0.1);
  return { genre, allWindows: all.map(publicWindow), recommendedWindows: recommended.map(publicWindow), timing,
    light: light ? `${rangeLabel(representative!)}：${light.phase === "blue" ? "蓝调时刻，天空深蓝、光很暗。"
      : light.phase === "golden" ? light.character === "diffuse" ? "黄金时刻，但厚云遮光，影子淡。" : light.character === "variable" ? "黄金时刻，云隙让暖光忽明忽暗。" : "黄金时刻，光偏暖、影子长。"
      : light.character === "direct" ? light.altitude! > 30 ? "阳光直射，反差强、影子浓。" : "阳光从侧面来，影子长。"
      : light.character === "diffuse" ? "厚云形成柔光，影子淡。" : light.character === "variable" ? "云时开时合，等云缝里漏下的光。" : "云量预报缺失，光线软硬还不清楚。"}` : "今天没有能挑出来的时段，光线情况可以看「光线时刻」。",
    opportunities, limitations: unique([...limitations, ...(hour ? metricLimitations(Object.values(hour.weather)) : [])]),
    alternatives, film: suggestFilm(genre, light, stable) };
}
```

### A08. src/content/film-types.ts

[查看当前源码](../src/content/film-types.ts) · SHA-256 `8e5f626610943a8a424dfedfc2f987cf977335a4a8ae4714849f36dffda9350b`

```ts
import type { Genre, GenreAdvice, LightAssessment } from "../domain/types";

/** P6.5: generic style choices tied to light, without exposure measurements or brands. */
export function suggestFilm(genre: Genre, light: LightAssessment | null, stable: boolean): GenreAdvice["film"] {
  const caveat = "也可以在数码相机上套用类似的色彩和颗粒风格。";
  if (genre === "street" && light?.character === "direct" && light.altitude !== null && light.altitude > 30) {
    return { type: "黑白负片", sensitivity: "中感", reason: "阳光硬、影子浓，黑白能把街头的明暗和线条拍得更有力量。", caveat };
  }
  if (light?.phase === "day" && light.character === "direct" && stable) {
    return genre === "landscape" ? { type: "彩色反转片", sensitivity: "低感",
      reason: "光线明亮又稳定，反转片颗粒细、颜色浓，蓝天和远山会很鲜明。", caveat: `反转片宽容度小，亮处和暗处差太多会丢细节，测光要仔细。${caveat}` }
      : { type: "彩色负片", sensitivity: "低感", reason: "光线明亮又稳定，低感负片颗粒细、肤色柔和。", caveat };
  }
  return { type: "彩色负片", sensitivity: genre === "street" || light?.phase === "blue" ? "较高感" : "中感",
    reason: light ? "阴天或光线偏暗时，负片宽容度大，颗粒感能让灰调更有质感；手持记得拿稳。"
      : "光线情况还不清楚，先用宽容度大的中感负片，到现场再调整。", caveat };
}
```

### A09. src/content/interpret/levels.ts

[查看当前源码](../src/content/interpret/levels.ts) · SHA-256 `189d0224a584d56c2960010fb61e9cfb700f54fd05a13723fe91eb402d756830`

```ts
import type { Hour, LightAssessment, Metric } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { shanghaiIso } from "../../domain/time";

export type Reading = { label: string; detail: string; key: string };
export type ShortReading = Reading & { short: string };

const round1 = (value: number) => Math.round(value * 10) / 10;
const trimZero = (value: number) => String(round1(value)).replace(/\.0$/, "");

export function distanceText(meters: number): string {
  if (meters >= 10000) return `${Math.round(meters / 1000)} 公里`;
  if (meters >= 1000) return `${trimZero(meters / 1000)} 公里`;
  if (meters < 100) return "不到 100 米";
  return `${Math.round(meters / 100) * 100} 米`;
}
export function rainAmountText(mm: number): string {
  return mm > 0 && mm < 0.1 ? "不到 0.1 毫米/小时" : `约 ${trimZero(mm)} 毫米/小时`;
}
export const BEARINGS = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"] as const;
export function bearingName(degrees: number): string {
  return BEARINGS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

/** GB/T 28591-2012 Beaufort upper bounds in m/s, compared after rounding to 0.1. */
const WIND_UPPER = [0.2, 1.5, 3.3, 5.4, 7.9, 10.7, 13.8, 17.1, 20.7, 24.4, 28.4, 32.6];
export function windLevel(speed: number): number {
  const value = round1(speed);
  const index = WIND_UPPER.findIndex((upper) => value <= upper);
  return index === -1 ? 12 : index;
}
const WIND_EFFECT = [
  "几乎无风，水面倒影和长曝光都很稳",
  "几乎无风，水面倒影和长曝光都很稳",
  "微微有风，树叶轻动，拍摄基本不受影响",
  "树叶细枝不停摇动，头发和衣角会乱",
  "能吹起纸片和灰尘，三脚架长曝光容易抖",
  "小树跟着摇，三脚架要挂重物，手持也不太稳",
  "大树枝摇晃，撑伞困难，器材注意防倒",
  "迎风走路吃力，不建议架三脚架",
];
export function windEffect(level: number): string {
  return level >= 8 ? "户外有危险，别在空旷处、海边或高处拍" : WIND_EFFECT[level];
}
export function windReading(speed: Metric<number>, gust: Metric<number>, from: Metric<number>,
  temperature?: Metric<number>, humidity?: Metric<number>): ShortReading {
  const short = [present(gust) ? `阵风 ${windLevel(gust.value)} 级` : "",
    temperature && present(temperature) ? `${Math.round(temperature.value)}°C` : "",
    humidity && present(humidity) ? `湿度 ${Math.round(humidity.value)}%` : ""].filter(Boolean).join(" · ");
  if (!present(speed)) return { label: "风力不明", detail: "这一小时没有风的预报。", key: "unknown", short };
  const level = windLevel(speed.value);
  const direction = present(from) && level >= 2 ? `${bearingName(from.value)}风 ` : "";
  const gustLevel = present(gust) ? windLevel(gust.value) : null;
  const gustText = gustLevel !== null && gustLevel > level ? `，阵风可到 ${gustLevel} 级` : "";
  return { label: level <= 1 ? "几乎无风" : `${direction}${level} 级`, key: `w${level}`,
    detail: `${windEffect(level)}${gustText}。`, short };
}

/** GB/T 28592-2012 one-hour classes. */
export type RainClass = "none" | "trace" | "light" | "moderate" | "heavy" | "storm";
export const RAIN_ORDER: RainClass[] = ["none", "trace", "light", "moderate", "heavy", "storm"];
export function rainClass(mm: number): RainClass {
  const value = round1(mm);
  return mm <= 0 ? "none" : value < 0.1 ? "trace" : value <= 1.5 ? "light" : value <= 6.9 ? "moderate" : value <= 14.9 ? "heavy" : "storm";
}
export const RAIN_NAMES: Record<RainClass, string> = {
  none: "无雨", trace: "零星雨点", light: "小雨", moderate: "中雨", heavy: "大雨", storm: "暴雨",
};
const RAIN_EFFECT: Record<RainClass, string> = {
  none: "", trace: "地面可能微湿", light: "撑把伞就行，镜头记得擦水",
  moderate: "相机要套防雨罩，地面积水能拍倒影", heavy: "户外很难拍，别在低洼处停留", storm: "别出门拍摄",
};
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
export function rainReading(amount: Metric<number>, chance: Metric<number>, code: Metric<number>): Reading {
  if (!present(amount)) return { label: "雨情不明", detail: "这一小时没有降水预报。", key: "unknown" };
  const kind = rainClass(amount.value);
  const chanceText = present(chance) ? `下雨可能 ${Math.round(chance.value)}%` : "";
  if (kind !== "none" && present(code) && SNOW_CODES.has(code.value)) {
    return { label: "下雪", key: "snow", detail: `降水${rainAmountText(amount.value)}（按融化后的水量算），注意防滑和电池保暖。` };
  }
  if (kind === "none") {
    const detail = !present(chance) ? "预报这一小时不下雨。" : chance.value < 20 ? "基本不会下雨。"
      : chance.value < 50 ? `可能飘点雨（${chanceText}）。` : `雨随时可能落下（${chanceText}），带上伞。`;
    return { label: "无雨", key: "none", detail };
  }
  return { label: RAIN_NAMES[kind], key: kind,
    detail: `${rainAmountText(amount.value)}，${RAIN_EFFECT[kind]}${chanceText ? `（${chanceText}）` : ""}。` };
}

export type SkyKey = "clear" | "partly" | "cloudy" | "overcast" | "fog" | "drizzle" | "rain" | "showers" | "snow" | "sleet" | "thunder" | "unknown";
/** Ordered from most to least weather-significant, for picking a period's dominant sky. */
export const SKY_SEVERITY: SkyKey[] = ["thunder", "snow", "sleet", "rain", "showers", "drizzle", "fog", "overcast", "cloudy", "partly", "clear", "unknown"];
export const SKY_NAMES: Record<SkyKey, string> = {
  clear: "晴", partly: "少云", cloudy: "多云", overcast: "阴", fog: "雾", drizzle: "毛毛雨",
  rain: "雨", showers: "阵雨", snow: "雪", sleet: "冻雨", thunder: "雷雨", unknown: "天气不明",
};
export function skyKey(code: Metric<number>, cloud: Metric<number>): SkyKey {
  if (present(code)) {
    const c = code.value;
    if ([95, 96, 97, 99].includes(c)) return "thunder";
    if (SNOW_CODES.has(c)) return "snow";
    if ([56, 57, 66, 67].includes(c)) return "sleet";
    if ([80, 81, 82].includes(c)) return "showers";
    if ([61, 63, 65].includes(c)) return "rain";
    if ([51, 53, 55].includes(c)) return "drizzle";
    if ([45, 48].includes(c)) return "fog";
    if (c === 3) return "overcast";
    if (c === 2) return "cloudy";
    if (c === 1) return "partly";
    if (c === 0) return "clear";
  }
  if (!present(cloud)) return "unknown";
  return cloud.value <= 20 ? "clear" : cloud.value <= 50 ? "partly" : cloud.value < 85 ? "cloudy" : "overcast";
}
const SKY_EFFECT: Record<SkyKey, string> = {
  clear: "天空干净，有太阳时影子清楚", partly: "大部分时候能见到太阳，偶尔有云飘过",
  cloudy: "云一阵一阵，光线时亮时暗", overcast: "云铺满了天空，光很平、没有影子",
  fog: "远处被雾吞掉，适合拍朦胧感", drizzle: "细雨若有若无，镜头前要常擦",
  rain: "下着雨，户外要做好防水", showers: "雨来得快去得也快，可以等雨停的空档",
  snow: "正在下雪，画面会变干净，注意保暖", sleet: "冻雨，路面和台阶会结冰，出门很危险",
  thunder: "有雷电，别在空旷处和高处停留", unknown: "没有天气类型和云量的预报",
};
export function skyReading(code: Metric<number>, cloud: Metric<number>): Reading {
  const key = skyKey(code, cloud);
  const cloudText = present(cloud) && key !== "unknown" ? `云量约 ${Math.round(cloud.value)}%，` : "";
  return { label: SKY_NAMES[key], key, detail: `${cloudText}${SKY_EFFECT[key]}。` };
}

export function visibilityReading(visibility: Metric<number>): Reading {
  if (!present(visibility)) return { label: "远景不明", key: "unknown", detail: "这一小时没有能见度预报，远处清不清楚要到现场看。" };
  const m = visibility.value, far = distanceText(m);
  if (m >= 20000) return { label: "很通透", key: "clear-far", detail: `能见度约 ${far}，远山和天际线都清楚。` };
  if (m >= 10000) return { label: "通透", key: "clear", detail: `能见度约 ${far}，远景清楚，层次拉得开。` };
  if (m >= 5000) return { label: "远处发灰", key: "hazy", detail: `能见度约 ${far}，再远就开始发灰，远景层次变浅。` };
  if (m >= 1000) return { label: "朦胧", key: "misty", detail: `能见度约 ${far}，稍远一点就灰蒙蒙的，适合拍近景和朦胧氛围。` };
  return { label: "有雾", key: "fog", detail: `能见度只有约 ${far}，适合拍雾里的树和建筑剪影。` };
}

/** US EPA AQI categories in Chinese; never mixed with China's AQI names or colours. */
const AIR_LEVELS = [
  { upper: 50, label: "良好", key: "good", effect: "可以放心在户外久待" },
  { upper: 100, label: "中等", key: "moderate", effect: "大多数人不受影响" },
  { upper: 150, label: "对敏感人群不健康", key: "sensitive", effect: "老人、孩子和呼吸道敏感的人少在户外待" },
  { upper: 200, label: "不健康", key: "unhealthy", effect: "户外尽量缩短停留，可以戴口罩" },
  { upper: 300, label: "非常不健康", key: "very-unhealthy", effect: "别在户外久留" },
  { upper: Infinity, label: "有害", key: "hazardous", effect: "尽量待在室内" },
] as const;
export function airLevel(aqi: number) { return AIR_LEVELS.find((level) => Math.round(aqi) <= level.upper)!; }
export function airReading(aqi: Metric<number>): Reading {
  if (!present(aqi)) return { label: "空气不明", key: "unknown", detail: "这一小时没有空气质量预报。" };
  const level = airLevel(aqi.value);
  return { label: `空气${level.label}`, key: level.key,
    detail: `美国标准 AQI ${Math.round(aqi.value)}，${level.effect}。空气好坏和远处清不清楚是两回事。` };
}

function lightDescription(light: LightAssessment): Reading {
  const morning = light.azimuth !== null && light.azimuth < 180;
  if (light.phase === "night") return { label: "天黑", key: "night", detail: "太阳在地平线下，没有自然光了，可以拍灯光和夜景。" };
  if (light.phase === "blue") return { label: "蓝调时刻", key: "blue",
    detail: `${morning ? "太阳快升起" : "太阳刚落下"}，天空是深蓝色，${morning ? "城市灯光还没灭" : "城市灯光刚亮"}；光很暗，相机要拿稳。` };
  if (light.phase === "golden") return { label: "黄金时刻", key: "golden",
    detail: light.character === "diffuse" ? "太阳很低，本该是暖光长影，但云很厚，暖色可能透不出来。"
      : light.altitude !== null && light.altitude < 0 ? `${morning ? "太阳还没露头，天边已经亮了" : "太阳刚沉下去，天边还有余光"}。`
      : "太阳很低，光偏暖、影子长，是一天里最好看的光。" };
  if (light.phase === "day") {
    if (light.character === "direct") return light.altitude !== null && light.altitude > 30
      ? { label: "硬光", key: "hard", detail: "阳光直射，明暗分明，人脸和物体下面会有浓重的影子。" }
      : { label: "斜射阳光", key: "low-sun", detail: "阳光斜着照过来，有立体感，影子拉得比较长。" };
    if (light.character === "diffuse") return { label: "柔光", key: "soft", detail: "云层像一块柔光罩，光线均匀、影子很淡，适合人像和细节。" };
    if (light.character === "variable") return { label: "忽明忽暗", key: "mixed", detail: "云时开时合，光线说变就变，可以等云缝里漏下来的光。" };
    return { label: "白天", key: "day", detail: "没有云量预报，光是软是硬要到现场看。" };
  }
  return { label: "光线不明", key: "unknown", detail: "这一小时的太阳位置暂时算不出来。" };
}

export function lightReading(light: LightAssessment): ShortReading {
  const reading = lightDescription(light);
  return { ...reading, short: reading.detail.match(/^[^。！？]*[。！？]?/)![0] };
}

/** Hour context is explicitly Beijing time, independent of the host timezone. */
export function sunPositionReading(light: LightAssessment, hourStart?: string | number): Reading {
  if (light.azimuth === null || light.altitude === null) {
    return { label: "太阳位置算不出来", detail: "这一小时的太阳位置暂时算不出来。", key: "unknown" };
  }
  const morning = hourStart === undefined ? light.azimuth < 180 : Number(shanghaiIso(hourStart).slice(11, 13)) < 12;
  const position = light.altitude >= 0 ? `离地平线 ${trimZero(light.altitude)}°`
    : light.altitude >= -6 ? morning ? "快日出了" : "刚落山，天还亮"
      : morning ? "还没出来" : "已落山";
  return { label: `${bearingName(light.azimuth)} · ${position}`,
    detail: `方位 ${trimZero(light.azimuth)}°，高度 ${trimZero(light.altitude)}°。`,
    key: light.altitude >= 0 ? "above-horizon" : morning ? "before-sunrise" : "after-sunset" };
}

export function temperatureReading(temperature: Metric<number>, humidity: Metric<number>): Reading {
  if (!present(temperature)) return { label: "气温不明", key: "unknown",
    detail: present(humidity) ? `湿度 ${Math.round(humidity.value)}%，没有气温预报。` : "这一小时没有气温预报。" };
  const humid = present(humidity) ? humidity.value >= 90 ? `湿度 ${Math.round(humidity.value)}%，空气很潮，从冷处进暖处镜头容易起雾。`
    : `湿度 ${Math.round(humidity.value)}%。` : "没有湿度预报。";
  return { label: `${Math.round(temperature.value)}°C`, key: "temperature", detail: humid };
}

export function hourReadings(hour: Hour) {
  const w = hour.weather;
  return { sky: skyReading(w.weatherCode, w.cloudTotal), rain: rainReading(w.precipitation, w.precipitationProbability, w.weatherCode),
    wind: windReading(w.windSpeed, w.windGust, w.windFrom, w.temperature, w.humidity), visibility: visibilityReading(w.visibility),
    air: airReading(hour.air.referenceAqi), light: lightReading(hour.light), sun: sunPositionReading(hour.light, hour.start),
    temperature: temperatureReading(w.temperature, w.humidity) };
}
export type HourReadings = ReturnType<typeof hourReadings>;
```

### A10. src/content/interpret/periods.ts

[查看当前源码](../src/content/interpret/periods.ts) · SHA-256 `d2498eb62cf384f940a831392dc894d55365659c14d42c7288142fb83e22e5f6`

```ts
import type { Hour, SolarEvents } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { windowStatus } from "../../domain/time";
import { HOUR_MS } from "../../domain/schemas/primitives";
import type { HourReadings, RainClass, Reading, SkyKey } from "./levels";
import { RAIN_NAMES, RAIN_ORDER, SKY_NAMES, SKY_SEVERITY, rainClass, windLevel } from "./levels";

export const PERIOD_NAMES = ["天亮前", "清晨", "上午", "下午", "傍晚", "入夜"] as const;
export type PeriodName = typeof PERIOD_NAMES[number];
const FIXED = [0, 5, 8, 12, 17, 19, 24];

/** Fractional Beijing-time hour of an instant within the target day. */
export const dayHour = (dayStart: number, instant: string) => (Date.parse(instant) - dayStart) / HOUR_MS;

/** Boundaries follow the sun, so a place where the sun sets after 19:30 is not called "evening" at 17:00. */
export function periodBoundaries(dayStart: number, solar: SolarEvents): number[] {
  if (!solar.sunrise || !solar.sunset) return FIXED;
  const rise = dayHour(dayStart, solar.sunrise), set = dayHour(dayStart, solar.sunset);
  const raw = [0,
    Math.round(solar.morningBlue ? dayHour(dayStart, solar.morningBlue.start) : rise - 0.5),
    Math.round(rise + 2), Math.round((rise + set) / 2), Math.round(set - 1.5),
    Math.round(solar.eveningBlue ? dayHour(dayStart, solar.eveningBlue.end) : set + 0.5), 24];
  return raw.map((value, index) => index === 0 ? 0 : index === raw.length - 1 ? 24 : Math.min(24, Math.max(0, value)))
    .map((value, index, all) => Math.max(value, ...all.slice(0, index)));
}

export type RainState = RainClass | "unknown";
export function hourRain(hour: Hour): RainState {
  return present(hour.weather.precipitation) ? rainClass(hour.weather.precipitation.value) : "unknown";
}
export const wet = (state: RainState) => state !== "unknown" && RAIN_ORDER.indexOf(state) >= RAIN_ORDER.indexOf("light");
export const WET_SKIES: SkyKey[] = ["thunder", "snow", "sleet", "rain", "showers", "drizzle"];

export function dominantSky(readings: HourReadings[]): SkyKey {
  const counts = new Map<SkyKey, number>();
  readings.forEach((reading) => counts.set(reading.sky.key as SkyKey, (counts.get(reading.sky.key as SkyKey) ?? 0) + 1));
  const known = [...counts].filter(([key]) => key !== "unknown");
  if (!known.length) return "unknown";
  return known.sort((a, b) => b[1] - a[1] || SKY_SEVERITY.indexOf(a[0]) - SKY_SEVERITY.indexOf(b[0]))[0][0];
}
export function maxRain(hours: Hour[]): RainState {
  const known = hours.map(hourRain).filter((state): state is RainClass => state !== "unknown");
  return known.length ? known.reduce((a, b) => RAIN_ORDER.indexOf(b) > RAIN_ORDER.indexOf(a) ? b : a) : "unknown";
}

/** The word used when a stretch of the day is described in one breath. */
export function conditionPhrase(sky: SkyKey, rain: RainState): string {
  if (sky === "thunder" || sky === "snow" || sky === "sleet") return SKY_NAMES[sky];
  if (wet(rain)) return sky === "showers" ? "阵雨" : RAIN_NAMES[rain as RainClass];
  return SKY_NAMES[sky === "showers" || sky === "rain" || sky === "drizzle" ? "drizzle" : sky];
}

export type Period = {
  name: PeriodName; start: string; end: string; status: "past" | "current" | "future";
  sky: Reading; temperature: { min: number; max: number } | null; summary: string;
};
export function createPeriods(hours: Hour[], readings: HourReadings[], solar: SolarEvents, now: string | number): Period[] {
  const dayStart = Date.parse(hours[0].start);
  const bounds = periodBoundaries(dayStart, solar);
  return PERIOD_NAMES.flatMap((name, index) => {
    const from = bounds[index], to = bounds[index + 1];
    if (to <= from) return [];
    const slice = hours.slice(from, to), sliceReadings = readings.slice(from, to);
    const sky = dominantSky(sliceReadings);
    const rain = maxRain(slice);
    const temperatures = slice.map((hour) => hour.weather.temperature).filter(present).map((metric) => metric.value);
    const winds = slice.map((hour) => hour.weather.windSpeed).filter(present).map((metric) => windLevel(metric.value));
    const wind = winds.length ? Math.max(...winds) : null;
    const phrase = conditionPhrase(sky, rain);
    const rainPart = wet(rain) && !phrase.includes("雨") && !phrase.includes("雪") ? `，有${RAIN_NAMES[rain as RainClass]}` : "";
    const windPart = wind !== null && wind >= 4 ? `，风 ${wind} 级` : "";
    const sample = sliceReadings.find((reading) => reading.sky.key === sky) ?? sliceReadings[0];
    return [{ name, start: slice[0].start, end: slice.at(-1)!.end, status: windowStatus(slice[0].start, slice.at(-1)!.end, now),
      sky: { label: SKY_NAMES[sky], key: sky, detail: sample.sky.detail },
      temperature: temperatures.length ? { min: Math.round(Math.min(...temperatures)), max: Math.round(Math.max(...temperatures)) } : null,
      summary: sky === "unknown" && rain === "unknown" ? "没有天气预报" : `${phrase}${rainPart}${windPart}` }];
  });
}

/** "上午阴，下午转小雨，傍晚转中雨" — consecutive periods with the same condition are merged. */
export function weatherLine(periods: Period[], hours: Hour[], readings: HourReadings[]): string {
  const dayStart = Date.parse(hours[0].start);
  const phrases = periods.map((period) => {
    const from = Math.round(dayHour(dayStart, period.start)), to = Math.round(dayHour(dayStart, period.end));
    return conditionPhrase(dominantSky(readings.slice(from, to)), maxRain(hours.slice(from, to)));
  });
  const groups: { names: PeriodName[]; phrase: string }[] = [];
  phrases.forEach((phrase, index) => {
    const last = groups.at(-1);
    if (last && last.phrase === phrase) last.names.push(periods[index].name);
    else groups.push({ names: [periods[index].name], phrase });
  });
  if (groups.length === 1) return `全天${groups[0].phrase}`;
  return groups.map((group, index) => `${group.names.length === 1 ? group.names[0] : `${group.names[0]}到${group.names.at(-1)}`}${index ? "转" : ""}${group.phrase}`).join("，");
}
```

### A11. src/content/interpret/risks.ts

[查看当前源码](../src/content/interpret/risks.ts) · SHA-256 `2b04dadf2d20218265293a40e2bb3a046ad67f675bbd10ee34235616e0ec7a26`

```ts
import type { Hour, RiskNote } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { windowStatus } from "../../domain/time";
import { airLevel, rainAmountText, windLevel } from "./levels";
import { dayHour } from "./periods";

export type RiskCode = RiskNote["code"];
export type InterpretedRisk = { start: string; end: string; code: RiskCode; status: "past" | "current" | "future"; text: string };

/** "16 时" / "16–17 时" / "22 时到午夜", with hour labels inclusive. */
export function hourSpan(dayStart: number, start: string, end: string): string {
  const from = Math.round(dayHour(dayStart, start)), to = Math.round(dayHour(dayStart, end));
  if (from <= 0 && to >= 24) return "全天";
  if (to >= 24 && to - from > 1) return `${from} 时到午夜`;
  return to - from <= 1 ? `${from} 时` : `${from}–${to - 1} 时`;
}

const SUFFIX: Record<RiskCode, string> = {
  thunderstorm: "，别在空旷处和高处停留",
  "heavy-rain": "，这段时间别安排户外拍摄",
  "strong-wind": "，别架三脚架，注意高处坠物",
  "air-quality": "，户外别久留",
};

function riskBody(code: RiskCode, span: string, hours: Hour[]): string {
  const values = (pick: (hour: Hour) => number | null) => hours.map(pick).filter((value): value is number => value !== null);
  if (code === "thunderstorm") return `${span}可能有雷雨`;
  if (code === "heavy-rain") {
    const rain = values((hour) => present(hour.weather.precipitation) ? hour.weather.precipitation.value : null);
    const peak = rain.length ? Math.max(...rain) : 0;
    return peak >= 5 ? `${span}雨势较大（最大${rainAmountText(peak)}）` : `${span}可能有较大的雨`;
  }
  if (code === "strong-wind") {
    const levels = values((hour) => Math.max(present(hour.weather.windSpeed) ? windLevel(hour.weather.windSpeed.value) : 0,
      present(hour.weather.windGust) ? windLevel(hour.weather.windGust.value) : 0));
    const peak = levels.length ? Math.max(...levels) : 0;
    return peak >= 8 ? `${span}风很大（最大 ${peak} 级）` : `${span}可能起大风`;
  }
  const aqi = values((hour) => present(hour.air.referenceAqi) ? hour.air.referenceAqi.value : null);
  const peak = aqi.length ? Math.round(Math.max(...aqi)) : 0;
  return peak >= 151 ? `${span}空气${airLevel(peak).label}（美国标准 AQI 最高 ${peak}）` : `${span}空气可能变差`;
}

/** Consecutive hours with the same hazard become one note; upcoming hazards first, air last. */
export function groupRisks(hours: Hour[], now: string | number): InterpretedRisk[] {
  const dayStart = Date.parse(hours[0].start);
  const groups: { code: RiskCode; hours: Hour[] }[] = [];
  const codes: RiskCode[] = ["thunderstorm", "heavy-rain", "strong-wind", "air-quality"];
  for (const code of codes) {
    hours.forEach((hour, index) => {
      if (!hour.risks.some((risk) => risk.code === code)) return;
      const last = groups.at(-1);
      if (last && last.code === code && hours.indexOf(last.hours.at(-1)!) === index - 1) last.hours.push(hour);
      else groups.push({ code, hours: [hour] });
    });
  }
  return groups.map(({ code, hours: slice }): InterpretedRisk => {
    const start = slice[0].start, end = slice.at(-1)!.end;
    const status = windowStatus(start, end, now);
    const body = riskBody(code, hourSpan(dayStart, start, end), slice);
    return { start, end, code, status, text: `${body}${status === "past" ? "，已经过去" : SUFFIX[code]}` };
  }).sort((a, b) => Number(a.status === "past") - Number(b.status === "past") ||
    Number(a.code === "air-quality") - Number(b.code === "air-quality") || Date.parse(a.start) - Date.parse(b.start));
}
```

### A12. src/content/interpret/genres.ts

[查看当前源码](../src/content/interpret/genres.ts) · SHA-256 `6ef72740fe299c71222dccfc2fc9dc5601e94560c95057713d98ec7035453667`

```ts
import type { Genre, GenreAdvice, Hour, RecommendedWindow, SolarEvents } from "../../domain/types";
import { timeLabel } from "../../domain/photography/shared";
import { toEpoch } from "../../domain/time";
import type { HourReadings } from "./levels";
import { hourRain, wet } from "./periods";

export const GENRE_NAMES: Record<Genre, string> = { landscape: "风光", portrait: "人像", street: "街拍" };
export type GenreStatus = "now" | "upcoming" | "maybe" | "passed" | "none";
export type GenreLine = { status: GenreStatus; when: string; line: string };

const LINES: Record<Genre, Record<string, string>> = {
  landscape: { golden: "太阳低，云和远山有层次", blue: "天空深蓝，适合拍城市天际线", hard: "阳光足，远景清楚",
    "low-sun": "斜射阳光让地形有立体感", soft: "光线平，适合拍近景细节和色彩", mixed: "云影在地面移动，可以等光漏下来",
    day: "到现场看看光再决定拍远还是拍近" },
  portrait: { golden: "暖光从侧后方照来，轮廓好看", blue: "天色好看，人物要靠补光", hard: "光很硬，找树荫或楼影拍",
    "low-sun": "斜射光有立体感，注意别让人眯眼", soft: "柔光均匀，肤色干净", mixed: "光说变就变，抓云缝透光的瞬间",
    day: "到现场看看光向再安排人物朝向" },
  street: { golden: "长影子和暖光，街景有戏", blue: "灯刚亮，天还是蓝的", hard: "楼影切出强烈明暗",
    "low-sun": "斜阳拉长行人的影子", soft: "光线平和，多留意色彩和人物关系", mixed: "街面忽明忽暗，等人走进光里",
    day: "边走边看，留意光和人的关系" },
};

export const rangeText = (window: Pick<RecommendedWindow, "start" | "end">) => `${timeLabel(window.start)}–${timeLabel(window.end)}`;
export function whenText(window: RecommendedWindow): string {
  return window.status === "current" ? `现在到 ${timeLabel(window.end)}` : rangeText(window);
}

function hourOf(hours: Hour[], instant: string) {
  const epoch = Date.parse(instant);
  return hours.findIndex((hour) => Date.parse(hour.start) <= epoch && epoch < Date.parse(hour.end));
}
/** The window's own phase code wins over the hour midpoint, so a 17:00–17:20 golden slice is still called golden. */
export function windowLightKey(window: RecommendedWindow, readings: HourReadings[], hours: Hour[]): string {
  const phase = window.reasonCodes.find((code) => code.startsWith("phase:"))?.slice(6);
  if (phase === "golden" || phase === "blue") return phase;
  const index = hourOf(hours, window.start);
  const key = index >= 0 ? readings[index].light.key : "day";
  return ["hard", "low-sun", "soft", "mixed"].includes(key) ? key : "day";
}

function limitingFactors(window: RecommendedWindow, genre: Genre): string {
  const codes = new Set(window.reasonCodes);
  const factors = [codes.has("D0") ? "有雨" : codes.has("D1") ? "可能下雨" : "",
    codes.has("W0") ? "风大" : codes.has("W1") && genre !== "street" ? "有风" : "",
    codes.has("V0") ? "远处发灰" : "",
    codes.has(`${genre}:L0`) ? "光线不讨喜" : codes.has(`${genre}:L1`) && genre === "landscape" ? "光线一般" : ""].filter(Boolean);
  return factors.length ? factors.slice(0, 2).join("、") : "条件一般";
}

/** A slot the rules kept despite expected rain is worth a try, not worth heading out for. */
export const rainy = (window: RecommendedWindow) => window.reasonCodes.includes("D0");
export const showery = (window: RecommendedWindow) => window.reasonCodes.includes("D1");

export function eveningOver(solar: SolarEvents, now: string | number): boolean {
  const current = toEpoch(now);
  const end = solar.eveningBlue?.end ?? (solar.sunset ? new Date(Date.parse(solar.sunset) + 1800000).toISOString() : null);
  return end !== null && current >= Date.parse(end);
}

function nightLine(genre: Genre, rainAhead: boolean): string {
  if (genre === "landscape") return rainAhead ? "雨夜远景发灰，不如明早再看" : "可以拍城市夜景，记得带三脚架";
  if (genre === "portrait") return "天黑了，要靠路灯、橱窗或补光灯";
  return rainAhead ? "雨夜的灯光倒影值得一拍" : "夜里可以拍街灯和霓虹";
}

export function genreLine(genre: Genre, advice: GenreAdvice, hours: Hour[], readings: HourReadings[],
  solar: SolarEvents, now: string | number): GenreLine {
  const current = toEpoch(now);
  const best = [...advice.recommendedWindows].filter((window) => !rainy(window))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (best) return { status: best.status === "current" ? "now" : "upcoming", when: whenText(best),
    line: LINES[genre][windowLightKey(best, readings, hours)] };
  const future = advice.allWindows.filter((window) => Date.parse(window.end) > current);
  if (future.length) {
    const next = future[0];
    return { status: "maybe", when: whenText(next), line: `${limitingFactors(next, genre)}，可以试试，别抱太大期望` };
  }
  const rainAhead = hours.some((hour) => Date.parse(hour.end) > current && wet(hourRain(hour)));
  if (advice.allWindows.length) return { status: "passed", when: "今天已过",
    line: eveningOver(solar, now) ? nightLine(genre, rainAhead) : "今天剩下的时间不太适合" };
  const missing = hours.some((hour) => Date.parse(hour.end) > current && readings[hours.indexOf(hour)].sky.key === "unknown");
  const risky = hours.some((hour) => hour.risks.some((risk) => risk.code !== "air-quality"));
  return { status: "none", when: "今天不推荐",
    line: missing ? "缺少云和雨的预报，排不出时间" : risky ? "白天有风雨风险，户外先放一放"
      : eveningOver(solar, now) ? nightLine(genre, rainAhead) : "今天没有合适的自然光" };
}
```

### A13. src/content/interpret/verdict.ts

[查看当前源码](../src/content/interpret/verdict.ts) · SHA-256 `68bb4232b6daf0434fe7414ad72d88f14677dc7099af72e8dc422797ece0fd30`

```ts
import type { Genre, GenreAdvice, Hour, Opportunity, RecommendedWindow, SolarEvents, Source } from "../../domain/types";
import { SOURCE_IDS } from "../../domain/normalization";
import { present, timeLabel } from "../../domain/photography/shared";
import { toEpoch } from "../../domain/time";
import type { HourReadings, RainClass, SkyKey } from "./levels";
import { RAIN_NAMES, RAIN_ORDER, rainAmountText } from "./levels";
import type { Period, PeriodName } from "./periods";
import type { RainState } from "./periods";
import { WET_SKIES, dayHour, dominantSky, hourRain, maxRain, wet } from "./periods";
import type { InterpretedRisk } from "./risks";
import { hourSpan } from "./risks";
import { GENRE_NAMES, eveningOver, rainy, showery, whenText, windowLightKey } from "./genres";

export type Tone = "go" | "maybe" | "poor" | "done" | "unknown";
export const HEADLINE_MAX = 28;
const GENRES: Genre[] = ["landscape", "portrait", "street"];

type Context = {
  hours: Hour[]; readings: HourReadings[]; periods: Period[]; risks: InterpretedRisk[];
  advice: Record<Genre, GenreAdvice>; sunset: Opportunity; solar: SolarEvents; sources: Source[]; now: string | number;
};

const hasWeather = (readings: HourReadings[]) => readings.some((reading) => reading.sky.key !== "unknown" || reading.rain.key !== "unknown");
const nowIndex = (hours: Hour[], now: string | number) =>
  Math.min(24, Math.max(0, Math.floor(dayHour(Date.parse(hours[0].start), new Date(toEpoch(now)).toISOString()))));

function joinNames(names: PeriodName[], all: Period[]): string {
  const order = all.map((period) => period.name);
  const groups: PeriodName[][] = [];
  names.forEach((name) => {
    const last = groups.at(-1);
    if (last && order.indexOf(last.at(-1)!) === order.indexOf(name) - 1) last.push(name);
    else groups.push([name]);
  });
  return groups.map((group) => group.length === 1 ? group[0] : `${group[0]}到${group.at(-1)}`).join("和");
}
function periodHours(period: Period, hours: Hour[]): Hour[] {
  return hours.filter((hour) => Date.parse(hour.start) >= Date.parse(period.start) && Date.parse(hour.end) <= Date.parse(period.end));
}

/** "阴雨一整天，傍晚雨最大" — the shortest honest description of the whole day. */
export function dayLine(hours: Hour[], readings: HourReadings[], periods: Period[]): string {
  if (!hasWeather(readings)) return "天气预报暂缺";
  const daytime = periods.filter((period) => period.name !== "天亮前" && period.name !== "入夜").flatMap((period) => periodHours(period, hours));
  const known = (daytime.length ? daytime : hours).map(hourRain).filter((state) => state !== "unknown");
  const rainyShare = known.length ? known.filter(wet).length / known.length : 0;
  const thunder = readings.some((reading) => reading.sky.key === "thunder");
  const snow = readings.some((reading) => reading.sky.key === "snow");
  const peak = maxRain(hours);
  const wetPeriods = periods.filter((period) => wet(maxRain(periodHours(period, hours))));
  const peakPeriod = RAIN_ORDER.indexOf(peak as RainClass) >= RAIN_ORDER.indexOf("moderate") && wetPeriods.length > 1
    && periods.filter((period) => maxRain(periodHours(period, hours)) === peak).length === 1
    ? periods.find((period) => maxRain(periodHours(period, hours)) === peak) : undefined;
  const peakText = peakPeriod ? `，${peakPeriod.name}雨最大` : "";
  const wetWord = snow ? "雪" : thunder ? "雷雨" : "雨";
  if (rainyShare >= 0.7) return `${snow ? "雨雪" : thunder ? "雷雨" : "阴雨"}一整天${peakText}`;
  const drySky = dominantSky(readings.filter((reading) => !WET_SKIES.includes(reading.sky.key as SkyKey)));
  const dryText: Partial<Record<SkyKey, string>> = { clear: "天气晴好", partly: "晴到少云", cloudy: "多云", overcast: "阴天", fog: "有雾" };
  if (wetPeriods.length) return `${dryText[drySky] ?? "云多"}，${joinNames(wetPeriods.map((period) => period.name), periods)}有${wetWord}${peakText}`;
  return drySky === "overcast" ? "阴了一整天" : dryText[drySky] ?? "天气平稳";
}

function upcomingWindows(advice: Record<Genre, GenreAdvice>): { window: RecommendedWindow; genres: Genre[] }[] {
  const list = GENRES.flatMap((genre) => advice[genre].recommendedWindows.filter((window) => !rainy(window)).map((window) => ({ window, genre })));
  const byStart = new Map<string, { window: RecommendedWindow; genres: Genre[] }>();
  list.sort((a, b) => Date.parse(a.window.start) - Date.parse(b.window.start)).forEach(({ window, genre }) => {
    const overlap = [...byStart.values()].find((item) => Date.parse(item.window.start) < Date.parse(window.end) &&
      Date.parse(window.start) < Date.parse(item.window.end));
    if (overlap) { if (!overlap.genres.includes(genre)) overlap.genres.push(genre); }
    else byStart.set(window.start, { window, genres: [genre] });
  });
  return [...byStart.values()];
}
const genreList = (genres: Genre[]) => genres.length === 3 ? "风光、人像、街拍" : genres.map((genre) => GENRE_NAMES[genre]).join("和");

export function decideTone(context: Context): Tone {
  const { readings, risks, advice, solar, now } = context;
  if (!hasWeather(readings)) return "unknown";
  if (risks.some((risk) => risk.status !== "past" && risk.code !== "air-quality")) return "poor";
  if (eveningOver(solar, now)) return "done";
  if (upcomingWindows(advice).length) return "go";
  const current = toEpoch(now);
  if (GENRES.some((genre) => advice[genre].allWindows.some((window) => Date.parse(window.end) > current))) return "maybe";
  return "poor";
}

const fit = (prefix: string, rest: string) => `${prefix}${rest}`.length <= HEADLINE_MAX ? `${prefix}${rest}` : rest.replace(/^[，；]/, "");

export function headline(tone: Tone, context: Context, line: string): string {
  const { risks, advice } = context;
  if (tone === "unknown") return "今天的天气预报暂时拿不到";
  const risk = risks.find((item) => item.status !== "past" && item.code !== "air-quality");
  if (risk) {
    const span = hourSpan(Date.parse(context.hours[0].start), risk.start, risk.end);
    return risk.code === "thunderstorm" ? `${span}有雷雨，户外拍摄先放一放`
      : risk.code === "heavy-rain" ? `${span}雨势较大，别安排户外拍摄` : `${span}风很大，户外拍摄注意安全`;
  }
  if (tone === "done") return `${line}；天黑了，自然光拍摄告一段落`.length <= HEADLINE_MAX
    ? `${line}；天黑了，自然光拍摄告一段落` : "天黑了，今天的自然光拍摄告一段落";
  if (tone === "go") {
    const first = upcomingWindows(advice)[0].window;
    if (showery(first)) return fit(line, first.status === "current" ? "，带上伞现在就能拍" : `，带上伞，${timeLabel(first.start)} 前后可以拍`);
    return fit(line, first.status === "current" ? "，现在出门正好" : `，${timeLabel(first.start)} 前后最值得出门`);
  }
  if (tone === "maybe") return fit(line, "，条件一般，可以挑时间试试");
  return fit(line, "，今天不太适合在户外久拍");
}

function lightPhrase(readings: HourReadings[], hours: Hour[]): string {
  const day = readings.filter((reading) => ["soft", "hard", "low-sun", "mixed"].includes(reading.light.key));
  if (!day.length) return "";
  const counts = new Map<string, number>();
  day.forEach((reading) => counts.set(reading.light.key, (counts.get(reading.light.key) ?? 0) + 1));
  const key = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  if (key === "soft") {
    const clouds = hours.filter((_, index) => readings[index].light.key === "soft").map((hour) => hour.weather.cloudTotal)
      .filter(present).map((metric) => metric.value);
    const thick = clouds.length && clouds.reduce((a, b) => a + b, 0) / clouds.length >= 90;
    return thick ? "云层厚到几乎不透光，白天一直是灰白的柔光" : "云比较多，白天光线柔和、影子淡";
  }
  return key === "mixed" ? "云时多时少，白天光线忽明忽暗" : "阳光充足，白天光线硬、影子清楚";
}
function sunsetPhrase(sunset: Opportunity, now: string | number): string {
  if (sunset.status === "unknown" || sunset.level === null) return "晚霞暂时判断不了";
  const passed = sunset.targetTime !== null && toEpoch(now) >= Date.parse(sunset.targetTime);
  if (passed) return sunset.level >= 4 ? "傍晚本来很有出晚霞的条件" : sunset.level === 3 ? "傍晚有一点出晚霞的条件" : "傍晚没什么出晚霞的条件";
  return sunset.level >= 4 ? "傍晚有机会出晚霞" : sunset.level === 3 ? "晚霞有一点机会" : sunset.level === 2 ? "晚霞机会不大" : "晚霞基本没戏";
}
const LIGHT_GLOSS: Record<string, string> = {
  golden: "，那时太阳低、光偏暖", blue: "，那时天空深蓝、灯刚亮", soft: "，光线柔和均匀",
  hard: "，阳光足、明暗分明", "low-sun": "，阳光斜照、有立体感", mixed: "，云缝里会漏下光来", day: "",
};
const RISK_TIP: Record<string, string> = {
  thunderstorm: "打雷时别在空旷处、水边和高处停留，器材也别架在高处。",
  "heavy-rain": "雨大的时候待在室内，等雨小了再出门。",
  "strong-wind": "风大时别架三脚架，远离广告牌和大树。",
};

export function lead(tone: Tone, context: Context): string {
  const { hours, readings, risks, advice, sunset, now } = context;
  if (tone === "unknown") return "暂时拿不到天气预报，云、雨、风都没法判断。日出日落和光线时刻是算出来的，照常可用；天气部分请稍后刷新。";
  const first = [lightPhrase(readings, hours), sunsetPhrase(sunset, now)].filter(Boolean).join("，");
  const current = toEpoch(now);
  const ahead = hours.filter((hour) => Date.parse(hour.end) > current);
  const rainAhead = maxRain(ahead.filter((hour) => wet(hourRain(hour))));
  const risk = risks.find((item) => item.status !== "past" && item.code !== "air-quality");
  let action: string;
  if (risk) action = RISK_TIP[risk.code];
  else if (tone === "go") {
    const { window, genres } = upcomingWindows(advice)[0];
    action = `${whenText(window)}，拍${genreList(genres)}都合适${LIGHT_GLOSS[windowLightKey(window, readings, hours)]}${showery(window) ? "，可能飘点雨，带上伞" : ""}。`;
  } else if (tone === "maybe") action = wet(rainAhead) ? "接下来还有雨，想拍就挑雨小的时候，找有遮挡的地方拍近景和雨天的细节。"
    : "今天剩下的时间条件一般，可以挑个时段试试，但别抱太大期望。";
  else if (tone === "done") action = ahead.some((hour) => wet(hourRain(hour)) && snowing(hour))
    ? "夜里还会下雪，想拍可以去路灯下拍飘雪，注意防滑和电池保暖。"
    : wet(rainAhead) ? `夜里还有${RAIN_NAMES[rainAhead as RainClass]}，想拍可以去有遮挡的街边，拍灯光和湿地面的倒影。`
    : "夜里天气平稳，可以拍城市灯光和夜景。";
  else action = wet(rainAhead) ? "想拍可以找有遮挡的地方，拍近景和雨天的细节。" : "想拍可以找有遮挡的地方，拍近景和细节。";
  return `${first ? `${first}。` : ""}${action}`;
}

const SNOW = new Set([71, 73, 75, 77, 85, 86]);
const snowing = (hour: Hour) => present(hour.weather.weatherCode) && SNOW.has(hour.weather.weatherCode.value);
/** Snow is named as snow; its amount is melted water, so the rain classes stay out of it. */
function fall(hour: Hour, state: RainState) { return snowing(hour) ? "雪" : RAIN_NAMES[state as RainClass]; }
function rainChange(hours: Hour[], start: number): string | null {
  if (start >= 24) return null;
  const states = hours.map(hourRain);
  const now = states[start];
  if (now === "unknown") return null;
  for (let index = start + 1; index < 24; index += 1) {
    const next = states[index];
    if (next === "unknown") continue;
    const amount = hours[index].weather.precipitation.value ?? 0;
    if (!wet(now) && wet(next)) return snowing(hours[index]) ? `${index} 时起开始下雪` : `${index} 时起开始下${RAIN_NAMES[next as RainClass]}（${rainAmountText(amount)}）`;
    if (wet(now) && !wet(next)) return `${index} 时前后${snowing(hours[start]) ? "雪" : "雨"}停`;
    if (wet(now) && !snowing(hours[index]) && RAIN_ORDER.indexOf(next) > RAIN_ORDER.indexOf(now) && RAIN_ORDER.indexOf(next) >= RAIN_ORDER.indexOf("moderate")) {
      return `${index} 时前后雨变大，转${RAIN_NAMES[next as RainClass]}（${rainAmountText(amount)}）`;
    }
  }
  return wet(now) ? `${fall(hours[start], now)}会一直下到午夜，出门${snowing(hours[start]) ? "注意防滑" : "带伞"}` : null;
}

export function nextUp(tone: Tone, context: Context): string[] {
  const { hours, risks, advice, sunset, now } = context;
  if (tone === "unknown") return ["天气预报恢复后，这里会列出接下来要留意的变化。"];
  const items = risks.filter((risk) => risk.status !== "past").slice(0, 2).map((risk) => risk.text);
  const rain = rainChange(hours, nowIndex(hours, now));
  if (rain) items.push(rain);
  const window = upcomingWindows(advice)[0];
  if (window) items.push(`${whenText(window.window)} 适合拍${genreList(window.genres)}`);
  if (sunset.targetTime && toEpoch(now) < Date.parse(sunset.targetTime)) {
    items.push(`日落 ${timeLabel(sunset.targetTime)}，${sunset.level === null ? "晚霞暂时判断不了" : `晚霞机会${sunset.label}`}`);
  }
  return items.length ? items.slice(0, 3) : ["今天剩下的时间不会下雨，也没有需要特别留意的变化。"];
}

const FIELD_NAMES: [keyof Hour["weather"], string][] = [
  ["temperature", "气温"], ["precipitation", "降水"], ["cloudTotal", "云量"], ["windSpeed", "风"], ["visibility", "能见度"],
];
/** One plain sentence about what is missing or weaker than usual; null when nothing is. */
export function dataNote(context: Context): string | null {
  const { hours, sources, now } = context;
  const status = (id: string) => sources.find((source) => source.id === id)?.status;
  const notes: string[] = [];
  if (status(SOURCE_IDS.weather) === "failed") notes.push("主要天气预报暂时连不上");
  const crosscheck = status(SOURCE_IDS.crosscheck);
  if (crosscheck === "failed" || crosscheck === "disabled") notes.push("这份预报只来自一家天气模型，没有经过第二家核对");
  const air = status(SOURCE_IDS.air);
  if (air === "failed" || air === "disabled") notes.push("空气质量预报暂时拿不到");
  if (sources.some((source) => source.status === "stale")) notes.push("部分数据是早些时候存下的");
  const current = toEpoch(now);
  const ahead = hours.filter((hour) => Date.parse(hour.end) > current);
  const missing = FIELD_NAMES.filter(([name]) => ahead.some((hour) => !present(hour.weather[name] as Hour["weather"]["temperature"])))
    .map(([, label]) => label);
  if (missing.length && status(SOURCE_IDS.weather) !== "failed") notes.push(`接下来有几个小时缺${missing.join("、")}预报`);
  return notes.length ? notes.join("；") : null;
}
```

### A14. src/content/interpret/sentences.ts

[查看当前源码](../src/content/interpret/sentences.ts) · SHA-256 `79ca4b2e8a9c64dff548da9a524a693815c56e13e2db766343428477abf7cd03`

```ts
import type { Genre, GenreAdvice, Hour, RiskNote } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { GENRE_NAMES, rainy } from "./genres";
import { windEffect, windLevel, type HourReadings } from "./levels";

const RISK_TEXT: Record<RiskNote["code"], string> = {
  thunderstorm: "可能有雷雨，别在空旷处和高处停留",
  "heavy-rain": "雨势较大，别安排户外拍摄",
  "strong-wind": "风很大，别架三脚架，注意高处坠物",
  "air-quality": "空气较差，户外别久留",
};
const RISK_ORDER: RiskNote["code"][] = ["thunderstorm", "heavy-rain", "strong-wind", "air-quality"];
const GENRES: Genre[] = ["landscape", "portrait", "street"];

function overlaps(hour: Hour, range: { start: string; end: string }): boolean {
  return Date.parse(range.start) < Date.parse(hour.end) && Date.parse(hour.start) < Date.parse(range.end);
}

/** Describes existing readings and rule results; does not score or create recommendations. */
export function hourSentence(readings: HourReadings, hour: Hour, risks: RiskNote[] = hour.risks,
  advice?: Record<Genre, GenreAdvice>): string[] {
  const { sky, rain, temperature, wind, visibility, light } = readings;
  const missingWeather = sky.key === "unknown" && rain.key === "unknown";
  const precipitationSky = ["rain", "drizzle", "showers", "snow", "sleet", "thunder"].includes(sky.key);
  const weather = missingWeather ? "这一小时没有天气和降水预报"
    // Weather type and hourly accumulation have different sampling contexts.
    : precipitationSky && rain.key === "none" ? sky.label
    : rain.key !== "none" && rain.key !== "unknown" && ["rain", "drizzle", "snow"].includes(sky.key) ? rain.label
    : sky.label === rain.label ? sky.label : `${sky.label}，${rain.label}`;
  const first = `${weather}，${temperature.key === "unknown" ? "气温也没有预报" : `${missingWeather ? "气温 " : ""}${temperature.label}`}。`;
  const w = hour.weather;
  const average = present(w.windSpeed) ? windLevel(w.windSpeed.value) : null;
  const gust = present(w.windGust) ? windLevel(w.windGust.value) : null;
  const windy = (average !== null && average >= 3) || (gust !== null && gust >= 3);
  const windDetail = gust !== null && gust >= 3 && (average === null || gust > average)
    ? `阵风 ${gust} 级，${windEffect(gust)}。` : wind.detail;
  const second = windy ? windDetail
    : present(w.visibility) && w.visibility.value < 10000 ? visibility.detail : light.short;
  const sentences = [first, second];
  const active = risks.filter((risk) => overlaps(hour, risk));
  const codes = RISK_ORDER.filter((code) => active.some((risk) => risk.code === code));
  if (codes.length) sentences.push(`这一小时${codes.map((code) => RISK_TEXT[code]).join("；")}。`);
  else if (advice) {
    const genres = GENRES.filter((genre) => advice[genre].recommendedWindows.some((range) => !rainy(range) && overlaps(hour, range)));
    if (genres.length) sentences.push(`这是今天最值得拍${genres.map((genre) => GENRE_NAMES[genre]).join("、")}的时间。`);
  }
  return sentences;
}
```

### A15. src/content/interpret/marks.ts

[查看当前源码](../src/content/interpret/marks.ts) · SHA-256 `cdeb9fbd2974a9d454340d680533006585e0b9f8fd6dd47f004c0ad6a6525998`

```ts
import type { Genre, GenreAdvice, Hour, RiskNote } from "../../domain/types";
import { windowStatus } from "../../domain/time";
import { GENRE_NAMES, rainy } from "./genres";

const GENRES: Genre[] = ["landscape", "portrait", "street"];
const RISK_LABELS: Record<RiskNote["code"], string> = {
  thunderstorm: "可能有雷雨", "heavy-rain": "雨势较大",
  "strong-wind": "风很大", "air-quality": "空气较差，户外别久留",
};
const overlaps = (hour: Hour, range: { start: string; end: string }) =>
  Math.max(Date.parse(hour.start), Date.parse(range.start)) < Math.min(Date.parse(hour.end), Date.parse(range.end));

/** Marks only existing recommendations and risks; never scores or infers new conditions. */
export function hourMarks(hour: Hour, advice: Record<Genre, GenreAdvice>, now: string | number): { timing: "past" | "current" | "future"; recommendation: string | null; risks: string[] } {
  const genres = GENRES.filter((genre) => advice[genre].recommendedWindows.some((range) => !rainy(range) && overlaps(hour, range)));
  return {
    timing: windowStatus(hour.start, hour.end, now),
    recommendation: genres.length ? `好时段 · ${genres.map((genre) => GENRE_NAMES[genre]).join("、")}` : null,
    risks: (Object.keys(RISK_LABELS) as RiskNote["code"][])
      .filter((code) => hour.risks.some((risk) => risk.code === code && overlaps(hour, risk)))
      .map((code) => RISK_LABELS[code]),
  };
}
```

### A16. src/content/interpret/devices.ts

[查看当前源码](../src/content/interpret/devices.ts) · SHA-256 `6e7c7a866bf7fcb43cb6ea4c185e1cb734ef5d0a6b5aaa9376f64caf0577e4cb`

```ts
import type { Hour, Metric, SolarEvents } from "../../domain/types";
import { hasConflict, present } from "../../domain/photography/shared";
import { bearingName, rainAmountText, skyReading, windEffect, windLevel, type HourReadings } from "./levels";

const number = (value: number) => String(Math.round(value * 10) / 10);
const degrees = (value: number) => `${number(value)}°`;
const percent = (value: number) => `${number(value)}%`;
const temperature = (value: number) => `${number(value)}°C`;
const wind = (value: number) => `${windLevel(value)} 级`;
const direction = (value: number) => `${bearingName(value)}风`;
const distance = (value: number) => value > 0 && value < 100 ? "不到 0.1 公里" : `${number(value / 1000)} 公里`;
const pollution = (value: number) => `${number(value)} μg/m³`;
const aqi = (value: number) => `美国标准 AQI ${number(value)}`;

/** Wording only: these bands never feed photography scores or weather classification. */
export function cloudLayerText(name: string, value: number): string {
  return `${name}${value < 25 ? "少" : value <= 75 ? "有一些" : "很多"}（${percent(value)}）`;
}

type Entry = { name: string; metric: Metric<number>; format: (value: number) => string; missing: string };
function entry(name: string, metric: Metric<number>, format: Entry["format"], missing = `这一小时没有${name}预报。`): Entry {
  return { name, metric, format, missing };
}
function fields(entries: Entry[]) {
  return entries.map(({ name, metric, format }) => ({ name, value: present(metric) ? format(metric.value) : "—" }));
}
function notices(entries: Entry[]) {
  return entries.flatMap(({ name, metric, format, missing }) => {
    const result: string[] = [];
    if (!present(metric)) result.push(missing);
    if (metric.state === "stale") result.push(`${name}：这一项用的是早些时候存下的数据。`);
    if (hasConflict(metric) || (metric.alternatives?.length ?? 0) > 0) {
      const values = present(metric) ? [format(metric.value), ...(metric.alternatives ?? []).map((other) => format(other.value))] : [];
      const comparison = values.length > 1 ? `（一家说 ${values[0]}，另一家说 ${values.slice(1).join("、")}）` : "";
      result.push(`${name}：两家预报对这一项说法不一，参考价值打折${comparison}。`);
    }
    return result;
  });
}

/** Pure device explanations: independent fields keep AQI, distance and PM separate. */
export function deviceReadings(hour: Hour, readings: HourReadings, solar?: SolarEvents) {
  const w = hour.weather, a = hour.air, r = readings;
  const windEntries = [entry("平均风", w.windSpeed, wind, r.wind.detail), entry("阵风", w.windGust, wind),
    entry("风向", w.windFrom, direction), entry("气温", w.temperature, temperature, r.temperature.key === "unknown" ? "这一小时没有气温预报。" : r.temperature.detail),
    entry("湿度", w.humidity, percent)];
  const cloudEntries = ([['总云', w.cloudTotal], ['低云', w.cloudLow], ['中云', w.cloudMid], ['高云', w.cloudHigh]] as const)
    .map(([name, metric]) => entry(name, metric, (value) => cloudLayerText(name, value)));
  const weatherEntries = [entry("天色", w.weatherCode, (value) => skyReading({ ...w.weatherCode, value }, w.cloudTotal).label, r.sky.detail),
    entry("雨量", w.precipitation, rainAmountText, r.rain.detail), entry("降水概率", w.precipitationProbability, percent),
    entry("能见度", w.visibility, distance, r.visibility.detail), entry("空气", a.referenceAqi, aqi, r.air.detail),
    entry("PM2.5", a.pm25, pollution), entry("PM10", a.pm10, pollution)];
  const average = present(w.windSpeed) ? windLevel(w.windSpeed.value) : null;
  const gust = present(w.windGust) ? windLevel(w.windGust.value) : null;
  const windMeaning = gust !== null && gust >= 3 && (average === null || gust > average)
    ? [`阵风 ${gust} 级，${windEffect(gust)}。`] : [r.wind.detail];
  const sunMissing = r.sun.key === "unknown" ? [r.sun.detail] : [];
  if (solar) {
    const events = [["sunrise", "日出"], ["sunset", "日落"], ["morningGolden", "清晨黄金时刻"],
      ["eveningGolden", "傍晚黄金时刻"], ["morningBlue", "清晨蓝调时刻"], ["eveningBlue", "傍晚蓝调时刻"]] as const;
    const absent = events.filter(([key]) => solar[key] === null).map(([, name]) => name);
    if (absent.length) sunMissing.push(`今天的${absent.join("、")}暂时算不出来，时间先空着。`);
  }
  const precipitationSky = ["rain", "drizzle", "showers", "snow", "sleet", "thunder"].includes(r.sky.key);
  const weatherMeaning = precipitationSky && r.rain.key === "none" ? r.sky.detail : `${r.sky.detail}${r.rain.detail}`;
  const skyNotices = notices(weatherEntries.slice(0, 1));
  // A cloud-based sky remains useful when weather codes are missing, but its own
  // cloud provenance (including simultaneous stale/conflict) still matters.
  if (!present(w.weatherCode)) {
    skyNotices.splice(0, skyNotices.length, ...notices([entry("天色", w.cloudTotal, percent, r.sky.detail)]));
  } else if (present(w.cloudTotal)) {
    skyNotices.push(...notices([entry("总云", w.cloudTotal, percent)]));
  }
  return {
    wind: {
      fields: fields(windEntries.slice(1)), meaning: windMeaning, notices: notices(windEntries),
      reference: ["3 级发丝乱 / 4 级脚架抖 / 5 级起要压重"],
      trend: { value: average, key: r.wind.key, label: r.wind.label },
    },
    direction: {
      fields: [{ name: "方位", value: hour.light.azimuth === null ? "—" : degrees(hour.light.azimuth) },
        { name: "高度", value: hour.light.altitude === null ? "—" : degrees(hour.light.altitude) }],
      meaning: r.sun.key === "unknown" ? [r.sun.detail] : [r.sun.detail, "方位是太阳所在的方向，高度为 0° 时就在地平线上。"], notices: sunMissing, reference: [],
      trend: { value: hour.light.altitude, key: hour.light.altitude === null ? "unknown" : hour.light.altitude >= 0 ? "above" : "below", label: r.sun.label },
    },
    light: {
      fields: fields(cloudEntries), meaning: [r.light.detail], notices: [...(r.light.key === "unknown" ? [r.light.detail] : []), ...notices(cloudEntries)],
      reference: ["柔光：云层把阳光铺匀，影子很淡。", "硬光：阳光直射，明暗反差大，影子清楚。", "忽明忽暗：云一阵一阵遮住太阳，亮度会跟着变。"],
      trend: { value: r.light.key === "unknown" ? null : 1, key: r.light.key, label: r.light.label },
    },
    weather: {
      fields: [{ name: "天色", value: r.sky.label }, { name: "雨", value: `${r.rain.label} · ${present(w.precipitation) ? rainAmountText(w.precipitation.value) : "—"}` },
        ...fields(weatherEntries.slice(2)).map((field) => field.name === "能见度" ? { ...field, value: `${r.visibility.label} · ${field.value}` }
          : field.name === "空气" ? { ...field, value: `${r.air.label} · ${field.value}` } : field)],
      meaning: [weatherMeaning, `${r.visibility.detail}${r.air.detail}`],
      notices: [...skyNotices, ...notices(weatherEntries.slice(1))],
      reference: ["空气质量和能见度是两回事，空气差不等于看不远。"],
      trend: { value: r.sky.key === "unknown" ? null : 1, key: r.sky.key, label: r.sky.label },
    },
  };
}
```

### A17. src/content/interpret/index.ts

[查看当前源码](../src/content/interpret/index.ts) · SHA-256 `4e9b5cfb27d12b10404f6452bbf0c1af43570e0adddbc14f8df5922d01b809b8`

```ts
import type { Genre, GenreAdvice, Hour, Opportunity, SolarEvents, Source } from "../../domain/types";
import { timeLabel } from "../../domain/photography/shared";
import { toEpoch } from "../../domain/time";
import { deviceReadings } from "./devices";
import { genreLine } from "./genres";
import { hourReadings } from "./levels";
import { hourMarks } from "./marks";
import { createPeriods, weatherLine } from "./periods";
import { groupRisks } from "./risks";
import { hourSentence } from "./sentences";
import { dataNote, dayLine, decideTone, headline, lead, nextUp } from "./verdict";

export { GENRE_NAMES } from "./genres";
export { HEADLINE_MAX } from "./verdict";
export * from "./levels";
export { deviceReadings, cloudLayerText } from "./devices";
export { hourSentence } from "./sentences";
export { hourMarks } from "./marks";

export type InterpretationInput = {
  hours: Hour[]; solar: SolarEvents; advice: Record<Genre, GenreAdvice>;
  sunsetOpportunity: Opportunity; sources: Source[]; now: string | number;
};

function sunsetText(sunset: Opportunity, now: string | number) {
  const passed = sunset.targetTime !== null && toEpoch(now) >= Date.parse(sunset.targetTime);
  const reason = sunset.reasons[0] ?? "日落前后的云和雨暂时没有预报。";
  return {
    title: sunset.level === null ? "暂时判断不了" : `${sunset.level}/5 ${sunset.label}`,
    line: passed && sunset.targetTime ? `今天的日落（${timeLabel(sunset.targetTime)}）已经过去。${reason}` : reason,
  };
}

/** Pure: everything a reader needs to understand the day, derived only from public Briefing fields. */
export function createInterpretation({ hours, solar, advice, sunsetOpportunity, sources, now }: InterpretationInput) {
  toEpoch(now);
  const readings = hours.map(hourReadings);
  const periods = createPeriods(hours, readings, solar, now);
  const risks = groupRisks(hours, now);
  const context = { hours, readings, periods, risks, advice, sunset: sunsetOpportunity, solar, sources, now };
  const tone = decideTone(context);
  const line = dayLine(hours, readings, periods);
  return {
    tone, headline: headline(tone, context, line), lead: lead(tone, context),
    weatherLine: tone === "unknown" ? "天气预报暂缺" : weatherLine(periods, hours, readings),
    nextUp: nextUp(tone, context), risks, periods,
    hours: readings.map((reading, index) => ({ ...reading, marks: hourMarks(hours[index], advice, now), devices: deviceReadings(hours[index], reading, solar), sentences: hourSentence(reading, hours[index], hours[index].risks, advice) })),
    genres: {
      landscape: genreLine("landscape", advice.landscape, hours, readings, solar, now),
      portrait: genreLine("portrait", advice.portrait, hours, readings, solar, now),
      street: genreLine("street", advice.street, hours, readings, solar, now),
    },
    sunset: sunsetText(sunsetOpportunity, now),
    dataNote: dataNote(context),
  };
}
export type Interpretation = ReturnType<typeof createInterpretation>;
```

### A18. src/content/summary.ts

[查看当前源码](../src/content/summary.ts) · SHA-256 `92df822d25fcf85b470bc9c6d127aed8343393e819b6c8bce58b3aa9f1f755de`

```ts
import type { Hour, GenreAdvice, Summary } from "../domain/types";
import { hasConflict, present, rangeLabel, unique } from "../domain/photography/shared";
import type { Interpretation } from "./interpret";
import { GENRE_NAMES } from "./interpret";

const STATUS_WORD = { past: "已经过去", current: "现在", future: "接下来" } as const;

/** P6.5: risk-first; headline and changes come from the shared plain-language interpretation. */
export function createSummary(hours: Hour[], advice: Record<"landscape" | "portrait" | "street", GenreAdvice>,
  interpretation: Pick<Interpretation, "headline" | "periods">): Summary {
  const temperatures = hours.map((hour) => hour.weather.temperature).filter(present).map((metric) => metric.value);
  const changes = interpretation.periods.map((period) => `${period.name} ${rangeLabel(period)}（${STATUS_WORD[period.status]}）：${period.summary}${
    period.temperature ? `，${period.temperature.min === period.temperature.max ? period.temperature.min : `${period.temperature.min}–${period.temperature.max}`}°C` : ""}`);
  const opportunities = (["landscape", "portrait", "street"] as const).map((genre) => `${GENRE_NAMES[genre]}：${advice[genre].timing}`);
  const metrics = hours.flatMap((hour) => [...Object.values(hour.weather), ...Object.values(hour.air)]);
  const limitations = unique([
    ...(temperatures.length < 24 ? [`气温只有 ${temperatures.length}/24 小时有预报，最高最低温可能不完整。`] : []),
    ...(hours.some((hour) => !present(hour.air.referenceAqi)) ? ["有几个小时没有空气质量预报。"] : []),
    ...(hours.some((hour) => !present(hour.weather.visibility)) ? ["有几个小时没有能见度预报，远处清不清楚要到现场看。"] : []),
    ...(metrics.some((metric) => metric.state === "stale") ? ["部分预报是几小时前存下的旧缓存。"] : []),
    ...(metrics.some(hasConflict) ? ["两家天气预报有几个小时说法不一（有分歧），参考价值打折扣。"] : []),
  ]);
  return { headline: interpretation.headline, changes, opportunities, limitations,
    temperatureRange: { min: temperatures.length ? Math.min(...temperatures) : null,
      max: temperatures.length ? Math.max(...temperatures) : null, coveredHours: temperatures.length, totalHours: 24 } };
}
```

### A19. src/domain/photography/index.ts

[查看当前源码](../src/domain/photography/index.ts) · SHA-256 `3690a3095ba1b3a5a2a6f9ce0ce2e2cc061262d38fccf474c13dfd3ab4dc356d`

```ts
import type { NormalizedDay } from "../normalization";
import type { GenreAdvice, Hour, Location, SolarEvents } from "../types";
import { RULES_VERSION } from "../schemas";
import { toEpoch } from "../time";
import { createGenreAdvice } from "../../content/advice";
import { createSummary } from "../../content/summary";
import { createInterpretation } from "../../content/interpret";
import { assessLight } from "./light";
import { assessHourRisks } from "./risks";
import { assessSunsetOpportunity } from "./sunset";
import { GENRES } from "./windows";

export { assessLight, assessLightAtPosition } from "./light";
export { assessHourRisks, assessSourceRisks, excludesOutdoor } from "./risks";
export { assessSunsetOpportunity } from "./sunset";

/** T07 entry: no IO/implicit clock; returns existing Briefing fields, no internal scores. */
export function analyzePhotography(day: NormalizedDay, solar: SolarEvents, location: Location, now: string | number) {
  toEpoch(now);
  if (day.target.locationId !== location.id || day.target.latitude !== location.latitude || day.target.longitude !== location.longitude) {
    throw new RangeError("摄影规则地点与归一化目标不匹配");
  }
  const hours: Hour[] = day.hours.map((hour) => ({ start: hour.start, end: hour.end, weather: hour.weather, air: hour.air,
    light: assessLight((Date.parse(hour.start) + Date.parse(hour.end)) / 2, location, hour.weather.cloudTotal, solar),
    risks: assessHourRisks(hour) }));
  const sunsetOpportunity = assessSunsetOpportunity(day, solar, now);
  const advice = Object.fromEntries(GENRES.map((genre) => [genre,
    createGenreAdvice(day, solar, location, genre, now, sunsetOpportunity)])) as Record<typeof GENRES[number], GenreAdvice>;
  const interpretation = createInterpretation({ hours, solar, advice, sunsetOpportunity, sources: day.sources, now });
  return { rulesVersion: RULES_VERSION, hours, sunsetOpportunity, advice,
    summary: createSummary(hours, advice, interpretation), interpretation };
}
```

### A20. src/server/briefing-service/service.ts

[查看当前源码](../src/server/briefing-service/service.ts) · SHA-256 `4fbad1e7423eba530f68eff9e63472bec2a413b274ffe274b744367b1002663f`

```ts
import "server-only";
import { BriefingSchema, LocationSchema, SCHEMA_VERSION } from "../../domain/schemas";
import { normalizeSources } from "../../domain/normalization";
import type { SourceTarget } from "../../domain/normalization";
import { calculateSolarEvents } from "../../domain/solar";
import { analyzePhotography } from "../../domain/photography";
import { shanghaiDate, shanghaiDayBounds, shanghaiIso, toEpoch } from "../../domain/time";
import type { Briefing, Location, Source } from "../../domain/types";
import { LocationError } from "../http/errors";
import { parseLocationId } from "../providers/geocoding/adapter";
import type { LoadedSources } from "../source-loader";

export type BriefingResult = {
  status: 200 | 400 | 404 | 503;
  data: Briefing | null;
  error: { code: string; message: string } | null;
};
type Dependencies = {
  clock: () => number;
  resolveLocation: (id: string) => Promise<Location>;
  loadSources: (target: SourceTarget) => Promise<LoadedSources>;
};
const errors = {
  INVALID_LOCATION: { status: 400, message: "地点参数无效，请使用有效地点 ID。" },
  LOCATION_NOT_FOUND: { status: 404, message: "地点不存在或不在当前服务范围内，请选择所属城市。" },
  LOCATION_UNAVAILABLE: { status: 503, message: "地点服务暂时不可用，请稍后重试。" },
  WEATHER_UNAVAILABLE: { status: 503, message: "天气与空气数据暂不可用；太阳时段仅为天文计算。" },
  BRIEFING_UNAVAILABLE: { status: 503, message: "简报暂时不可用，请稍后重试。" },
} as const;
export function briefingFailure(code: keyof typeof errors, data: Briefing | null = null): BriefingResult {
  const { status, message } = errors[code];
  return { status, data, error: { code, message } };
}
function solarSource(localDate: string): Source {
  const bounds = shanghaiDayBounds(localDate);
  return { id: "suncalc", provider: "SunCalc", dataset: "太阳位置与事件计算", model: "SunCalc 1.9.0",
    kind: "astronomical", fetchedAt: null, issuedAt: null, validFrom: shanghaiIso(bounds.start),
    validTo: shanghaiIso(bounds.end), nativeResolution: "事件计算到分钟；小时光照参考小时中点",
    attributionUrl: "https://github.com/mourner/suncalc", status: "ok" };
}
function stateOf(day: ReturnType<typeof normalizeSources>, analysis: ReturnType<typeof analyzePhotography>): Briefing["state"] {
  const metrics = day.hours.flatMap((h) => [...Object.values(h.weather), ...Object.values(h.air)]);
  if (!metrics.some((m) => m.value !== null)) return "unavailable";
  if (metrics.some((m) => m.state === "stale") || day.hours.some((h) => h.riskInputs.some((s) =>
    s.source.status === "stale" && [...Object.values(s.weather), ...Object.values(s.air)].some((m) => m.value !== null)))) return "stale";
  const coreMissing = day.hours.some((h) => [h.weather.temperature, h.weather.weatherCode, h.weather.precipitation,
    h.weather.windSpeed, h.weather.cloudTotal, h.weather.visibility, ...Object.values(h.air)].some((m) => m.value === null));
  return day.sources.some((s) => s.status === "failed" || s.status === "disabled") || coreMissing ||
    analysis.sunsetOpportunity.status === "unknown" ? "partial" : "ready";
}
/** One request-time assembly. Source caching stays below this boundary; conclusions are never cached. */
export function createBriefingService(deps: Dependencies) {
  return async function getBriefing(place: unknown): Promise<BriefingResult> {
    let location: Location;
    let now: number;
    try {
      const id = parseLocationId(place);
      now = toEpoch(deps.clock());
      location = LocationSchema.parse(await deps.resolveLocation(id));
      if (location.id !== id) return briefingFailure("LOCATION_UNAVAILABLE");
    } catch (error) {
      return briefingFailure(error instanceof LocationError ? error.code : "LOCATION_UNAVAILABLE");
    }
    try {
      const localDate = shanghaiDate(now);
      const target = { locationId: location.id, latitude: location.latitude, longitude: location.longitude, localDate };
      const loaded = await deps.loadSources(target);
      const day = normalizeSources(target, loaded.snapshots);
      const solar = calculateSolarEvents(localDate, location);
      const analysis = analyzePhotography(day, solar, location, now);
      const warnings = [...loaded.warnings, ...loaded.snapshots.flatMap((s) => [
        ...s.notes.map((note) => `${s.source.id}：${note}`),
        ...(s.grid ? [`${s.source.id}：模型格点 ${s.grid.latitude}, ${s.grid.longitude}。`] : []),
        ...Object.entries(s.semantics).flatMap(([field, semantics]) => semantics.notes.map((note) => `${s.source.id} / ${field}：${note}`)),
        ...(s.source.status === "disabled" ? [`${s.source.id} 已禁用，无法提供该来源或完成相应交叉检查。`,
          ...(s.notes.includes("MET_IDENTITY_REQUIRED") ? ["MET Norway 未配置真实可联系的项目身份，因此禁用。"] : []),
          ...(s.notes.includes("CACHE_UNAVAILABLE") ? ["MET Norway 因缺少可用共享缓存而禁用。"] : []),
        ] : []),
      ])];
      if (loaded.mode === "fixture") warnings.unshift("演示数据：人工合成，非真实预报或观测，不用于判断当前天气");
      const data = BriefingSchema.parse({ schemaVersion: SCHEMA_VERSION, generatedAt: shanghaiIso(now), localDate,
        location, state: stateOf(day, analysis), sources: [...day.sources, solarSource(localDate)],
        ...analysis, solar, warnings: [...new Set(warnings)] });
      return data.state === "unavailable" ? briefingFailure("WEATHER_UNAVAILABLE", data) : { status: 200, data, error: null };
    } catch { return briefingFailure("BRIEFING_UNAVAILABLE"); }
  };
}
```

### A21. src/server/briefing-service/summary.ts

[查看当前源码](../src/server/briefing-service/summary.ts) · SHA-256 `0165c7c219843c3855cc890d6c2fabff15939cca789847900e00d5c58d5acb20`

```ts
import "server-only";
import type { Briefing, Genre } from "../../domain/types";

/** Future message adapter only: derives from the same Briefing; never sends or schedules. */
export function buildBriefingSummary(briefing: Briefing, genre: Genre = "landscape") {
  const now = Date.parse(briefing.generatedAt);
  const risk = briefing.hours.flatMap((h) => h.risks).filter((r) => Date.parse(r.end) > now)
    .sort((a, b) => Number(a.code === "air-quality") - Number(b.code === "air-quality") || Date.parse(a.start) - Date.parse(b.start))[0];
  const window = briefing.advice[genre].recommendedWindows.find((w) => w.status !== "past" && Date.parse(w.end) > now);
  return {
    location: briefing.location.name, localDate: briefing.localDate, generatedAt: briefing.generatedAt,
    state: briefing.state, headline: briefing.summary.headline,
    risk: risk?.message ?? null,
    opportunity: window ? { start: window.start, end: window.end, reasons: window.reasons } : null,
    link: `/?${new URLSearchParams({ place: briefing.location.id, genre })}`,
  };
}
```

### A22. src/components/prototype-frontend/adapter.ts

[查看当前源码](../src/components/prototype-frontend/adapter.ts) · SHA-256 `efd47a4c613fe8fb2c9ab0fb7d39c55b89a486bbe03be1e29b75fca25207060a`

```ts
import type { Briefing, Genre, Hour, Metric, RecommendedWindow } from '../../domain/types';
import { AIR_UNITS, WEATHER_UNITS } from '../../domain/schemas';
import { shanghaiIso, windowStatus } from '../../domain/time';
import { template } from './template';

/** Only authored markup is trusted. Every Briefing string and attribute crosses this escape boundary. */
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const e = escapeHtml;
export const genres = ['landscape', 'portrait', 'street'] as const;
export const genreNames: Record<Genre, string> = { landscape:'风光', portrait:'人像', street:'街拍' };
const states = {ready:'数据可用',partial:'部分数据可用',stale:'使用允许范围内的旧数据',unavailable:'气象数据不可用'};
export const metricStates = {ok:'有效',missing:'缺失',stale:'旧数据',conflict:'来源分歧'};
export const time = (v: string | null) => v ? shanghaiIso(v).slice(11,16) : '—';
export const stamp = (v: string | null) => v ? `${shanghaiIso(v).slice(0,19).replace('T',' ')} 北京时间` : '未知 / 未提供';
export const range = (v: {start:string;end:string} | null) => v ? `${time(v.start)}–${time(v.end)}${time(v.end)==='00:00'?'（次日）':''}` : '—';
export const metric = (v: number | null, digits?:number) => v === null ? '—' : digits === undefined ? String(v) : v.toFixed(digits);
export const fixture = (b: Briefing) => b.warnings.some(x=>x.includes('演示数据'));
export const notes = (items: readonly string[]) => items.length ? `<ul>${items.map(x=>`<li>${e(x)}</li>`).join('')}</ul>` : '';
const p = (value:string, cls='') => `<p${cls?` class="${cls}"`:''}>${e(value)}</p>`;
const title = (s:string) => `<h3>${e(s)}</h3>`;
/** Keep the requested copy removal in presentation while preserving source diagnostics. */
export function visibleDataNote(b:Briefing):string|null {
 const note=b.interpretation.dataNote?.split('；').filter(x=>x.trim()!=='这份预报只来自一家天气模型，没有经过第二家核对').join('；');
 return note||null;
}
/** Compact selected-hour context, shared by initial markup and dial updates. */
export function selectedHourSummary(r:Briefing['interpretation']['hours'][number]):string[] {
 const context=[`光线：${r.light.label} · 远景：${r.visibility.label}`,r.air.label];
 // Preserve every authored sentence, especially the final risk or genre advice.
 return [...r.sentences.slice(0,-1),...context,...r.sentences.slice(-1)];
}
export function readings(b:Briefing, hour:number) {
 const d=b.hours[hour];
 return {time:time(d.start),wind:metric(d.weather.windSpeed.value),gust:metric(d.weather.windGust.value),temperature:metric(d.weather.temperature.value),humidity:metric(d.weather.humidity.value),cloud:metric(d.weather.cloudTotal.value),rain:metric(d.weather.precipitation.value),visibility:metric(d.weather.visibility.value===null?null:d.weather.visibility.value/1000,1),aqi:metric(d.air.referenceAqi.value),pm25:metric(d.air.pm25.value),pm10:metric(d.air.pm10.value),azimuth:metric(d.light.azimuth,1),altitude:metric(d.light.altitude,1)};
}
export function opportunity(b: Briefing) { const s=b.sunsetOpportunity; return s.level===null ? '暂时判断不了' : `${s.level} / 5 · ${s.label}`; }
function windows(rows:RecommendedWindow[]) { return rows.length ? `<ol class="plan">${rows.map(w=>`<li><time>${e(range(w))}</time><div><strong>${e({past:'已经过去',current:'现在',future:'接下来'}[w.status])}</strong>${notes(w.reasons)}${notes(w.limitations)}</div></li>`).join('')}</ol>` : p('今天没有排得出来的时段，可以看下面的限制和替代做法。'); }
const solarNames = [['morningBlue','清晨蓝调时刻'],['morningGolden','清晨黄金时刻'],['eveningGolden','傍晚黄金时刻'],['eveningBlue','傍晚蓝调时刻']] as const;
export function solarHtml(b: Briefing) { return `<section class="detail-solar"><h3>光线时刻 · 天文推算</h3>${p(`日出 ${b.solar.sunrise?time(b.solar.sunrise):'—'} / 日落 ${b.solar.sunset?time(b.solar.sunset):'—'}`)}<dl>${solarNames.map(([k,label])=>`<dt>${label}</dt><dd>${e(b.solar[k]?range(b.solar[k]):'—')}</dd>`).join('')}</dl>${p('蓝调时刻：太阳在地平线下 4°–6°，天空深蓝、灯刚亮。黄金时刻：太阳离地平线不到 6°，光偏暖、影子长。')}</section>`; }
export function sunsetHtml(b:Briefing) {const s=b.sunsetOpportunity;return `<h2>晚霞机会 · ${e(b.interpretation.sunset.title)}</h2><div class="levels">${['很低','偏低','一般','较高','很高'].map((x,i)=>`<div${s.level===i+1?' class="current"':''}><b>${i+1}</b>${x}</div>`).join('')}</div>${p(`今天日落 ${time(s.targetTime)}。晚霞要有高处的云被夕阳染色、低处没有厚云挡光、空气通透、不下雨，这几样越齐，分数越高。`)}${s.confidence==='low'?p('预报之间有出入，或者用了早些时候存下的数据，这个判断要打折扣。'):''}${title('今天的情况')}${notes(s.reasons)}${title('判断不了的部分')}${notes(s.limitations)}`;}
const names:Record<string,string>={temperature:'温度',humidity:'湿度',weatherCode:'天气代码',precipitation:'小时降水',precipitationProbability:'降水概率',windSpeed:'平均风',windGust:'小时最大阵风',windFrom:'风向（来向）',cloudTotal:'总云量',cloudLow:'低云量',cloudMid:'中云量',cloudHigh:'高云量',visibility:'能见度',pm25:'PM2.5',pm10:'PM10',referenceAqi:'参考 AQI（美国 EPA 口径）'};
function field(k:string,m:Metric<number>,unit:string){return `<div data-field="${e(k)}"><dt>${e(names[k])}</dt><dd>${m.value===null?'暂无数据':e(`${m.value} ${unit}`)} · ${metricStates[m.state]} · 来源 ${e(m.sourceIds.join('、')||'无')}${notes(m.notes)}${(m.alternatives??[]).map(a=>p(`对比来源 ${a.sourceId}：${a.value} ${unit}`)).join('')}</dd></div>`;}
export function hourHtml(b:Briefing,h:Hour,index:number){return `<section id="hour-${index}"><h3>${e(range(h))} · ${e({past:'已过',current:'当前小时',future:'随后预报'}[windowStatus(h.start,h.end,b.generatedAt)])}</h3>${p(h.light.description)}${p(`太阳计算参考 ${String(index).padStart(2,'0')}:30：高度 ${metric(h.light.altitude,1)}°，方位 ${metric(h.light.azimuth,1)}°；北0°顺时针。`)}${notes(h.risks.map(r=>r.message))}<details><summary>天气、空气与推断依据</summary><dl>${Object.entries(h.weather).map(([k,m])=>field(k,m,WEATHER_UNITS[k as keyof typeof WEATHER_UNITS])).join('')}${Object.entries(h.air).map(([k,m])=>field(k,m,AIR_UNITS[k as keyof typeof AIR_UNITS])).join('')}</dl>${notes(h.light.reasons)}${notes(h.light.limitations)}${p(`光照依据来源：${h.light.sourceIds.join('、')||'仅太阳计算 / 气象依据不足'}`)}${h.risks.map(r=>p(`风险时段 ${range(r)} · 来源 ${r.sourceIds.join('、')}。`)).join('')}</details></section>`;}
export function sourcesHtml(b:Briefing){return `<h2>来源、更新时间与缺失说明</h2>${p(`${b.location.name} · ${b.location.administrativePath.join(' / ')}；${b.location.granularity==='city'?'城市级':'区县级'}地点选择，天气代表模型格网。`)}${p(`生成时间：${stamp(b.generatedAt)} · ${states[b.state]} · ${b.localDate} / Asia/Shanghai`)}${p('天气和空气是模型预报；太阳事件与角度是天文计算；光线、好时段与晚霞是摄影建议。瞬时气象值参考小时起点；降水与阵风对应所示小时区间。太阳角度使用每小时中点（:30）。')}${p('能见度与空气质量分别展示。参考 AQI：US_EPA（美国 EPA 口径）；CAMS 全球约45 km网格、原生3小时，模型小时序列含插值。')}${b.sources.map(s=>`<section><h3>${e(s.provider)} · ${e(s.id)}</h3>${p(`${s.dataset} · ${s.model??'未提供模型'} · ${s.kind}`)}${p(`状态：${{ok:'可用',stale:'旧数据',failed:'失败',disabled:'已禁用'}[s.status]} · ${s.nativeResolution??'原生分辨率未知'}`)}${p(`抓取：${stamp(s.fetchedAt)}；发布：${stamp(s.issuedAt)}`)}${p(`有效范围：${stamp(s.validFrom)} 至 ${stamp(s.validTo)}`)}<a href="${e(s.attributionUrl)}">来源与署名说明</a></section>`).join('')}${notes(b.warnings)}<p>地点：Open-Meteo Geocoding / <a href="https://www.geonames.org/">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。气象：<a href="https://open-meteo.com/en/terms">Open-Meteo 条款</a>、<a href="https://api.met.no/doc/License">MET Norway 许可</a>。</p>${title('太阳计算原始备注')}${notes(b.solar.notes)}<details class="sources-raw-hours"><summary>逐小时原始数据</summary>${b.hours.map((h,i)=>hourHtml(b,h,i)).join('')}</details>`;}
const deviceTitles = {wind:'风',direction:'太阳位置',light:'光线',weather:'天色与空气'} as const;
type DeviceKind = keyof typeof deviceTitles;
function deviceStrip(b:Briefing,kind:DeviceKind,hour:number){
 const cells=b.interpretation.hours.map((r,index)=>{
  const t=r.devices[kind].trend,label=`${String(index).padStart(2,'0')} 时 · ${t.label}`;
  const key=e(t.key),height=t.value===null?0:kind==='wind'?Math.max(2,t.value/12*100):kind==='direction'?Math.max(2,Math.abs(t.value)/90*50):100;
  const top=kind==='direction'&&t.value!==null?(t.value>=0?50-height:50):100-height;
  const cls=kind==='light'?`lt-${key}`:kind==='weather'?`sky-${key}`:t.value===null?'trend-unknown':`trend-${key}`;
  return `<i class="${cls}" role="listitem" data-trend-hour="${index}" title="${e(label)}"${index===hour?' aria-current="time"':''}><span class="detail-bar" style="height:${height.toFixed(2)}%;top:${top.toFixed(2)}%" aria-hidden="true"></span><span class="sr-only">${e(label)}${index===hour?'，选中小时':''}</span></i>`;
 }).join('');
 return `<figure class="detail-trend detail-trend-${kind}"><div class="detail-strip ${kind==='light'?'tl-light':'tl-sky'}" role="list" aria-label="${deviceTitles[kind]}，今天 24 小时的走势">${cells}<b class="tl-now" style="left:${((hour+.5)/24*100).toFixed(2)}%" aria-hidden="true"></b></div><div class="tl-ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div><figcaption>${e(`${String(hour).padStart(2,'0')} 时 · ${b.interpretation.hours[hour].devices[kind].trend.label} · 指针为选中小时`)}${kind==='direction'?'；横线为地平线，金色在线上，蓝色在线下':''}</figcaption></figure>`;
}
export function deviceHtml(b:Briefing,kind:DeviceKind,hour:number){
 const r=b.interpretation.hours[hour],d=r.devices[kind],main=kind==='wind'?r.wind:kind==='direction'?r.sun:kind==='light'?r.light:r.sky;
 return `<h2>${deviceTitles[kind]}</h2>${p(`${time(b.hours[hour].start)} · 北京时间`,'note')}<section class="device-reading"><h3>读数</h3>${p(main.label,'detail-reading')}${d.notices.length?`<div class="detail-notices" role="note">${notes(d.notices)}</div>`:''}<dl class="device-fields">${d.fields.map(f=>`<div><dt>${e(f.name)}</dt><dd>${e(f.value)}</dd></div>`).join('')}</dl></section><section class="device-meaning"><h3>这意味着什么</h3>${d.meaning.map(x=>p(x)).join('')}${d.reference.map(x=>p(x,'note')).join('')}${kind==='direction'?solarHtml(b):''}</section><section class="device-day"><h3>今天的走势</h3>${deviceStrip(b,kind,hour)}</section>`;
}
/** Eight readable columns; all semantic marks arrive from the interpretation layer. */
export function hoursHtml(b:Briefing){
 const keys=['sky','temperature','rain','wind','visibility','air','light'] as const;
 const labels=['时','天色','气温','雨','风','远景','空气','光线'];
 const rows=b.interpretation.hours.map((r,i)=>{
  const m=r.marks;
  const marks=`${m.recommendation?`<span class="hour-recommendation">${e(m.recommendation)}</span>`:''}${m.risks.map(risk=>`<span class="hour-risk">⚠ ${e(risk)}</span>`).join('')}`;
  return `<tr data-hour="${i}" class="hour-${m.timing}"${m.timing==='current'?' aria-current="time"':''}><th scope="row"><button type="button" class="hour-open" data-hour-detail="${i}" aria-haspopup="dialog" aria-label="${e(`${time(b.hours[i].start)}，天气和光线说明`)}"><time datetime="${e(b.hours[i].start)}">${e(time(b.hours[i].start))}</time></button>${m.timing==='current'?'<span class="hour-now">现在</span>':''}${marks}</th>${keys.map(key=>`<td><span class="hour-label">${e(key==='temperature'?r[key].label.replace('°C','°'):r[key].label)}</span></td>`).join('')}</tr>`;
 }).join('');
 return `<h2>24 小时天气与光线</h2>${p(`${b.localDate} · 北京时间 · 天气为预报，光线为推算`)}<div class="hours-scroll" tabindex="0" role="region" aria-label="今天24小时的天气和光线，可左右滚动"><table class="hours-table"><caption>今天24小时的天气和光线</caption><thead><tr>${labels.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
/** Reuse the full, deduplicated explanation formerly expanded inside each row. */
export function hourDetailHtml(b:Briefing,index:number){
 const r=b.interpretation.hours[index];
 const keys=['sky','temperature','rain','wind','visibility','air','light'] as const;
 const details=[...new Set([...keys.map(key=>r[key].detail),...r.sentences,...Object.values(r.devices).flatMap(d=>d.notices)])];
 return `<h2 id="hour-detail-title">${e(time(b.hours[index].start))} 的天气与光线</h2>${p(`${b.location.name} · ${b.localDate} · ${time(b.hours[index].start)} · 北京时间`,'note')}${details.map(x=>p(x)).join('')}`;
}
export function detailHtml(b:Briefing,kind:string,hour:number){
 if(kind==='overview'){const it=b.interpretation,dataNote=visibleDataNote(b);return `<h2>今天的天气和拍摄要点</h2>${p(it.headline,'detail-lead')}${p(it.lead)}${it.risks.length?`${title('风险')}${notes(it.risks.map(x=>x.text))}`:''}${title('一天的变化')}${p(it.weatherLine)}${notes(b.summary.changes)}${title('接下来')}${notes(it.nextUp)}${title('三种拍法')}${notes(b.summary.opportunities)}${b.summary.limitations.length||dataNote?`${title('数据上的不足')}${notes([...(dataNote?[dataNote]:[]),...b.summary.limitations])}`:''}${p('来源和更新时间见「数据与出处」。','note')}`;}
 const adviceGenre=genres.find(g=>kind===`advice-${g}`);
 if(adviceGenre)return adviceHtml(b,adviceGenre);
 if(kind==='sources')return sourcesHtml(b);
 if(kind==='sunset')return sunsetHtml(b);
 if(kind==='hours')return hoursHtml(b);
 if(Object.hasOwn(deviceTitles,kind))return deviceHtml(b,kind as DeviceKind,hour);
 return '';
}
// Original, authored prototype diagrams; no weather calculation or fixture dependency.
const diagramArt = {
      horizon:'<path d="M15 143H355M20 151H350M40 143V116H72V143M260 143V102H284V143"/><path d="M40 143Q185-45 330 143" stroke-dasharray="4 5" opacity=".4"/><path d="M192 65H273M214 50H300M78 82H146" stroke="#943b2d" stroke-width="6" stroke-linecap="round"/><circle cx="301" cy="115" r="15" fill="#d7b33e"/><path d="M285 126L193 145M283 116L100 132" stroke="#943b2d" stroke-dasharray="4 4"/><text x="19" y="175">东</text><text x="319" y="175">西 · 日落</text><text x="126" y="25">本地云层 ≠ 远方光路</text>',
      portrait:'<circle cx="183" cy="78" r="28"/><path d="M183 106V148M183 121L145 144M183 121L217 144M169 148L157 171M193 148L204 171"/><circle cx="303" cy="43" r="20" fill="#d7b33e"/><path d="M279 61L211 88M271 44L211 65M284 76L219 112" stroke="#943b2d" stroke-dasharray="5 4"/><path d="M57 41L91 148H126L91 41Z" fill="#27251f" opacity=".12"/><text x="24" y="24">开放阴影 · 柔光备选</text><text x="226" y="174">太阳可见时再用侧逆光</text>',
      street:'<path d="M28 20V150H345M64 20V118H131V20M181 20V90H235V20M290 20V125H333V20"/><path d="M131 118L216 164H162L64 118M235 90L340 144H301L181 90" fill="#27251f" opacity=".15"/><circle cx="172" cy="104" r="9"/><path d="M172 113V139M172 120L159 130M172 120L187 129M172 138L163 153M172 138L183 153"/><path d="M41 171L308 171" stroke="#943b2d" stroke-dasharray="4 5"/><text x="31" y="193">云隙直射出现时，等主体走入亮处</text>'
};
function diagramHtml(g:Genre) {
 const kind=g==='landscape'?'horizon':g;
 const caption=kind==='horizon'?'日落与云层的方向关系示意。':kind==='portrait'?'受光关系示意；光的软硬仍取决于现场云层。':'街头投影与人物构图示意。';
 return `<figure class="diagram" data-diagram="${kind}"><svg viewBox="0 0 370 205" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><g>${diagramArt[kind]}</g><style>text{font:11px sans-serif;fill:#686355;stroke:none}</style></svg><figcaption>${caption}</figcaption></figure>`;
}
/** Complete advice belongs to the reading dialog and no-script document. */
export function adviceHtml(b:Briefing,g:Genre){
 const a=b.advice[g];
 return `<section class="advice-detail"><h2>${genreNames[g]} · 今天怎么拍</h2>${p(`${b.location.name} · ${b.localDate} · 时间均为北京时间`)}${title('什么时候拍')}${p(a.timing)}${title('光线')}${p(a.light)}${title('可以拍什么')}${notes(a.opportunities)}${title('最值得拍的时间')}${windows(a.recommendedWindows)}${title('今天所有可以拍的时间（含已经过去的）')}${windows(a.allWindows)}${title('要注意的')}${notes(a.limitations)}${title('条件不好时怎么办')}${notes(a.alternatives)}${title('胶片怎么选')}${p(`${a.film.type} · ${a.film.sensitivity}`)}${p(a.film.reason)}${p(a.film.caveat)}</section>`;
}
// A printed page contains complete short passages. A longer passage is moved
// in full to the linked dialog; never truncate a sentence or scroll the paper.
function printedText(value:string,limit:number,fallback:string){
 const text=value.replace(/\s+/gu,' ').trim();
 return text&&Array.from(text).length<=limit?text:fallback;
}
export function bookHtml(b:Briefing){return genres.map((g,i)=>{
 const a=b.advice[g],context=`${b.location.name} ${b.localDate}，`;
 const timing=a.timing.startsWith(context)?a.timing.slice(context.length):a.timing;
 const detail=`<button type="button" class="text-button" data-detail="advice-${g}">完整${genreNames[g]}建议 ↗</button>`;
 return `<article class="spread" data-genre="${i}" aria-label="${genreNames[g]}，今天怎么拍"><section class="book-page"><div class="page-running"><span>逐光 / 外拍手册</span><span>${e(b.localDate)}</span></div><div class="genre-heading"><b>0${i+1}</b><div><h2>${genreNames[g]}</h2><span>${g.toUpperCase()}</span></div></div><h3>${{landscape:'等云层，也看远方。',portrait:'看见光，再靠近。',street:'把变化留在街头。'}[g]}</h3><div class="window">${e(a.recommendedWindows[0]?range(a.recommendedWindows[0]):b.interpretation.genres[g].when)}<small>最值得拍的时间</small></div>${p(printedText(timing,52,'打开完整建议，看看什么时候拍。'),'genre-reason')}<ol class="plan"><li><time>看光</time><div><strong>光线特点</strong>${p(printedText(a.light,44,'打开完整建议，看看怎么用光。'))}</div></li><li><time>取景</time><div><strong>画面机会</strong>${p(printedText(a.opportunities[0]??'',44,'打开完整建议，看看能拍什么。'))}</div></li></ol><div class="page-number"><span>现场观察，随时调整</span><span>0${i*2+1}</span></div></section><section class="book-page"><div class="page-running"><span>看光的方法</span><span>FIELD NOTES</span></div>${diagramHtml(g)}<div class="film-heading">胶片的性格</div><div class="film-row"><div class="film-can">${g==='street'?'B&W':'COLOR'}</div><div><strong>${e(a.film.type)} · ${e(a.film.sensitivity)}</strong>${p(printedText(a.film.reason,45,'打开完整建议，看看胶片怎么选。'))}</div></div><div class="genre-limit"><b>拍摄条件 / </b>${e(printedText(a.limitations[0]??'',28,'打开完整建议，看看要注意什么。'))}<p><b>调整方向 / </b>${e(printedText(a.alternatives[0]??'',28,'打开完整建议，看看怎么调整。'))}</p></div>${detail}<div class="page-number"><span>色彩与颗粒风格</span><span>0${i*2+2}</span></div></section></article>`;
}).join('');}
const TONE_NAMES={go:'值得出门',maybe:'看情况',poor:'不太适合',done:'自然光已结束',unknown:'暂时无法判断'} as const;
const WEEKDAYS=['周日','周一','周二','周三','周四','周五','周六'];
const weekday=(localDate:string)=>WEEKDAYS[new Date(`${localDate}T12:00:00+08:00`).getUTCDay()];
/** Fractional hour of generatedAt within the Beijing day; the timeline pointer and "now" column follow it. */
export function nowHour(b:Briefing){const f=(Date.parse(b.generatedAt)-Date.parse(b.hours[0].start))/3600000;return Math.min(23.99,Math.max(0,f));}
const tempText=(t:{min:number;max:number}|null)=>t?t.min===t.max?`${t.min}°C`:`${t.min}–${t.max}°C`:'';
function skyTimeline(b:Briefing){
 const it=b.interpretation,now=nowHour(b),pct=(h:number)=>`${(h/24*100).toFixed(2)}%`;
 const riskHours=new Set(b.hours.flatMap((h,i)=>h.risks.some(r=>r.code!=='air-quality')?[i]:[]));
 const light=it.hours.map((r,i)=>`<i class="lt-${e(r.light.key)}" data-h="${i}"></i>`).join('');
 const sky=it.hours.map((r,i)=>`<i class="sky-${e(r.sky.key)} rain-${e(r.rain.key)}${riskHours.has(i)?' risk':''}${i<Math.floor(now)?' past':''}" data-h="${i}"></i>`).join('');
 const dayStart=Date.parse(b.hours[0].start);
 const periods=it.periods.map(x=>{const from=(Date.parse(x.start)-dayStart)/3600000,to=(Date.parse(x.end)-dayStart)/3600000;return `<span style="width:${pct(to-from)}">${e(x.name)}</span>`;}).join('');
 return `<button type="button" class="sky-timeline" data-detail="hours" aria-label="${e(`今天的天色：${it.weatherLine}。打开 24 小时明细`)}"><span class="tl-light" aria-hidden="true">${light}</span><span class="tl-sky" aria-hidden="true">${sky}<b class="tl-now" style="left:${pct(now)}"></b></span><span class="tl-ticks" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></span><span class="tl-periods" aria-hidden="true">${periods}</span></button>`;
}
export function newspaperHtml(b:Briefing){
 const it=b.interpretation,temperatures=b.summary.temperatureRange,now=nowHour(b),r=it.hours[Math.floor(now)];
 const upcoming=it.risks.filter(x=>x.status!=='past');
 const big=r.sky.key==='unknown'&&r.rain.key==='unknown'?'暂无预报':['none','unknown'].includes(r.rain.key)?r.sky.label:r.rain.label;
 const nowRows=[['风',r.wind.label],['远处',r.visibility.label],['空气',r.air.label],['光线',r.light.label]];
 const dataLine=fixture(b)?'演示数据：人工合成，非真实预报或观测':visibleDataNote(b);
 const solarRow=(label:string,a:{start:string;end:string}|null,c:{start:string;end:string}|null)=>`<dt>${label}</dt><dd>${e(a?time(a.start):'—')} · ${e(c?time(c.start):'—')}</dd>`;
 return `<article class="newspaper plain" id="newspaper" tabindex="-1" aria-label="逐光日刊，今天的拍摄天气"><div class="masthead"><div class="ear">${b.location.granularity==='city'?'城市':'区县'}<strong>${e(b.location.name)}</strong><span>${e(b.location.administrativePath.join(' · '))}</span></div><div class="mast-title"><h1>逐光日刊</h1><p>THE HIKARI DAILY · 读天空，再出发</p></div><div class="ear right">今日日落<strong>${e(time(b.solar.sunset))}</strong><span>日出 ${e(time(b.solar.sunrise))}</span></div></div><div class="dateline"><span>${e(b.localDate)} ${weekday(b.localDate)} · ${e(time(b.generatedAt))} 更新</span>${dataLine?`<b>${e(dataLine)}</b>`:''}</div><header class="headline"><p class="eyebrow tone-${it.tone}">今日结论 · ${TONE_NAMES[it.tone]}</p><h2>${e(it.headline)}</h2>${p(it.lead,'lead')}${upcoming.length?`<div class="briefing-risk" role="note"><strong>先看风险</strong>${notes(upcoming.map(x=>x.text))}</div>`:''}</header><div class="news-grid"><section class="now-column"><h3 class="column-title">现在 ${e(time(b.generatedAt))}</h3><p class="now-big">${e(big)}${r.temperature.key==='unknown'?'':`<span>${e(r.temperature.label)}</span>`}</p><dl class="now-rows">${nowRows.map(([k,v])=>`<dt>${k}</dt><dd>${e(v)}</dd>`).join('')}</dl>${p(r.wind.detail,'now-detail')}<h3 class="column-title second">今天气温</h3><div class="daily-temp">${e(metric(temperatures.min))}<span>—</span>${e(metric(temperatures.max))}<small>°C</small></div><p class="note temperature-coverage">${temperatures.coveredHours}/${temperatures.totalHours} 小时有气温预报${temperatures.coveredHours<temperatures.totalHours?'，缺的小时不算在内':''}</p></section><section class="sky-column"><h3 class="column-title">今天的天色</h3>${p(it.weatherLine,'note')}${skyTimeline(b)}<p class="tl-legend" aria-hidden="true"><i class="lt-golden"></i>黄金时刻 <i class="lt-blue"></i>蓝调时刻 <i class="legend-rain"></i>下雨 <i class="legend-now"></i>现在</p>${it.tone==='unknown'?'':`<ul class="periods">${it.periods.map(x=>`<li class="${x.status}"><b>${e(x.name)}</b><span>${e(tempText(x.temperature))}</span>${e(x.summary)}</li>`).join('')}</ul>`}<h3 class="column-title second">接下来</h3><ul class="next-up">${(it.nextUp.filter(x=>!upcoming.some(y=>y.text===x)).length?it.nextUp.filter(x=>!upcoming.some(y=>y.text===x)):it.nextUp.slice(0,1)).map(x=>`<li>${e(x)}</li>`).join('')}</ul></section><section class="genre-column"><h3 class="column-title">三种拍法</h3><dl class="genre-summary">${genres.map(g=>{const x=it.genres[g];return `<div class="genre-${x.status}"><dt>${genreNames[g]}<span>${e(x.when)}</span></dt><dd>${e(x.line)}</dd></div>`;}).join('')}</dl><button type="button" class="text-button" data-nav="book">翻开外拍手册，看具体怎么拍 →</button></section><section class="sun-column"><h3 class="column-title">晚霞与光线</h3><div class="sunset-row"><div><span class="eyebrow">晚霞机会 · 推算</span><strong class="opportunity">${e(it.sunset.title)}</strong></div><button class="text-button" data-detail="sunset" type="button">怎么判断 ↗</button></div>${p(it.sunset.line,'sunset-reason')}<dl class="almanac"><dt>日出 · 日落</dt><dd>${e(time(b.solar.sunrise))} · ${e(time(b.solar.sunset))}</dd>${solarRow('黄金时刻 早 · 晚',b.solar.morningGolden,b.solar.eveningGolden)}${solarRow('蓝调时刻 早 · 晚',b.solar.morningBlue,b.solar.eveningBlue)}</dl><p class="note">黄金时刻：太阳很低，光偏暖、影子长。蓝调时刻：太阳刚落下或快升起，天空深蓝、灯刚亮。</p></section></div><footer class="paper-footer"><button type="button" class="text-button" data-detail="sources">数据与出处 ↗</button></footer></article>`;
}
export function pageHtml(b:Briefing,hour=16){
 const r=b.interpretation.hours[hour],dataNote=visibleDataNote(b);
 const replacements:Record<string,string>={WIND_LABEL:e(r.wind.label),WIND_SHORT:e(r.wind.short),SUN_LABEL:e(r.sun.label),LIGHT_LABEL:e(r.light.label),LIGHT_SHORT:e(r.light.short),SKY_LABEL:e(r.sky.label),RAIN_LABEL:e(r.rain.label),VISIBILITY_LABEL:e(r.visibility.label),AIR_LABEL:e(r.air.label),HOUR_READING:e(`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`),SENTENCES:selectedHourSummary(r).map((sentence,i)=>`<p${i===0?' id="weather-index"':''}>${e(sentence)}</p>`).join(''),STATE_HIDDEN:b.state==='ready'||!dataNote?' hidden':'',NEWSPAPER:newspaperHtml(b),BOOK:bookHtml(b),LOCATION_DATE:e(`${b.location.name} · ${b.localDate}`),PLACE:e(b.location.name),HOUR:e(time(b.hours[hour].start)),HOUR_INDEX:String(hour),STATE:e(b.state==='ready'?'':dataNote),SOURCE:e(`预报 · ${time(b.generatedAt)}`)};
 return template.replace(/@@([A-Z_]+)@@/g,(_,key:string)=>replacements[key]??'')+`<noscript><section class="empty-state"><h2>静态阅读说明</h2><p>JavaScript 未启用：以下按顺序保留全部字段与来源；地点搜索和小时切换需要脚本。</p>${detailHtml(b,'overview',hour)}${genres.map(g=>adviceHtml(b,g)).join('')}${solarHtml(b)}${sunsetHtml(b)}${sourcesHtml(b)}</section></noscript>`;
}
```

### A23. 小时切换时的文字更新

[查看当前源码](../src/components/prototype-frontend/runtime.ts)；以下为 `renderReadings` 完整函数，省略无关场景动画。

```ts
  function renderReadings() {
    const h=briefing.hours[hour], r=briefing.interpretation.hours[hour], selectedTime=time(h.start);
    text('.selected-time',selectedTime);
    const labelsByValue={'wind-label':r.wind.label,'wind-short':r.wind.short,'sun-label':r.sun.label,
      'light-label':r.light.label,'light-short':r.light.short,'sky-label':r.sky.label,
      'rain-label':r.rain.label,'visibility-label':r.visibility.label,'air-label':r.air.label};
    Object.entries(labelsByValue).forEach(([key,value])=>text(`[data-value="${key}"]`,value));
    $$('.sun-dial').forEach(n=>{n.classList.toggle('sun-unknown',h.light.azimuth===null);if(h.light.azimuth===null)n.style.removeProperty('--sun-angle');else n.style.setProperty('--sun-angle',`${h.light.azimuth}deg`);});
    text('.card-source',`预报 · ${time(briefing.generatedAt)}`);
    $('.reading-index').replaceChildren(...selectedHourSummary(r).map((sentence,index)=>{
      const paragraph=el('p','',sentence);if(index===0)paragraph.id='weather-index';return paragraph;
    }));
    const stateNote=$('#state-note');
    const dataNote=visibleDataNote(briefing);
    stateNote.hidden=briefing.state==='ready'||!dataNote;
    stateNote.textContent=stateNote.hidden?'':dataNote??'';
    dial.setAttribute('aria-valuenow',String(hour));
    dial.setAttribute('aria-valuetext',`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`);
    dial.style.setProperty('--hour-angle',`${hour*15}deg`);
    const labels:Record<string,string>={wind:'风温湿仪',direction:'太阳方位仪',light:'经典测光表',weather:'气象记录卡'};
    $$('[data-device]').forEach(n=>n.setAttribute('aria-label',`${labels[n.dataset.device!] }，${selectedTime}，打开说明`));
    if($<HTMLDialogElement>('#detail').open&&activeDetail)renderDetail(activeDetail);
  }
```
