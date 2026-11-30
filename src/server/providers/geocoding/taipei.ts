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
