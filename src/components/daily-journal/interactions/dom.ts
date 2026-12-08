export function $<T extends Element = HTMLElement>(selector: string, root: Document | Element = document): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`Missing journal node: ${selector}`);
  return node;
}

export function $$<T extends Element = HTMLElement>(selector: string, root: Document | Element = document): T[] {
  return [...root.querySelectorAll<T>(selector)];
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export type Listen = <K extends keyof GlobalEventHandlersEventMap>(
  target: EventTarget,
  type: K,
  callback: (event: GlobalEventHandlersEventMap[K]) => void,
  options?: AddEventListenerOptions,
) => void;

export function createEventScope() {
  const scope = new AbortController();
  const on: Listen = (target, type, callback, options = {}) => {
    target.addEventListener(type, callback as EventListener, { ...options, signal: scope.signal });
  };
  return { on, abort: () => scope.abort() };
}

export const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

export function cloneInert(node: Element) {
  const clone = node.cloneNode(true) as HTMLElement;
  for (const child of [clone, ...$$('*', clone)]) {
    child.removeAttribute('id');
    child.removeAttribute('for');
    child.removeAttribute('aria-labelledby');
    if (child.matches('button,a,input,select,textarea,[tabindex]')) child.setAttribute('tabindex', '-1');
  }
  clone.setAttribute('aria-hidden', 'true');
  clone.inert = true;
  return clone;
}

export function activate(node: HTMLElement, active: boolean) {
  node.inert = !active;
  node.setAttribute('aria-hidden', String(!active));
}

export type ReadingAnchor = { key: string; offset: number };

export function readingAnchor(root: HTMLElement, selector: string, boundary: number): ReadingAnchor | null {
  const nodes = $$(selector, root);
  const node = nodes.find(item => item.getBoundingClientRect().bottom > boundary) ?? nodes.at(-1);
  return node ? {
    key: node.dataset.readingAnchor ?? node.dataset.detailSection ?? '',
    offset: node.getBoundingClientRect().top - boundary,
  } : null;
}

export type JournalMode = {
  readonly mobilePortrait: boolean;
  readonly compact: boolean;
  readonly staticMode: boolean;
  readonly reducedMotion: boolean;
};
