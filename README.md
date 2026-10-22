# 逐光日刊 · HikariDaily

为摄影师准备的天气简报，以老报纸、皮革摄影背包、随身仪表和摄影手册讲述天气与光线。

**视觉原型已完成，仓库已转入正式网页开发准备阶段。** 正式应用尚未初始化，目前没有生产安装、构建或部署命令。

## 开发入口

| 文档 | 用途 |
| --- | --- |
| [requirement.md](requirement.md) | 产品需求基线：用户场景、功能、质量与交付顺序 |
| [spec.md](spec.md) | 正式实现规格草案：技术结构、数据来源、时间语义、摄影规则、接口与验收 |
| [正式开发交接](docs/DEVELOPMENT.md) | 当前状态、原型继承边界及正式开发的起步顺序 |
| [视觉基线](docs/DESIGN_REFERENCE.md) | 最终采用的物件映射与交互，不含迭代过程 |
| [AGENTS.md](AGENTS.md) | 当前仓库执行规则 |
| [intent.md](intent.md) | 原始设计动机；后续已确认需求以需求基线为准 |

## 产品方向

- 首先服务中国大陆，地点优先精确到区域、至少到城市，主要提供当天小时级信息。
- 汇集可合法使用、原则上免费的多源气象信息，解释天气、空气质量、能见度与光照对摄影的影响。
- 提供日出日落、蓝调／金调、分题材拍摄窗口及至少五级的晚霞机会判断，附依据与限制，数据不足时明确未知。
- 分风光、人像、街拍提供建议，保留报纸双折入袋、仪表选时、抽册翻阅的连续体验，支持电脑、手机与静态阅读。
- 先交付可采用Serverless部署的核心网页；微信订阅号的地点设置、北京时间07:00／12:00摘要投递留在第二阶段。

## 原型参考

浏览器直接打开[prototype/index.html](prototype/index.html)，无需安装、构建或联网。也可在仓库根目录运行：

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory prototype
```

访问`http://localhost:8765`，按Ctrl-C结束。使用方法与可选检查见[原型说明](prototype/README.md)。

原型使用固定上海样例，不是真实天气，不创建微信订阅。素材出处与许可边界见[PROVENANCE.md](prototype/assets/PROVENANCE.md)。

## 仓库布局

```text
requirement.md / spec.md        产品需求与正式实现规格
AGENTS.md                      当前仓库执行规则
docs/                          当前视觉基线与正式开发交接
docs/archive/visual-prototype/ 原型过程文档
prototype/                     可运行原型、素材、检查与历史证据
temp/                          本地参考材料，已忽略
```

[原型过程档案](docs/archive/visual-prototype/README.md)保留任务、决策、旧执行规则和完整历史操作说明；它们不再是正式开发的活动工作流。
