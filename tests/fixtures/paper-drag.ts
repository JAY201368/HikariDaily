import { expect, test, type Locator, type Page } from '@playwright/test';

/** Exercise the actual pointer path, including touchend after pointerup on phones. */
export async function checkPaperCorners(page: Page, spread: Locator, leaf: Locator, printed: Locator) {
  const { hasTouch, reducedMotion } = test.info().project.use;
  const touch = hasTouch ? await page.context().newCDPSession(page) : null;
  const box = (await spread.boundingBox())!;
  const numbers = printed.locator('.page-number > span:last-child');
  const pages = await numbers.count();
  const firstNumber = () => numbers.first().evaluate(node => Number(node.textContent));
  const pose = () => leaf.evaluate(node => getComputedStyle(node).transform);
  const residue = page.locator('.paper-hinge, .paper-turn-shadow, .turning-base, [data-paper-dragging], [data-under-leaf], [data-lifted]');

  async function drag(forward: boolean, returnToStart: boolean) {
    const x = forward ? box.x + box.width - 16 : box.x + 16;
    const y = forward ? box.y + box.height - 16 : box.y + 16;
    const move = async (distance: number) => {
      const to = x + (forward ? -1 : 1) * distance * box.width;
      if (touch) await touch.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x:to, y}]});
      else await page.mouse.move(to, y);
    };
    if (touch) await touch.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x, y}]});
    else { await page.mouse.move(x, y); await page.mouse.down(); }
    await move(.20);
    if (reducedMotion === 'reduce') await expect(leaf).toBeHidden();
    else await expect(leaf).toBeVisible();
    const initial = reducedMotion === 'reduce' ? null : await pose();
    await move(.60);
    if (initial) await expect.poll(pose).not.toBe(initial);
    expect(await firstNumber()).toBe(forward ? 1 : pages + 1);
    if (returnToStart) await move(.06);
    if (touch) await touch.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    else await page.mouse.up();
    await expect(leaf).toBeHidden();
    await expect(residue).toHaveCount(0);
    await expect.poll(firstNumber).toBe(!returnToStart && forward ? pages + 1 : 1);
  }
  try {
    await drag(true, true);
    await drag(true, false);
    await drag(false, false);
  } finally {
    await touch?.detach();
  }
}
