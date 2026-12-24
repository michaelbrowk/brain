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
    const spills = () => page.locator(".brain-widget").evaluateAll((nodes) =>
      nodes
        .filter(
          (node) => node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1,
        )
        .map((node) => {
          // Which element, and by how much: a name alone cannot be acted on
          // from a machine with other fonts.
          const tile = node.getBoundingClientRect();
          const out = [...node.querySelectorAll("*")].filter((child) => {
            const box = child.getBoundingClientRect();
            return box.width > 0 && (box.right > tile.right + 1 || box.bottom > tile.bottom + 1);
          });
          return [
            (node as HTMLElement).dataset.widget,
            (node as HTMLElement).dataset.size,
            `${node.scrollWidth - node.clientWidth}x${node.scrollHeight - node.clientHeight} over`,
            ...out.slice(0, 3).map((child) => child.outerHTML.slice(0, 160)),
          ].join(" | ");
        }),
    );
    const spilled = await spills();
    if (spilled.length > 0) {
      // Whether it stays is the first thing anyone will ask.
      await page.waitForTimeout(1_500);
      const later = await spills();
      expect(spilled, `${width}px, and 1.5s later: ${JSON.stringify(later)}`).toEqual([]);
    }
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
  // The old number fades out over the new one, so for a tenth of a second there
  // are two, and a strict locator that looks then fails at once.
  await expect(tile.locator("[data-hub-count]").last()).toHaveText("2");
  await expect(tile).toHaveAttribute("data-size", "large");
  const after = await order(page);
  // Finishing something may bring "Closed this week" in at the end, nothing else.
  expect(after.slice(0, before.length)).toEqual(before);
});

test("@release an agent's widget arrives on an open Home, and the owner pins and hides it", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await login(page);
  await post(page, "/api/page", { parentId: null, title: "Seoul" });
  const write = async (name: string, args: unknown) => {
    // The token `scripts/e2e-dev.mjs` gives the disposable server.
    const answer = await page.request.post("/api/mcp", {
      headers: {
        authorization: "Bearer brain-e2e-mcp-token-not-for-production",
        accept: "application/json, text/event-stream",
      },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    expect(answer.ok()).toBe(true);
    expect(await answer.text()).not.toContain('"isError":true');
  };

  await page.goto("/");
  await expect(page.locator('[data-widget="calendar"]')).toBeVisible();
  await write("write_home_widget", {
    id: "trip",
    title: "Trip",
    size: "small",
    blocks: [{ type: "number", value: "12", unit: "days", note: "until the flight" }],
  });
  await write("set_home_headline", { text: "Pack for Seoul" });
  const tile = page.locator('[data-widget="trip"]');
  await expect(tile).toContainText("until the flight");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pack for Seoul");

  // From the keyboard, through the same menu a right click opens.
  await tile.getByRole("button", { name: "Trip: options" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Pin" }).click();
  await expect.poll(async () => (await order(page))[0]).toBe("trip");
  await page.reload();
  await expect.poll(async () => (await order(page))[0]).toBe("trip");

  await tile.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide" }).click();
  await expect(tile).toHaveCount(0);
  await page.getByRole("button", { name: /^Hidden/ }).click();
  await page.getByRole("button", { name: "Show Trip" }).click();
  await expect(tile).toBeVisible();

  // Three rows are too many for a medium tile and few for a large one. On a
  // phone the tile is as tall as they are; beside others it keeps to the grid.
  const row = (text: string) => ({ text, detail: "What there is to settle" });
  await write("write_home_widget", {
    id: "agenda",
    title: "With Ann at 15:30",
    size: "large",
    blocks: [{ type: "list", items: ["Dates", "Hotel", "Tickets"].map(row) }],
  });
  const agenda = page.locator('[data-widget="agenda"]');
  const heightOf = async (id: string) =>
    (await page.locator(`[data-widget="${id}"]`).boundingBox())?.height ?? 0;
  await expect(agenda).toBeVisible();
  expect(await heightOf("agenda")).toBeGreaterThan(330);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(agenda).toBeVisible();
    const under = await agenda.evaluate((node) => {
      const last = [...node.querySelectorAll("li")].at(-1);
      return node.getBoundingClientRect().bottom - (last?.getBoundingClientRect().bottom ?? 0);
    });
    expect(under, `${width}px`).toBeGreaterThan(10);
    expect(under, `${width}px`).toBeLessThan(24);
    // The tiles Brain draws keep the grid's own rows.
    expect(await heightOf("trip"), `${width}px`).toBeLessThanOrEqual(173);
    expect(await heightOf("calendar"), `${width}px`).toBeGreaterThanOrEqual(163);
  }
});
