/**
 * 文件作用：定义地理编码加载接口及携带下载时间的缓存记录类型。
 *
 * 模块调用关系：
 * - 上游调用方：geocoding/cache、index、provider、upstream 引用类型，adapter 转出。
 * - 下游依赖：domain/types 提供地点类型。
 */
import type { Location } from "../../../domain/types";

export type LocationCacheEntry<T> = { fetchedAt: number; data: T };
export type LocationLoader = {
  search(query: string): Promise<LocationCacheEntry<Location[]>>;
  resolve(id: string): Promise<LocationCacheEntry<Location | null>>;
};
