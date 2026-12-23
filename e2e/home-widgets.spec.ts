// The grid on Home, in a browser, because two of its promises are only true or
// false once there is a layout: every tile holds what it draws, and nothing
// moves or folds under the press that finishes a task.
//
// `@release`, for the reason e2e/tasks.spec.ts states at its head.
import { expect, test, type Page } from "playwright/test";

import { freshNotes } from "./fresh-notes";

freshNotes();

async function login(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("Password").fill("e2e-password");
  await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url().endsWith("/api/auth") && candidate.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  await expect(page).toHaveURL("/", { timeout: 20_000 });
}

async function post(page: Page, target: string, body: unknown) {
  const status = await page.evaluate(
    async ([url, json]) =>
      (
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: json,
        })
      ).status,
    [target, JSON.stringify(body)] as const,
  );
  expect(status, target).toBeLessThan(300);
}

const order = (page: Page) =>
  page
    .locator("[data-widget]")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.widget));

test("@release Home's tiles hold their content and stay put while a day is finished", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await login(page);
  const today = await page.evaluate(() => {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  });
  await post(page, "/api/page", { parentId: null, title: "A page with rather a long title to cut" });
  for (const title of ["First", "Second", "Third with a title long enough to need cutting short"]) {
    await post(page, "/api/tasks", { title, when: today });
  }

  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator('[data-widget="today"] .brain-task-row-item')).toHaveCount(3);
    const spilled = await page.locator(".brain-widget").evaluateAll((nodes) =>
      nodes
        .filter(
          (node) => node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1,
        )
        .map((node) => (node as HTMLElement).dataset.widget),
    );
    expect(spilled, `${width}px`).toEqual([]);
    const sideways = await page
      .locator(".brain-page-scroll")
      .evaluate((node) => node.scrollWidth - node.clientWidth);
    expect(sideways, `${width}px`).toBe(0);
  }

  // Past the moment the order is fixed: finishing work must not fold the list.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const tile = page.locator('[data-widget="today"]');
  await expect(tile.locator(".brain-task-row-item")).toHaveCount(3);
  await page.waitForTimeout(1_500);
  const before = await order(page);
  await expect(tile).toHaveAttribute("data-size", "large");
  await tile.locator(".brain-task-box").first().click();
  await expect(tile.locator("[data-hub-count]")).toHaveText("2");
  await expect(tile).toHaveAttribute("data-size", "large");
  const after = await order(page);
  // Finishing something may bring "Closed this week" in at the end, nothing else.
  expect(after.slice(0, before.length)).toEqual(before);
});
