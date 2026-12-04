import { test, expect } from "@playwright/test";

const owner = { id: "account-test", username: "摄影师", email: "photo@example.com" };
const initialModel = { configured: true, version: 1, baseUrl: "https://model.example/v1", model: "camera-model", capabilities: { text: "available", image: "untested", tools: "unavailable" } };

test("account folder preserves drafts and protects them on close", async ({ page }) => {
  let config = { ...initialModel };
  await page.route("**/api/workspace/auth/session", route => route.fulfill({ json: { data: owner, error: null } }));
  await page.route("**/api/workspace/model", async route => {
    if (route.request().method() === "PUT") { const input = route.request().postDataJSON(); config = { ...config, baseUrl: input.baseUrl, model: input.model, version: 2 }; }
    await route.fulfill({ json: { data: config, error: null } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await expect(page.getByText("photo@example.com")).toBeVisible();
  await page.getByRole("button", { name: "账户设置" }).click();
  const dialog = page.getByRole("dialog", { name: "全局账户与模型设置" });
  await expect(dialog.getByRole("heading", { name: "账户", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: /模型/ }).click();
  await expect(dialog.getByText("camera-model")).toBeVisible();
  await expect(dialog.locator(".account-model-status").getByRole("button", { name: "修改配置" })).toBeVisible();
  await expect(dialog.locator(".account-model-status").getByRole("button", { name: "移除配置" })).toBeVisible();
  await expect(dialog.getByText("模型能力")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "检测三项能力" })).toHaveCount(0);
  if (page.viewportSize()!.width < 768) await expect(dialog.locator(".account-model-status")).toHaveCSS("flex-direction", "column");
  await dialog.getByRole("button", { name: /修改配置/ }).click();
  if (page.viewportSize()!.width < 768) {
    await expect(dialog.getByLabel("模型名称")).toHaveCSS("font-size", "16px");
    await expect(dialog.locator(".workspace-account-heading")).toHaveCSS("position", "sticky");
  }
  await dialog.getByLabel("模型名称").fill("edited-model");
  await dialog.getByLabel("API Key（每次更新需重新输入）").fill("secret-test-key");
  await dialog.getByRole("button", { name: /拍摄计划/ }).click();
  await expect(dialog.getByRole("button", { name: "导入本机计划并开启同步" })).toBeVisible();
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox?.height).toBeLessThan(500);
  await expect(page.locator("dialog.shooting-sync")).toHaveCount(0);
  await dialog.getByRole("button", { name: /模型/ }).click();
  await expect(dialog.getByLabel("模型名称")).toHaveValue("edited-model");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button", { name: "继续编辑" }).click();
  await expect(dialog.getByLabel("模型名称")).toHaveValue("edited-model");
  await dialog.getByRole("button", { name: "保存配置" }).click();
  await expect(dialog.getByText("配置已验证并保存")).toBeVisible();
  await expect(dialog.getByLabel("模型名称")).toHaveCount(0);
  await expect(dialog.getByText("← 返回模型概览")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "账户菜单" })).toBeFocused();
});

test("account deletion offers verification and retry on failure", async ({ page }) => {
  await page.route("**/api/workspace/auth/session", route => route.fulfill({ json: { data: owner, error: null } }));
  await page.route("**/api/workspace/model", route => route.fulfill({ json: { data: initialModel, error: null } }));
  await page.route("**/api/workspace/auth/delete-code", route => route.fulfill({ json: { data: {}, error: null } }));
  await page.route("**/api/workspace/auth/account", route => route.fulfill({ status: 400, json: { data: null, error: { code: "BAD_CODE", message: "验证码错误，请重试" } } }));
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("button", { name: "账户设置" }).click();
  await page.getByRole("button", { name: /注销账户/ }).click();
  await expect(page.getByText("删除登录身份", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "发送注销验证码" }).click();
  await expect(page.getByText("注销验证码已发送至账户邮箱")).toBeVisible();
  await page.getByLabel("邮箱验证码").fill("123456");
  await page.getByRole("button", { name: "验证并永久注销账户" }).click();
  await expect(page.getByText("验证码错误，请重试")).toBeVisible();
  await expect(page.getByRole("button", { name: "验证并永久注销账户" })).toBeEnabled();
});

test("model failures are visible and unsaved drafts can be discarded", async ({ page }) => {
  await page.route("**/api/workspace/auth/session", route => route.fulfill({ json: { data: owner, error: null } }));
  await page.route("**/api/workspace/model", route => route.request().method() === "PUT"
    ? route.fulfill({ status: 422, json: { data: null, error: { code: "MODEL_AUTH_FAILED", message: "模型凭证无效" } } })
    : route.fulfill({ json: { data: initialModel, error: null } }));
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("button", { name: "账户设置" }).click();
  await page.getByRole("button", { name: /模型/ }).click();
  await page.getByRole("button", { name: /修改配置/ }).click();
  await page.getByLabel("模型名称").fill("discard-this");
  await page.getByLabel("API Key（每次更新需重新输入）").fill("bad-key");
  await page.getByRole("button", { name: "保存配置" }).click();
  await expect(page.getByText("模型凭证无效")).toBeVisible();
  await expect(page.getByLabel("模型名称")).toHaveValue("discard-this");
  await expect(page.getByLabel("API Key（每次更新需重新输入）")).toHaveValue("bad-key");
  await page.getByRole("button", { name: "关闭账户设置" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation.getByRole("button", { name: "继续编辑" })).toBeFocused();
  await confirmation.getByRole("button", { name: "放弃并关闭" }).click();
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("button", { name: "账户设置" }).click();
  await page.getByRole("button", { name: /模型/ }).click();
  await page.getByRole("button", { name: /修改配置/ }).click();
  await expect(page.getByLabel("模型名称")).toHaveValue("camera-model");
});

test("pending deletion opens the retry flow and keeps other settings unavailable", async ({ page }) => {
  await page.route("**/api/workspace/auth/session", route => route.fulfill({ json: { data: { ...owner, deletionStage: "pending" }, error: null } }));
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("button", { name: "账户设置" }).click();
  await expect(page.getByText("账户正在注销，私人功能已停用", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "重试完成注销" })).toBeEnabled();
  await expect(page.getByRole("navigation", { name: "设置分类" }).getByRole("button", { name: /拍摄计划/ })).toBeDisabled();
  await expect(page.getByRole("navigation", { name: "设置分类" }).getByRole("button", { name: /模型/ })).toBeDisabled();
});


test("identical identity is shown once and unconfigured model opens inline", async ({ page }) => {
  const emailOwner = { ...owner, username: owner.email };
  await page.route("**/api/workspace/auth/session", route => route.fulfill({ json: { data: emailOwner, error: null } }));
  await page.route("**/api/workspace/model", route => route.fulfill({ json: { data: { ...initialModel, configured: false, baseUrl: null, model: null }, error: null } }));
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await expect(page.locator(".account-menu-identity").getByText(owner.email)).toHaveCount(1);
  await page.getByRole("button", { name: "账户设置" }).click();
  const dialog = page.getByRole("dialog", { name: "全局账户与模型设置" });
  await expect(dialog.locator(".account-identity").getByText(owner.email)).toHaveCount(1);
  await dialog.getByRole("button", { name: "模型", exact: true }).click();
  await expect(dialog.getByLabel("服务地址")).toBeVisible();
  await expect(dialog.getByLabel("模型名称")).toBeVisible();
  await expect(dialog.getByLabel("API Key（每次更新需重新输入）")).toBeVisible();
  await expect(dialog.locator(".account-form > p")).toContainText("验证连通性");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});

test("personal model edits and in-place removal preserve keyboard focus", async ({ page }) => {
  await page.clock.install();
  let config = initialModel;
  const removals: unknown[] = [];
  await page.route("**/api/workspace/auth/session", route => route.fulfill({ json: { data: owner, error: null } }));
  await page.route("**/api/workspace/model", route => {
    if (route.request().method() === "DELETE") {
      removals.push(route.request().postDataJSON());
      return route.fulfill({ json: { data: config = { ...config, configured: false, version: 2 }, error: null } });
    }
    return route.fulfill({ json: { data: config, error: null } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("button", { name: "账户设置" }).click();
  const dialog = page.getByRole("dialog", { name: "全局账户与模型设置" });
  const modelTab = dialog.getByRole("button", { name: "模型", exact: true });
  await modelTab.click();
  await expect(dialog.getByRole("heading", { name: "个人模型" })).toBeVisible();
  await expect(dialog.locator(".account-intro")).toHaveText("公共日刊由站点统一生成。此配置仅用于你主动请求的个人摄影建议。");
  const edit = dialog.getByRole("button", { name: "修改配置" });
  const remove = dialog.getByRole("button", { name: "移除配置" });
  const confirm = dialog.getByRole("button", { name: "确认移除" });
  await remove.click();
  await expect(confirm).toBeFocused();
  expect(removals).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(remove).toBeFocused();
  await remove.click();
  await edit.press("Enter");
  await expect(dialog.getByLabel("服务地址")).toBeFocused();
  await expect(dialog.locator(".account-form > p")).toContainText("相关天气、太阳位置、摄影规则结果");
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("模型名称")).toBeFocused();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(edit).toBeFocused();
  await expect(remove).toBeVisible();
  await remove.click();
  await page.clock.fastForward(5000);
  await expect(remove).toBeFocused();
  await remove.click();
  await dialog.getByRole("button", { name: "账户", exact: true }).click();
  await modelTab.click();
  await expect(remove).toBeVisible();
  await remove.click();
  await confirm.click();
  await expect(dialog.getByText("模型配置已移除")).toBeVisible();
  expect(removals).toEqual([{ baseVersion: 1 }]);
});
