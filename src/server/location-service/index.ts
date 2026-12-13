/**
 * 文件作用：地点搜索的服务端入口，把默认地理编码实现接到搜索服务。
 *
 * 模块调用关系：
 * - 上游调用方：/api/locations。
 * - 下游依赖：geocoding 提供上游搜索，location-service/service 校验调用边界，contracts 对外转出依赖接口。
 */
import "server-only";
import { searchLocations as searchCachedLocations } from "../providers/geocoding";
import { createLocationSearchService } from "./service";

export const searchLocations = createLocationSearchService({ searchLocations: searchCachedLocations });
export { createLocationSearchService } from "./service";
export type { LocationSearchDependencies } from "./contracts";
