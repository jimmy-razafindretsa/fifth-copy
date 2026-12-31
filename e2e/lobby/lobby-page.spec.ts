import { expect, test } from "../fixtures";
import { createLobby } from "../race/helpers";

// Card #1035 C9: `/lobby/<code>` reads its room behind the room-code admission. An open room's page
// renders the lobby (also on reload), and a well-formed code with no room renders the not-found page.

const lobbyHeading = (page: import("@playwright/test").Page) =>
  page.getByRole("heading", { name: "REPORT TO YOUR DESK", exact: true });

test.describe("lobby page behind the room-code admission (#1035)", () => {
  test("C9 an open room's page renders; a well-formed code with no room is the not-found page", async ({
    page,
  }) => {
    const code = await createLobby(page);
    await expect(lobbyHeading(page)).toBeVisible();

    for (let reload = 0; reload < 3; reload++) {
      const response = await page.goto(`/lobby/${code}`);
      expect(response?.status()).toBe(200);
      await expect(lobbyHeading(page)).toBeVisible();
    }

    const missing = await page.goto("/lobby/QQQ-0000");
    expect(missing?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "ARE YOU LOST, KID?" })).toBeVisible();
    await expect(lobbyHeading(page)).toHaveCount(0);
  });
});
