/**
 * Slow-room check (#1010, ADR 0028 (c)). Reads the race server's public `GET /health` and decides
 * pass or fail from its `load` block (#422, `services/race-server/src/metrics.ts`): `load.slow` is
 * true when the server missed its 10 Hz tick budget too often within the metrics window.
 *
 * Single responsibility: `roomHealth(body)` is the whole decision, pure and unit-tested; the CLI only
 * fetches and prints. Extension point: a later threshold is one more rule in `roomHealth` over `load`.
 *
 * Usage: node scripts/room-health.ts <race-server URL>   (also `npx tsx`). Prints a verdict line, then
 * one line per number; exit 0 (pass) or 1 (fail), 2 on a usage error. Run by the `room-health` job of
 * `.github/workflows/uptime.yml`; what to do on a red run: docs/ops/runbook.md "Slow rooms".
 * Node builtins only, so Node 24 runs it without `npm ci` (type stripping: erasable syntax only).
 * Text from the network is never printed: only finite numbers and booleans reach the output.
 */
import { pathToFileURL } from "node:url";

export type RoomHealth = {
  verdict: "pass" | "fail";
  reason: string;
  /** Set on a pass the check could not really make (a body without `load`). */
  notice?: string;
  /** `[name, value]` in print order; empty when the body is not a health body. */
  numbers: [string, number | boolean][];
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const NOT_HEALTH = "not a race-server health body";
const notHealth = (why: string): RoomHealth => ({
  verdict: "fail",
  reason: `${NOT_HEALTH} (${why})`,
  numbers: [],
});

/** The `load` numbers in print order, or null when one is missing or not a finite number. */
function loadNumbers(load: Obj): [string, number][] | null {
  const tick = load.tick;
  const redis = load.redis;
  if (!isObj(tick) || !isObj(redis)) return null;
  const numbers: [string, unknown][] = [
    ["sockets", load.sockets],
    ["spectators", load.spectators],
    ["tick.p95Ms", tick.p95Ms],
    ["tick.maxMs", tick.maxMs],
    ["tick.late", tick.late],
    ["redis.p95Ms", redis.p95Ms],
    ["redis.maxMs", redis.maxMs],
    ["invalid", load.invalid],
  ];
  return numbers.every(([, v]) => isNum(v)) ? (numbers as [string, number][]) : null;
}

/** Pure: the verdict over one `/health` body (already parsed JSON, any shape). */
export function roomHealth(body: unknown): RoomHealth {
  if (!isObj(body)) return notHealth("not an object");
  if (body.service !== "race-server") return notHealth("service is not race-server");
  if (typeof body.ok !== "boolean" || !isNum(body.rooms)) return notHealth("no ok or rooms");
  const rooms: [string, number] = ["rooms", body.rooms];
  if (!("load" in body) || body.load === undefined) {
    return {
      verdict: "pass",
      reason: "no load to check",
      notice: "the body has no `load` (a race-server deployment older than #422)",
      numbers: [rooms],
    };
  }
  const load = body.load;
  if (!isObj(load)) return notHealth("load is not an object");
  const numbers = loadNumbers(load);
  if (!numbers || typeof load.slow !== "boolean") return notHealth("load is malformed");
  const all: RoomHealth["numbers"] = [rooms, ...numbers, ["slow", load.slow]];
  return load.slow
    ? { verdict: "fail", reason: "load.slow is true: ticks missed the 10 Hz budget", numbers: all }
    : { verdict: "pass", reason: "load.slow is false", numbers: all };
}

/** The verdict line, then one `name value` line per number. */
export function roomHealthLines(r: RoomHealth): string[] {
  const head = `room-health: ${r.verdict.toUpperCase()} ${r.reason}${r.notice ? ` (notice: ${r.notice})` : ""}`;
  return [head, ...r.numbers.map(([name, value]) => `${name} ${String(value)}`)];
}

const TIMEOUT_MS = 10_000;

/** Fetches `<base>/health` and decides; an unreachable server or a non-JSON body fails. */
export async function run(base: string, fetcher: typeof fetch = fetch): Promise<RoomHealth> {
  const url = base.replace(/\/+$/, "") + "/health";
  let res: Response;
  try {
    res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return { verdict: "fail", reason: "unreachable: GET /health -> 000", numbers: [] };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return notHealth(`GET /health -> ${res.status}, not JSON`);
  }
  return roomHealth(body);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2];
  if (!base) {
    console.error("usage: node scripts/room-health.ts <race-server URL>");
    process.exit(2);
  }
  void run(base).then((r) => {
    for (const line of roomHealthLines(r)) console.log(line);
    process.exit(r.verdict === "pass" ? 0 : 1);
  });
}
