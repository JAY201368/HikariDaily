# 地点搜索 LangGraph

`GET /api/locations` 通过 [地点搜索服务](../src/server/location-service/index.ts) 执行以下三步。

| 节点 | 职责 |
| --- | --- |
| `validate_query` | 修剪并校验搜索内容，准备服务端查询。 |
| `search_locations` | 经共享地点缓存调用固定的地名提供方。 |
| `validate_results` | 校验候选结构和数量，返回公开地点或稳定错误。 |

[图与节点](../src/server/location-service/graph.ts) · [地点数据与缓存](data-sources.md)

共享日刊的读取、天气证据与出刊由 [当前架构](ARCHITECTURE.md) 中的日刊服务与 worker 处理。地点搜索的定向检查见 [location-graph.test.ts](../tests/contracts/location-graph.test.ts)。
