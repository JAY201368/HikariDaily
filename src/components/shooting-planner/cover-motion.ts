import { objectMotion } from '../prototype-frontend/peer-objects';

// The left page travels on the back of the cover while the stationary copy is masked.
// Swap the copies only when they occupy the same position at the end of the turn.
export async function turnPlannerCover(cover: HTMLElement, book: HTMLElement, opening: boolean, immediate: boolean) {
  const back = cover.querySelector<HTMLElement>('.cover-back-face')!;
  const leftPage = book.querySelector<HTMLElement>('.spread > .page.left');
  const single = book.closest('.mobile-single');
  back.replaceChildren(...(!single && leftPage ? [leftPage.cloneNode(true)] : []));
  book.style.clipPath = single ? '' : 'inset(-20px -100px -40px 50%)';
  cover.hidden = false;
  const closed = 'rotateY(0deg)';
  const open = 'perspective(1800px) rotateY(-180deg)';
  await objectMotion(cover, opening ? [{ transform: closed }, { transform: open }] : [{ transform: open }, { transform: closed }], opening ? 280 : 240, immediate);
  if (opening) {
    cover.hidden = true;
    book.style.clipPath = '';
    back.replaceChildren();
  }
}
