/**
 * 文件作用：摄影日刊简报的服务端入口。首页 SSR 与简报 API 共读当期版面，天气抓取由后台 worker 执行。
 *
 * 模块调用关系：
 * - 上游调用方：首页 app/page.tsx、/api/briefing 和工作区建议路由 advice-routes。
 * - 下游依赖：geocoding 解析地点，journal/generation/store 与 journal/reader 读取当期日刊，shared-service 封装简报响应，runtime/wake 唤醒 worker。
 */
import "server-only";
import { publicDemoEnabled } from "../public-demo";
import { resolveLocation } from "../providers/geocoding";
import { createSharedBriefingService } from "./shared-service";
import { createGenerationStore } from "../journal/generation/store";
import { createJournalReader } from "../journal/reader";
import { wakeJournalWorker } from "../journal/runtime/wake";

function createService(cacheEntries?: number) {
  const store = createGenerationStore({ now: () => new Date(), cacheEntries });
  return createSharedBriefingService({ clock: Date.now, resolveLocation,
    reader: createJournalReader(store, { wake: async () => { await wakeJournalWorker(); } }),
  });
}

// Next can load the page and API in separate module graphs. Share only the
// public demo service in one production process. Each read still checks the
// current DB head, clocks and authority. No response or session is cached.
const runtime = globalThis as typeof globalThis & { hikariDemoBriefing?: ReturnType<typeof createService> };
export const getBriefing = publicDemoEnabled() && process.env.NODE_ENV === 'production'
  ? runtime.hikariDemoBriefing ??= createService(3)
  : createService();
export { createSharedBriefingService } from "./shared-service";
export { briefingFailure } from "./result";
export type { JournalReadResult } from "../../shared/journal-read";
