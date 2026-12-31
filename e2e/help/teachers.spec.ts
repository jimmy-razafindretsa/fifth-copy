import type { BrowserContext, Page } from "@playwright/test";
import { expect, expectNoA11yViolations, LANDING, test } from "../fixtures";

// Card #395 C1, C8, C9: the teacher host quick-start, `/help/teachers`, in the language of the `locale`
// cookie (ADR 0010), under the site header. Runs on every viewport project (desktop, tablet, mobile).

const IDS = [
  "one-minute",
  "projector",
  "invite",
  "settings",
  "bots",
  "remove",
  "handover",
  "reset",
];

/** One H2 per language that must show in its own language only (C9: one language at a time). */
const MARKER = {
  en: "The projector",
  fr: "Le projecteur",
} as const;

const cookie = (context: BrowserContext, name: string, value: string) =>
  context.addCookies([{ name, value, url: test.info().project.use.baseURL! }]);

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe("teacher help page (#395)", () => {
  for (const locale of ["en", "fr"] as const) {
    test(`C1 /help/teachers in ${locale}: 200, the site header, one H1, the anchored sections in order`, async ({
      context,
      page,
    }) => {
      await cookie(context, "locale", locale);
      const response = await page.goto("/help/teachers");
      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("banner").first()).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

      const ids = await page
        .locator("main section[id]")
        .evaluateAll((els) => els.map((el) => el.id));
      expect(ids).toEqual(IDS);

      // the contents docket links every section by its anchor
      const toc = page.getByRole("navigation", {
        name: locale === "fr" ? "Sur cette page" : "On this page",
      });
      const hrefs = await toc
        .getByRole("link")
        .evaluateAll((els) => els.map((el) => el.getAttribute("href")));
      expect(hrefs).toEqual(IDS.map((id) => `#${id}`));

      // the one-minute path: numbered steps ending on START, its labels from the same catalog
      const steps = page.locator("#one-minute [data-help-steps] > li");
      expect(await steps.count()).toBeLessThanOrEqual(6);
      await expect(steps.last()).toContainText(locale === "fr" ? "DÉMARRER" : "START");
    });
  }

  test("C8 the footer's For teachers link opens the page; every internal link of the page is served", async ({
    page,
  }) => {
    await page.goto(LANDING);
    const link = page.locator('footer a[href="/help/teachers"]');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText("For teachers");

    await page.goto("/help/teachers");
    const hrefs = await page
      .locator("main a[href^='/']")
      .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute("href")!))]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      const res = await page.request.get(href);
      expect(res.status(), href).toBeLessThan(400);
    }
  });

  for (const theme of ["light", "dark"] as const) {
    for (const locale of ["en", "fr"] as const) {
      test(`C9 ${locale} on ${theme}: no overflow, axe clean, 44px links, one language`, async ({
        context,
        page,
      }) => {
        await cookie(context, "locale", locale);
        await cookie(context, "theme", theme);
        await page.goto("/help/teachers");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

        expect(await overflow(page)).toBeLessThanOrEqual(0);
        await expectNoA11yViolations(page);

        // every link of the page is a 44px target
        const heights = await page
          .locator("main a")
          .evaluateAll((els) =>
            els.map((el) => [el.getAttribute("href"), el.getBoundingClientRect().height] as const),
          );
        expect(heights.length).toBeGreaterThan(0);
        for (const [href, height] of heights) expect(height, href ?? "").toBeGreaterThanOrEqual(44);

        // one language at a time
        const other = locale === "fr" ? "en" : "fr";
        await expect(page.getByRole("heading", { level: 2, name: MARKER[locale] })).toBeVisible();
        await expect(page.getByRole("heading", { level: 2, name: MARKER[other] })).toHaveCount(0);
      });
    }
  }
});
