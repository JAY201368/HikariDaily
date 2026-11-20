# 单任务派发提示

## 启动条件

2026-11-19用户授权逐任务执行首期修复，按[当前执行边界](<../../../../../../../current.md>)和依赖验收派发。每次派发使用最新任务卡、已有证据、实际所有权和验收方法。下文T01是历史派发样例。

## T01完整派发文本

你负责且仅负责 `01-interpretation-shared-journal/T01`。任务为只读技术调查及合同建议。不得递归派发、修改配置档位或领取其他任务。主代理负责公共合同决定、共享文档和最终验收。你与其他代理共用工作树，必须保留他人修改并适应并行工作。

### 工作目录与映射

- 仓库根目录 `/Users/jay/Desktop/SE/课题/HikariDaily`
- 仓库指令 `/Users/jay/Desktop/SE/课题/HikariDaily/AGENTS.md`
- 阶段映射 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/workflow/current.md`
- 阶段需求 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/workflow/stages/01-interpretation-shared-journal/REQUIREMENTS.md`
- 完整任务 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/workflow/stages/01-interpretation-shared-journal/TASKS.md`
- 进度 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/workflow/stages/01-interpretation-shared-journal/PROGRESS.md`
- 验收证据 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/workflow/stages/01-interpretation-shared-journal/ACCEPTANCE.md`
- 架构 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/ARCHITECTURE.md`
- 决策 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/DECISIONS.md`
- 产品设计 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/INTERPRETATION_DESIGN.md`
- 需求与规格 `/Users/jay/Desktop/SE/课题/HikariDaily/requirement.md`、`/Users/jay/Desktop/SE/课题/HikariDaily/spec.md`
- 视觉基线 `/Users/jay/Desktop/SE/课题/HikariDaily/docs/DESIGN_REFERENCE.md`

阅读与当前不确定性相关内容，先检查工作树并复述范围、依赖和验收。历史归档仅在当前来源不足时有针对性读取。

### 配置与依赖证据

拟用 `spec-worker-astra-high`，配置模型 `gpt-6-astra`、推理 `high`，新上下文 `fork_turns: "none"`。无前置开发任务。初始化源码基线979be7a，文档状态以当前工作树和INIT证据为准，派发时复核漂移。

主代理在真正派发前读取 `/Users/jay/.codex/agents/spec-worker-astra-high.toml`，核对可调用角色与已安装指令。若角色缺失或缓存指令旧，使用支持精确覆盖的default worker并完整附上该文件developer_instructions。无法提供精确配置时报告能力缺口并选择经用户认可的支持路径。配置与实际运行元数据分别报告。

### 完整任务卡

### [ ] T01 — 核实运行条件并形成可实施合同

**Dependencies:** None
**Worker:** spec-worker-astra-high
**Routing rationale:** 气象字段、物理方法、历史观测、Serverless运行与公共模型预算存在相互约束，需要跨来源综合，适合Astra high。配置拟用gpt-6-astra/high，派发时复核。
**Requirements:** [I01/I04/I06–I09/I13/I14](<REQUIREMENTS.md>)，设计§2/4/9/10及spec§13。
**Scope:** 只读调查现有providers/source-loader/photography、workspace transport/credentials/db、计划存储和正式前端调用关系。读取公开官方资料并做授权内低量只读探测。输出完整调查报告及建议合同到worker报告，由主代理写入架构/决策和任务卡。实际源码、数据库、部署配置和产品内容不在本卡写入范围。
**Behavior:** 输入为确认设计、源码与可用环境。返回逐字段来源表、研究方法及输入近似、观测配对/筛选/划分方案、站点模型配置与预算方案、持久状态/事务/调度方案、公共schema兼容与能力路由合同。记录实际可用环境，不输出凭证。核实常用地点的维护来源与三天活跃语义。需要产品决定时提交具体选项和影响。
**Boundaries:** 免费只读探测遵守实际条款/额度。无密钥、额度未知、下载鉴权或网络失败时记录具体阻塞与受影响任务。付费模型调用和外部资源启用取得已有或新增明确授权。原始数据大批量下载、观测标注、模型运行、产品实现分别归后续卡。本卡并发为独立只读，不修改共享状态。
**Acceptance:**
- A1. 补充字段的官方定义及可获取响应、模型原生/派生、起报可得性、网格/单位/时序、覆盖、限额、延迟和必要原始产品需求逐项核实，失败项有明确去向。
- A2. 可复现模型/融合接口、发布事务和重试状态、计划操作类型/版本、旧调用方兼容以及技术决策草案完整。主代理已将可决定合同写入当前架构，产品/授权缺项已显式标记。
- A3. 公共模型、预算、调度宿主、持久存储、观测许可/取样与评估方法的证据及可执行验证方案可追溯。受阻的下游卡有具体解除条件。
**Verification:** L1调查。A1使用官方原始文档与最小真实请求的脱敏结果。A2源码调用链检查和主代理合同审查。A3官方配额/运行文档、可用配置状态和方案检查。本卡不跑应用全套测试。外部核验失败不得标记该项通过。


### 所有权、排除项与可复用证据

本卡对仓库文件只有只读所有权，调查范围按任务卡执行。最终报告交主代理落入共享架构和记录。不得写架构/任务/进度/验收/决策，不得实现功能、应用迁移、启用部署、commit/push或向外部发送消息。不读取或打印密钥值。旧研究链接作为检索起点，技术可变事实使用当前官方来源和实际响应核验。

INIT证据可用于确认流程结构与已检查源码位置。没有可复用的本阶段真实气象、模型、调度或观测验收结果。按A1/A2/A3执行最小验证，不启动整套测试、浏览器或原始数据大批量下载。遇到公开合同缺口或产品歧义，向主代理报告具体需要决定的事项，继续独立可完成调查。

### 完成报告

报告任务ID、调查路径、A1/A2/A3逐项结果、实际请求/命令和环境、来源日期、脱敏响应或定位、建议合同/参数、授权及环境缺口、受影响卡与解除条件。说明文件改动情况，配置profile/model/effort与观察到的运行元数据分别列出。保留失败和未执行项。保持可接受同任务定向修正，主代理接受或退休前不领取新任务。

## 后续任务的实例化规则

派发T02–T15时，主代理按当前TASKS完整复制对应卡，替换本文T01的ID、完整卡、配置和范围，并逐项写明以下实际值后再发送。

1. 当前绝对文档映射、仓库指令、已接受技术合同与基线。
2. 精确拥有文件、已有未提交编辑、相邻worker和排除项。共享记录始终归主代理。
3. 全部依赖的证据ID、适用文件/环境及尚需补充的检查。
4. 当前profile/model/effort和路由理由，已安装完整worker指令及实际可用派发机制。
5. 每个验收项的最小验证、工具/环境、已获准用量、已知阻塞与报告格式。

每个worker只接受一个任务。主代理复核证据后更新状态。不因worker自报完成就勾选任务。同任务修正可交原worker，变更配置时结束旧worker并以全新上下文重新派发。
