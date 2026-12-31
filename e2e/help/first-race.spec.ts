import type { BrowserContext, Page } from "@playwright/test";
import { expect, expectNoA11yViolations, test } from "../fixtures";

// Card #1036 C1, C6, C7: the student's first race, `/help/first-race`, in the language of the `locale`
// cookie (ADR 0010), under the site header, short enough to project in class. Runs on every viewport
// project (desktop, tablet, mobile); the projected check (C7) runs on the desktop project at 1920x1080.

const IDS = ["join", "countdown", "results", "phones"];

/** One H2 per language that must show in its own language only (one language at a time). */
const MARKER = {
  en: "The countdown",
  fr: "Le compte à rebours",
} as const;

/** The projector's screen (C7): the four sections fit it without scrolling. */
const PROJECTED = { width: 1920, height: 1080 } as const;

const cookie = (context: BrowserContext, name: string, value: string) =>
  context.addCookies([{ name, value, url: test.info().project.use.baseURL! }]);

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe("first-race help page (#1036)", () => {
  for (const locale of ["en", "fr"] as const) {
    test(`C1 /help/first-race in ${locale}: 200, the site header, one H1, the anchored sections in order`, async ({
      context,
      page,
    }) => {
      await cookie(context, "locale", locale);
      const response = await page.goto("/help/first-race");
      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("banner").first()).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        locale === "fr" ? "TA PREMIÈRE COURSE" : "YOUR FIRST RACE",
      );

      const ids = await page
        .locator("main section[id]")
        .evaluateAll((els) => els.map((el) => el.id));
      expect(ids).toEqual(IDS);

      // the join steps quote the landing's labels from the same catalog
      const steps = page.locator("#join [data-help-steps] > li");
      expect(await steps.count()).toBeLessThanOrEqual(4);
      await expect(page.locator("#join")).toContainText(locale === "fr" ? "ENTRER →" : "JOIN →");
    });
  }

  test("C6 the /help index and the teacher quick-start link the page; every internal link is served", async ({
    page,
  }) => {
    await page.goto("/help");
    await expect(page.locator('main [data-help-files] a[href="/help/first-race"]')).toHaveCount(1);

    await page.goto("/help/teachers");
    await expect(page.locator('#one-minute a[href="/help/first-race"]')).toHaveCount(1);

    await page.goto("/help/first-race");
    const hrefs = await page
      .locator("main a[href^='/']")
      .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute("href")!))]);
    expect(hrefs).toContain("/help");
    for (const href of hrefs) {
      const res = await page.request.get(href);
      expect(res.status(), href).toBeLessThan(400);
    }
  });

  for (const theme of ["light", "dark"] as const) {
    for (const locale of ["en", "fr"] as const) {
      test(`C7 ${locale} on ${theme}: no overflow, axe clean, 44px links, one language, one projected screen`, async ({
        context,
        page,
      }) => {
        await cookie(context, "locale", locale);
        await cookie(context, "theme", theme);
        await page.goto("/help/first-race");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

        expect(await overflow(page)).toBeLessThanOrEqual(0);
        await expectNoA11yViolations(page);

        // every link the reader can see is a 44px target
        const heights = await page
          .locator("main a")
          .evaluateAll((els) =>
            els
              .filter((el) => el.getClientRects().length > 0)
              .map((el) => [el.getAttribute("href"), el.getBoundingClientRect().height] as const),
          );
        expect(heights.length).toBeGreaterThan(0);
        for (const [href, height] of heights) expect(height, href ?? "").toBeGreaterThanOrEqual(44);

        // one language at a time
        const other = locale === "fr" ? "en" : "fr";
        await expect(page.getByRole("heading", { level: 2, name: MARKER[locale] })).toBeVisible();
        await expect(page.getByRole("heading", { level: 2, name: MARKER[other] })).toHaveCount(0);

        // projected in class: on the desktop project, the four sections fit one 1920x1080 screen
        if (test.info().project.name !== "desktop") return;
        await page.setViewportSize(PROJECTED);
        await page.goto("/help/first-race");
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        // the projected layout is its own layout (from 1440px): axe checks it too
        await expectNoA11yViolations(page);
        const fit = await page.evaluate(() => ({
          scrollY: window.scrollY,
          bottoms: [...document.querySelectorAll("main section[id]")].map(
            (el) => el.getBoundingClientRect().bottom,
          ),
        }));
        expect(fit.scrollY).toBe(0);
        expect(fit.bottoms).toHaveLength(4);
        for (const bottom of fit.bottoms) expect(bottom).toBeLessThanOrEqual(PROJECTED.height);
      });
    }
  }
});
