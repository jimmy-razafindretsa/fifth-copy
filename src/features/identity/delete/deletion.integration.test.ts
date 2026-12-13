import "dotenv/config";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "@/server/db-client";
import { MODEL_NAMES } from "@/server/db-models";
import { FsAvatarStore } from "../avatars/fs-store";
import { avatarKey } from "../avatars/store";
import { allDeletionSteps, deleteUserWith } from "./delete-user";
import { loadFeatureDeletionSteps } from "./feature-steps";
import type { DeletionStep } from "./registry";

// #81 C10: seed a user with preferences, a stored avatar file, a recovery code, an OAuth account and one
// fixture row per registered deletion step; run deleteUser; a DMMF-driven scan finds zero rows
// referencing the id in any model, and the avatar directory for the id is gone. Test database (ADR 0003).

// eslint-disable-next-line no-restricted-properties
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const FEATURES = path.resolve(__dirname, "../..");

type Field = { name: string; kind: string; type: string };
type DataModel = { models: Record<string, { fields: Field[] }> };

/**
 * Per model, the scalar columns that hold a User id: `userId` and every `<role>UserId` (hostUserId,
 * issuedByUserId). The first test proves the convention covers every User relation of the schema.
 */
function userColumns(datamodel: DataModel): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(datamodel.models).map(([name, m]) => [
      name,
      m.fields
        .filter((f) => f.kind === "scalar" && (f.name === "userId" || f.name.endsWith("UserId")))
        .map((f) => f.name),
    ]),
  );
}

const lower = (model: string) => model[0]!.toLowerCase() + model.slice(1);

describe.skipIf(!testDatabaseUrl)("account deletion end to end (#81 C10)", () => {
  const db = createPrismaClient(testDatabaseUrl ?? "postgresql://unused");
  const datamodel = (db as unknown as { _runtimeDataModel: DataModel })._runtimeDataModel;
  const columns = userColumns(datamodel);
  const avatarRoot = mkdtempSync(path.join(tmpdir(), "fc-delete-"));
  const avatars = new FsAvatarStore(avatarRoot);
  const PREFIX = "test-deletion-int-";
  const tag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  let features: DeletionStep[];
  let steps: DeletionStep[];
  let userId: string;
  let otherId: string;

  /** Rows referencing `id`, per model, over every User column of the schema. */
  async function scan(id: string): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [model, cols] of Object.entries(columns)) {
      const delegate = (
        db as unknown as Record<string, { count: (a: unknown) => Promise<number> }>
      )[lower(model)]!;
      const where = model === "User" ? { id } : { OR: cols.map((c) => ({ [c]: id })) };
      if (model !== "User" && cols.length === 0) continue;
      out[model] = await delegate.count({ where });
    }
    return out;
  }

  const cleanup = async () => {
    await db.race.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await db.user.deleteMany({ where: { typistName: { startsWith: PREFIX } } });
  };

  beforeAll(async () => {
    await cleanup();
    features = await loadFeatureDeletionSteps(FEATURES);
    steps = allDeletionSteps(features);
    const user = await db.user.create({
      data: { typistName: `${PREFIX}u${tag}`, isGuest: false, username: `${PREFIX}u${tag}` },
    });
    userId = user.id;
    otherId = (await db.user.create({ data: { typistName: `${PREFIX}o${tag}`, isGuest: false } }))
      .id;
    // the stored avatar file (ADR 0014)
    const webp = Buffer.from("RIFF0000WEBP");
    await avatars.put(userId, 1, { 256: webp, 64: webp });
    await db.user.update({ where: { id: userId }, data: { avatarKey: avatarKey(userId, 1) } });

    const raceId = `${PREFIX}race-${tag}`;
    const lobby = await db.lobby.create({
      data: { code: `D${tag.slice(-7)}`, hostUserId: userId },
    });
    await db.race.create({
      data: {
        id: raceId,
        lobbyId: lobby.id,
        hostUserId: userId,
        textContent: "a b",
        textLanguage: "EN",
        textWordCount: 2,
        settings: {},
        startedAt: new Date(),
        engineVersion: "1",
        protocolVersion: 1,
      },
    });
    const result = (desk: number, uid: string, name: string) => ({
      raceId,
      userId: uid,
      desk,
      name,
      isBot: false,
      place: desk,
      status: "FINISHED" as const,
      wpm: 40,
      rawWpm: 40,
      cleanWpm: 40,
      adjustedWpm: 40,
      accuracy: 1,
      progress: 1,
      correct: 3,
      errors: 0,
      total: 3,
      durationMs: 1000,
      bonusesSent: 0,
      bonusesReceived: 0,
      bonusLog: [],
      engineVersion: "1",
    });
    await db.raceResult.createMany({
      data: [result(1, userId, "deleted"), result(2, otherId, "kept")],
    });
    await db.raceKeystrokes.create({
      data: { raceId, desk: 1, userId, data: Buffer.from([1]), count: 1 },
    });
    const day = new Date("2026-12-01T00:00:00.000Z");
    const counts = { hits: 1, errors: 0, timedHits: 1, totalMs: 100 };
    await db.charStatDaily.create({
      data: { userId, day, char: "a", layout: "US_QWERTY", ...counts },
    });
    await db.bigramStatDaily.create({ data: { userId, day, pair: "ab", ...counts } });
    await db.achievement.create({ data: { userId, achievementId: "first-race" } });
    await db.personalBest.create({
      data: {
        userId,
        language: "EN",
        textType: "SENTENCES",
        length: "SHORT",
        cleanWpm: 40,
        accuracy: 1,
        raceId,
        achievedAt: new Date(),
      },
    });
    await db.preference.create({ data: { userId } });
    await db.recoveryCode.create({ data: { userId, codeHash: "x" } });
    await db.oAuthAccount.create({
      data: { userId, provider: "GITHUB", providerAccountId: `${PREFIX}${tag}` },
    });
    const expiresAt = new Date(Date.now() + 60_000);
    await db.passwordReset.createMany({
      data: [
        { userId, codeHash: "own", issuedByUserId: otherId, lobbyCode: "X", expiresAt },
        { userId: otherId, codeHash: "issued", issuedByUserId: userId, lobbyCode: "X", expiresAt },
      ],
    });
  });

  afterAll(async () => {
    await cleanup();
    await db.$disconnect();
    rmSync(avatarRoot, { recursive: true, force: true });
  });

  it("reads one User column per User relation in every model (the scan's convention)", () => {
    for (const [model, m] of Object.entries(datamodel.models)) {
      if (model === "User") continue;
      const relations = m.fields.filter((f) => f.kind === "object" && f.type === "User").length;
      expect(columns[model], model).toHaveLength(relations);
    }
  });

  it("seeds a fixture row for every registered deletion step", async () => {
    const before = await scan(userId);
    const models = [...new Set(steps.map((s) => s.model))];
    for (const model of models)
      expect(before[model], `no fixture row for ${model}`).toBeGreaterThan(0);
    expect(existsSync(path.join(avatarRoot, userId))).toBe(true);
  });

  it("deleteUser leaves zero rows referencing the id and no avatar directory", async () => {
    const deps = { db, avatars, record: () => {}, warn: () => {}, modelNames: MODEL_NAMES };
    await deleteUserWith({ ...deps, steps: features }, userId);
    const after = await scan(userId);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    expect(Object.keys(after).sort()).toEqual(
      Object.entries(columns)
        .filter(([m, c]) => m === "User" || c.length > 0)
        .map(([m]) => m)
        .sort(),
    );
    expect(existsSync(path.join(avatarRoot, userId))).toBe(false);
    // the other player keeps their row of the shared race and the reset code the user issued
    expect(await db.raceResult.count({ where: { userId: otherId } })).toBe(1);
    expect(await db.passwordReset.count({ where: { userId: otherId } })).toBe(1);
  });
});
