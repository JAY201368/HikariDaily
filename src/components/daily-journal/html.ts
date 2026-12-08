import { shanghaiIso } from '../../domain/time';
import { compactTimeRange } from './journal-format';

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
