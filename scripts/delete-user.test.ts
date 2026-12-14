import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "../src/server/db-client";
import { FsAvatarStore } from "../src/features/identity/avatars/fs-store";
import { normalizeUsername } from "../src/features/identity/schema";
import { main, type DeleteDeps } from "./delete-user";

// #81 C7: `scripts/delete-user.ts <username|id> --yes` runs deleteUser after scripts/db-guard.sh,
// refuses without --yes and prints only the id. ADR 0003: DB-backed cases use the test database.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const ROOT = path.resolve(__dirname, "..");
const TSX = path.join(ROOT, "node_modules/.bin/tsx");
const REMOTE = "postgresql://u:hunter2@db.prod.example.com:5432/app";
const SPAWN_TIMEOUT = 30_000;
const tsx = (args: string[], env: NodeJS.ProcessEnv) => {
  const r = spawnSync(TSX, args, { cwd: ROOT, env, encoding: "utf8", timeout: SPAWN_TIMEOUT });
  if (r.error) throw r.error;
  return r;
};

type Io = { out: string[]; err: string[] };
function deps(overrides: Partial<DeleteDeps> = {}): DeleteDeps & Io {
  const io: Io = { out: [], err: [] };
  return {
    ...io,
    databaseUrl: "postgresql://u:p@localhost:5432/app",
    avatarDir: tmpdir(),
    guard: vi.fn(() => true),
    connect: vi.fn(() => {
      throw new Error("must not connect");
    }),
    avatars: (dir: string) => new FsAvatarStore(dir),
    print: (line: string) => void io.out.push(line),
    printError: (line: string) => void io.err.push(line),
    ...overrides,
  };
}

describe("delete-user CLI guards", () => {
  it("refuses without --yes, before touching the database", async () => {
    const d = deps();
    expect(await main(["Sparrow-482"], d)).not.toBe(0);
    expect(d.guard).not.toHaveBeenCalled();
    expect(d.connect).not.toHaveBeenCalled();
    expect(d.out).toEqual([]);
    expect(d.err.join("\n")).toMatch(/--yes/);
  });

  it("refuses without exactly one target", async () => {
    for (const argv of [["--yes"], ["a", "b", "--yes"]]) {
      const d = deps();
      expect(await main(argv, d)).not.toBe(0);
      expect(d.connect).not.toHaveBeenCalled();
    }
  });

  it("refuses without an existing AVATAR_DIR, before touching the database", async () => {
    for (const avatarDir of [undefined, "", "/nonexistent/avatars"]) {
      const d = deps({ avatarDir });
      expect(await main(["Sparrow-482", "--yes"], d)).toBe(2);
      expect(d.guard).not.toHaveBeenCalled();
      expect(d.connect).not.toHaveBeenCalled();
      expect(d.err.join("\n")).toMatch(/AVATAR_DIR/);
    }
  });

  it("the real command refuses without AVATAR_DIR (no default)", () => {
    const r = tsx(["scripts/delete-user.ts", "Sparrow-482", "--yes"], {
      NODE_ENV: "test",
      PATH: process.env.PATH ?? "",
      DATABASE_URL: REMOTE,
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/AVATAR_DIR/);
  });

  it("runs db-guard on the target URL and stops when it refuses", async () => {
    const d = deps({ databaseUrl: REMOTE, guard: vi.fn(() => false) });
    expect(await main(["Sparrow-482", "--yes"], d)).not.toBe(0);
    expect(d.guard).toHaveBeenCalledWith(REMOTE);
    expect(d.connect).not.toHaveBeenCalled();
    expect(d.out).toEqual([]);
  });

  it("the real command refuses without --yes and prints nothing on stdout", () => {
    const r = tsx(["scripts/delete-user.ts", "Sparrow-482"], {
      NODE_ENV: "test",
      PATH: process.env.PATH ?? "",
      DATABASE_URL: REMOTE,
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/--yes/);
  });

  it("the real command runs scripts/db-guard.sh and refuses a remote database", () => {
    const r = tsx(["scripts/delete-user.ts", "Sparrow-482", "--yes"], {
      NODE_ENV: "test",
      PATH: process.env.PATH ?? "",
      DATABASE_URL: REMOTE,
      AVATAR_DIR: tmpdir(),
      DB_GUARD_ALLOWED_HOSTS: "",
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/db-guard: REFUSED/);
    expect(r.stdout + r.stderr).not.toContain("hunter2");
  });
});

describe.skipIf(!testDatabaseUrl)(
  "delete-user on the test database (needs TEST_DATABASE_URL)",
  () => {
    let db: ReturnType<typeof createPrismaClient>;
    const PREFIX = "test-delete-cli-";
    const avatarDir = mkdtempSync(path.join(tmpdir(), "fc-delete-cli-"));
    const cleanup = () => db.user.deleteMany({ where: { typistName: { startsWith: PREFIX } } });
    const account = (suffix: string) =>
      db.user.create({
        data: {
          isGuest: false,
          typistName: `${PREFIX}${suffix}`,
          username: `${PREFIX}${suffix}`.toUpperCase(),
          usernameNormalized: normalizeUsername(`${PREFIX}${suffix}`),
          preference: { create: {} },
          hostedLobbies: { create: { code: `DEL-${Math.floor(1000 + Math.random() * 9000)}` } },
        },
      });

    beforeAll(() => {
      db = createPrismaClient(testDatabaseUrl!);
    });
    beforeEach(cleanup);
    afterAll(async () => {
      await cleanup();
      await db.$disconnect();
      rmSync(avatarDir, { recursive: true, force: true });
    });

    it("deletes by username through the shared core and prints only the id", async () => {
      const user = await account("by-name");
      const webp = Buffer.from("RIFF0000WEBP");
      await new FsAvatarStore(avatarDir).put(user.id, 1, { 256: webp, 64: webp });
      const d = deps({
        databaseUrl: testDatabaseUrl!,
        avatarDir,
        connect: (url: string) => createPrismaClient(url),
      });
      expect(await main([user.username!.toLowerCase(), "--yes"], d)).toBe(0);
      expect(d.guard).toHaveBeenCalledWith(testDatabaseUrl);
      expect(d.out).toEqual([user.id]);
      expect(await db.user.count({ where: { id: user.id } })).toBe(0);
      expect(await db.lobby.count({ where: { hostUserId: user.id } })).toBe(0);
      expect(await db.preference.count({ where: { userId: user.id } })).toBe(0);
      expect(existsSync(path.join(avatarDir, user.id))).toBe(false);
      // the record is the id only, never a name
      expect(d.err.map((l) => JSON.parse(l) as Record<string, unknown>)).toEqual([
        expect.objectContaining({ event: "user.deleted", userId: user.id }),
      ]);
      expect([...d.out, ...d.err].join("\n")).not.toContain(PREFIX);
    });

    it("an account with a stored picture whose files are not under AVATAR_DIR deletes nothing", async () => {
      const user = await account("no-files");
      await db.user.update({ where: { id: user.id }, data: { avatarKey: `${user.id}/1` } });
      const elsewhere = mkdtempSync(path.join(tmpdir(), "fc-delete-other-"));
      const d = deps({
        databaseUrl: testDatabaseUrl!,
        avatarDir: elsewhere,
        connect: (url: string) => createPrismaClient(url),
      });
      expect(await main([user.id, "--yes"], d)).toBe(1);
      expect(d.out).toEqual([]);
      expect(d.err.join("\n")).toMatch(/avatar files are not under AVATAR_DIR/);
      expect(await db.user.count({ where: { id: user.id } })).toBe(1);
      rmSync(elsewhere, { recursive: true, force: true });
    });

    it("--avatar-files-gone deletes an account whose picture files are already gone", async () => {
      const user = await account("files-gone");
      await db.user.update({ where: { id: user.id }, data: { avatarKey: `${user.id}/1` } });
      const d = deps({
        databaseUrl: testDatabaseUrl!,
        avatarDir,
        connect: (url: string) => createPrismaClient(url),
      });
      expect(await main([user.id, "--yes", "--avatar-files-gone"], d)).toBe(0);
      expect(d.out).toEqual([user.id]);
      expect(await db.user.count({ where: { id: user.id } })).toBe(0);
    });

    it("an unknown account deletes nothing", async () => {
      const d = deps({
        databaseUrl: testDatabaseUrl!,
        avatarDir,
        connect: (url: string) => createPrismaClient(url),
      });
      expect(await main([`${PREFIX}nobody`, "--yes"], d)).toBe(1);
      expect(d.out).toEqual([]);
    });

    it("the real command deletes by id on the local test database", async () => {
      const user = await account("by-id");
      const r = tsx(["scripts/delete-user.ts", user.id, "--yes"], {
        NODE_ENV: "test",
        PATH: process.env.PATH ?? "",
        DATABASE_URL: testDatabaseUrl!,
        AVATAR_DIR: avatarDir,
        DB_GUARD_ALLOWED_HOSTS: "",
      });
      expect(r.stderr).not.toMatch(/failed/);
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(`${user.id}\n`);
      expect(await db.user.count({ where: { id: user.id } })).toBe(0);
    });
  },
);
