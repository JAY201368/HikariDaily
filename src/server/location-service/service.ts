/**
 * 文件作用：校验地点搜索关键词与返回列表，将异常归并为地点服务错误。
 *
 * 模块调用关系：
 * - 上游调用方：location-service/index 创建搜索服务。
 * - 下游依赖：geocoding/input 解析关键词，domain/schemas 校验地点，http/errors 提供统一错误，contracts 约束注入的搜索函数。
 */
import "server-only";
import { LocationSchema } from "../../domain/schemas";
import type { Location } from "../../domain/types";
import { LocationError } from "../http/errors";
import { parseLocationQuery } from "../providers/geocoding/input";
import type { LocationSearchDependencies } from "./contracts";

const LocationSearchResultsSchema = LocationSchema.array().max(10);

export function createLocationSearchService(deps: LocationSearchDependencies) {
  return async function searchLocations(query: unknown): Promise<Location[]> {
    try {
      const validQuery = parseLocationQuery(query);
      const candidates = await deps.searchLocations(validQuery);
      const results = LocationSearchResultsSchema.safeParse(candidates);
      if (!results.success) throw new LocationError("LOCATION_UNAVAILABLE");
      return results.data;
    } catch (error) {
      throw error instanceof LocationError ? error : new LocationError("LOCATION_UNAVAILABLE");
    }
  };
}
