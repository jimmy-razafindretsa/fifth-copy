import { beforeEach, describe, expect, it, vi } from "vitest";

// #1035 C7: `/lobby/<code>` spends the room-code admission (client, address, app-wide) through
// `src/server/limiter` before it looks the code up; a refusal is the same `notFound()` as a code
// with no room. The budgets themselves are covered in src/server/limiter/index.test.ts.

const NOT_FOUND = new Error("NEXT_NOT_FOUND");
const state = vi.hoisted(() => ({
  admitted: true,
  calls: [] as string[],
  lobby: null as null | {
    id: string;
    code: string;
    type: "PUBLIC" | "PRIVATE";
    status: string;
    hostUserId: string;
  },
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw NOT_FOUND;
  },
}));
vi.mock("@/server/limiter", () => ({
  requestSubject: async () => "guest:usr_a",
  requestIpSubject: async () => "ip:198.51.100.4",
  admitRoomCode: async (who: { client: string; address: string }, code: string | null) => {
    state.calls.push(`admit:${who.client}:${who.address}:${code}`);
    return { ok: state.admitted, retryAfterMs: 0 };
  },
}));
vi.mock("../queries/get-lobby-by-code", () => ({
  findLobbyByCode: async (code: string) => {
    state.calls.push(`find:${code}`);
    return state.lobby;
  },
}));
vi.mock("@/features/identity", () => ({
  canIssueResetIn: async () => false,
  getViewer: async () => null,
  issuePasswordReset: vi.fn(),
  RESET_CODE_TTL_MS: 15 * 60_000,
}));
vi.mock("@/i18n", () => ({
  getT: async () => ({
    lobby: { kicker: { public: "PUBLIC", private: "PRIVATE" }, heading: "LOBBY", reset: {} },
    landing: { errors: { prefix: "" } },
  }),
}));
vi.mock("./lobby-live", () => ({ LobbyLive: () => null }));
vi.mock("./reset-docket", () => ({ ResetDocket: () => null }));

const { LobbyScreen } = await import("./lobby-screen");

beforeEach(() => {
  state.admitted = true;
  state.calls = [];
  state.lobby = {
    id: "lob_open",
    code: "KGB-4821",
    type: "PRIVATE",
    status: "WAITING",
    hostUserId: "usr_host",
  };
});

describe("LobbyScreen room-code admission (#1035 C7)", () => {
  it("an admitted canonical code of an open room renders, the admission spent before the lookup", async () => {
    const element = await LobbyScreen({ code: "KGB-4821" });
    expect(element).toBeTruthy();
    expect(state.calls).toEqual(["admit:guest:usr_a:ip:198.51.100.4:KGB-4821", "find:KGB-4821"]);
  });

  it("a refusal is the same notFound() as a code with no room, and reads no room", async () => {
    state.admitted = false;
    await expect(LobbyScreen({ code: "KGB-4821" })).rejects.toBe(NOT_FOUND);
    expect(state.calls).toEqual(["admit:guest:usr_a:ip:198.51.100.4:KGB-4821"]);

    state.admitted = true;
    state.lobby = null;
    state.calls = [];
    await expect(LobbyScreen({ code: "QQQ-0000" })).rejects.toBe(NOT_FOUND);
    expect(state.calls).toEqual(["admit:guest:usr_a:ip:198.51.100.4:QQQ-0000", "find:QQQ-0000"]);
  });

  it("a non-canonical code is notFound() without a lookup", async () => {
    await expect(LobbyScreen({ code: "kgb4821" })).rejects.toBe(NOT_FOUND);
    expect(state.calls.filter((c) => c.startsWith("find:"))).toEqual([]);
  });
});
