import { test, expect } from "@playwright/test";
for (const width of [375, 768, 1440])
  test("department navigation at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 930 });
    await page.goto("/");
    await expect(page.locator(".card")).toHaveCount(6);
    await expect(page.getByRole("link", { name: "Log in" })).toHaveCount(width >= 640 ? 1 : 0);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await page.screenshot({
      path: "/tmp/portal-" + width + ".png",
      fullPage: true,
    });
    await page.getByRole("link", { name: /Computer Science/ }).click();
    await page.getByText("Semester 4", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  });
test("a forged session cookie cannot unlock protected departments", async ({ context, page }) => {
  await context.addCookies([{ name: "portal", value: "fixture", url: "http://127.0.0.1:3317" }]);
  await page.goto("/departments/1/1");
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect(page.getByText("Fixture subject")).toHaveCount(0);
});
test("registration sends a POST and displays the verification step", async ({ page }) => {
  await page.route("**/api/register", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toMatchObject({
      full_name: "Test Student", email: "student@example.org", password: "secret",
    });
    await route.fulfill({ json: { next: "verify", message: "Check your email" } });
  });
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Test Student");
  await page.getByLabel("Email address").fill("student@example.org");
  await page.locator('input[name="password"]').fill("secret");
  await page.getByRole("button", { name: "Register", exact: true }).click();
  await expect(page.getByText("Check your email", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Verify email" })).toBeVisible();
  expect(page.url()).not.toContain("secret");
});
test("native registration POST never exposes credentials in a URL", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:3317/register");
  await page.getByLabel("Full name").fill("Test Student");
  await page.getByLabel("Email address").fill("student@example.org");
  await page.locator('input[name="password"]').fill("secret");
  const response = page.waitForResponse((r) => r.url().endsWith("/api/register") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Register", exact: true }).click();
  expect((await response).status()).toBe(303);
  await expect(page).toHaveURL(/\/register\?error=config$/);
  expect(page.url()).not.toContain("secret");
  await context.close();
});
test("unconfigured server fails closed", async ({ request }) => {
  for (const endpoint of [
    "read",
    "download",
    "admin",
    "workspace",
    "order",
    "webhook",
  ]) {
    const response = await request.post("/api/" + endpoint, {
      data: { operation: "upload" },
    });
    expect(response.status()).toBe(503);
  }
});
