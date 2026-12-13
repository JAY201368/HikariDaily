/**
 * 文件作用：维护日刊固定地点清单，同步省会地点并将有效访问登记为当期检查。
 *
 * 模块调用关系：
 * - 上游调用方：简报导航登记、日刊 HTTP 和调度器，以及 worker 的 cron 与状态脚本。
 * - 下游依赖：geocoding 的 provider 与 upstream 提供后台地点解析，store/contracts 统一日界，generation/store 提供登记接口。
 */
import 'server-only';
import { z } from 'zod';
import type { SourceTarget } from '../../../domain/normalization';
import { resolveLocation } from '../../providers/geocoding';
import { createLocationProvider } from '../../providers/geocoding/provider';
import { createLocationUpstream } from '../../providers/geocoding/upstream';
import type { GenerationStore } from '../generation/store';
import { shanghaiDay } from '../store/contracts';
import { PUBLIC_DEMO_AI_PLACES, publicDemoEnabled } from '../../public-demo';

// Background processes have no Next Data Cache context. The normal fixed
// provider still validates normalization and the actual fetched-at age.
const backgroundLocations = createLocationProvider(createLocationUpstream());

/** The agreed 23 provincial capitals, including Taipei. Municipalities and
 * autonomous-region capitals are outside this particular fixed list. */
export const PROVINCIAL_CAPITALS = Object.freeze([
  ['石家庄', 1795270], ['太原', 1793511], ['沈阳', 2034937], ['长春', 2038180], ['哈尔滨', 2037013],
  ['南京', 1799962], ['杭州', 1808926], ['合肥', 1808722], ['福州', 1810821], ['南昌', 1800163],
  ['济南', 1805753], ['郑州', 1784658], ['武汉', 1791247], ['长沙', 1815577], ['广州', 1809858],
  ['海口', 1809078], ['成都', 1815286], ['贵阳', 1809461], ['昆明', 1804651], ['西安', 1790630],
  ['兰州', 1804430], ['西宁', 1788852], ['台北', 1668341],
] as const);
const placeId = z.string().regex(/^geonames:[1-9]\d{0,15}$/);

export function pinnedPlaceIds(value = process.env.HIKARI_JOURNAL_PINNED_PLACE_IDS): string[] {
  if (publicDemoEnabled()) return [...PUBLIC_DEMO_AI_PLACES];
  const ids = value === undefined
    ? PROVINCIAL_CAPITALS.map(([, id]) => `geonames:${id}`)
    : z.array(placeId).max(100).parse(JSON.parse(value));
  return [...new Set(ids)];
}

export async function synchronizePinnedPlaces(
  store: GenerationStore,
  resolve = backgroundLocations.resolveLocation,
  ids = pinnedPlaceIds(),
) {
  const current = (await store.pool().query('SELECT id,target,pinned FROM journal_places')).rows;
  // Resolve every addition before mutating the active list. A source failure
  // preserves the previous configuration for the next bounded wake.
  const additions: SourceTarget[] = [];
  for (const id of ids) {
    if (current.some(row => row.id === id && row.pinned)) continue;
    const location = await resolve(id);
    additions.push({
      locationId: location.id,
      latitude: location.latitude,
      longitude: location.longitude,
      localDate: shanghaiDay(store.instant()),
    });
  }
  for (const row of current) {
    if (row.pinned && !ids.includes(row.id)) await store.setPinned(row.target, false);
  }
  for (const target of additions) {
    await store.setPinned(target, true);
  }
  return ids;
}

export async function registerJournalVisit(store: GenerationStore, id: string, resolve = resolveLocation) {
  placeId.parse(id);
  const location = await resolve(id);
  const place = await store.visit({
    locationId: location.id,
    latitude: location.latitude,
    longitude: location.longitude,
    localDate: shanghaiDay(store.instant()),
  });
  const check = await store.enqueueCurrentCheck(id);
  return { place, check };
}
