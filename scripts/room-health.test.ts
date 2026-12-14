import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { EMPTY_LOAD, METRICS_WINDOW_MS, type Load } from "../services/race-server/src/metrics";
import { roomHealth, roomHealthLines } from "./room-health";

// Card #1010: the `room-health` job of the uptime workflow reads the race server's `/health` and goes
// red when `load.slow` is true (#422). The decision is the pure `roomHealth(body)`; the CLI only fetches.

const root = path.resolve(__dirname, "..");
const SCRIPT = path.join(root, "scripts/room-health.ts");

const load = (over: Partial<Load> = {}): Load => ({
  ...EMPTY_LOAD,
  sockets: 31,
  spectators: 2,
  tick: { p95Ms: 104, maxMs: 380, late: 12 },
  redis: { p95Ms: 3, maxMs: 9 },
  invalid: 1,
  ...over,
});
const health = (extra: Record<string, unknown> = {}) => ({
  ok: true,
  service: "race-server",
  engine: "1",
  protocol: 7,
  commit: null,
  rooms: 3,
  draining: false,
  ...extra,
});

describe("roomHealth(body) (#1010 C1)", () => {
  it("fails when load.slow is true", () => {
    const r = roomHealth(health({ load: load({ slow: true }) }));
    expect(r.verdict).toBe("fail");
    expect(r.numbers).toContainEqual(["tick.late", 12]);
    expect(r.numbers).toContainEqual(["slow", true]);
  });

  it("passes when load.slow is false", () => {
    const r = roomHealth(health({ load: load({ slow: false }) }));
    expect(r.verdict).toBe("pass");
    expect(r.notice).toBeUndefined();
  });

  it("passes with a notice when the body has no load (a deployment older than #422)", () => {
    const r = roomHealth(health());
    expect(r.verdict).toBe("pass");
    expect(r.notice).toMatch(/no `load`/);
    expect(r.numbers).toEqual([["rooms", 3]]);
  });

  it("passes on a draining body that is not slow: draining is the uptime job's concern", () => {
    expect(roomHealth(health({ ok: false, draining: true, load: load() })).verdict).toBe("pass");
  });

  it.each([
    ["null", null],
    ["a string", "ok"],
    ["an array", []],
    ["the web health body", { ok: true, db: "up" }],
    ["another service", health({ service: "web" })],
    ["rooms not a number", health({ rooms: "3" })],
    ["load null", health({ load: null })],
    ["slow not a boolean", health({ load: { ...load(), slow: "true" } })],
    ["tick missing", health({ load: { ...load(), tick: undefined } })],
    ["a number not finite", health({ load: load({ sockets: Number.NaN }) })],
  ])("fails when the body is not a health body: %s", (_name, body) => {
    const r = roomHealth(body);
    expect(r.verdict).toBe("fail");
    expect(r.reason).toMatch(/not a race-server health body/);
    expect(r.numbers).toEqual([]);
  });

  it("prints a verdict line, then one line per number", () => {
    const lines = roomHealthLines(roomHealth(health({ load: load({ slow: true }) })));
    expect(lines[0]).toMatch(/^room-health: FAIL/);
    expect(lines.slice(1)).toEqual([
      "rooms 3",
      "sockets 31",
      "spectators 2",
      "tick.p95Ms 104",
      "tick.maxMs 380",
      "tick.late 12",
      "redis.p95Ms 3",
      "redis.maxMs 9",
      "invalid 1",
      "slow true",
    ]);
    expect(roomHealthLines(roomHealth(health()))[0]).toMatch(/^room-health: PASS .*notice/);
  });
});

// `out` is stdout only: Node may print its own warnings on stderr.
type Run = { status: number | null; out: string; err: string };
const runCli = (args: string[]) =>
  new Promise<Run>((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: root });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("close", (status) => resolve({ status, out, err }));
  });

describe("room-health CLI (#1010 C1)", () => {
  let server: Server;
  let base = "";
  const bodies: Record<string, { status: number; body: string }> = {
    "/slow/health": { status: 200, body: JSON.stringify(health({ load: load({ slow: true }) })) },
    "/calm/health": { status: 200, body: JSON.stringify(health({ load: load() })) },
    "/old/health": { status: 200, body: JSON.stringify(health()) },
    "/html/health": { status: 200, body: "<html>login</html>" },
    "/odd/health": { status: 200, body: JSON.stringify({ service: "race-server\n::error::x" }) },
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const hit = bodies[req.url ?? ""] ?? { status: 404, body: "{}" };
      res.writeHead(hit.status, { "content-type": "application/json" });
      res.end(hit.body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("exits 1 on a slow server and prints one line per number", async () => {
    const r = await runCli([`${base}/slow/`]);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/^room-health: FAIL/);
    expect(r.out).toContain("\ntick.late 12\n");
    expect(r.out).toContain("\nslow true\n");
  });

  it("exits 0 on a calm server, and on an old deployment with a notice", async () => {
    expect((await runCli([`${base}/calm`])).status).toBe(0);
    const old = await runCli([`${base}/old`]);
    expect(old.status).toBe(0);
    expect(old.out).toMatch(/notice/);
  });

  it("exits 1 on a body that is not JSON, not a health body, or an unreachable server", async () => {
    for (const url of [`${base}/html`, `${base}/odd`, `${base}/missing`, "http://127.0.0.1:1"]) {
      const r = await runCli([url]);
      expect(r.status, url).toBe(1);
      expect(r.out, url).toMatch(/^room-health: FAIL/);
      // Text from the network is never echoed (it would land in the job summary and ::error lines).
      expect(r.out + r.err, url).not.toContain("::error::");
      expect(r.out + r.err, url).not.toContain("login");
    }
  });

  it("exits 2 with a usage line and no URL", async () => {
    const r = await runCli([]);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/usage/);
  });
});

describe("no slow minute falls between two room-health runs (#1010 C3)", () => {
  const wf = parseYaml(readFileSync(path.join(root, ".github/workflows/uptime.yml"), "utf8")) as {
    on: { schedule: { cron: string }[] };
  };

  it("the metrics window covers the cron period plus 5 minutes", () => {
    const crons = wf.on.schedule.map((s) => s.cron);
    expect(crons).toHaveLength(1);
    const minute = crons[0]!.split(/\s+/)[0]!;
    const every = /^\*\/(\d+)$/.exec(minute);
    expect(every, `cron minute field ${minute} is */N`).not.toBeNull();
    const periodMs = Number(every![1]) * 60_000;
    expect(METRICS_WINDOW_MS).toBeGreaterThanOrEqual(periodMs + 5 * 60_000);
  });
});
