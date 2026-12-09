/**
 * 文件作用：声明地点搜索服务所需的注入接口，约束输入关键词与返回地点列表。
 *
 * 模块调用关系：
 * - 上游调用方：location-service/service 使用该接口，location-service/index 对外转出。
 * - 下游依赖：domain/types 提供地点类型。
 */
import type { Location } from "../../domain/types";

export type LocationSearchDependencies = {
  searchLocations: (query: string) => Promise<Location[]>;
};
