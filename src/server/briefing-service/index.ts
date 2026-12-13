/**
 * 文件作用：摄影日刊简报的服务端入口。首页 SSR 与简报 API 共读当期版面，天气抓取由后台 worker 执行。
 *
 * 模块调用关系：
 * - 上游调用方：首页 app/page.tsx、/api/briefing 和工作区建议路由 advice-routes。
 * - 下游依赖：geocoding 解析地点，journal/generation/store 与 journal/reader 读取当期日刊，shared-service 封装简报响应，runtime/wake 唤醒 worker。
 */
import "server-only";
import { resolveLocation } from "../providers/geocoding";
import { createSharedBriefingService } from "./shared-service";
import { createGenerationStore } from "../journal/generation/store";
import { createJournalReader } from "../journal/reader";
import { wakeJournalWorker } from "../journal/runtime/wake";

/** SSR and API read one current shared edition; only the worker fetches weather. */
export const getBriefing = createSharedBriefingService({ clock: Date.now, resolveLocation,
  reader: createJournalReader(createGenerationStore({ now: () => new Date() }), { wake: async () => { await wakeJournalWorker(); } }),
});
export { createSharedBriefingService } from "./shared-service";
export { briefingFailure } from "./result";
export type { JournalReadResult } from "../../shared/journal-read";
