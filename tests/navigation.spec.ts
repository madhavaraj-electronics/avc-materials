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
test("approved student navigates subject and unit using a fixture API", async ({
  context,
  page,
}) => {
  await context.addCookies([
    { name: "portal", value: "fixture", url: "http://localhost:3000" },
  ]);
  await page.route("**/api/workspace", (route) =>
    route.fulfill({
      json: {
        profile: { approved: true },
        subjects: [{ id: "example", name: "Fixture subject", units: 3 }],
        categories: [],
        items: [],
      },
    }),
  );
  await page.goto("/departments/1/1");
  await page.getByText("Fixture subject").click();
  await page.getByText("Unit 2").click();
  await expect(page).toHaveURL(/subject=example&unit=2/);
  await expect(page.getByText("No materials here yet.")).toBeVisible();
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
