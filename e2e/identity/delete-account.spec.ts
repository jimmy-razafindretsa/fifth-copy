import { randomBytes } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { Client } from "pg";
import { expect, test } from "../fixtures";
import { ACTION_WAIT, HYDRATION_WAIT } from "../timeouts";
import {
  PASSWORD,
  authForm,
  deleteUsers,
  fill,
  freshUsername,
  openForm,
  plantGuest,
  seedAccount,
} from "../auth/auth-helpers";
import { settingsDocket } from "./settings-helpers";

// #81 C9 and C11: /settings ACCOUNT section, DELETE MY DATA, a docket dialog with the typed
// confirmation (the username, or DELETE for a guest), its pending and error states, then signed out
// on `/` with the final bilingual notice; the old credentials no longer sign in.

// Each test cleans up its own users by exact name: a shared prefix sweep in one project's worker would
// delete another project's users mid-test.
const PREFIX = "e2e_del";
const guestName = () =>
  `Del${randomBytes(3).toString("hex")}-${100 + (randomBytes(2).readUInt16BE() % 900)}`;

async function userCount(id: string): Promise<number> {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const r = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "User" WHERE id = $1`, [id]);
    return Number(r.rows[0]!.n);
  } finally {
    await db.end();
  }
}

async function userIdByName(name: string): Promise<string> {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const r = await db.query<{ id: string }>(`SELECT id FROM "User" WHERE "typistName" = $1`, [
      name,
    ]);
    return r.rows[0]!.id;
  } finally {
    await db.end();
  }
}

/** /settings, hydrated, with the delete entry of the ACCOUNT section. */
async function openAccount(page: Page) {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings$/);
  const account = settingsDocket(page).getByRole("region", { name: "ACCOUNT" });
  const trigger = account.getByRole("button", { name: "DELETE MY DATA" });
  await expect(trigger).toBeEnabled({ timeout: HYDRATION_WAIT });
  return { account, trigger };
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "DELETE MY DATA?" });

/** Cookies the action must clear (the session, fc_guest, theme, locale). */
async function identityCookies(context: BrowserContext) {
  return (await context.cookies())
    .map((c) => c.name)
    .filter((n) => /session-token|^fc_guest$|^theme$|^locale$/.test(n));
}

async function expectNotice(page: Page) {
  await expect(page).toHaveURL(/\/\?deleted=1$/, { timeout: ACTION_WAIT });
  const notice = page.getByRole("region", { name: "DOSSIER SUPPRIMÉ · FILE DELETED" });
  await expect(notice).toBeVisible();
  await expect(notice.locator('p[lang="fr"]')).toContainText("Tes données ont été supprimées");
  await expect(notice.locator('p[lang="en"]')).toContainText("Your data was deleted");
  await expect(
    page.getByRole("banner").getByRole("link", { name: "SIGN IN", exact: true }),
  ).toBeVisible();
  return notice;
}

test.describe("#81 delete my data", () => {
  test("C9 C11 an account confirms with its username: wrong word refused, then deleted and signed out", async ({
    page,
    context,
  }) => {
    const username = freshUsername(PREFIX);
    await seedAccount(username, PASSWORD);
    const id = await userIdByName(username);
    await openForm(page, "/sign-in?callbackUrl=%2Fsettings");
    await fill(page, username, PASSWORD);
    await authForm(page).getByRole("button", { name: "SIGN IN", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/, { timeout: ACTION_WAIT });

    // idle: the dialog opens from the ACCOUNT section, named by its title
    const { trigger } = await openAccount(page);
    await trigger.click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    const field = d.getByRole("textbox", { name: "TYPE YOUR USERNAME TO CONFIRM" });
    await expect(field).toBeFocused();
    await expect(d).toContainText(`Type ${username} exactly.`);
    const submit = d.getByRole("button", { name: "DELETE FOREVER" });
    await expect(submit).toBeDisabled();

    // Escape cancels: nothing deleted
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await userCount(id)).toBe(1);

    // error: a wrong word is refused by the server with the 7.4 inline error line; nothing deleted
    await trigger.click();
    await field.fill("DELETE");
    await submit.click();
    const error = d.getByRole("alert").filter({ hasText: "RETURNED ·" });
    await expect(error).toContainText("Nothing was deleted.", { timeout: ACTION_WAIT });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(error).not.toContainText("DELETE ");
    expect(await userCount(id)).toBe(1);

    // pending then done: the username deletes the account
    await field.fill(username);
    await expect(error).toBeHidden();
    await submit.click();
    await expectNotice(page);
    expect(await userCount(id)).toBe(0);
    expect(await identityCookies(context)).toEqual([]);

    // the old credentials no longer sign in
    await openForm(page, "/sign-in");
    await fill(page, username, PASSWORD);
    await authForm(page).getByRole("button", { name: "SIGN IN", exact: true }).click();
    await expect(
      authForm(page).getByRole("alert").filter({ hasText: "Wrong username or password." }),
    ).toBeVisible({ timeout: ACTION_WAIT });
    await deleteUsers(username);
  });

  test("C11 a guest confirms with DELETE and lands on the notice; DISMISS leaves it", async ({
    page,
    context,
  }) => {
    const name = guestName();
    const id = await plantGuest(context, name);
    const { trigger } = await openAccount(page);
    await trigger.click();
    const d = dialog(page);
    const field = d.getByRole("textbox", { name: "TYPE DELETE TO CONFIRM" });
    await field.fill("DELETE");
    await d.getByRole("button", { name: "DELETE FOREVER" }).click();
    const notice = await expectNotice(page);
    expect(await userCount(id)).toBe(0);
    expect(await identityCookies(context)).toEqual([]);

    await notice.getByRole("link", { name: "FERMER · DISMISS" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("[data-deleted-notice]")).toHaveCount(0);
    await deleteUsers(name);
  });

  test("C9 the pending state reads DELETING… and the dialog stays busy", async ({
    page,
    context,
  }) => {
    const name = guestName();
    await plantGuest(context, name);
    const { trigger } = await openAccount(page);
    await trigger.click();
    const d = dialog(page);
    await d.getByRole("textbox", { name: "TYPE DELETE TO CONFIRM" }).fill("DELETE");
    // hold the action's request so the pending state can be read
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/settings", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await d.getByRole("button", { name: "DELETE FOREVER" }).click();
    const busy = d.getByRole("button", { name: "DELETING…" });
    await expect(busy).toBeDisabled();
    await expect(busy).toHaveAttribute("aria-busy", "true");
    await expect(page.locator('dialog[data-dialog="delete"]')).toHaveAttribute("aria-busy", "true");
    await expect(d.getByRole("button", { name: "CANCEL" })).toBeDisabled();
    release();
    await expectNotice(page);
    await deleteUsers(name);
  });

  test("C11 a signed-in viewer never sees the notice from a ?deleted=1 link", async ({
    page,
    context,
  }) => {
    const name = guestName();
    await plantGuest(context, name);
    for (const url of ["/welcome?deleted=1", "/?deleted=1"]) {
      await page.goto(url);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("[data-deleted-notice]")).toHaveCount(0);
    }
    await deleteUsers(name);
  });
});
