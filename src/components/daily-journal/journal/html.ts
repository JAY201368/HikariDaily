/**
 * 文件作用：集中处理日刊模板的 HTML 转义、北京时间标签、时段、段落和说明列表。
 *
 * 模块调用关系：
 * - 上游调用方：adapter.ts、instrument-controls.ts 以及 journal 的报纸、仪表、详情和来源渲染模块调用。
 * - 下游依赖：domain/time 提供北京时间转换，format 提供紧凑的时段格式。
 */

import { shanghaiIso } from '../../../domain/time';
import { compactTimeRange } from './format';

/** Escape journal text before inserting it into authored markup. */
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
}[character]!));

export const time = (value: string | null) => value ? shanghaiIso(value).slice(11, 16) : '—';
export const stamp = (value: string | null) =>
    value ? `${shanghaiIso(value).slice(0, 19).replace('T', ' ')} 北京时间` : '未知 / 未提供';

export function compactStamp(value: string | null, localDate: string) {
    if (!value) return '未提供';
    const iso = shanghaiIso(value);
    return iso.startsWith(localDate) ? iso.slice(11, 16) : iso.slice(0, 16).replace('T', ' ');
}

export const range = (value: { start: string; end: string } | null) => value ? compactTimeRange(value) : '—';
export const notes = (items: readonly string[]) =>
    items.length ? `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '';
export const paragraph = (value: string, className = '') =>
    `<p${className ? ` class="${className}"` : ''}>${escapeHtml(value)}</p>`;
