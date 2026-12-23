// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createRef, useEffect, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "@/lib/store/types";
import { apiFetch } from "@/lib/client";
import { MobilePagesView } from "./mobile-pages-view";
import { resetNotificationsStore } from "./notifications-client";
import { resetUpdateStatusForTests } from "./settings/use-update-status";
import { Shell } from "./shell";

vi.mock("@/lib/client", () => ({
  apiFetch: vi.fn(),
  CLIENT_ID: "test-client",
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "system", setTheme: vi.fn() }),
}));

vi.mock("framer-motion", () => import("@/test/framer-motion-mock"));

// The mail surface is code-split and irrelevant here — a named stub keeps
// the /mail hand-off cheap while the settings chunks load for real.
vi.mock("./mail-surface", () => ({
  MailSurface: () => <div data-testid="fake-mail-surface" />,
}));

// A resolving next/dynamic: the loader runs on first render, so the real
// settings surface (and the real mail account manager inside it) mounts in
// jsdom the way it does in the app — after a macrotask round.
vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<unknown>) => {
    let Resolved: React.ComponentType<Record<string, unknown>> | null = null;
    return function DynamicStub(props: Record<string, unknown>) {
      const [, force] = useReducer((n: number) => n + 1, 0);
      useEffect(() => {
        if (Resolved) return;
        void Promise.resolve(loader()).then((mod) => {
          Resolved =
            (mod as { default?: React.ComponentType<Record<string, unknown>> })
              ?.default ?? (mod as React.ComponentType<Record<string, unknown>>);
          force();
        });
      }, []);
      return Resolved ? <Resolved {...props} /> : null;
    };
  },
}));

function node(
  id: string,
  title: string,
  children: TreeNode[] = [],
  parentId: string | null = null,
): TreeNode {
  return {
    id,
    parentId,
    title,
    order: id,
    created: "2026-07-14T00:00:00.000Z",
    updated: "2026-07-14T00:00:00.000Z",
    hasChildren: children.length > 0,
    children,
  };
}

function inputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Chunks resolve over a few macrotask rounds in jsdom — poll for the
 *  element instead of assuming it is mounted right after the first settle. */
async function findLazy<T extends Element>(
  select: () => T | null | undefined,
  what: string,
): Promise<T> {
  // a cold vitest transform of a code-split chunk can take real time —
  // wait in 10ms steps, not bare macrotasks
  for (let round = 0; round < 200; round += 1) {
    const found = select();
    if (found) return found;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await settle();
  }
  throw new Error(`not found: ${what}`);
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function mailAccount(accountId: string, emailAddress: string) {
  return {
    accountId,
    emailAddress,
    displayName: null,
    status: "connected",
    providerKind: "imap",
    imap: {
      hostname: "imap.example.test",
      port: 993,
      tls: "implicit",
      username: emailAddress,
    },
    connectedAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

const MAIL_ACCOUNT_ID = "account-a0123456789abcdef0123456789abcdef";

/** Every request the settings surface can make in these tests. */
function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/mail/accounts")) {
        return Promise.resolve(
          response({
            apiVersion: 2,
            accounts: [mailAccount(MAIL_ACCOUNT_ID, "person@example.test")],
          }),
        );
      }
      if (url === "/api/settings/backup") {
        return Promise.resolve(response({ error: "unavailable" }, 503));
      }
      if (url === "/api/settings/mcp") {
        return Promise.resolve(response({ error: "unavailable" }, 503));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }),
  );
}

class FakeEventSource {
  static CONNECTING = 0 as const;
  static OPEN = 1 as const;
  static CLOSED = 2 as const;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

describe("mobile navigation surfaces", () => {
  let host: HTMLDivElement;
  let root: Root;
  const apiFetchMock = vi.mocked(apiFetch);

  beforeEach(() => {
    (
      globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT: boolean;
      }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    resetUpdateStatusForTests();
    resetNotificationsStore();
    apiFetchMock.mockReset();
    apiFetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/tree") return response({ tree: [] });
      // the bell asks the centre on mount, on every surface
      if (url === "/api/notifications")
        return response({ notifications: [], unread: 0 });
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 767px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal("PointerEvent", MouseEvent);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
      configurable: true,
      value: () => undefined,
    });
    Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", {
      configurable: true,
      value: () => undefined,
    });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: () => undefined,
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    resetNotificationsStore();
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows a searchable page tree and opens a result without a sidebar", async () => {
    const child = node("child", "Project notes", [], "parent");
    const tree = [node("parent", "Work", [child]), node("personal", "Personal")];
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const onOpenSettings = vi.fn();
    const returnFocusRef = createRef<HTMLButtonElement>();
    const fallbackFocusRef = createRef<HTMLElement>();

    await act(async () =>
      root.render(
        <MobilePagesView
          open
          tree={tree}
          selectedId="child"
          footer={<button type="button">Footer</button>}
          returnFocusRef={returnFocusRef}
          fallbackFocusRef={fallbackFocusRef}
          nestedModalOpen={false}
          onClose={onClose}
          onOpenSettings={onOpenSettings}
          onSelect={onSelect}
        />,
      ),
    );
    await settle();

    const pagesDialog = document.querySelector(
      '[data-testid="mobile-pages-view"]',
    ) as HTMLElement;
    expect(pagesDialog).not.toBeNull();
    expect(pagesDialog.getAttribute("role")).toBe("dialog");
    expect(pagesDialog.getAttribute("aria-modal")).toBe("true");
    expect(document.querySelector('aside.brain-sidebar')).toBeNull();
    expect(document.querySelector('[aria-label="Open Project notes"]')).not.toBeNull();
    const settings = document.querySelector(
      '[data-settings-trigger="mobile-pages"]',
    ) as HTMLButtonElement;
    expect(settings).not.toBeNull();
    await act(async () => settings.click());
    expect(onOpenSettings).toHaveBeenCalledWith(settings);

    const search = document.querySelector(
      'input[placeholder="Search pages"]',
    ) as HTMLInputElement;
    // opening Pages must not raise the keyboard: the sheet itself takes
    // focus, the search field focuses only on an explicit tap
    expect(document.activeElement).toBe(pagesDialog);
    expect(document.activeElement).not.toBe(search);
    expect(search.className).toContain("text-[16px]");
    expect(search.labels?.length).toBe(1);
    expect(search.labels?.[0]?.textContent?.trim()).toBe("Search pages");
    await act(async () => inputValue(search, "personal"));
    const clear = document.querySelector(
      '[aria-label="Clear page search"]',
    ) as HTMLButtonElement;
    expect(search.labels?.[0]?.contains(clear)).toBe(false);
    expect(document.querySelector('[aria-label="Open Personal"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Open Work"]')).toBeNull();

    await act(async () => {
      (document.querySelector('[aria-label="Open Personal"]') as HTMLButtonElement).click();
    });
    expect(onSelect).toHaveBeenCalledWith("personal");

    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Pages open while a nested modal owns Escape", async () => {
    const onClose = vi.fn();
    const returnFocusRef = createRef<HTMLButtonElement>();
    const fallbackFocusRef = createRef<HTMLElement>();

    await act(async () =>
      root.render(
        <MobilePagesView
          open
          tree={[node("page", "Page")]}
          selectedId="page"
          footer={<button type="button">Footer</button>}
          returnFocusRef={returnFocusRef}
          fallbackFocusRef={fallbackFocusRef}
          nestedModalOpen
          onClose={onClose}
          onOpenSettings={() => {}}
          onSelect={() => {}}
        />,
      ),
    );
    await settle();

    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="mobile-pages-view"]')).not.toBeNull();
  });

  it("deep-links /settings as the mobile root list and Back exits home", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/settings");
    const pushState = vi.spyOn(window.history, "pushState");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});

    await act(async () =>
      root.render(
        <Shell tree={[]} initialSelectedId={null} initialSurface="settings" />,
      ),
    );
    await settle();

    const rootScreen = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-root"]',
        ),
      "mobile settings root",
    );
    for (const label of [
      "Appearance",
      "Mail",
      "Connections",
      "Notifications",
      "Sharing",
      "Data",
      "Account",
      "Donate",
    ]) {
      expect(rootScreen.textContent).toContain(label);
    }
    // the mobile viewport keeps the root list at /settings — no rewrite
    expect(window.location.pathname).toBe("/settings");

    // a cold /settings load has no in-app entry behind it: Back goes home
    // through goHome (a push), never through history.back()
    const backButton = rootScreen.querySelector(
      '[aria-label="Back"]',
    ) as HTMLButtonElement;
    await act(async () => backButton.click());
    expect(back).not.toHaveBeenCalled();
    expect(pushState).toHaveBeenCalledWith({}, "", "/");
    expect(window.location.pathname).toBe("/");
    expect(
      document.querySelector('[data-testid="mobile-settings-root"]'),
    ).toBeNull();
  });

  it("marks the Pages drawer's Settings gear while a newer release is available", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response({
          apiVersion: 1,
          version: "0.9.0",
          commit: "a".repeat(40),
          buildTime: "2026-09-01T18:00:00Z",
          updateCheck: "on",
          checkedAt: "2026-09-02T09:00:00Z",
          latest: {
            version: "0.9.1",
            url: "https://github.com/michaelbrowk/brain/releases/tag/v0.9.1",
            publishedAt: "2026-09-02T08:00:00Z",
          },
          updateAvailable: true,
          error: null,
        }),
      ),
    );

    await act(async () =>
      root.render(
        <MobilePagesView
          open
          tree={[node("page", "Page")]}
          selectedId={null}
          footer={null}
          returnFocusRef={createRef<HTMLButtonElement>()}
          fallbackFocusRef={createRef<HTMLElement>()}
          nestedModalOpen={false}
          onClose={() => {}}
          onOpenSettings={() => {}}
          onSelect={() => {}}
        />,
      ),
    );
    await settle();

    const gear = document.querySelector(
      '[data-settings-trigger="mobile-pages"]',
    ) as HTMLButtonElement;
    expect(gear.getAttribute("aria-label")).toBe("Settings");
    // the same dot the desktop Settings row wears, on the gear itself
    const dot = await findLazy(
      () => gear.querySelector('[aria-label="Update available"]'),
      "update dot on the Settings gear",
    );
    expect(dot.className).toContain("size-1.5 rounded-full bg-current");
  });

  it("keeps Home current on an open page and returns to it from Mail", async () => {
    const tree = [node("page", "Page")];
    window.history.replaceState({}, "", "/p/page");
    apiFetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/tree") return response({ tree });
      if (url === "/api/page/page") {
        return response({
          id: "page",
          meta: { title: "Page", icon: null, cover: null, stickers: [] },
          markdown: "# Page\n",
          rev: "rev-page",
        });
      }
      // the bell asks the centre on mount, on every surface
      if (url === "/api/notifications")
        return response({ notifications: [], unread: 0 });
      throw new Error(`unexpected request: ${url}`);
    });

    await act(async () =>
      root.render(<Shell tree={tree} initialSelectedId="page" />),
    );
    await settle();

    const tab = (key: string) =>
      document.querySelector(`[data-mobile-tab="${key}"]`) as HTMLButtonElement;

    // Home owns the whole notes surface. The open page used to belong to no
    // slot at all, which is why each sheet had to draw its own way back.
    expect(tab("home").getAttribute("aria-current")).toBe("page");

    await act(async () => tab("mail").click());
    expect(window.location.pathname).toBe("/mail");
    expect(tab("mail").getAttribute("aria-current")).toBe("page");
    expect(tab("home").getAttribute("aria-current")).toBeNull();

    // Home is not current, so it returns to the page that was open there
    await act(async () => tab("home").click());
    await settle();
    expect(window.location.pathname).toBe("/p/page");
    expect(tab("home").getAttribute("aria-current")).toBe("page");

    // current already: a second tap pops to the hub
    await act(async () => tab("home").click());
    await settle();
    expect(window.location.pathname).toBe("/");
    expect(tab("home").getAttribute("aria-current")).toBe("page");
  });

  it("opens Home on the day and the capture field, whatever the centre holds", async () => {
    // WHAT THE PHONE'S SIGNAL IS NOW. Home used to open with up to three
    // unread rows, so the first thing on the page was the centre's list and
    // not the field. Push tells a phone something arrived, Mail's own block
    // further down Home already names the new letters. Above the field stand
    // the date and the day's headline, and nothing that can be pressed.
    const centre = [
      {
        id: "task-reminder:task-1:2026-09-15T13:00",
        kind: "task-reminder",
        at: "2026-09-15T12:00:00.000Z",
        title: "Water the plants",
        body: "13:00",
        href: "/tasks",
      },
      {
        id: "mail-new:2026-09-15T11:00:00.000Z",
        kind: "mail-new",
        at: "2026-09-15T11:00:00.000Z",
        title: "3 new messages",
        href: "/mail",
      },
    ];
    apiFetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/tree") return response({ tree: [] });
      if (url === "/api/notifications")
        return response({ notifications: centre, unread: centre.length });
      throw new Error(`unexpected request: ${url}`);
    });

    await act(async () => root.render(<Shell tree={[]} initialSelectedId={null} />));
    await settle();

    expect(document.querySelector("[data-hub-notifications]")).toBeNull();
    expect(document.querySelectorAll("[data-hub-notification-row]")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("Water the plants");

    // the field is the first control Home has, under its own header only
    const column = document.querySelector(".brain-page-top") as HTMLElement;
    expect(column).not.toBeNull();
    const field = column.querySelector('input[aria-label="New thought"]');
    expect(field).not.toBeNull();
    expect(column.querySelector("a, button, input")).toBe(field);
    expect(column.firstElementChild?.className).toBe("brain-home-head");
    expect(column.children[1]?.contains(field)).toBe(true);
  });

  it("stands five slots, Home, Search, Tasks, Pages, Mail, and one New page beside them", async () => {
    await act(async () => root.render(<Shell tree={[]} />));
    await settle();

    const keys = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".brain-mobile-tabbar [data-mobile-tab]",
      ),
    ).map((el) => el.dataset.mobileTab);
    expect(keys).toEqual(["home", "search", "tasks", "pages", "mail"]);

    // Tasks carries its word and takes the tab ring like every other slot.
    // The surface it opens is Task 2a's; until that lands the slot is here,
    // named and reachable, and opens nothing.
    const tasks = document.querySelector(
      '.brain-mobile-tabbar [data-mobile-tab="tasks"]',
    ) as HTMLButtonElement;
    expect(tasks.textContent).toContain("Tasks");
    expect(tasks.tabIndex).toBe(0);
    expect(tasks.getAttribute("aria-current")).toBeNull();

    // The plus is not a tab and does not live in the bar: it is its own
    // object standing at the other inset, wordless, and it carries the name
    // the desktop circle carries for the same act: "New", because what it
    // opens is the menu that names the act, not a page outright.
    const bars = document.querySelectorAll(".brain-mobile-tabbar");
    expect(bars).toHaveLength(1);
    const plus = document.querySelectorAll<HTMLButtonElement>(
      ".brain-mobile-new",
    );
    expect(plus).toHaveLength(1);
    expect(plus[0].getAttribute("aria-label")).toBe("New");
    expect(plus[0].getAttribute("data-mobile-tab")).toBeNull();
    expect(bars[0].contains(plus[0])).toBe(false);
    expect(bars[0].nextElementSibling).toBe(plus[0]);
    expect(plus[0].className).toContain("brain-touch-min");
    expect(plus[0].className).toContain("focus-inset");
  });

  it("reads left to right by keyboard, the plus last after Mail", async () => {
    await act(async () => root.render(<Shell tree={[]} />));
    await settle();

    // Document order is tab order, and the bar sits at the left inset with
    // the plus at the right one, so the two agree.
    const group = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        ".brain-mobile-tabbar [data-mobile-tab], .brain-mobile-new",
      ),
    );
    expect(
      group.map((el) => el.dataset.mobileTab ?? el.getAttribute("aria-label")),
    ).toEqual(["home", "search", "tasks", "pages", "mail", "New"]);
    expect(group.every((el) => el.tabIndex === 0)).toBe(true);
  });

  it("sizes the bar by 56px slots, as many as the modules ask for", () => {
    const css = readFileSync(
      path.join(process.cwd(), "app", "globals.css"),
      "utf8",
    );
    const slot = /--tabbar-slot:\s*(\d+)px/.exec(css);
    const defaultSlots = /--tabbar-slots:\s*(\d+)/.exec(css);
    const tracks =
      /grid-template-columns:\s*repeat\(var\(--tabbar-slots\), minmax\(44px, var\(--tabbar-slot\)\)\)/.test(
        css,
      );
    expect(slot?.[1]).toBe("56");
    // Five is the default the rule carries; the component overrides it per
    // render, and e2e/modules.spec.ts reads the computed value at 390.
    expect(defaultSlots?.[1]).toBe("5");
    expect(tracks).toBe(true);
    // Five of those plus the row's own 4px ends is the 288 the DOM renders,
    // read at every width by e2e/mail-shots.spec.ts. jsdom lays nothing out,
    // so this case pins the figures the two objects are built from and the
    // e2e block is what watches the boxes they produce.
    expect(css).toMatch(/--tabbar-h:\s*54px/);

    // The bar stands on the left inset and stops short of the plus: three
    // insets (its own, the plus's, and the air between) plus the plus.
    const bar = /\.brain-mobile-tabbar \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(bar).toMatch(/left:\s*calc\(var\(--inset\) \+ env\(safe-area-inset-left/);
    expect(bar).toMatch(/right:\s*auto/);
    expect(bar).toMatch(/var\(--inset\) \* 3/);
    expect(bar).toMatch(/var\(--tabbar-h\)/);
    expect(bar).not.toMatch(/margin-inline/);

    // and the plus stands on the right one, square on the bar's height
    const plus = /\.brain-mobile-new \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(plus).toMatch(/right:\s*calc\(var\(--inset\) \+ env\(safe-area-inset-right/);
    expect(plus).toMatch(/left:\s*auto/);
    expect(plus).toMatch(/width:\s*var\(--tabbar-h\)/);
    expect(plus).toMatch(/height:\s*var\(--tabbar-h\)/);

    // One hidden rule, two consumers: they cannot drift apart.
    expect(css).toMatch(
      /\.brain-mobile-tabbar\[data-hidden\],\s*\n\.brain-mobile-new\[data-hidden\] \{/,
    );
  });

  it("keeps the line's height on one declaration and nowhere else", () => {
    // `--tabbar-h` is only a single source while nothing else spells the
    // number out. Two rules did: `.brain-toast-stack`'s bottom and
    // `.brain-mail-scrollfoot`'s padding both rebuilt the reserve from a
    // literal 54, so the prose could name a token the CSS was not using, and
    // a change to the line's height would have moved the bar and left the
    // toast and the mail column behind. Every occurrence of the figure has to
    // be the declaration itself. A rule that genuinely wants a 54 for some
    // other reason belongs on this list with a word about why.
    const css = readFileSync(
      path.join(process.cwd(), "app", "globals.css"),
      "utf8",
    );
    const spelled = css
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /\b54px\b/.test(line));
    expect(
      spelled,
      "54px belongs to --tabbar-h; use var(--tabbar-h) for the line's height",
    ).toEqual(["--tabbar-h: 54px;"]);
  });

  it("returns to the open page when Home is tapped over the Pages sheet", async () => {
    const tree = [node("page", "Page")];
    window.history.replaceState({}, "", "/p/page");
    apiFetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/tree") return response({ tree });
      if (url === "/api/page/page") {
        return response({
          id: "page",
          meta: { title: "Page", icon: null, cover: null, stickers: [] },
          markdown: "# Page\n",
          rev: "rev-page",
        });
      }
      // the bell asks the centre on mount, on every surface
      if (url === "/api/notifications")
        return response({ notifications: [], unread: 0 });
      throw new Error(`unexpected request: ${url}`);
    });

    await act(async () =>
      root.render(<Shell tree={tree} initialSelectedId="page" />),
    );
    await settle();

    const tab = (key: string) =>
      document.querySelector(
        `.brain-mobile-tabbar [data-mobile-tab="${key}"]`,
      ) as HTMLButtonElement;

    await act(async () => tab("pages").click());
    expect(
      document.querySelector('[data-testid="mobile-pages-view"]'),
    ).not.toBeNull();
    expect(tab("pages").getAttribute("aria-current")).toBe("page");

    // the editor is still mounted behind the sheet, so Home is the way out
    // and the page stays open
    await act(async () => tab("home").click());
    await settle();
    expect(
      document.querySelector('[data-testid="mobile-pages-view"]'),
    ).toBeNull();
    expect(window.location.pathname).toBe("/p/page");
    expect(tab("home").getAttribute("aria-current")).toBe("page");
  });

  it("rides a history entry so the phone's Back gesture leaves the sheets", async () => {
    const tree = [node("page", "Page")];
    window.history.replaceState({}, "", "/p/page");
    apiFetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/tree") return response({ tree });
      if (url === "/api/page/page") {
        return response({
          id: "page",
          meta: { title: "Page", icon: null, cover: null, stickers: [] },
          markdown: "# Page\n",
          rev: "rev-page",
        });
      }
      // the bell asks the centre on mount, on every surface
      if (url === "/api/notifications")
        return response({ notifications: [], unread: 0 });
      throw new Error(`unexpected request: ${url}`);
    });

    await act(async () =>
      root.render(<Shell tree={tree} initialSelectedId="page" />),
    );
    await settle();

    const tab = (key: string) =>
      document.querySelector(
        `.brain-mobile-tabbar [data-mobile-tab="${key}"]`,
      ) as HTMLButtonElement;
    const pushState = vi.spyOn(window.history, "pushState");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});

    await act(async () => tab("pages").click());
    expect(
      document.querySelector('[data-testid="mobile-pages-view"]'),
    ).not.toBeNull();
    // the entry sits at the URL underneath: opening Pages moves nothing
    expect(pushState).toHaveBeenCalledWith(
      { brainMobileOverlay: "pages" },
      "",
      window.location.href,
    );
    expect(window.location.pathname).toBe("/p/page");

    // Search replaces the entry rather than stacking a second one
    pushState.mockClear();
    await act(async () => tab("search").click());
    expect(
      document.querySelector('[data-testid="mobile-search-view"]'),
    ).not.toBeNull();
    expect(pushState).not.toHaveBeenCalled();
    expect(window.history.state).toEqual({ brainMobileOverlay: "search" });

    // a Back gesture pops that entry, and the pop closes the sheet without
    // navigating the page away
    await act(async () => {
      window.history.replaceState({}, "", "/p/page");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await settle();
    expect(
      document.querySelector('[data-testid="mobile-search-view"]'),
    ).toBeNull();
    expect(window.location.pathname).toBe("/p/page");

    // Escape spends the entry the same way, through history
    await act(async () => tab("pages").click());
    back.mockClear();
    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("spends the sheet's entry on the way to a page instead of stacking one", async () => {
    const tree = [node("page", "Page"), node("other", "Other")];
    window.history.replaceState({}, "", "/p/page");
    apiFetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/tree") return response({ tree });
      const match = /^\/api\/page\/(\w+)$/.exec(url);
      if (match) {
        return response({
          id: match[1],
          meta: { title: match[1], icon: null, cover: null, stickers: [] },
          markdown: "# Page\n",
          rev: `rev-${match[1]}`,
        });
      }
      // the bell asks the centre on mount, on every surface
      if (url === "/api/notifications")
        return response({ notifications: [], unread: 0 });
      throw new Error(`unexpected request: ${url}`);
    });

    await act(async () =>
      root.render(<Shell tree={tree} initialSelectedId="page" />),
    );
    await settle();

    const pagesTab = document.querySelector(
      '.brain-mobile-tabbar [data-mobile-tab="pages"]',
    ) as HTMLButtonElement;
    await act(async () => pagesTab.click());

    const pushState = vi.spyOn(window.history, "pushState");
    const replaceState = vi.spyOn(window.history, "replaceState");
    await act(async () => {
      (
        document.querySelector(
          '[aria-label="Open Other"]',
        ) as HTMLButtonElement
      ).click();
    });
    await settle();

    // the sheet's own entry becomes the page's, so one Back returns to the
    // page the reader started on rather than to a closed sheet
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith({}, "", "/p/other");
    expect(window.location.pathname).toBe("/p/other");
    expect(
      document.querySelector('[data-testid="mobile-pages-view"]'),
    ).toBeNull();
  });

  it("opens Settings from the Pages drawer and Back restores the drawer", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/");

    await act(async () =>
      root.render(<Shell tree={[node("page", "Page")]} initialSelectedId={null} />),
    );
    await settle();

    const pagesTab = document.querySelector(
      '[data-mobile-tab="pages"]',
    ) as HTMLButtonElement;
    await act(async () => pagesTab.click());
    const gear = document.querySelector(
      '[data-settings-trigger="mobile-pages"]',
    ) as HTMLButtonElement;
    expect(gear).not.toBeNull();
    await act(async () => gear.click());

    expect(window.location.pathname).toBe("/settings");
    await findLazy(
      () =>
        document.querySelector('[data-testid="mobile-settings-root"]'),
      "mobile settings root",
    );
    // the drawer closed under the surface
    expect(
      document.querySelector('[data-testid="mobile-pages-view"]'),
    ).toBeNull();

    // browser Back: Settings stacked on top of the drawer's own entry, so the
    // pop lands on that entry and the drawer and its gear come back
    await act(async () => {
      window.history.replaceState({ brainMobileOverlay: "pages" }, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await settle();
    await findLazy(
      () => document.querySelector('[data-testid="mobile-pages-view"]'),
      "restored pages drawer",
    );
    expect(
      document.querySelector('[data-testid="mobile-settings-root"]'),
    ).toBeNull();
  });

  it("drills into a section with a history entry and Back returns to the root", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/settings");
    const pushState = vi.spyOn(window.history, "pushState");

    await act(async () =>
      root.render(
        <Shell tree={[]} initialSelectedId={null} initialSurface="settings" />,
      ),
    );
    await settle();

    const rootScreen = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-root"]',
        ),
      "mobile settings root",
    );
    const mail = [...rootScreen.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Mail"),
    ) as HTMLButtonElement;
    await act(async () => mail.click());

    expect(pushState).toHaveBeenCalledWith({}, "", "/settings/mail");
    expect(window.location.pathname).toBe("/settings/mail");
    const detail = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-detail"]',
        ),
      "mobile settings detail",
    );
    expect(detail.textContent).toContain("Mail");
    expect(
      document.querySelector('[data-testid="mobile-settings-root"]'),
    ).toBeNull();

    // browser Back to /settings re-renders the root list
    await act(async () => {
      window.history.replaceState({}, "", "/settings");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await settle();
    await findLazy(
      () =>
        document.querySelector('[data-testid="mobile-settings-root"]'),
      "root list after Back",
    );
  });

  it("pops the drilled history entry when the detail Back returns to the root", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/settings");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});

    await act(async () =>
      root.render(
        <Shell tree={[]} initialSelectedId={null} initialSurface="settings" />,
      ),
    );
    await settle();

    const rootScreen = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-root"]',
        ),
      "mobile settings root",
    );
    const data = [...rootScreen.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Data"),
    ) as HTMLButtonElement;
    await act(async () => data.click());
    const detail = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-detail"]',
        ),
      "mobile settings detail",
    );

    const backButton = detail.querySelector(
      '[aria-label="Back"]',
    ) as HTMLButtonElement;
    await act(async () => backButton.click());
    // the drill-down pushed a real entry, so Back pops it — the root list
    // re-renders from the popstate, not from surface state
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("shows a deep-linked section without a root entry and Back rewrites in place", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/settings/data");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const replaceState = vi.spyOn(window.history, "replaceState");

    await act(async () =>
      root.render(
        <Shell
          tree={[]}
          initialSelectedId={null}
          initialSurface="settings"
          initialSettingsSection="data"
        />,
      ),
    );
    await settle();

    const detail = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-detail"]',
        ),
      "mobile settings detail",
    );
    const backButton = detail.querySelector(
      '[aria-label="Back"]',
    ) as HTMLButtonElement;
    await act(async () => backButton.click());

    // a deep link never drilled from the root, so Back rewrites to the list
    // in place instead of popping foreign history
    expect(back).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith({}, "", "/settings");
    await findLazy(
      () =>
        document.querySelector('[data-testid="mobile-settings-root"]'),
      "root list after in-place Back",
    );
  });

  it("reopens Settings when browser Forward revisits its URL", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/");

    await act(async () =>
      root.render(<Shell tree={[]} initialSelectedId={null} />),
    );
    await settle();
    expect(
      document.querySelector('[data-testid="mobile-settings-root"]'),
    ).toBeNull();

    await act(async () => {
      window.history.replaceState({}, "", "/settings/mail");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await settle();

    const detail = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-detail"]',
        ),
      "settings detail after Forward",
    );
    expect(detail.textContent).toContain("Mail");
  });

  it("Escape steps a drilled section back to the root list", async () => {
    stubFetch();
    window.history.replaceState({}, "", "/settings");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});

    await act(async () =>
      root.render(
        <Shell tree={[]} initialSelectedId={null} initialSurface="settings" />,
      ),
    );
    await settle();

    const rootScreen = await findLazy(
      () =>
        document.querySelector<HTMLElement>(
          '[data-testid="mobile-settings-root"]',
        ),
      "mobile settings root",
    );
    const account = [...rootScreen.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Account"),
    ) as HTMLButtonElement;
    await act(async () => account.click());
    await findLazy(
      () =>
        document.querySelector('[data-testid="mobile-settings-detail"]'),
      "mobile settings detail",
    );

    await act(async () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    // the drilled entry pops — the popstate handler owns the re-render
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("opens the deep-linked mail account's details from ?account=<id>", async () => {
    stubFetch();
    window.history.replaceState(
      {},
      "",
      `/settings/mail?account=${MAIL_ACCOUNT_ID}`,
    );

    await act(async () =>
      root.render(
        <Shell
          tree={[]}
          initialSelectedId={null}
          initialSurface="settings"
          initialSettingsSection="mail"
          initialMailSettingsAccountId={MAIL_ACCOUNT_ID}
        />,
      ),
    );
    await settle();

    // the account manager resolves its chunk, loads the account list, and
    // opens the deep-linked account's details view
    const remove = await findLazy(
      () =>
        [...document.querySelectorAll("button")].find(
          (button) => button.textContent === "Remove",
        ),
      "account details Remove action",
    );
    expect(remove).not.toBeNull();
    expect(document.body.textContent).toContain("person@example.test");
  });
});
