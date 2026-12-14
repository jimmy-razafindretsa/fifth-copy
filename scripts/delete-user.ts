/**
 * Operator deletion script (docs/privacy/deletion-procedure.md, "Assisted request"; card #81).
 *
 *   npx tsx scripts/delete-user.ts <username|typist name|id> --yes
 *
 * Runs scripts/db-guard.sh on DATABASE_URL, then deletes the account and everything it owns with the
 * same core as the settings action (`deleteUserWith`, src/features/identity/delete/delete-user.ts): every
 * feature's deletion step and the User row in one transaction, then its avatar files under AVATAR_DIR.
 * Refuses without `--yes`, and without AVATAR_DIR naming an existing directory (the web container's
 * avatar volume); an account with a stored picture must have its files there, or nothing is deleted,
 * unless `--avatar-files-gone` says they are known to be gone (an account deleted again after a Postgres
 * restore, docs/privacy/backup-retention.md: its files went with the first deletion). Prints only the
 * deleted user id on stdout; the `user.deleted` record goes to stderr as one JSON line (the same shape as
 * the web app's log), never a name.
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MODEL_NAMES } from "../src/server/db-models";
import { createPrismaClient } from "../src/server/db-client";
import { FsAvatarStore } from "../src/features/identity/avatars/fs-store";
import type { AvatarStore } from "../src/features/identity/avatars/store";
import { deleteUserWith } from "../src/features/identity/delete/delete-user";
import { loadFeatureDeletionSteps } from "../src/features/identity/delete/feature-steps";
import { normalizeUsername } from "../src/features/identity/schema";

type Db = ReturnType<typeof createPrismaClient>;

export type DeleteDeps = {
  databaseUrl: string | undefined;
  avatarDir: string | undefined;
  /** true when scripts/db-guard.sh accepts the URL. */
  guard: (databaseUrl: string) => boolean;
  connect: (databaseUrl: string) => Db;
  avatars: (dir: string) => Pick<AvatarStore, "delete">;
  print: (line: string) => void;
  printError: (line: string) => void;
};

const USAGE = "usage: scripts/delete-user.ts <username|id> --yes [--avatar-files-gone]";
const FEATURES = fileURLToPath(new URL("../src/features", import.meta.url));

export async function main(argv: readonly string[], deps: DeleteDeps): Promise<number> {
  const targets = argv.filter((a) => !a.startsWith("--"));
  const target = targets[0]?.trim();
  if (!argv.includes("--yes")) {
    deps.printError(`delete-user: refusing without --yes. ${USAGE}`);
    return 2;
  }
  if (!target || targets.length !== 1) {
    deps.printError(`delete-user: give exactly one account. ${USAGE}`);
    return 2;
  }
  if (!deps.databaseUrl) {
    deps.printError("delete-user: DATABASE_URL is not set");
    return 2;
  }
  if (!deps.avatarDir) {
    deps.printError("delete-user: AVATAR_DIR is not set");
    return 2;
  }
  // The avatar volume must be the one the web app writes to: the store removes files with `force`, so
  // a wrong or missing root would delete nothing and still report success. Run inside the web container.
  if (!isDirectory(deps.avatarDir)) {
    deps.printError("delete-user: AVATAR_DIR is not a directory; run inside the web container");
    return 2;
  }
  if (!deps.guard(deps.databaseUrl)) return 1;

  const db = deps.connect(deps.databaseUrl);
  try {
    const matches = await db.user.findMany({
      where: {
        OR: [
          { id: target },
          { typistName: target },
          { usernameNormalized: normalizeUsername(target) },
        ],
      },
      select: { id: true, avatarKey: true },
      take: 2,
    });
    if (matches.length === 0) {
      deps.printError("delete-user: no account matches");
      return 1;
    }
    if (matches.length > 1) {
      deps.printError("delete-user: several accounts match; pass the user id");
      return 1;
    }
    const { id, avatarKey } = matches[0]!;
    // A stored picture must be found under this root before anything is deleted, unless the operator
    // states its files are already gone (a row brought back by a Postgres-only restore).
    const filesGone = argv.includes("--avatar-files-gone");
    if (avatarKey !== null && !filesGone && !isDirectory(path.join(deps.avatarDir, id))) {
      deps.printError(
        "delete-user: the account's avatar files are not under AVATAR_DIR; nothing deleted" +
          " (pass --avatar-files-gone only when they are known to be gone, e.g. after a restore)",
      );
      return 1;
    }
    await deleteUserWith(
      {
        db,
        avatars: deps.avatars(deps.avatarDir),
        record: (event) =>
          deps.printError(
            JSON.stringify({
              level: "info",
              time: new Date().toISOString(),
              msg: "user deleted",
              ...event,
            }),
          ),
        warn: (msg, { error, userId }) =>
          deps.printError(`delete-user: ${msg} (${error}) ${userId}`),
        modelNames: MODEL_NAMES,
        steps: await loadFeatureDeletionSteps(FEATURES),
      },
      id,
    );
    deps.print(id);
    return 0;
  } finally {
    await db.$disconnect();
  }
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Runs the shell guard; its "ok" line is dropped so stdout carries only the result. */
function runGuard(databaseUrl: string): boolean {
  const guard = fileURLToPath(new URL("./db-guard.sh", import.meta.url));
  const r = spawnSync(guard, [databaseUrl], { stdio: ["ignore", "ignore", "inherit"] });
  return r.status === 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), {
    databaseUrl: process.env.DATABASE_URL,
    // no default: the operator names the mounted avatar volume (the web container sets it)
    avatarDir: process.env.AVATAR_DIR,
    guard: runGuard,
    connect: createPrismaClient,
    avatars: (dir) => new FsAvatarStore(dir),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
  }).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`delete-user: failed (${error instanceof Error ? error.name : "error"})`);
      process.exit(1);
    },
  );
}
