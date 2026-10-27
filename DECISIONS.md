# AI 实施决策

既有决策见[docs/DECISIONS.md](docs/DECISIONS.md)。

## 2026-10-27 — T01 PostgreSQL与自主运行

- 使用PostgreSQL保存账户、JSON业务记录、私有图片和持久任务，避免依赖国外身份/对象存储服务；服务可在中国大陆自有Node环境运行，Serverless入口同库使用跨实例锁。
- 采用用户名密码与不透明session支持注册/跨设备登录，模型Key独立密钥环AES-GCM加密。无平台公共模型Key。
- 本次只作本地Git阶段提交，用户提供真实环境后可补真实验收；部署/付费仍需明确授权。环境缺证不构成缩减功能理由。
