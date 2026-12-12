/**
 * 文件作用：对齐袋口与书脊的封面取放轨迹，让扉页、纸叠和封壳一起开合。
 *
 * 模块调用关系：
 * - 上游调用方：shooting-planner/index.tsx。
 * - 下游依赖：shared/peer-objects 的可取消物件动效和 shared/paper-turn 的印刷副本。
 */

import { objectMotion } from '../shared/peer-objects';
import { clonePaperFace } from '../shared/paper-turn';

export async function turnPlannerCover(cover: HTMLElement, book: HTMLElement, opening: boolean, immediate: boolean) {
  const back = cover.querySelector<HTMLElement>('.cover-back-face')!;
  const left = book.querySelector<HTMLElement>('#spread > .page.left');
  const single = book.closest('.mobile-single');
  if (left && !single) {
    // Use the very same board and paginated paper as the resting left half.
    const backing = document.createElement('div');
    backing.style.cssText = 'position:absolute;inset:0 auto 0 0;width:200%;clip-path:inset(-18px 50% -32px -24px)';
    backing.style.setProperty('--book-progress', book.style.getPropertyValue('--book-progress'));
    for (const layer of book.querySelectorAll(':scope > .book-board, :scope > .page-edges')) backing.append(clonePaperFace(layer));
    back.style.overflow = 'visible';
    back.replaceChildren(backing, clonePaperFace(left));
    book.style.clipPath = 'inset(-20px -100px -40px 50%)';
  }
  cover.hidden = false;
  const closed = { transform: 'perspective(2100px) rotateY(0deg)' };
  const open = { transform: 'perspective(2100px) rotateY(-180deg)' };
  try {
    await objectMotion(cover, opening ? [closed, open] : [open, closed], opening ? 370 : 300, immediate);
  } finally {
    back.replaceChildren();
    back.style.overflow = '';
    if (opening) {
      cover.hidden = true;
      book.style.clipPath = '';
    }
  }
}
