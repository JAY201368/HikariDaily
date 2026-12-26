import type { Plan } from './index';

export function fieldFor(plan: Plan, key: string) {
  const [scope, id, field] = key.split('/');
  if (scope === 'plan' && id === plan.id && ['intent', 'notes'].includes(field)) return plan;
  const fields = { checklist: 'label', photos: 'caption', extraPages: 'text', schedule: 'detail' };
  if (!Object.hasOwn(fields, scope) || fields[scope as keyof typeof fields] !== field) return;
  return plan[scope as keyof typeof fields].find((item) => item.id === id);
}

/** Keep UTF-16 offsets in the same coordinate space as native selectionStart.
 * A replacement of the whole citation removes its binding, never the paper in the clip. */
export function adjustCitations(plan: Plan, key: string, start: number, end: number, delta: number) {
  plan.references = plan.references.filter((ref) => {
    const a = ref.anchor;
    if (!a || a.key !== key || a.end <= start) return true;
    if (a.start >= end) {
      a.start += delta;
      a.end += delta;
      return true;
    }
    if (end >= a.end && (start <= a.start || a.mode === 'quote')) return false;
    // A selection spanning two links must not assign the replacement to both.
    if (start < a.start) a.start = end + delta;
    a.end = end > a.end ? start : a.end + delta;
    a.custom = true;
    return a.end > a.start;
  });
}

export function adjustTextEdit(plan: Plan, key: string, before: string, after: string, limit = before.length) {
  let start = 0;
  while (start < limit && start < after.length && before[start] === after[start]) start++;
  let end = before.length,
    next = after.length;
  while (end > start && next > start && before[end - 1] === after[next - 1]) {
    end--;
    next--;
  }
  adjustCitations(plan, key, start, end, after.length - before.length);
  return { start, end };
}

export function pruneCitations(plan: Plan) {
  plan.references = plan.references.filter((ref) => !ref.anchor || fieldFor(plan, ref.anchor.key));
}

/** An update or insertion shifts manual breaks and neighbouring references together. */
export function replaceRange(plan: Plan, key: string, start: number, end: number, text: string) {
  const owner = fieldFor(plan, key) as Record<string, string> | undefined;
  const field = key.split('/')[2],
    before = owner?.[field];
  if (!owner || before === undefined || start < 0 || end < start || end > before.length) return false;
  const delta = text.length - (end - start);
  if (before.length + delta > 500000) return false;
  const breaks = plan.breaks[key];
  if (breaks)
    plan.breaks[key] = [
      ...new Set(breaks.filter((n) => n <= start || n >= end).map((n) => (n >= end ? n + delta : n))),
    ];
  adjustCitations(plan, key, start, end, delta);
  owner[field] = before.slice(0, start) + text + before.slice(end);
  return true;
}
