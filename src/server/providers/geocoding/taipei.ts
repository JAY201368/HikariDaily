/**
 * 文件作用：保存经核验的台北 GeoNames 固定记录，并识别台北查询词与记录。
 *
 * 模块调用关系：
 * - 上游调用方：geocoding/provider 执行固定地点处理，normalization 识别地点记录。
 * - 下游依赖：无内部模块依赖。
 */
import 'server-only';
/** Fixed GeoNames record verified by T10P. These are geographical source facts;
 * Location.timezone continues to express the product's Asia/Shanghai day boundary. */
export const TAIPEI_GEONAMES_RECORD = Object.freeze({
  id: 1668341, name: '台北', latitude: 25.05306, longitude: 121.52639,
  country_code: 'TW', feature_code: 'PPLC', timezone: 'Asia/Taipei',
  admin1: '臺灣', admin1_id: 7280291,
});
export const isTaipeiQuery = (query: string) => ['台北', '臺北', 'taipei'].includes(query.trim().toLowerCase());
export const isTaipeiRecord = (r: typeof TAIPEI_GEONAMES_RECORD | Record<string, unknown>) =>
  r.id === 1668341 && r.latitude === 25.05306 && r.longitude === 121.52639 && r.country_code === 'TW' &&
  r.feature_code === 'PPLC' && r.timezone === 'Asia/Taipei' && r.admin1_id === 7280291;
