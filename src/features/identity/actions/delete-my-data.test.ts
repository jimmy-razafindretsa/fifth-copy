import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// #81 C5: deleteMyData authorizes inside the action (requireViewer), checks the typed confirmation
// (the username for an account, DELETE for a guest), deletes only the viewer, clears the session,
// fc_guest, theme and locale cookies and lands on /?deleted=1. A wrong confirmation deletes nothing.
const s = vi.hoisted(() => ({
  viewer: null as null | { id: string; isGuest: boolean },
  row: null as null | { isGuest: boolean; username: string | null },
  calls: [] as string[],
  deleteFails: false,
  /** the raw fc_guest cookie; "signed:<id>" verifies to <id> */
  guestCookie: undefined as string | undefined,
  guestRow: null as null | { isGuest: boolean },
  limited: false,
  failIds: [] as string[],
}));

vi.mock("@/server/auth", () => {
  class UnauthenticatedError extends Error {}
  return {
    UnauthenticatedError,
    GUEST_COOKIE: "fc_guest",
    verifyGuestCookie: (raw: string | undefined, secret: string) =>
      secret === "test-secret" && raw?.startsWith("signed:") ? raw.slice("signed:".length) : null,
    requireViewer: async () => {
      if (!s.viewer) throw new UnauthenticatedError();
      return s.viewer;
    },
    signOut: async (opts: unknown) => void s.calls.push(`authSignOut:${JSON.stringify(opts)}`),
  };
});
vi.mock("@/features/preferences", () => ({ THEME_COOKIE: "theme" }));
vi.mock("@/env", () => ({ env: { AUTH_SECRET: "test-secret" } }));
vi.mock("../auth/throttle", () => ({
  throttleDeleteMyData: async (id: string) => {
    s.calls.push(`limit:${id}`);
    return s.limited ? { ok: false, retryAfterMs: 120_000 } : { ok: true, retryAfterMs: 0 };
  },
  throttledMessage: async (ms: number) => `wait ${ms}`,
}));
vi.mock("@/server/db", () => ({
  db: {
    user: {
      findUnique: async (args: { where: { id: string } }) => {
        s.calls.push(`read:${args.where.id}`);
        if (args.where.id !== s.viewer?.id && s.guestCookie === `signed:${args.where.id}`) {
          return s.guestRow;
        }
        return s.row;
      },
    },
  },
}));
vi.mock("../delete/delete-user", () => ({
  deleteUser: async (id: string) => {
    s.calls.push(`delete:${id}`);
    if (s.deleteFails || s.failIds.includes(id)) throw new Error("db down");
    return {};
  },
}));
vi.mock("@/server/logger", () => ({
  logger: {
    warn: (msg: string, fields: { userId?: string }) =>
      void s.calls.push(`warn:${msg}${fields.userId ? `:${fields.userId}` : ""}`),
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "fc_guest" && s.guestCookie !== undefined ? { value: s.guestCookie } : undefined,
    delete: (name: string) => void s.calls.push(`clear:${name}`),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    s.calls.push(`redirect:${url}`);
    throw new Error("NEXT_REDIRECT");
  },
}));

const { deleteMyData } = await import("./delete-my-data");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const SUCCESS = [
  'authSignOut:{"redirect":false}',
  "clear:fc_guest",
  "clear:theme",
  "clear:locale",
  "redirect:/?deleted=1",
];

describe("deleteMyData (#81 C5)", () => {
  beforeEach(() => {
    s.viewer = null;
    s.row = null;
    s.calls = [];
    s.deleteFails = false;
    s.guestCookie = undefined;
    s.guestRow = null;
    s.limited = false;
    s.failIds = [];
  });

  it("an account confirms with its username: deleted, cookies cleared, lands on /?deleted=1", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    await expect(deleteMyData(form({ confirmation: "Ada_77" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(s.calls).toEqual(["limit:acc-1", "read:acc-1", "delete:acc-1", ...SUCCESS]);
  });

  it("a guest confirms with DELETE", async () => {
    s.viewer = { id: "g-1", isGuest: true };
    s.row = { isGuest: true, username: null };
    await expect(deleteMyData(form({ confirmation: " DELETE " }))).rejects.toThrow("NEXT_REDIRECT");
    expect(s.calls).toEqual(["limit:g-1", "read:g-1", "delete:g-1", ...SUCCESS]);
  });

  it("an account without a username (provider sign-in only) confirms with DELETE", async () => {
    s.viewer = { id: "acc-2", isGuest: false };
    s.row = { isGuest: false, username: null };
    await expect(deleteMyData(form({ confirmation: "DELETE" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(s.calls).toContain("delete:acc-2");
  });

  it("a wrong confirmation deletes nothing and clears nothing", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    for (const confirmation of ["ada_77", "DELETE", "", "Ada_7"]) {
      s.calls = [];
      expect(await deleteMyData(form({ confirmation }))).toEqual({ ok: false, code: "mismatch" });
      expect(s.calls).toEqual(["limit:acc-1", "read:acc-1"]);
    }
    s.calls = [];
    expect(await deleteMyData(form({}))).toEqual({ ok: false, code: "mismatch" });
    expect(await deleteMyData(form({ confirmation: "x".repeat(65) }))).toEqual({
      ok: false,
      code: "mismatch",
    });
    expect(s.calls).toEqual(["limit:acc-1", "limit:acc-1"]);
  });

  it("a guest typing a username does not pass", async () => {
    s.viewer = { id: "g-1", isGuest: true };
    s.row = { isGuest: true, username: null };
    expect(await deleteMyData(form({ confirmation: "Sparrow-482" }))).toEqual({
      ok: false,
      code: "mismatch",
    });
    expect(s.calls).not.toContain("delete:g-1");
  });

  it("deletes only the viewer: a user id in the form is ignored", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    await expect(
      deleteMyData(form({ confirmation: "Ada_77", userId: "victim", id: "victim" })),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(s.calls.filter((c) => c.startsWith("delete:"))).toEqual(["delete:acc-1"]);
  });

  it("refuses a request without a viewer", async () => {
    expect(await deleteMyData(form({ confirmation: "DELETE" }))).toEqual({
      ok: false,
      code: "unauthenticated",
    });
    expect(s.calls).toEqual([]);
  });

  it("a failed deletion keeps the cookies and reports failed", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    s.deleteFails = true;
    expect(await deleteMyData(form({ confirmation: "Ada_77" }))).toEqual({
      ok: false,
      code: "failed",
    });
    expect(s.calls).toEqual([
      "limit:acc-1",
      "read:acc-1",
      "delete:acc-1",
      "warn:delete my data failed",
    ]);
  });

  it("rate-limits attempts per viewer before any lookup", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    s.limited = true;
    expect(await deleteMyData(form({ confirmation: "Ada_77" }))).toEqual({
      ok: false,
      code: "rate-limited",
      message: "wait 120000",
    });
    expect(s.calls).toEqual(["limit:acc-1"]);
  });

  it("an account session over another unmerged guest's signed cookie deletes that guest too", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    s.guestCookie = "signed:g-9";
    s.guestRow = { isGuest: true };
    await expect(deleteMyData(form({ confirmation: "Ada_77" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(s.calls).toEqual([
      "limit:acc-1",
      "read:acc-1",
      "delete:acc-1",
      "read:g-9",
      "delete:g-9",
      ...SUCCESS,
    ]);
  });

  it("a guest cookie naming the viewer, an account, or failing its signature deletes nobody else", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    for (const [cookie, guestRow] of [
      ["signed:acc-1", null],
      ["signed:acc-2", { isGuest: false }],
      ["signed:gone", null],
      ["forged:g-9", { isGuest: true }],
    ] as const) {
      s.calls = [];
      s.guestCookie = cookie;
      s.guestRow = guestRow;
      await expect(deleteMyData(form({ confirmation: "Ada_77" }))).rejects.toThrow("NEXT_REDIRECT");
      expect(s.calls.filter((c) => c.startsWith("delete:"))).toEqual(["delete:acc-1"]);
      expect(s.calls.slice(-SUCCESS.length)).toEqual(SUCCESS);
    }
  });

  it("a failed guest cleanup is logged with its id and still signs the viewer out", async () => {
    s.viewer = { id: "acc-1", isGuest: false };
    s.row = { isGuest: false, username: "Ada_77" };
    s.guestCookie = "signed:g-9";
    s.guestRow = { isGuest: true };
    s.failIds = ["g-9"];
    await expect(deleteMyData(form({ confirmation: "Ada_77" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(s.calls).toContain("warn:delete my data: guest cleanup failed:g-9");
    expect(s.calls.slice(-SUCCESS.length)).toEqual(SUCCESS);
  });

  it("C6: documents in its header why presence needs no action (ADR 0008)", () => {
    const source = readFileSync(path.join(__dirname, "delete-my-data.ts"), "utf8");
    expect(source).toMatch(/0008/);
    // the client package is named without spelling it, so the C6 grep over src/ stays meaningful
    expect(source).not.toContain(["io", "redis"].join(""));
  });
});
