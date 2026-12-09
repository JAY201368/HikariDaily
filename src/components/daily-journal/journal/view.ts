/**
 * 文件作用：汇集日刊正文的渲染入口，并按阅读详情标识分派到对应栏目。
 *
 * 模块调用关系：
 * - 上游调用方：adapter.ts 通过此文件生成报纸、手册和各类详情。
 * - 下游依赖：委托 advice、light-sunset、schedule、detail-shell、editorial 和 sources 生成内容，使用 shared/journal-read 的快照类型。
 */

import type { Genre } from '../../../domain/types';
import type { ReadableJournal } from '../../../shared/journal-read';
import { journalAdviceHtml } from './advice';
import { journalLightHtml, journalSunsetHtml } from './light-sunset';
import { journalTimelineDetailHtml, journalWindowGroupHtml, journalWindowHtml } from './schedule';

export { journalAdviceHtml } from './advice';
export { journalIdentity, journalStatus } from './detail-shell';
export { diagramHtml, journalBookHtml, journalNewspaperHtml, journalStaticEditorialHtml, journalTimelineHtml } from './editorial';
export { journalLightHtml, journalSunsetHtml } from './light-sunset';
export {
    journalStaticWindowsHtml, journalTimelineDetailHtml, journalWindowGroupHtml, journalWindowHtml,
    overlappingPeriods, timelineLightPeriods, type LightPeriod,
} from './schedule';
export { journalSourcesHtml } from './sources';

export function journalDetailHtml(journal: ReadableJournal, kind: string): string | null {
    if (kind.startsWith('window-'))
        return journalWindowHtml(journal, kind.slice(7));
    if (kind.startsWith('windows-'))
        return journalWindowGroupHtml(journal, kind.slice(8).split(','));
    if (kind === 'timeline')
        return journalTimelineDetailHtml(journal);
    if (kind === 'overview')
        return journalLightHtml(journal);
    if (kind === 'sunset')
        return journalSunsetHtml(journal);
    const genre = bodyGenre(kind);
    return genre ? journalAdviceHtml(journal, genre) : null;
}

function bodyGenre(kind: string): Genre | undefined {
    return (['landscape', 'portrait', 'street'] as const).find(genre => kind === `advice-${genre}`);
}
