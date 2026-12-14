import { expect, test, type Page, type Request } from "@playwright/test";
import { ACTION_WAIT, HYDRATION_WAIT } from "./timeouts";

// #1009 C5: the root layout's renderless reporter sends an unhandled error to POST /api/errors, an
// identical name and message once, and never the room code of the page's URL. This spec throws on
// purpose, so it runs on the bare Playwright `test`: the shared fixture fails a test on any page error.

const CODE = "QZXW";
const isReport = (r: Request) =>
  r.method() === "POST" && new URL(r.url()).pathname === "/api/errors";

/** Throws `message` from a timer of the page: an unhandled error, as a broken screen would. */
const throwInPage = (page: Page, message: string) =>
  page.evaluate((m) => {
    setTimeout(() => {
      throw new Error(m);
    }, 0);
  }, message);

test.describe("browser error reports (#1009)", () => {
  test("C5 two throws of one error and one of another send exactly two reports, without the room code", async ({
    page,
  }) => {
    const posts: Request[] = [];
    const statuses: number[] = [];
    page.on("request", (r) => isReport(r) && posts.push(r));
    page.on("response", (r) => isReport(r.request()) && statuses.push(r.status()));

    await page.goto(`/lobby/${CODE}`);
    // Throw the first error until the reporter, mounted once the page has hydrated, sends it: a
    // throw before hydration has no listener yet, and every later throw of it is a duplicate.
    await expect
      .poll(
        async () => {
          await throwInPage(page, "first broken screen");
          return posts.length;
        },
        { timeout: HYDRATION_WAIT, intervals: [250] },
      )
      .toBeGreaterThan(0);

    await throwInPage(page, "first broken screen");
    const second = page.waitForResponse(
      (r) => isReport(r.request()) && (r.request().postData() ?? "").includes("second"),
      { timeout: ACTION_WAIT },
    );
    await throwInPage(page, "second broken screen");
    await second;
    // a late duplicate would be on its way by now
    await page.waitForTimeout(500);

    expect(posts).toHaveLength(2);
    await expect.poll(() => statuses, { timeout: ACTION_WAIT }).toEqual([204, 204]);
    const bodies = posts.map((r) => JSON.parse(r.postData() ?? "{}") as Record<string, unknown>);
    expect(bodies.map((b) => b.message)).toEqual(["first broken screen", "second broken screen"]);
    for (const [i, body] of bodies.entries()) {
      expect(body).toMatchObject({ kind: "error", name: "Error", screen: "/lobby" });
      expect(posts[i]!.postData()).not.toContain(CODE);
      expect(posts[i]!.postData()?.toLowerCase()).not.toContain(CODE.toLowerCase());
    }
  });
});
