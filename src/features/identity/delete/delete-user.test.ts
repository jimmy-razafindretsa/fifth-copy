import "dotenv/config";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "@/server/db-client";
import { MODEL_NAMES } from "@/server/db-models";
import { deleteUserWith, DeleteUserError, type DeleteUserDeps } from "./delete-user";
import { loadFeatureDeletionSteps } from "./feature-steps";
import type { DeletionStep } from "./registry";

// #81 C3: deleteUser runs every registered step in one transaction then deletes the User; a failing step
// rolls everything back; the avatar files go after commit; one `{ event: "user.deleted", userId }` line.
// Runs against the test database (ADR 0003).

// eslint-disable-next-line no-restricted-properties
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const FEATURES = path.resolve(__dirname, "../..");

const hoisted = vi.hoisted(() => ({ db: undefined as unknown, avatarDelete: vi.fn() }));
vi.mock("@/env", () => ({ env: { NODE_ENV: "test" } }));
vi.mock("@/server/db", () => ({
  get db() {
    return hoisted.db;
  },
}));
vi.mock("../avatars/default-store", () => ({
  avatarStore: { delete: hoisted.avatarDelete },
}));

describe("deleteUserWith guards", () => {
  const deps = (over: Partial<DeleteUserDeps> = {}): DeleteUserDeps => ({
    db: {
      $transaction: vi.fn(() => {
        throw new Error("must not open a transaction");
      }) as never,
    },
    avatars: { delete: vi.fn() },
    record: vi.fn(),
    warn: vi.fn(),
    modelNames: MODEL_NAMES,
    steps: [],
    ...over,
  });

  it("refuses an invalid id before touching the database", async () => {
    const d = deps();
    await expect(deleteUserWith(d, "")).rejects.toBeInstanceOf(DeleteUserError);
    expect(d.db.$transaction).not.toHaveBeenCalled();
  });

  it("fails closed, naming the models, when a feature step is missing", async () => {
    const d = deps({ steps: [] });
    await expect(deleteUserWith(d, "u1")).rejects.toThrow(
      /No deletion step registered for: .*Lobby/,
    );
    expect(d.db.$transaction).not.toHaveBeenCalled();
    expect(d.avatars.delete).not.toHaveBeenCalled();
    expect(d.record).not.toHaveBeenCalled();
  });
});

describe.skipIf(!testDatabaseUrl)("deleteUser (needs TEST_DATABASE_URL)", () => {
  const db = createPrismaClient(testDatabaseUrl ?? "postgresql://unused");
  const PREFIX = "test-delete-user-";
  let features: DeletionStep[];
  let userId: string;
  let otherId: string;

  const cleanup = () => db.user.deleteMany({ where: { typistName: { startsWith: PREFIX } } });

  beforeAll(async () => {
    features = await loadFeatureDeletionSteps(FEATURES);
    hoisted.db = db;
  });

  beforeEach(async () => {
    await cleanup();
    hoisted.avatarDelete.mockReset();
    const tag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    userId = (
      await db.user.create({
        data: {
          typistName: `${PREFIX}u${tag}`,
          isGuest: false,
          preference: { create: {} },
          recoveryCode: { create: { codeHash: "x" } },
        },
      })
    ).id;
    otherId = (await db.user.create({ data: { typistName: `${PREFIX}o${tag}` } })).id;
    await db.preference.create({ data: { userId: otherId } });
  });

  afterAll(async () => {
    await cleanup();
    await db.$disconnect();
  });

  const deps = (over: Partial<DeleteUserDeps> = {}) => {
    const order: string[] = [];
    const d: DeleteUserDeps = {
      db,
      avatars: {
        delete: vi.fn(async (id: string) => {
          // after commit: the row is already gone
          order.push(`avatar:${(await db.user.count({ where: { id } })) === 0 ? "gone" : "there"}`);
        }),
      },
      record: vi.fn((event) => void order.push(`record:${event.userId}`)),
      warn: vi.fn(),
      modelNames: MODEL_NAMES,
      steps: features,
      ...over,
    };
    return { d, order };
  };

  it("runs every step, deletes the User, then the avatar files, then one log line", async () => {
    const seen: string[] = [];
    const spy: DeletionStep[] = features.map((s) => ({
      model: s.model,
      run: async (tx, id) => {
        seen.push(s.model);
        return s.run(tx, id);
      },
    }));
    const { d, order } = deps({ steps: spy });
    const counts = await deleteUserWith(d, userId);
    expect(seen).toEqual(features.map((s) => s.model));
    expect(counts).toMatchObject({ User: 1, Preference: 1, RecoveryCode: 1 });
    expect(await db.user.count({ where: { id: userId } })).toBe(0);
    expect(await db.preference.count({ where: { userId } })).toBe(0);
    expect(await db.recoveryCode.count({ where: { userId } })).toBe(0);
    // the other user is untouched
    expect(await db.preference.count({ where: { userId: otherId } })).toBe(1);
    expect(d.avatars.delete).toHaveBeenCalledWith(userId);
    expect(order).toEqual(["avatar:gone", `record:${userId}`]);
    expect(d.record).toHaveBeenCalledWith({ event: "user.deleted", userId });
  });

  it("rolls everything back when a step fails: nothing deleted, no files touched, no line", async () => {
    const failing: DeletionStep[] = [
      ...features.filter((s) => s.model !== "PersonalBest"),
      {
        model: "PersonalBest",
        run: async () => {
          throw new Error("boom");
        },
      },
    ];
    const { d } = deps({ steps: failing });
    await expect(deleteUserWith(d, userId)).rejects.toThrow("boom");
    expect(await db.user.count({ where: { id: userId } })).toBe(1);
    expect(await db.preference.count({ where: { userId } })).toBe(1);
    expect(await db.recoveryCode.count({ where: { userId } })).toBe(1);
    expect(d.avatars.delete).not.toHaveBeenCalled();
    expect(d.record).not.toHaveBeenCalled();
  });

  it("refuses an unknown user without side effects", async () => {
    const { d } = deps();
    await expect(deleteUserWith(d, "no-such-user")).rejects.toThrow("Unknown user");
    expect(d.avatars.delete).not.toHaveBeenCalled();
  });

  it("a failed avatar cleanup is logged by name and the deletion stands", async () => {
    const { d } = deps({
      avatars: {
        delete: vi.fn(async () => {
          throw new TypeError("disk");
        }),
      },
    });
    await deleteUserWith(d, userId);
    expect(await db.user.count({ where: { id: userId } })).toBe(0);
    expect(d.warn).toHaveBeenCalledWith(expect.any(String), { error: "TypeError", userId });
    expect(d.record).toHaveBeenCalledOnce();
  });

  it("deleteUser (the app binding) writes exactly { event, userId } beside the line's envelope", async () => {
    for (const s of features) (await import("./registry")).registerDeletionStep(s);
    const lines: string[] = [];
    const info = vi
      .spyOn(console, "info")
      .mockImplementation((line: string) => void lines.push(line));
    const { deleteUser } = await import("./delete-user");
    await deleteUser(userId);
    info.mockRestore();
    expect(hoisted.avatarDelete).toHaveBeenCalledWith(userId);
    const logged = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(logged).toHaveLength(1);
    const { level, time, msg, service, release, ...fields } = logged[0]!;
    expect({ level, msg, time: typeof time, service, release }).toEqual({
      level: "info",
      msg: "user deleted",
      time: "string",
      service: "web",
      release: null,
    });
    expect(fields).toEqual({ event: "user.deleted", userId });
    expect(await db.user.count({ where: { id: userId } })).toBe(0);
  });
});
