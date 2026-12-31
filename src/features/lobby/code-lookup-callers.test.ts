import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// #1035 C13: every module under src/ that imports `findLobbyByCode` is listed here, either as
// spending the room-code admission of `src/server/limiter` before the lookup, or as answering a
// code with no room `not-host` (the same answer as someone else's room). A new caller fails this
// test until it is listed, so a code lookup never ships without one of the two. Test files are not
// app modules and are skipped.

const ROOT = join(__dirname, "../../..");
const QUERY = "src/features/lobby/queries/get-lobby-by-code.ts";

/** Spend `limitCode(...)` or `admitRoomCode(...)` before `findLobbyByCode`. */
const ADMISSION = [
  "src/features/lobby/actions/join-by-code.ts",
  "src/features/lobby/actions/mint-race-token.ts",
  "src/features/lobby/actions/prove-room-code.ts",
  "src/features/lobby/components/lobby-screen.tsx",
];
/** Host-only actions: a code with no room is `not-host`, never `not-found`. */
const NOT_HOST = [
  "src/features/lobby/actions/create-invite.ts",
  "src/features/lobby/actions/create-spectator-link.ts",
  "src/features/lobby/actions/set-lobby-type.ts",
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

// Any reference to the query module counts: a static import, a re-export or a dynamic import.
const importsLookup = (text: string) =>
  /(?:from\s+|import\s*\(\s*)["'][^"']*get-lobby-by-code["']/.test(text);

const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("findLobbyByCode callers (#1035 C13)", () => {
  it("every module importing findLobbyByCode is listed", () => {
    const callers = sources(join(ROOT, "src"))
      .map((path) => relative(ROOT, path).split("\\").join("/"))
      .filter((rel) => rel !== QUERY && importsLookup(read(rel)))
      .sort();
    expect(callers).toEqual([...ADMISSION, ...NOT_HOST].sort());
  });

  it.each(ADMISSION)("%s spends the room-code admission before the lookup", (rel) => {
    const text = read(rel);
    const admission = text.search(/\b(limitCode|admitRoomCode)\(/);
    const lookup = text.search(/\bfindLobbyByCode\(/);
    expect(admission).toBeGreaterThan(-1);
    expect(lookup).toBeGreaterThan(admission);
  });

  it.each(NOT_HOST)("%s answers a code with no room not-host, never not-found", (rel) => {
    const text = read(rel);
    expect(text).toMatch(/if \(!lobby \|\| viewer\.id !== lobby\.hostUserId\)[^\n]*"not-host"/);
    expect(text).not.toContain('"not-found"');
  });
});
