import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeLobbyDb } from "../testing/fake-db";

// #1035 C5: every room-code check (join by code, the race page's code proof, a cookie-less race
// token mint) hands the limiter both the client and its address, before any lookup. The budgets
// themselves are covered over real Redis in src/server/limiter/index.test.ts.

const state = vi.hoisted(() => ({
  db: null as unknown,
  client: "guest:usr_a",
  limited: false,
  /** Which limiter calls refuse: `limitCode`, `admit` (the distinct-code budgets) or a `limit` action. */
  refuse: new Set<string>(),
  calls: [] as { action: string; client: string; address: string; code: string | null }[],
}));

vi.mock("@/env", () => ({
  env: {
    NODE_ENV: "test",
    RACE_TOKEN_SECRET: "r".repeat(32),
    NEXT_PUBLIC_RACE_SERVER_URL: "http://race.test:4000",
  },
}));
vi.mock("@/server/db", () => ({
  db: new Proxy({}, { get: (_t, key) => (state.db as Record<PropertyKey, unknown>)[key] }),
}));
vi.mock("@/features/identity", () => ({
  ensureGuest: async () => ({ id: "usr_new", name: "Clerk 7" }),
  getAvatarUser: async () => ({ avatarVersion: null }),
  getViewer: async () => null,
}));
vi.mock("@/server/room-code-proof", () => ({
  codeProofStore: () => ({ record: async () => true, holds: async () => false }),
}));
vi.mock("@/server/limiter", () => ({
  requestSubject: async () => state.client,
  requestIpSubject: async () => "ip:198.51.100.4",
  isGuestSubject: (s: string) => s.startsWith("guest:"),
  limit: async (action: string, subject: string) => {
    state.calls.push({ action, client: subject, address: "", code: null });
    return { ok: !state.refuse.has(action), retryAfterMs: 0 };
  },
  admitRoomCode: async (who: { client: string; address: string }, code: string | null) => {
    state.calls.push({ action: "admit", ...who, code });
    return { ok: !state.refuse.has("admit"), retryAfterMs: 0 };
  },
  limitCode: async (
    action: string,
    who: { client: string; address: string },
    code: string | null,
  ) => {
    state.calls.push({ action, ...who, code });
    return { ok: !state.limited, retryAfterMs: 0 };
  },
}));

const { joinByCode } = await import("./join-by-code");
const { proveRoomCode } = await import("./prove-room-code");
const { mintRaceToken } = await import("./mint-race-token");

let fake: ReturnType<typeof fakeLobbyDb>;
beforeEach(() => {
  fake = fakeLobbyDb();
  state.db = fake.db;
  state.client = "guest:usr_a";
  state.limited = false;
  state.refuse = new Set();
  state.calls = [];
  fake.seedLobby({ id: "lob_open", code: "KGB-4821", status: "WAITING", hostUserId: "usr_host" });
});

describe("room-code checks pass the client and its address (#1035 C5)", () => {
  it("joinByCode", async () => {
    await expect(joinByCode({ code: "kgb 4821" })).resolves.toEqual({ ok: true, code: "KGB-4821" });
    expect(state.calls).toEqual([
      {
        action: "join-by-code",
        client: "guest:usr_a",
        address: "ip:198.51.100.4",
        code: "KGB-4821",
      },
    ]);
  });

  it("proveRoomCode", async () => {
    await expect(proveRoomCode({ lobbyId: "lob_open", code: "KGB-4821" })).resolves.toEqual({
      ok: true,
    });
    expect(state.calls).toEqual([
      {
        action: "join-by-code",
        client: "guest:usr_a",
        address: "ip:198.51.100.4",
        code: "KGB-4821",
      },
    ]);
  });

  it("mintRaceToken without a guest cookie", async () => {
    state.client = "ip:198.51.100.4";
    expect((await mintRaceToken({ code: "KGB-4821" })).ok).toBe(true);
    expect(state.calls).toEqual([
      {
        action: "mint-race-token-new-guest",
        client: "ip:198.51.100.4",
        address: "ip:198.51.100.4",
        code: "KGB-4821",
      },
    ]);
  });

  it("mintRaceToken with a guest cookie spends its own budget and the distinct-code budgets (C5)", async () => {
    expect((await mintRaceToken({ code: "KGB-4821" })).ok).toBe(true);
    expect(state.calls).toEqual([
      { action: "mint-race-token", client: "guest:usr_a", address: "", code: null },
      { action: "admit", client: "guest:usr_a", address: "ip:198.51.100.4", code: "KGB-4821" },
    ]);
  });

  it.each(["mint-race-token", "admit"])(
    "a guest's mint refused by %s is rate-limited before the room is read (C5)",
    async (refused) => {
      state.refuse.add(refused);
      await expect(mintRaceToken({ code: "KGB-4821" })).resolves.toEqual({
        ok: false,
        error: "rate-limited",
      });
      expect(fake.db.lobby.findUnique).not.toHaveBeenCalled();
    },
  );

  it("an unparsable code is still checked with both subjects, and a refusal reads no lobby", async () => {
    state.limited = true;
    await expect(joinByCode({ code: "nope" })).resolves.toEqual({
      ok: false,
      error: "rate-limited",
    });
    await expect(joinByCode({ code: "KGB-4821" })).resolves.toEqual({
      ok: false,
      error: "rate-limited",
    });
    expect(state.calls.map((c) => [c.client, c.address, c.code])).toEqual([
      ["guest:usr_a", "ip:198.51.100.4", null],
      ["guest:usr_a", "ip:198.51.100.4", "KGB-4821"],
    ]);
    expect(fake.db.lobby.findUnique).not.toHaveBeenCalled();
  });
});
