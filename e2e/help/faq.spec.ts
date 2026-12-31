import type { BrowserContext, Page } from "@playwright/test";
import { expect, expectNoA11yViolations, LANDING, test } from "../fixtures";

// Card #1034 C1, C7, C8: the help front page, `/help` (the help files' index, then the FAQ), in the
// language of the `locale` cookie (ADR 0010), under the site header. Runs on every viewport project.

const IDS = ["no-forgot-password", "recovery-code", "under-13", "guest-merge", "phones", "bots"];

/** One question per language that must show in its own language only (one language at a time). */
const MARKER = {
  en: "What are the bots?",
  fr: "C'est quoi, les bots ?",
} as const;

const cookie = (context: BrowserContext, name: string, value: string) =>
  context.addCookies([{ name, value, url: test.info().project.use.baseURL! }]);

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe("help front page (#1034)", () => {
  for (const locale of ["en", "fr"] as const) {
    test(`C1 /help in ${locale}: 200, the site header, one H1, the index then the anchored questions`, async ({
      context,
      page,
    }) => {
      await cookie(context, "locale", locale);
      const response = await page.goto("/help");
      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("banner").first()).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

      // the index comes before the FAQ, and lists the teacher quick-start
      const index = page.locator("main [data-help-files]");
      await expect(index.locator('a[href="/help/teachers"]')).toHaveCount(1);
      const order = await page
        .locator("main [data-help-files], main [data-faq-question]")
        .evaluateAll((els) =>
          els.map((el) => (el.hasAttribute("data-help-files") ? "index" : el.id)),
        );
      expect(order).toEqual(["index", ...IDS]);

      // each question is an H3 named in the page's language
      await expect(page.getByRole("heading", { level: 3 })).toHaveCount(IDS.length);
      await expect(page.getByRole("heading", { level: 3, name: MARKER[locale] })).toBeVisible();

      // an anchor lands on its question
      await page.goto("/help#phones");
      await expect(page.locator("#phones")).toBeInViewport();
    });
  }

  test("C7 the footer's Help link opens /help; /help/teachers links back; every link is served", async ({
    page,
  }) => {
    await page.goto(LANDING);
    const link = page.locator('footer a[href="/help"]');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText("Help");
    await link.click();
    await expect(page).toHaveURL(/\/help$/);

    await page.goto("/help/teachers");
    await expect(page.locator('main a[href="/help"]')).toHaveCount(1);

    await page.goto("/help");
    const hrefs = await page
      .locator("main a[href^='/']")
      .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute("href")!))]);
    expect(hrefs).toEqual(
      expect.arrayContaining(["/help/teachers", "/recover", "/reset", "/sign-up", "/privacy"]),
    );
    for (const href of hrefs) {
      const res = await page.request.get(href);
      expect(res.status(), href).toBeLessThan(400);
    }
  });

  for (const theme of ["light", "dark"] as const) {
    for (const locale of ["en", "fr"] as const) {
      test(`C8 ${locale} on ${theme}: no overflow, axe clean, 44px links, one language`, async ({
        context,
        page,
      }) => {
        await cookie(context, "locale", locale);
        await cookie(context, "theme", theme);
        await page.goto("/help");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

        expect(await overflow(page)).toBeLessThanOrEqual(0);
        await expectNoA11yViolations(page);

        const heights = await page
          .locator("main a")
          .evaluateAll((els) =>
            els.map((el) => [el.getAttribute("href"), el.getBoundingClientRect().height] as const),
          );
        expect(heights.length).toBeGreaterThan(0);
        for (const [href, height] of heights) expect(height, href ?? "").toBeGreaterThanOrEqual(44);

        const other = locale === "fr" ? "en" : "fr";
        await expect(page.getByRole("heading", { level: 3, name: MARKER[other] })).toHaveCount(0);
      });
    }
  }
});
