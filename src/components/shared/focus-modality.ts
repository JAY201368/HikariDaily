const navigationKeys = new Set([
  'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End',
  'PageUp', 'PageDown', 'Enter', ' ', 'Escape',
]);
const mirrors = new Set<HTMLElement>();
let installed = false;

export function trackFocusModality(mirror?: HTMLElement, signal?: AbortSignal) {
  const html = document.documentElement;
  function set(modality: 'pointer' | 'keyboard') {
    if (html.dataset.inputModality === modality) return;
    html.dataset.inputModality = modality;
    for (const node of mirrors) node.dataset.inputModality = modality;
  }
  if (!installed) {
    installed = true;
    const pointer = () => set('pointer');
    window.addEventListener('pointerdown', pointer, { capture: true, passive: true });
    window.addEventListener('touchstart', pointer, { capture: true, passive: true });
    window.addEventListener('keydown', event => {
      if (navigationKeys.has(event.key)) set('keyboard');
    }, true);
  }
  if (mirror) {
    mirrors.add(mirror);
    if (html.dataset.inputModality) mirror.dataset.inputModality = html.dataset.inputModality;
    signal?.addEventListener('abort', () => mirrors.delete(mirror), { once: true });
  }
}
