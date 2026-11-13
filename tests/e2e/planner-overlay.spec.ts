import { expect, test } from '@playwright/test';

test.skip(process.env.HIKARI_SOURCE_MODE !== 'fixture', 'Explicit fixture weather required');

test('planner page grows and closes from the surrounding background', async ({ page }) => {
  if (test.info().project.name === 'wide') await page.setViewportSize({ width: 1920, height: 960 });
  await page.goto('/?place=geonames:1796236');
  await expect(page.locator('.dial-marks line')).toHaveCount(24);
  await page.locator('.notebook-object').evaluate(el => (el as HTMLButtonElement).click());
  const dialog = page.locator('.notebook-dialog');
  await expect(dialog).toHaveAttribute('data-phase', 'reading');
  await expect(dialog).toBeFocused();
  await expect(dialog.locator('.notebook-dialog-heading')).toHaveCount(0);

  const paper = await dialog.locator('.planner-welcome-page').boundingBox();
  expect(paper).not.toBeNull();
  expect(paper!.y).toBeGreaterThan(75);
  if (test.info().project.name === 'wide') {
    expect(paper!.width).toBeGreaterThan(850);
    expect(paper!.height).toBeGreaterThan(750);
  } else {
    expect(paper!.height).toBeGreaterThan(650);
  }
  await dialog.locator('.planner-welcome-page').click({ position: { x: 10, y: 10 } });
  await expect(dialog).toHaveAttribute('data-phase', 'reading');
  await dialog.click({ position: { x: 5, y: 5 } });
  await expect(dialog).not.toBeVisible();

  await page.locator('.notebook-object').evaluate(el => (el as HTMLButtonElement).click());
  await expect(dialog).toHaveAttribute('data-phase', 'reading');
  await page.mouse.click(2, 2);
  await expect(dialog).not.toBeVisible();
});

test('signed-in planner keeps its book controls inside the enlarged reader', async ({ page }) => {
  const database = process.env.HIKARI_TEST_DATABASE_URL;
  test.skip(!database || database !== process.env.HIKARI_DATABASE_URL || !/test/i.test(new URL(database).pathname), 'Explicit isolated planner test database required');
  if (test.info().project.name === 'wide') await page.setViewportSize({ width: 1920, height: 960 });
  const password = 'planner-overlay-test-passphrase';
  const origin = 'http://localhost:3100';
  const register = await page.request.post(`${origin}/api/workspace/auth/register`, {
    headers: { Origin: origin },
    data: { username: `overlay_${test.info().project.name.replaceAll('-', '_')}_${Date.now().toString(36)}`, password },
  });
  expect(register.ok()).toBeTruthy();
  try {
    await page.goto('/?place=geonames:1796236');
    await expect(page.locator('.dial-marks line')).toHaveCount(24);
    await page.locator('.notebook-object').evaluate(el => (el as HTMLButtonElement).click());
    const dialog = page.locator('.notebook-dialog');
    await expect(dialog).toHaveAttribute('data-phase', 'reading');
    await expect(dialog.locator('.planner-writing-page > .planner-paged-paper')).toBeVisible();
    const save = dialog.getByRole('button', { name: '保存版本', exact: true });
    await expect(save).toHaveCount(0);
    await expect(dialog.getByText('选择或新建计划', { exact: true })).toHaveCount(0);
    await expect(dialog.locator('.planner-toolbar')).toHaveCount(0);
    await expect(dialog.locator('.planner-pad-caption')).toHaveText('AGENT ↗');
    if (test.info().project.name !== 'wide') await dialog.getByRole('button', { name: '☷ 策划案与机位册', exact: true }).click();
    await dialog.getByRole('button', { name: '新建计划', exact: true }).click();
    const title = dialog.getByLabel('计划名称', { exact: true });
    await expect(title).toBeVisible();
    await expect(save).toHaveCount(0);
    await title.fill('内页保存测试');
    await expect(save).toBeVisible();
    await expect(dialog.locator('.planner-paged-paper > .planner-toolbar').getByRole('button', { name: '保存版本', exact: true })).toBeVisible();
    await save.click();
    await expect(dialog.getByTestId('save-status')).toContainText('已保存版本 1');
    await expect(save).toHaveCount(0);
    await title.fill('修改后的计划');
    await expect(save).toBeVisible();
    await title.fill('内页保存测试');
    await expect(save).toHaveCount(0);
    await title.fill('修改后的计划');
    await expect(save).toBeVisible();
    const bounds = await save.boundingBox();
    const book = await dialog.locator('.planner-writing-page > .planner-paged-paper').boundingBox();
    expect(bounds!.y).toBeGreaterThan(book!.y + book!.height * .88);
    const viewport = page.viewportSize()!;
    expect(Math.abs(book!.y + book!.height / 2 - viewport.height / 2)).toBeLessThan(4);
    const tabStyle = await save.evaluate(el => ({ decoration: getComputedStyle(el).textDecorationLine, border: getComputedStyle(el).borderTopWidth }));
    expect(tabStyle.decoration).toBe('none');
    expect(tabStyle.border).toBe('1px');
    if (test.info().project.name === 'wide') {
      const index = await dialog.locator('.planner-directory').boundingBox();
      expect(Math.abs(index!.y + index!.height / 2 - viewport.height / 2)).toBeLessThan(4);
    }
    expect(bounds!.x + bounds!.width).toBeLessThan(book!.x + book!.width);
    const status = await dialog.getByTestId('save-status').boundingBox();
    const content = await dialog.locator('.planner-plan-heading > .planner-eyebrow').boundingBox();
    expect(status!.y + status!.height).toBeLessThan(content!.y);
    await page.screenshot({ path: `test-results/planner-adjustment-${test.info().project.name}.png` });
    await dialog.getByRole('button', { name: '删除计划', exact: true }).click();
    await expect(dialog.locator('.planner-toolbar').getByRole('button', { name: '确认删除', exact: true })).toBeVisible();
    await expect(dialog.locator('.planner-delete-confirm')).toHaveCount(0);
    await dialog.getByRole('button', { name: '删除计划', exact: true }).click();
    await expect(dialog.getByRole('button', { name: '确认删除', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '取出拍纸本' })).toBeVisible();
    const paper = await dialog.locator('.planner-writing-page > .planner-paged-paper').boundingBox();
    expect(paper).not.toBeNull();
    expect(paper!.y).toBeGreaterThan(-30);
    expect(paper!.y + paper!.height).toBeLessThan(test.info().project.name === 'wide' ? 1010 : 870);
    await dialog.locator('.planner-writing-page > .planner-paged-paper').click({ position: { x: 20, y: 20 } });
    await expect(dialog).toHaveAttribute('data-phase', 'reading');
    await dialog.click({ position: { x: 5, y: 5 } });
    await expect(dialog).not.toBeVisible();
  } finally {
    const deletion = await page.request.delete(`${origin}/api/workspace/auth/account`, { headers: { Origin: origin }, data: { password } });
    expect(deletion.ok()).toBeTruthy();
  }
});
