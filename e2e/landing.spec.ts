import type { BrowserContext, Page } from "@playwright/test";
import { Client } from "pg";
import { OUTFIT_CATALOGUE, OUTFIT_CATEGORIES } from "../src/features/identity/clerk/outfit";
import { en } from "../src/i18n/en";
import { LANDING, expect, expectNoA11yViolations, test } from "./fixtures";
import { createLobby } from "./race/helpers";
import { postResults, seedLobby, six, startRace, withoutWebGL } from "./results/helpers";
import { ACTION_WAIT, HYDRATION_WAIT, scaled } from "./timeouts";

// Contract of #497 (with #489, #373): the whole landing of bible 14.1, ported from
// docs/design/bible/Fifth Copy Landing.dc.html. next/font renames families, so they are matched by
// regex; colour roles are resolved to rgb through a probe element.

const KICKER = "MINISTRY OF TYPING · DESK 05 · 1978";
const TAGLINE = "TYPE FAST · TYPE FIRST";
const PITCH =
  "Thirty desks. One message. Everyone types the same copy, and the fastest clean copy gets the medal.";
const SENTENCE = "Type fast. Type first.";
const STORY = "THE RING ROOMS NEVER STOP TYPING.";
const STORY_FR = "LES SALLES EN ANNEAU NE S'ARRÊTENT JAMAIS DE TAPER.";
const QUICK = "QUICK RACE";
/** `<title>` per locale (src/i18n meta.title): the brand line, the same in both (bible 1). */
const TITLE = {
  en: "FIFTH COPY · TYPE FAST · TYPE FIRST",
  fr: "FIFTH COPY · TYPE FAST · TYPE FIRST",
};

/** Computed rgb of a colour role, e.g. `role(page, "--color-fg")`; fails on an unemitted variable. */
async function role(page: Page, variable: string): Promise<string> {
  const value = await page.evaluate((v) => {
    const probe = document.createElement("div");
    probe.style.color = `var(${v})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, variable);
  expect(value, variable).not.toMatch(/^rgba\(0, 0, 0, 0\)$/);
  return value;
}

const hero = (page: Page) => page.locator("section#play");
const tapeInput = (page: Page) => page.getByLabel("Typing practice");
const tapeStamp = (page: Page) => page.locator("[data-tape] output");
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/**
 * Night shift on the landing needs the saved choice: the landing opens on paper whatever the OS
 * (bible 3.2, #651), so a dark run also sets the `theme` cookie NIGHT SHIFT writes.
 */
async function useScheme(page: Page, context: BrowserContext, scheme: "light" | "dark") {
  await page.emulateMedia({ colorScheme: scheme });
  if (scheme === "light") return;
  const url = test.info().project.use.baseURL;
  if (!url) throw new Error("no baseURL");
  await context.addCookies([{ name: "theme", value: "dark", url }]);
}

/** Server-action re-renders on a loaded dev server take a few seconds. */
const AFTER_ACTION = { timeout: ACTION_WAIT };

/**
 * Waits until the document is in `lang` and carries that locale's non-empty `<title>` (#691). After a
 * locale or theme server action re-renders the layout, Next.js streams the metadata again: the old
 * `<title>` leaves the head when the new tree commits and the new one lands a few hundred ms later, so
 * axe run in that window reports `document-title`.
 */
async function titled(page: Page, lang: keyof typeof TITLE) {
  await expect(page.locator("html")).toHaveAttribute("lang", lang, AFTER_ACTION);
  await expect(page).toHaveTitle(TITLE[lang], AFTER_ACTION);
}

/** The live feed's recorded loop (#552). */
const feedVideo = (page: Page) => hero(page).locator("video[aria-hidden='true']");

/**
 * Loads the landing and waits for hydration: the live-feed video leaves `data-feed="idle"` only on the
 * client, so `armed` or `near` means the tree is interactive (controlled inputs keep what is typed).
 */
async function ready(page: Page) {
  await page.goto(LANDING);
  await hydrated(page);
}

/** Waits until the loaded landing has hydrated (`ready` without the navigation, e.g. after a reload). */
async function hydrated(page: Page) {
  await expect(feedVideo(page)).toHaveAttribute("data-feed", /^(armed|near)$/, {
    timeout: HYDRATION_WAIT,
  });
}

test.describe("landing page (#497)", () => {
  // two WebGL embeds and a video per page: give parallel workers room (CI runs `next start`, dev is slower)
  test.beforeEach(() => test.slow());

  test("C1 the bible's sections in order, one h1 and the section headings", async ({ page }) => {
    await page.goto(LANDING);
    await expect(page).toHaveTitle("FIFTH COPY · TYPE FAST · TYPE FIRST");
    const order = await page.evaluate(() =>
      [...document.querySelectorAll("header, main > section, footer")].map(
        (el) =>
          el.tagName.toLowerCase() +
          (el.id ? `#${el.id}` : "") +
          (el.getAttribute("aria-labelledby") ? `[${el.getAttribute("aria-labelledby")}]` : "") +
          (el.getAttribute("aria-hidden") === "true" ? "(hidden)" : ""),
      ),
    );
    expect(order).toEqual([
      "header",
      "section#play[hero-title]",
      "section(hidden)",
      "section[story-title]",
      "section[clerk-title]",
      "section[history-title]",
      "section#how[how-title]",
      "section[final-title]",
      "section[medal-title]",
      "footer",
    ]);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const h2s = await page.getByRole("heading", { level: 2 }).allTextContents();
    expect(h2s).toEqual([
      // the open-rooms docket's title, in the hero's actions column (#807)
      "OPEN ROOMS",
      STORY,
      "THIS IS YOUR CLERK.",
      "A LITTLE HISTORY",
      "HOW A RACE RUNS",
      "REPORT TO YOUR DESK.",
      "HERO OF PAPERWORK",
    ]);
    await expect(hero(page).getByText(KICKER, { exact: true })).toBeVisible();
    await expect(hero(page).getByText(TAGLINE, { exact: true })).toBeVisible();
    await expect(hero(page).getByText(PITCH, { exact: true })).toBeVisible();
  });

  test("C2 header: brand link, guide link, EN/FR, NIGHT SHIFT, SIGN IN; no docket before a guest exists", async ({
    page,
  }) => {
    await page.goto(LANDING);
    const header = page.locator("header");
    await expect(header.getByRole("link", { name: "FIFTH COPY" })).toHaveAttribute("href", "/");
    const nav = header.getByRole("navigation", { name: "Site" });
    // the guide is its own page, from every page (#999 C28)
    await expect(nav.getByRole("link", { name: "HOW TO TYPE É Ç « »" })).toHaveAttribute(
      "href",
      "/guide",
    );
    const language = nav.getByRole("group", { name: "Language" });
    await expect(language.getByRole("button", { name: "EN", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(language.getByRole("button", { name: "FR", exact: true })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(nav.getByRole("button", { name: "NIGHT SHIFT" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "SIGN IN" })).toHaveAttribute("href", "/sign-in");
    await expect(nav.getByText("GUEST", { exact: true })).toHaveCount(0);
    const kicker = await hero(page)
      .getByText(KICKER, { exact: true })
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return { family: s.fontFamily, spacing: s.letterSpacing };
      });
    expect(kicker.family).toMatch(/Oswald/i);
    expect(kicker.spacing).toBe("3.12px");
  });

  test("C3 EN/FR switches the whole page and is remembered (ADR 0010)", async ({ page }) => {
    await ready(page);
    await page.getByRole("button", { name: "FR", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: STORY_FR })).toBeVisible(AFTER_ACTION);
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await expect(page.getByRole("button", { name: "FR", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // a phone's hero holds the watch entry, a desk's the race entries (#999 C15)
    const phone = (page.viewportSize()?.width ?? 1280) <= 480;
    await expect(
      page.getByRole("button", { name: phone ? "REGARDER →" : "COURSE RAPIDE" }).first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "QUART DE NUIT" })).toBeVisible();
    // one language at a time (bible 2): no English section heading is left
    await expect(page.getByRole("heading", { level: 2, name: STORY })).toHaveCount(0);
    await expect(page.locator("[data-tape]")).toContainText("Écris vite. Écris le premier.");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await expect(page.getByRole("heading", { level: 2, name: STORY_FR })).toBeVisible(AFTER_ACTION);
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: STORY })).toBeVisible(AFTER_ACTION);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("C4 NIGHT SHIFT switches the theme at once, lights the gold dot and is remembered", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await ready(page);
    const toggle = page.getByRole("button", { name: "NIGHT SHIFT" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    const paper = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", AFTER_ACTION);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const gold = await role(page, "--color-reward");
    await expect(toggle.locator("span").first()).toHaveCSS("background-color", gold);
    const night = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(night).not.toBe(paper);
    expect(night).toBe(await role(page, "--color-bg"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // #855: the toggle's action is a client function, so a click before hydration is lost (mobile under
    // load): gate the second click on hydration and on the toggle's restored pressed state
    await hydrated(page);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light", AFTER_ACTION);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  test("C5 the typing strip stamps ACCEPTED with WPM, RETURNED with errors, and resets", async ({
    page,
  }) => {
    await ready(page);
    const input = tapeInput(page);
    await expect(tapeStamp(page)).toHaveText("");
    const chars = page.locator("[data-tape] [data-state]");
    await expect(chars).toHaveCount(SENTENCE.length);
    await expect(chars.first()).toHaveAttribute("data-state", "next");
    await input.pressSequentially(SENTENCE);
    await expect(tapeStamp(page)).toHaveText(/^ACCEPTED · \d+ WPM$/);
    await expect(chars.last()).toHaveAttribute("data-state", "done");
    await page.getByRole("button", { name: "↺ AGAIN" }).click();
    await expect(tapeStamp(page)).toHaveText("");
    await expect(input).toHaveValue("");
    await input.pressSequentially("Tyxe fast. Type first.");
    await expect(tapeStamp(page)).toHaveText("RETURNED · 1 ERRORS");
    await expect(chars.nth(2)).toHaveAttribute("data-state", "wrong");
    const font = await chars.first().evaluate((el) => getComputedStyle(el).fontFamily);
    expect(font).toMatch(/IBM.?Plex.?Mono/i);
  });

  test("C6 the live feed frame: LIVE badge, ticking room chip, CAM, caption, view toggle, bobbing stamp", async ({
    page,
  }) => {
    await ready(page);
    const aside = feedVideo(page).locator("xpath=ancestor::div[2]");
    await expect(aside.getByText("LIVE", { exact: true })).toBeVisible();
    const chip = aside.getByText(/^ROOM \d{3} · \d\d:\d\d:\d\d$/);
    await expect(chip).toBeVisible();
    const before = await chip.textContent();
    await page.waitForTimeout(1200);
    expect(await chip.textContent()).not.toBe(before);
    const room = /ROOM (\d{3})/.exec(before ?? "")?.[1];
    await expect(
      aside.getByText(`STREAMING · Room ${room}, one of the ring rooms. Right now.`),
    ).toBeVisible();
    await expect(aside.getByText("CAM 02 · 30/30")).toBeVisible();
    const views = aside.getByRole("group", { name: "Camera" });
    await expect(views.getByRole("button", { name: "AUTO" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await views.getByRole("button", { name: "FIRST PERSON" }).click();
    await expect(views.getByRole("button", { name: "FIRST PERSON" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(views.getByRole("button", { name: "AUTO" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const stamp = aside.locator("[aria-hidden='true']").filter({ hasText: `ROOM ${room}` });
    await expect(stamp).toContainText("30 SEATS");
    expect(await stamp.evaluate((el) => getComputedStyle(el).animationName)).toMatch(/fcBob$/);
    // #552: the feed is a recorded loop, no longer the lobby embed
    await expect(hero(page).locator("iframe")).toHaveCount(0);
  });

  test("C7 the three embeds are the bible's reference pages, served locally and mounted lazily", async ({
    page,
    request,
  }) => {
    await ready(page);
    const frames = page.locator("iframe");
    // the live feed is a recorded loop since #552; lobby.html stays served for the lobby scene
    await expect(frames).toHaveCount(2);
    const titles = await frames.evaluateAll((els) => els.map((el) => el.getAttribute("title")));
    expect(titles).toEqual([
      "Your clerk, a randomly issued 3D character",
      "3D medal you can earn, drag to spin",
    ]);
    // below the fold: not mounted until scrolled near
    await expect(frames.nth(1)).toHaveAttribute("data-embed", "idle");
    await frames.nth(1).scrollIntoViewIfNeeded();
    await expect(frames.nth(1)).toHaveAttribute("data-embed", "mounted", AFTER_ACTION);
    await expect(frames.nth(1)).toHaveAttribute("src", "/3d/medal.html");
    for (const path of ["/3d/lobby.html", "/3d/clerk.html", "/3d/medal.html"]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      const html = await res.text();
      expect(html).toContain("/3d/vendor/three.module.min.js");
      expect(html).not.toMatch(/unpkg|googleapis/);
    }
    for (const path of ["/3d/vendor/three.module.min.js", "/3d/fonts/embed-fonts.css"]) {
      expect((await request.get(path)).status(), path).toBe(200);
    }
  });

  test("C8 the clerk embed fills the personnel file through fc-clerk (bible 15)", async ({
    page,
  }) => {
    await ready(page);
    const webgl = await page.evaluate(
      () => !!document.createElement("canvas").getContext("webgl2"),
    );
    test.skip(!webgl, "no WebGL in this browser");
    test.setTimeout(scaled(120_000));
    const rows = page.locator("[aria-labelledby='clerk-title'] dd");
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toHaveText("…");
    await expect(page.locator("[aria-labelledby='clerk-title'] dl")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await rows.first().scrollIntoViewIfNeeded();
    await expect(rows.first()).not.toHaveText("…", { timeout: ACTION_WAIT });
    const values = await rows.allTextContents();
    expect(values.every((v) => v.length > 1 && v !== "…")).toBe(true);
    await expect(page.getByText("UNASSIGNED", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "REISSUE UNIFORM" })).toBeVisible();
    // #943 C23: the locker shipped, so the personnel file offers OPEN THE LOCKER again (#875 held it)
    await expect(page.getByRole("link", { name: "OPEN THE LOCKER →" })).toHaveAttribute(
      "href",
      "/locker",
    );
    await expect(page.locator("[aria-labelledby='clerk-title'] ol li")).toHaveText([
      "RECRUIT",
      "CLERK",
      "OFFICER",
      "COMMISSAR",
      "HERO OF PAPERWORK",
    ]);
  });

  test("C9 ticker, history, how, final call and footer carry the bible's copy and recipes", async ({
    page,
  }) => {
    await page.goto(LANDING);
    const primary = await role(page, "--color-primary");
    const ticker = page.locator("main > section[aria-hidden='true']");
    const words = await ticker.locator("span > span").allTextContents();
    expect(words).toEqual([
      ...["TYPE FAST", "TYPE FIRST", "NO TYPOS", "THIRTY DESKS", "ONE MESSAGE"],
      ...["TYPE FAST", "TYPE FIRST", "NO TYPOS", "THIRTY DESKS", "ONE MESSAGE"],
    ]);
    expect(
      await ticker.locator("> div").evaluate((el) => getComputedStyle(el).animationName),
    ).toMatch(/fcMarquee$/);

    await expect(page.locator("[aria-labelledby='history-title'] h3")).toHaveText([
      "THE TYPING POOL",
      "MACHINES ON FILE",
      "CARBON COPIES",
      "SAMIZDAT",
    ]);
    const steps = page.locator("#how li");
    await expect(steps).toHaveCount(3);
    const rules = await steps.evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).borderTopColor),
    );
    expect(rules[0]).toBe(primary);
    expect(rules[1]).toBe(await role(page, "--color-fg"));
    expect(rules[2]).toBe(await role(page, "--color-rival"));

    const final = page.locator("[aria-labelledby='final-title']");
    expect(await final.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(primary);
    // #999 C15: phones watch, so a phone's landing has no QUICK RACE (hero or final band)
    const onPhone = (page.viewportSize()?.width ?? 1280) <= 480;
    await expect(final.getByRole("button", { name: QUICK })).toHaveCount(onPhone ? 0 : 1);
    await expect(page.getByRole("button", { name: QUICK })).toHaveCount(onPhone ? 0 : 2);

    const footer = page.locator("footer");
    // #875: a link appears when its route ships (AEGIS CORP. holds privacy, #76; LEARN the file, #932);
    // no social profiles yet
    for (const name of ["PLAY", "LEARN", "AEGIS CORP."]) {
      await expect(footer.getByRole("navigation", { name })).toBeVisible();
    }
    // #943: the locker is back in PLAY; #395: For teachers is back in LEARN; #1034: Help joins LEARN
    await expect(footer.getByRole("navigation").getByRole("link")).toHaveCount(9);
    await expect(footer.getByRole("list")).toHaveCount(0);
    await expect(footer.getByText("BUILT BYAEGIS CORP.")).toBeVisible();
    await expect(
      footer.getByText("© 2026 Fifth Copy · Built by Aegis Corp. · Made in Québec"),
    ).toBeVisible();
    await expect(
      footer.getByText("No chat. Your typing stays yours.", { exact: true }),
    ).toBeVisible();
    expect(await footer.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("14px");
  });

  test("C10 QUICK RACE opens a room and the header then files the guest @matchmaking", async ({
    page,
  }) => {
    await ready(page);
    await hero(page).getByRole("button", { name: QUICK }).click();
    await page.waitForURL(/\/lobby\/[A-Z]{3}-\d{4}$/);
    const docket = page.locator("header").getByText("GUEST", { exact: true });
    await expect(docket).toBeVisible();
    // #932: the docket links to the file; its name starts with the sr-only "My file, "
    await expect(docket.locator("xpath=..")).toContainText(
      /^My file, Comrade [A-Za-zÀ-ÿ]+-\d{3,4}GUEST$/,
    );
  });

  test("C11 reduced motion stops marquee, stars, bob and the caret blink", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(LANDING);
    const animated = await page.evaluate(() =>
      [...document.querySelectorAll("main *")]
        .map((el) => getComputedStyle(el))
        // every keyframe stops in its own reduce block (#28: no global duration clamp any more)
        .filter((s) => s.animationName !== "none" && parseFloat(s.animationDuration) > 0.001)
        .map((s) => s.animationName),
    );
    expect(animated).toEqual([]);
    const next = page.locator("[data-tape] [data-state='next']");
    await expect(next).toHaveCSS("background-color", await role(page, "--color-typing-next-bg"));
  });

  test("#28 reduced motion: a newly typed character does not pop in", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await ready(page);
    await tapeInput(page).pressSequentially("T");
    const typed = page.locator("[data-tape] [data-last='true']");
    await expect(typed).toHaveCount(1);
    await expect(typed).toHaveCSS("animation-name", "none");
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`C12 ${scheme}: accessible, no horizontal scroll, in both languages`, async ({
      page,
      context,
    }) => {
      await useScheme(page, context, scheme);
      await ready(page);
      await expect(page.getByRole("heading", { level: 1, name: "Fifth Copy" })).toBeVisible();
      await titled(page, "en");
      await expectNoA11yViolations(page);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "FR", exact: true }).click();
      await expect(page.getByRole("heading", { level: 2, name: STORY_FR })).toBeVisible(
        AFTER_ACTION,
      );
      await titled(page, "fr");
      await expectNoA11yViolations(page);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }
});

// Contract of #999 C15 (bible 14.3 "Phone spectator"): at 480 px and under the landing swaps QUICK
// RACE and the private-race entries for a watch entry (a room code or a spectator link); wider, nothing
// changes. A wrong entry is refused before any request.
test.describe("phones watch: the landing's watch entry (#999 C15)", () => {
  test.beforeEach(() => test.slow());
  const watch = (page: Page) => page.getByRole("form", { name: "Watch a race" });
  const raceEntries = (page: Page) => [
    page.getByRole("button", { name: QUICK, exact: true }),
    page.getByRole("button", { name: "CREATE PRIVATE RACE", exact: true }),
    page.getByRole("button", { name: /^PRACTI/ }),
    page.getByRole("form", { name: "Join with code" }),
  ];

  const EMPTY_DESK = "NO OPEN ROOM · PRESS QUICK RACE";
  const EMPTY_PHONE = "NO OPEN ROOM · WATCH WITH A CODE OR LINK";
  /**
   * The open-rooms docket's empty row, when it is empty (parallel workers open public rooms, so it may
   * list one): its one visible statement is `text`.
   */
  async function expectEmptyRow(page: Page, text: string) {
    const docket = page.locator("section[data-open-rooms]");
    await expect(docket.locator("[aria-busy='true']")).toHaveCount(0, { timeout: ACTION_WAIT });
    if ((await docket.getByRole("list").count()) > 0) return;
    await expect(docket.getByText(text, { exact: true })).toBeVisible();
  }

  test("C15 at 360 to 480 px: the watch entry, no race entry, no horizontal scroll; wider: the race entries", async ({
    page,
  }) => {
    for (const width of [360, 430, 480]) {
      await page.setViewportSize({ width, height: 812 });
      await ready(page);
      await expect(watch(page)).toBeVisible();
      await expect(watch(page).getByLabel("WATCH WITH CODE OR LINK")).toBeVisible();
      for (const entry of raceEntries(page)) await expect(entry).toHaveCount(0);
      // the open rooms' empty row never points a phone at QUICK RACE: it points at the watch entry
      await expect(page.getByText(EMPTY_DESK, { exact: true })).toBeHidden();
      await expectEmptyRow(page, EMPTY_PHONE);
      expect(await overflow(page), `${width}: horizontal scroll`).toBeLessThanOrEqual(0);
    }
    await expectNoA11yViolations(page);
    await page.setViewportSize({ width: 481, height: 812 });
    await expect(watch(page)).toBeHidden();
    for (const entry of raceEntries(page)) await expect(entry.first()).toBeVisible();
    await expect(page.getByText(EMPTY_PHONE, { exact: true })).toBeHidden();
    await expectEmptyRow(page, EMPTY_DESK);
  });

  test("C15 a wrong entry is refused on the spot; a spectator link opens its watch page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await ready(page);
    const field = watch(page).getByLabel("WATCH WITH CODE OR LINK");
    await field.fill("hello");
    await watch(page).getByRole("button", { name: "WATCH →" }).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Enter a code like KGB-4821 or paste a watch link" }),
    ).toBeVisible();
    // an unknown link still goes to its page, which refuses it (#999 C12)
    await field.fill(`https://example.test/watch/${"x".repeat(43)}`);
    await watch(page).getByRole("button", { name: "WATCH →" }).click();
    await page.waitForURL(`**/watch/${"x".repeat(43)}`);
    await expect(page.getByText("LINK USED OR EXPIRED", { exact: true })).toBeVisible();
  });
});

// Contract of #651 (bible 3.2): the landing always opens on paper, even under a dark OS, on first
// paint (no script); the NIGHT SHIFT cookie still wins.
const PAPER = "rgb(241, 232, 214)"; // bible 3.1 paper #F1E8D6
const NIGHT = "rgb(62, 57, 52)"; // bible 3.2 night #3E3934
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe("landing always starts light (#651)", () => {
  test.beforeEach(() => test.slow());

  test("#651 C1 a dark OS without a cookie gets paper, NIGHT SHIFT off", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await ready(page);
    await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    expect(await bodyBg(page)).toBe(PAPER);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(
      "light",
    );
    await expect(page.getByRole("button", { name: "NIGHT SHIFT" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("#651 C1 first paint is paper under a dark OS with scripts off", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      colorScheme: "dark",
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(LANDING);
    expect(await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(
      true,
    );
    expect(await bodyBg(page)).toBe(PAPER);
    await context.close();
  });

  test("#651 C2 NIGHT SHIFT under a dark OS switches to night and is remembered", async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await ready(page);
    await page.getByRole("button", { name: "NIGHT SHIFT" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", AFTER_ACTION);
    await expect(page.getByRole("button", { name: "NIGHT SHIFT" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await bodyBg(page)).toBe(NIGHT);
    // data-theme flips at once on the client; reload only once the action has written the cookie
    await expect
      .poll(
        async () => (await context.cookies()).find((c) => c.name === "theme")?.value,
        AFTER_ACTION,
      )
      .toBe("dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await bodyBg(page)).toBe(NIGHT);
  });
});

// Contract of #610: the clerk stage paints the shared `sun-rays` utility of #25 (bible 6), the same
// recipe as the /design plate, and nothing under `prefers-contrast: more`.
const clerkStage = (page: Page) => page.locator("[aria-labelledby='clerk-title'] > div").first();

const backgroundOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundImage);

test.describe("landing sun-ray stage (#610)", () => {
  test.beforeEach(() => test.slow());

  for (const scheme of ["light", "dark"] as const) {
    test(`C2 ${scheme}: the clerk stage paints the /design sun-rays plate`, async ({
      page,
      context,
    }) => {
      await useScheme(page, context, scheme);
      await page.goto("/design");
      const plate = await backgroundOf(page, '[data-plate="sun-rays"]');
      expect(plate).toContain("repeating-conic-gradient");
      await ready(page);
      const stage = await clerkStage(page).evaluate((el) => {
        const s = getComputedStyle(el);
        // unchanged layout: beside the file above 900px, stacked over it below
        const stacked = window.innerWidth <= 900;
        return {
          bgImage: s.backgroundImage,
          minHeight: s.minHeight,
          rule: stacked ? s.borderBottomWidth : s.borderRightWidth,
          stacked,
        };
      });
      expect(stage.bgImage).toBe(plate);
      expect(stage.minHeight).toBe(stage.stacked ? "440px" : "540px");
      expect(stage.rule).toBe("2px");
    });
  }

  test("C3 under prefers-contrast: more the clerk stage paints no rays", async ({ page }) => {
    await page.emulateMedia({ contrast: "more" });
    await ready(page);
    expect(await clerkStage(page).evaluate((el) => getComputedStyle(el).backgroundImage)).toBe(
      "none",
    );
  });
});

// Contract of #552: the live feed plays a recorded loop of the ring room instead of the 3D embed
// (bible 7.8, 14.1 item 2). Media fetches use Range requests, so requests are counted by distinct URL.
const isClip = (url: string) =>
  /\/media\/live-feed\/[a-z]+\.(mp4|webm)$/.test(new URL(url).pathname);

function clipRequests(page: Page): Set<string> {
  const urls = new Set<string>();
  page.on("request", (req) => {
    if (isClip(req.url())) urls.add(new URL(req.url()).pathname);
  });
  return urls;
}

const media = (page: Page) =>
  feedVideo(page).evaluate((v: HTMLVideoElement) => ({
    paused: v.paused,
    muted: v.muted,
    time: v.currentTime,
    readyState: v.readyState,
    src: v.currentSrc,
  }));

/** After hydration (`ready`), sets the motion attribute like the settings card will (#28). */
async function reduceByAttribute(page: Page) {
  await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduce"));
}

test.describe("landing live feed video (#552)", () => {
  test.beforeEach(() => test.slow());

  test("C1 live feed video: a decorative muted inline loop with MP4 and WebM sources and a poster, no lobby embed", async ({
    page,
  }) => {
    const lobby: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/3d/lobby.html")) lobby.push(req.url());
    });
    await ready(page);
    const video = feedVideo(page);
    await expect(video).toHaveCount(1);
    await video.scrollIntoViewIfNeeded();
    await expect(video).toHaveAttribute("data-feed", "near", AFTER_ACTION);
    await expect(video).toHaveAttribute("loop", "");
    await expect(video).toHaveAttribute("playsinline", "");
    await expect(video).toHaveAttribute("aria-hidden", "true");
    await expect(video).toHaveAttribute("poster", "/media/live-feed/poster.webp");
    await expect(video).not.toHaveAttribute("controls");
    await expect(video).not.toHaveAttribute("autoplay");
    await expect.poll(async () => (await media(page)).muted).toBe(true);
    const sources = await video
      .locator("source")
      .evaluateAll((els) => els.map((el) => [el.getAttribute("src"), el.getAttribute("type")]));
    expect(sources).toEqual([
      ["/media/live-feed/auto.mp4", 'video/mp4; codecs="avc1.42E01E"'],
      ["/media/live-feed/auto.webm", 'video/webm; codecs="vp9"'],
    ]);
    expect((await page.request.get("/media/live-feed/poster.webp")).status()).toBe(200);
    // the whole page, every lazy embed included, never asks for the lobby scene
    await page.locator("footer").scrollIntoViewIfNeeded();
    await page.waitForTimeout(1000);
    expect(lobby).toEqual([]);
    await expect(page.locator("iframe[src*='lobby']")).toHaveCount(0);
  });

  test("C2 live feed video: nothing loads until near the viewport, then only the selected view's loop", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 480 });
    const clips = clipRequests(page);
    await ready(page);
    const video = feedVideo(page);
    await expect(video).toHaveAttribute("data-feed", "armed");
    await page.waitForTimeout(1000);
    expect([...clips]).toEqual([]);
    await expect(video.locator("source")).toHaveCount(0);
    await video.scrollIntoViewIfNeeded();
    await expect(video).toHaveAttribute("data-feed", "near", AFTER_ACTION);
    await expect.poll(() => clips.size, AFTER_ACTION).toBe(1);
    expect([...clips][0]).toMatch(/^\/media\/live-feed\/auto\.(mp4|webm)$/);
    await page.waitForTimeout(1000);
    expect(clips.size).toBe(1);
    await page
      .getByRole("group", { name: "Camera" })
      .getByRole("button", { name: "FIRST PERSON" })
      .click();
    await expect.poll(() => clips.size, AFTER_ACTION).toBe(2);
    expect([...clips][1]).toMatch(/^\/media\/live-feed\/pov\.(mp4|webm)$/);
    await expect.poll(async () => (await media(page)).src).toMatch(/\/pov\.(mp4|webm)$/);
  });

  test("C4 live feed video: under reduced motion it never plays and shows the poster", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const clips = clipRequests(page);
    await ready(page);
    const video = feedVideo(page);
    await video.scrollIntoViewIfNeeded();
    await expect(video).toHaveAttribute("data-feed", "near", AFTER_ACTION);
    await page.waitForTimeout(1500);
    const m = await media(page);
    expect(m.paused).toBe(true);
    expect(m.time).toBe(0);
    expect(m.readyState).toBe(0); // no frame decoded: the poster is what shows
    await expect(video).toHaveAttribute("poster", "/media/live-feed/poster.webp");
    expect([...clips]).toEqual([]);
  });

  test("C4 live feed video: data-motion=reduce set after hydration stops it back on the poster", async ({
    page,
  }) => {
    await ready(page);
    const video = feedVideo(page);
    await video.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await media(page)).paused, AFTER_ACTION).toBe(false);
    await reduceByAttribute(page);
    await expect.poll(async () => (await media(page)).paused).toBe(true);
    await expect.poll(async () => (await media(page)).readyState).toBe(0);
    expect((await media(page)).time).toBe(0);
  });

  test("C5 live feed video: pauses off screen and plays again on return", async ({ page }) => {
    await ready(page);
    const video = feedVideo(page);
    await video.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await media(page)).paused, AFTER_ACTION).toBe(false);
    await page.locator("footer").scrollIntoViewIfNeeded();
    // scrolling mounts the clerk and medal embeds: give the observer room on a loaded machine
    await expect.poll(async () => (await media(page)).paused, AFTER_ACTION).toBe(true);
    await video.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await media(page)).paused, AFTER_ACTION).toBe(false);
  });
});

// Contract of #99: the lobby entries in the hero actions row (bible 7.1, 7.2, 7.4).
const CREATE = "CREATE PRIVATE RACE";
const JOIN_FIELD = "JOIN WITH CODE";
const JOIN = "JOIN →";

const createButton = (page: Page) => page.getByRole("button", { name: CREATE, exact: true });
const joinForm = (page: Page) => page.getByRole("form", { name: "Join with code" });
const codeField = (page: Page) => joinForm(page).getByLabel(JOIN_FIELD, { exact: true });
const joinButton = (page: Page) => joinForm(page).getByRole("button", { name: JOIN, exact: true });

test.describe("landing lobby entries (#99)", () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 1280) <= 480,
    "phones watch: the race entries are a desk's (#999 C15)",
  );
  test("C1 create and join forms are siblings in the wrapping row after the pitch", async ({
    page,
  }) => {
    await page.goto(LANDING);
    await expect(createButton(page)).toBeVisible();
    await expect(codeField(page)).toBeVisible();
    await expect(joinButton(page)).toBeVisible();
    const layout = await page.evaluate(
      ({ create, pitch }) => {
        const button = [...document.querySelectorAll("button")].find(
          (b) => b.textContent === create,
        );
        const createForm = button?.closest("form");
        const join = document.querySelector('form[aria-label="Join with code"]');
        const pitchEl = [...document.querySelectorAll("p")].find((p) => p.textContent === pitch);
        const row = createForm?.parentElement;
        return {
          onlyButton: createForm?.querySelectorAll("button, input").length,
          siblings: !!row && row === join?.parentElement,
          createFirst: !!(
            createForm &&
            join &&
            createForm.compareDocumentPosition(join) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
          afterPitch: !!(
            pitchEl &&
            row &&
            pitchEl.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
          display: row && getComputedStyle(row).display,
          wrap: row && getComputedStyle(row).flexWrap,
        };
      },
      { create: CREATE, pitch: PITCH },
    );
    expect(layout).toEqual({
      onlyButton: 1,
      siblings: true,
      createFirst: true,
      afterPitch: true,
      display: "flex",
      wrap: "wrap",
    });
  });

  test("C2 the code field masks as you type and uses the code face", async ({ page }) => {
    await page.goto(LANDING);
    const field = codeField(page);
    await field.pressSequentially("kgb4821");
    await expect(field).toHaveValue("KGB-4821");
    await expect(field).toHaveAttribute("maxlength", "8");
    await expect(field).toHaveAttribute("autocapitalize", "characters");
    await expect(field).toHaveAttribute("inputmode", "text");
    await expect(field).toHaveAttribute("spellcheck", "false");
    await expect(field).toHaveAttribute("placeholder", "KGB-4821");
    const font = await field.evaluate((el) => {
      const s = getComputedStyle(el);
      return { family: s.fontFamily, size: s.fontSize, spacing: s.letterSpacing };
    });
    expect(font.family).toMatch(/IBM.?Plex.?Mono/i);
    expect(font).toMatchObject({ size: "18px", spacing: "1.44px" });
  });

  test("C3 a malformed code is rejected inline with no request", async ({ page }) => {
    await page.goto(LANDING);
    const posts: string[] = [];
    page.on("request", (r) => r.method() === "POST" && posts.push(r.url()));
    const field = codeField(page);
    await field.pressSequentially("KG-1");
    await joinButton(page).click();
    const alert = page.getByRole("alert").filter({ hasText: "Enter a code like KGB-4821" });
    await expect(alert).toBeVisible();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    const errorId = await alert.getAttribute("id");
    expect(errorId).toBeTruthy();
    await expect(field).toHaveAttribute("aria-describedby", errorId!);
    await page.waitForTimeout(300);
    expect(posts).toEqual([]);
  });

  test("C4 a server error renders the docket error line and the form stays usable", async ({
    page,
  }) => {
    await page.goto(LANDING);
    const primary = await role(page, "--color-primary");
    const fg = await role(page, "--color-fg");
    const surface = await role(page, "--color-surface");
    const field = codeField(page);
    await field.pressSequentially("ZZZ0000");
    await expect(field).toHaveValue("ZZZ-0000");
    await joinButton(page).click();
    const alert = joinForm(page).getByRole("alert").filter({ hasText: "RETURNED ·" });
    await expect(alert).toBeVisible();
    await expect(alert).not.toContainText("ZZZ");
    const style = await alert.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
        bg: s.backgroundColor,
        color: s.color,
      };
    });
    expect(style).toEqual({ border: `2px solid ${fg}`, bg: surface, color: primary });
    await expect(field).toBeEnabled();
    await expect(joinButton(page)).toBeEnabled();
    await field.fill("");
    await field.pressSequentially("abc");
    await expect(field).toHaveValue("ABC");
  });

  test("C6 controls follow the bible recipe through tokens", async ({ page }) => {
    await page.goto(LANDING);
    const fg = await role(page, "--color-fg");
    const bg = await role(page, "--color-bg");
    const surface = await role(page, "--color-surface");

    const create = await createButton(page).evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        family: s.fontFamily,
        size: s.fontSize,
        spacing: s.letterSpacing,
        border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
        bg: s.backgroundColor,
        radius: s.borderRadius,
        shadow: s.boxShadow,
      };
    });
    expect(create.family).toMatch(/Oswald/i);
    expect(create).toMatchObject({
      size: "13px",
      spacing: "2.08px",
      border: `2px solid ${fg}`,
      bg: "rgba(0, 0, 0, 0)",
      radius: "0px",
      shadow: "none",
    });

    const submit = await joinButton(page).evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color };
    });
    expect(submit).toEqual({ bg: fg, color: bg });

    const group = await codeField(page).evaluate((el) => {
      const s = getComputedStyle(el.parentElement!);
      return {
        border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
        bg: s.backgroundColor,
      };
    });
    expect(group).toEqual({ border: `2px solid ${fg}`, bg: surface });

    if (test.info().project.name !== "desktop") {
      for (const control of [createButton(page), codeField(page), joinButton(page)]) {
        const box = await control.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
    }
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`C8 ${scheme}: entries and error line are accessible, no horizontal scroll`, async ({
      page,
      context,
    }) => {
      await useScheme(page, context, scheme);
      await page.goto(LANDING);
      await codeField(page).pressSequentially("KG");
      await joinButton(page).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "Enter a code like KGB-4821" }),
      ).toBeVisible();
      await expectNoA11yViolations(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

// #687 C8: the clerk outfit is saved on the viewer's User row and issued again on the next visit; a visitor
// without identity is never saved and never becomes a guest.
test.describe("landing clerk outfit (#687)", () => {
  test.beforeEach(() => test.slow());

  const clerkRows = (page: Page) => page.locator("[aria-labelledby='clerk-title'] dd");

  /** Hydrated landing, clerk in view, its five issued-uniform rows filled; skips without WebGL2. */
  async function clerkIssued(page: Page): Promise<string[]> {
    await ready(page);
    const webgl = await page.evaluate(
      () => !!document.createElement("canvas").getContext("webgl2"),
    );
    test.skip(!webgl, "no WebGL in this browser");
    const rows = clerkRows(page);
    await rows.first().scrollIntoViewIfNeeded();
    await expect(rows.first()).not.toHaveText("…", { timeout: ACTION_WAIT });
    return rows.allTextContents();
  }

  /** REISSUE UNIFORM until the rows differ from `before` (a random hop may repeat a uniform). */
  async function reissue(page: Page, before: string[]): Promise<string[]> {
    const button = page.getByRole("button", { name: "REISSUE UNIFORM" });
    await expect(async () => {
      if ((await clerkRows(page).allTextContents()).join() !== before.join()) return;
      await button.click();
      await expect
        .poll(() => clerkRows(page).allTextContents(), { timeout: scaled(6_000) })
        .not.toEqual(before);
    }).toPass({ timeout: ACTION_WAIT });
    return clerkRows(page).allTextContents();
  }

  /** The five row texts as catalogue ids (the en item names, category by category). */
  const idsOf = (names: string[]) =>
    Object.fromEntries(
      OUTFIT_CATEGORIES.map((category, i) => {
        const items: Record<string, string> = en.landing.clerk.items[category];
        const id = Object.keys(items).find((k) => items[k] === names[i]);
        expect(id, `${category} ${names[i]}`).toBeDefined();
        return [category, id];
      }),
    );

  async function storedOutfit(userId: string): Promise<Record<string, string> | null> {
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const { rows } = await db.query<{ outfit: Record<string, string> | null }>(
        `SELECT outfit FROM "User" WHERE id = $1`,
        [userId],
      );
      return rows[0]?.outfit ?? null;
    } finally {
      await db.end();
    }
  }

  test("C8(a) a guest's reissued outfit is saved and issued again after a reload", async ({
    page,
  }) => {
    test.setTimeout(scaled(180_000));
    await createLobby(page);
    const cookie = (await page.context().cookies()).find((c) => c.name === "fc_guest");
    expect(cookie, "fc_guest cookie").toBeDefined();
    const userId = cookie!.value.slice(0, cookie!.value.lastIndexOf("."));

    const first = await clerkIssued(page);
    const shown = await reissue(page, first);
    const expected = idsOf(shown);
    await expect
      .poll(async () => {
        const saved = await storedOutfit(userId);
        return saved && Object.fromEntries(OUTFIT_CATEGORIES.map((c) => [c, saved[c]]));
      }, AFTER_ACTION)
      .toEqual(expected);
    const saved = await storedOutfit(userId);
    expect(OUTFIT_CATALOGUE.hairCol).toContain(saved!.hairCol);

    await page.reload();
    expect(await clerkIssued(page)).toEqual(shown);
    expect(idsOf(await clerkRows(page).allTextContents())).toEqual(expected);
  });

  test("C8(b) a visitor without identity is neither saved nor made a guest", async ({
    browser,
  }) => {
    test.setTimeout(scaled(180_000));
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const page = await context.newPage();
      const actions: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST" && r.headers()["next-action"]) actions.push(r.url());
      });
      const first = await clerkIssued(page);
      const second = await reissue(page, first);
      // A second hop: any request the first one triggered has been issued by the time it lands.
      await reissue(page, second);
      expect(actions).toEqual([]);
      const cookies = await context.cookies();
      expect(cookies.find((c) => c.name === "fc_guest")).toBeUndefined();
    } finally {
      await context.close();
    }
  });
});

// Contract of #696: at phone width the site header is two rows (bible 14.1 item 1 phone rule): brand
// with EN/FR and NIGHT SHIFT, then the guide link, the guest docket and SIGN IN. Nothing hidden, every
// target >= 44px (bible 18), <= 120px tall, no item overlapping another, no horizontal scroll. The same
// header stands on `/`, `/lobby/<code>` and the Dawn report `/results/<raceId>`.
test.describe("site header at phone width (#696)", () => {
  test.beforeEach(({}, info) => {
    test.skip(
      info.project.name !== "mobile",
      "the phone rule (<= 480px) runs on the mobile project",
    );
    test.slow();
  });

  /** Every header item, each checked for size, row and overlap. */
  async function expectTwoRowHeader(page: Page, { docket }: { docket: boolean }) {
    const header = page.locator("header").first();
    const nav = header.getByRole("navigation", { name: "Site" });
    const items = {
      brand: header.getByRole("link", { name: "FIFTH COPY" }),
      en: nav.getByRole("button", { name: "EN", exact: true }),
      fr: nav.getByRole("button", { name: "FR", exact: true }),
      night: nav.getByRole("button", { name: "NIGHT SHIFT" }),
      guide: nav.getByRole("link", { name: "HOW TO TYPE É Ç « »" }),
      signIn: nav.getByRole("link", { name: "SIGN IN" }),
      ...(docket ? { docket: nav.getByText("GUEST", { exact: true }).locator("xpath=..") } : {}),
    };
    const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {};
    for (const [name, item] of Object.entries(items)) {
      await expect(item, name).toBeVisible();
      const box = await item.boundingBox();
      expect(box, name).not.toBeNull();
      boxes[name] = box!;
    }
    const height = await header.evaluate((el) => (el as HTMLElement).offsetHeight);
    expect(height, "header height").toBeLessThanOrEqual(120);

    // targets: links and toggles >= 44px tall (the docket is a label, not a target)
    for (const name of ["brand", "en", "fr", "night", "guide", "signIn"]) {
      expect(boxes[name]!.height, `${name} height`).toBeGreaterThanOrEqual(44);
    }
    // rows: row 1 = brand, EN, FR, NIGHT SHIFT; row 2 = guide, docket, SIGN IN
    const mid = (n: string) => boxes[n]!.y + boxes[n]!.height / 2;
    const row1 = ["brand", "en", "fr", "night"];
    const row2 = ["guide", "signIn", ...(docket ? ["docket"] : [])];
    for (const n of row1) expect(Math.abs(mid(n) - mid("brand")), `${n} on row 1`).toBeLessThan(8);
    for (const n of row2) expect(Math.abs(mid(n) - mid("guide")), `${n} on row 2`).toBeLessThan(8);
    expect(mid("guide") - mid("brand"), "row 2 under row 1").toBeGreaterThan(30);
    // nothing overlaps, nothing leaves the viewport
    const names = Object.keys(boxes);
    const width = page.viewportSize()!.width;
    for (const [i, a] of names.entries()) {
      const p = boxes[a]!;
      expect(p.x, `${a} left`).toBeGreaterThanOrEqual(0);
      expect(p.x + p.width, `${a} right`).toBeLessThanOrEqual(width);
      for (const b of names.slice(i + 1)) {
        const q = boxes[b]!;
        const apart =
          p.x + p.width <= q.x + 0.5 ||
          q.x + q.width <= p.x + 0.5 ||
          p.y + p.height <= q.y + 0.5 ||
          q.y + q.height <= p.y + 0.5;
        expect(apart, `${a} and ${b} overlap`).toBe(true);
      }
    }
    const scroll = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(scroll[0], "page scrollWidth").toBe(scroll[1]);
  }

  test("C1 C2 landing without a viewer: two rows, <= 120px, 44px targets, no scroll", async ({
    page,
  }) => {
    await ready(page);
    await expectTwoRowHeader(page, { docket: false });
  });

  test("C1 C2 landing with a guest docket", async ({ page }) => {
    // any entry files the guest; QUICK RACE would seat it in another test's open room (#128);
    // `createLobby` widens a phone for the desk's entry (#999 C15)
    await createLobby(page);
    await ready(page);
    await expectTwoRowHeader(page, { docket: true });
  });

  test("C1 C2 waiting room /lobby/<code>", async ({ page }) => {
    await createLobby(page);
    await expect(page.locator("header").getByText("GUEST", { exact: true })).toBeVisible();
    await expectTwoRowHeader(page, { docket: true });
  });

  test("C1 Dawn report /results/<raceId>", async ({ page, request }) => {
    await withoutWebGL(page);
    const lobby = await seedLobby(page);
    const desks = six(lobby.hostUserId);
    const raceId = await startRace(request, lobby, desks);
    await postResults(request, raceId, desks);
    await page.goto(`/results/${raceId}`);
    await expect(page.getByText(/DAWN REPORT/).first()).toBeVisible({ timeout: HYDRATION_WAIT });
    await expectTwoRowHeader(page, { docket: true });
  });
});
