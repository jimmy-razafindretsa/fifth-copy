import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

// Card #453 / ADR 0003: CI prepares the test DB with scripts/test-db.sh, and only jobs with a
// Postgres service see a DATABASE_URL. Rules are written over "jobs with services.postgres" so the
// next database job inherits them; only `migrations` is named (it exercises the deploy path, ADR 0012).
type Step = {
  name?: string;
  id?: string;
  run?: string;
  uses?: string;
  if?: string;
  with?: Record<string, string>;
  "timeout-minutes"?: number;
};
type Job = { services?: Record<string, unknown>; env?: Record<string, string>; steps: Step[] };
type Workflow = { env?: Record<string, string>; jobs: Record<string, Job> };

const root = path.resolve(__dirname, "..");
const workflow = parseYaml(
  readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8"),
) as Workflow;
const jobs = Object.entries(workflow.jobs);
const withPostgres = jobs.filter(([, job]) => job.services?.postgres !== undefined);
const runs = (job: Job) => job.steps.map((s) => s.run ?? "");
const DEPLOY_PATH = "migrations";

describe("CI workflow prepares the test database (ADR 0003)", () => {
  it("has a migrations job and at least one other database job", () => {
    expect(withPostgres.map(([name]) => name)).toContain(DEPLOY_PATH);
    expect(withPostgres.length).toBeGreaterThan(1);
  });

  it.each(withPostgres.filter(([name]) => name !== DEPLOY_PATH))(
    "C1 %s prepares the DB with scripts/test-db.sh, not prisma migrate deploy",
    (_name, job) => {
      expect(runs(job)).toContain("scripts/test-db.sh");
      expect(runs(job).filter((r) => r.includes("prisma migrate deploy"))).toEqual([]);
      expect(job.env?.TEST_DATABASE_URL).toBeTruthy();
    },
  );

  it("C2 the workflow-level env defines no DATABASE_URL", () => {
    expect(workflow.env?.DATABASE_URL).toBeUndefined();
  });

  it.each(jobs)(
    "C2 %s defines DATABASE_URL if and only if it has a postgres service",
    (_name, job) => {
      expect(job.env?.DATABASE_URL !== undefined).toBe(job.services?.postgres !== undefined);
    },
  );

  it("C3 migrations keeps the production deploy path and does not use scripts/test-db.sh", () => {
    const job = workflow.jobs[DEPLOY_PATH];
    expect(job).toBeDefined();
    const all = runs(job ?? { steps: [] }).join("\n");
    expect(all).toContain("prisma migrate deploy");
    expect(all).toContain("prisma migrate status");
    expect(all).toContain("prisma migrate diff");
    expect(all).not.toContain("scripts/test-db.sh");
  });

  it("C4 scripts/test-db.sh refuses a non-local TEST_DATABASE_URL without printing it", () => {
    const r = spawnSync("scripts/test-db.sh", [], {
      cwd: root,
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH ?? "",
        TEST_DATABASE_URL: "postgresql://u:hunter2@db.prod.example.com/db",
      },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).not.toContain("hunter2");
  }, 30_000);
});

// Card #501: the job running the unit step (scripts/check.sh) runs the DB-backed Vitest suites
// (describe.skipIf(!TEST_DATABASE_URL)) against a real Postgres instead of skipping them. The job is
// located by its step, not its name, so a rename keeps the rule.
describe("CI unit step runs the DB-backed suites (card #501)", () => {
  const unit = jobs.find(([, job]) => runs(job).includes("scripts/check.sh"));

  it("C1 a job runs scripts/check.sh", () => {
    expect(unit).toBeDefined();
  });

  it("C1 it has a Postgres service and sets TEST_DATABASE_URL", () => {
    const job = unit?.[1];
    expect(job?.services?.postgres).toBeDefined();
    expect(job?.env?.TEST_DATABASE_URL).toBeTruthy();
  });

  it("C1 it prepares the test DB with scripts/test-db.sh before scripts/check.sh", () => {
    const steps = runs(unit?.[1] ?? { steps: [] });
    const prepare = steps.indexOf("scripts/test-db.sh");
    expect(prepare).toBeGreaterThanOrEqual(0);
    expect(prepare).toBeLessThan(steps.indexOf("scripts/check.sh"));
  });

  it("C2 it always prints the Vitest summary that check.sh keeps in its unit log", () => {
    const summary = (unit?.[1].steps ?? []).find((s) => s.run?.includes(".cache/check/unit.log"));
    expect(summary).toMatchObject({ if: "always()" });
  });
});

// Card #532: the e2e suite runs as a Playwright --shard matrix so each shard fits the time budget,
// while `e2e` stays ONE required check (.github/branch-protection.json, scripts/merge.sh): an
// aggregating job that needs every shard and passes only when all of them succeeded.
describe("CI e2e is sharded behind one required check (card #532)", () => {
  type Combo = { suite: string; filter: string; shard: number; shardTotal: number };
  type MatrixJob = Job & {
    name?: string;
    needs?: string | string[];
    if?: string;
    "timeout-minutes"?: number;
    strategy?: { "fail-fast"?: boolean; matrix?: { include?: Combo[] } };
  };
  const all = workflow.jobs as Record<string, MatrixJob>;
  const required = (
    JSON.parse(readFileSync(path.join(root, ".github/branch-protection.json"), "utf8")) as {
      required_status_checks: { contexts: string[] };
    }
  ).required_status_checks.contexts;
  const shardIds = Object.keys(all).filter((id) => all[id]?.strategy?.matrix);
  const shardId = shardIds[0] ?? "";
  const shard = all[shardId];
  const gate = all.e2e;

  it("C2 every required check is a non-matrix job named exactly like it, e2e included", () => {
    expect(required).toContain("e2e");
    for (const context of required) {
      const job = Object.entries(all).find(([id, j]) => (j.name ?? id) === context)?.[1];
      expect(job, context).toBeDefined();
      expect(job?.strategy?.matrix, context).toBeUndefined();
    }
  });

  it("C2 the e2e check needs the shard job, always runs, and fails unless every shard succeeded", () => {
    expect(shardIds).toHaveLength(1);
    expect(gate?.name ?? "e2e").toBe("e2e");
    expect([gate?.needs].flat()).toContain(shardId);
    expect(gate?.if).toBe("always()");
    const run = runs(gate ?? { steps: [] }).join("\n");
    expect(run).toMatch(/= *"?success"?/);
    expect(JSON.stringify(gate?.steps)).toContain(`needs.${shardId}.result`);
  });

  // Card #891: the matrix lists suites explicitly (include entries), each sharded 1..N on its own, so
  // no shard collects a slow tail (the serial matchmaking project, or the desktop race specs that the
  // skipped mobile/tablet race tests pushed into the last shard). The suites' filters must partition
  // the suite: every test of `playwright test --list` runs in exactly one suite.
  const combos = shard?.strategy?.matrix?.include ?? [];
  const suites = [...new Set(combos.map((c) => c.suite))];
  const filterOf = (suite: string) => combos.find((c) => c.suite === suite)?.filter ?? "";
  // splits a filter like the runner's bash does for the shapes used: words and "double-quoted" words
  const argv = (filter: string) =>
    [...filter.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? "");
  const list = (args: string[]) => {
    const out = spawnSync("npx", ["playwright", "test", "--list", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PW_VISUAL: "" },
    });
    expect(out.status, out.stderr).toBe(0);
    return out.stdout.split("\n").filter((l) => /^\s+\[[a-z]+\] › /.test(l));
  };

  it("C1 the matrix is the only shape: include entries, fail-fast off, one run line, suite in the name", () => {
    expect(Object.keys(shard?.strategy?.matrix ?? {})).toEqual(["include"]);
    expect(shard?.strategy?.["fail-fast"]).toBe(false);
    const pw = runs(shard ?? { steps: [] }).filter((r) => r.includes("playwright test"));
    expect(pw).toEqual([
      "npx playwright test ${{ matrix.filter }} --shard=${{ matrix.shard }}/${{ matrix.shardTotal }}",
    ]);
    expect(shard?.name).toContain("${{ matrix.suite }}");
    expect(shard?.["timeout-minutes"]).toBeLessThanOrEqual(15);
  });

  it("C1 each suite has one filter and its shards cover 1..N exactly", () => {
    expect(suites.length).toBeGreaterThan(1);
    for (const suite of suites) {
      const own = combos.filter((c) => c.suite === suite);
      const totals = [...new Set(own.map((c) => c.shardTotal))];
      expect(totals, suite).toHaveLength(1);
      expect(
        own.map((c) => c.shard).sort((x, y) => x - y),
        suite,
      ).toEqual(Array.from({ length: totals[0] ?? 0 }, (_, i) => i + 1));
      expect(new Set(own.map((c) => c.filter)).size, suite).toBe(1);
    }
    expect(suites).toContain("matchmaking");
    expect(filterOf("matchmaking")).toBe("--project=matchmaking");
  });

  it("C2 the suites partition the e2e suite: every listed test runs in exactly one suite", () => {
    const all = list([]);
    expect(all.length).toBeGreaterThan(0);
    const seen = new Map<string, string>();
    for (const suite of suites) {
      for (const test of list(argv(filterOf(suite)))) {
        expect(seen.get(test), `${test} in ${suite} and ${seen.get(test)}`).toBeUndefined();
        seen.set(test, suite);
      }
    }
    expect([...seen.keys()].sort()).toEqual([...all].sort());
  }, 60_000);

  it("C3 the e2e check gates on the matrix job, so every suite (matchmaking included) gates it", () => {
    expect(gate?.needs).toContain(shardId);
  });
});

// Card #543: a push to main never cancels (or evicts) the run of the previous merge commit, which is
// the run `board.ts gate <n> Done` checks. PR refs keep cancel-in-progress. The yaml parser returns
// `${{ ... }}` verbatim, so a test-only evaluator handles exactly the shapes the block uses: a bare
// `<ctx>`, `<ctx> (==|!=) '<lit>'` and `<ctx> == '<lit>' && <ctx> || <ctx>`. Anything else throws.
describe("CI concurrency never cancels a main run (card #543)", () => {
  type Ctx = Record<string, string>;
  type Concurrency = { group?: string; "cancel-in-progress"?: string | boolean };
  const block = (workflow as Workflow & { concurrency?: Concurrency }).concurrency;

  const value = (ctx: Ctx, token: string): string => {
    const lit = /^'([^']*)'$/.exec(token);
    if (lit) return lit[1] ?? "";
    if (!(token in ctx)) throw new Error(`unknown context ${token}`);
    return ctx[token] ?? "";
  };
  const expr = (ctx: Ctx, src: string): string | boolean => {
    const s = src.trim();
    if (/^[\w.]+$/.test(s)) return value(ctx, s);
    const cmp = /^(\S+) (==|!=) ('[^']*')$/.exec(s);
    if (cmp) return (value(ctx, cmp[1] ?? "") === value(ctx, cmp[3] ?? "")) === (cmp[2] === "==");
    const tern = /^(\S+) == ('[^']*') && (\S+) \|\| (\S+)$/.exec(s);
    if (tern) {
      const hit = value(ctx, tern[1] ?? "") === value(ctx, tern[2] ?? "");
      return value(ctx, (hit ? tern[3] : tern[4]) ?? "");
    }
    throw new Error(`unsupported expression: ${s}`);
  };
  const evaluate = (ctx: Ctx, raw: string | boolean | undefined): string | boolean => {
    if (typeof raw !== "string") return raw ?? "";
    const whole = /^\$\{\{(.*)\}\}$/.exec(raw.trim());
    if (whole) return expr(ctx, whole[1] ?? "");
    return raw.replace(/\$\{\{(.*?)\}\}/g, (_m, e: string) => String(expr(ctx, e)));
  };
  const at = (ref: string, sha: string) => {
    const ctx = { "github.ref": ref, "github.sha": sha };
    return {
      group: evaluate(ctx, block?.group),
      cancel: evaluate(ctx, block?.["cancel-in-progress"]),
    };
  };

  it("C1 a main push is never cancelled: cancel-in-progress is false on refs/heads/main", () => {
    expect(at("refs/heads/main", "aaa111").cancel).toBe(false);
  });

  it("C1 each main merge commit gets its own group, so a later push cannot evict it", () => {
    expect(at("refs/heads/main", "aaa111").group).toBe("ci-aaa111");
    expect(at("refs/heads/main", "bbb222").group).not.toBe(at("refs/heads/main", "aaa111").group);
  });

  it("C1 PR refs keep today's behaviour: group ci-<ref>, cancel-in-progress true", () => {
    expect(at("refs/pull/12/merge", "aaa111")).toEqual({
      group: "ci-refs/pull/12/merge",
      cancel: true,
    });
    expect(at("refs/pull/12/merge", "bbb222").group).toBe("ci-refs/pull/12/merge");
  });

  it("C1 no job overrides the workflow-level concurrency", () => {
    for (const [id, job] of jobs)
      expect((job as Job & { concurrency?: unknown }).concurrency, id).toBeUndefined();
  });
});

// Card #602: the e2e shards restore Chromium from an actions/cache entry keyed by the installed
// @playwright/test version (read from the package, never a hand-copied literal), so a stalled browser
// download costs at most one run per Playwright version. The install step stays: on a hit Playwright
// skips the browser and only installs the OS packages. The contract's other arm (the pinned container
// image of `visual`) was not chosen: it moves a bigger pull into the same job (#602 BRIEF).
describe("CI e2e shards install Chromium from a cache (card #602)", () => {
  type ShardJob = Job & { strategy?: { matrix?: unknown } };
  const shard = Object.values(workflow.jobs).find((job) => (job as ShardJob).strategy?.matrix);
  const steps = shard?.steps ?? [];
  const at = (s: Step | undefined) => (s ? steps.indexOf(s) : -1);
  const version = steps.find((s) => s.run?.includes("@playwright/test/package.json"));
  const cache = steps.find((s) => s.uses?.startsWith("actions/cache@"));
  // #819 split the old `install --with-deps` step: browser download (cache miss) + OS deps (retried).
  const install = steps.find((s) => s.run?.includes("playwright install-deps chromium"));

  it("C1 a step with an id writes the installed @playwright/test version to $GITHUB_OUTPUT", () => {
    expect(version?.id).toBeTruthy();
    expect(version?.run).toMatch(
      /version=.*require\(['"]@playwright\/test\/package\.json['"]\)\.version/,
    );
    expect(version?.run).toContain("$GITHUB_OUTPUT");
    expect(at(steps.find((s) => s.run === "npm ci"))).toBeLessThan(at(version));
  });

  it("C1 an actions/cache step on ~/.cache/ms-playwright is keyed by that version", () => {
    expect(cache?.with?.path).toContain("~/.cache/ms-playwright");
    expect(cache?.with?.key).toContain("playwright");
    expect(cache?.with?.key).toContain(`steps.${version?.id}.outputs.version`);
  });

  it("C1 the cache is restored after the version step and before the install steps", () => {
    expect(install).toBeDefined();
    expect(at(version)).toBeGreaterThanOrEqual(0);
    expect(at(version)).toBeLessThan(at(cache));
    expect(at(cache)).toBeLessThan(at(install));
  });

  it("C1 a stalled install fails fast instead of eating the shard's time budget", () => {
    expect(install?.["timeout-minutes"]).toBeGreaterThan(0);
    expect(install?.["timeout-minutes"]).toBeLessThanOrEqual(6);
  });
});

// Card #819: on a browser-cache hit the shard only installs OS packages, and that apt step (the stall
// seen on PRs #810-#817) runs under scripts/retry.sh: each attempt has its own timeout and a stalled
// attempt is killed and retried inside the shard instead of eating the step timeout once.
describe("CI e2e shards retry a stalled Playwright dependency install (card #819)", () => {
  type ShardJob = Job & { strategy?: { matrix?: unknown } };
  const shard = Object.values(workflow.jobs).find((job) => (job as ShardJob).strategy?.matrix);
  const steps = shard?.steps ?? [];
  const cache = steps.find((s) => s.uses?.startsWith("actions/cache@"));
  const pwSteps = steps.filter((s) => /playwright install/.test(s.run ?? ""));
  const download = pwSteps.find((s) => /playwright install chromium/.test(s.run ?? ""));
  const deps = pwSteps.find((s) => /playwright install-deps chromium/.test(s.run ?? ""));
  const retry = (s: Step | undefined) =>
    /^scripts\/retry\.sh (\d+) (\d+) /
      .exec(s?.run ?? "")
      ?.slice(1)
      .map(Number) ?? [];

  it("C1 no step runs the full `playwright install --with-deps` path", () => {
    expect(pwSteps.length).toBeGreaterThan(0);
    for (const s of pwSteps) expect(s.run).not.toContain("--with-deps");
  });

  it("C1 the browser download runs only on a cache miss", () => {
    expect(cache?.id).toBeTruthy();
    expect(download?.if?.replace(/\s+/g, " ")).toBe(
      `steps.${cache?.id}.outputs.cache-hit != 'true'`,
    );
  });

  it("C1 OS deps are installed by their own step on every run (hit or miss)", () => {
    expect(deps).toBeDefined();
    expect(deps?.if).toBeUndefined();
    expect(steps.indexOf(cache!)).toBeLessThan(steps.indexOf(deps!));
  });

  it.each([
    ["download", download],
    ["OS deps", deps],
  ])("C2 the %s step retries with a per-attempt timeout inside its step timeout", (_n, step) => {
    const [attempts, seconds] = retry(step);
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(seconds).toBeGreaterThan(0);
    // every attempt fits in the step budget, with a minute of slack for kill + backoff
    expect(attempts! * seconds!).toBeLessThanOrEqual(((step?.["timeout-minutes"] ?? 0) - 1) * 60);
  });

  it("C1 (lock) apt waits for a held dpkg lock before the OS deps step", () => {
    const lock = steps.find((s) => /DPkg::Lock::Timeout "\d+"/.test(s.run ?? ""));
    expect(lock?.run).toMatch(/\/etc\/apt\/apt\.conf\.d\//);
    expect(steps.indexOf(lock!)).toBeGreaterThanOrEqual(0);
    expect(steps.indexOf(lock!)).toBeLessThan(steps.indexOf(deps!));
  });

  it("#910 C1 a failed OS deps install falls back to the Chromium launch probe", () => {
    expect(deps?.run).toMatch(
      /^scripts\/retry\.sh \d+ \d+ npx playwright install-deps chromium \|\| scripts\/chromium-probe\.sh$/,
    );
    const probe = readFileSync(path.join(root, "scripts/chromium-probe.sh"), "utf8");
    expect(probe).toContain("::warning::");
    expect(probe).toMatch(/chromium\.launch\(\)/);
  });

  it("#910 C2 the probe fails when Chromium cannot launch", () => {
    const r = spawnSync("scripts/chromium-probe.sh", [], {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(tmpdir(), "no-browsers-910") },
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("::error::");
  }, 30_000);

  it("C2 (lock) each OS deps attempt has time to wait out the lock", () => {
    const [attempts, seconds] = retry(deps);
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(seconds).toBeGreaterThanOrEqual(150);
  });

  const run = (args: string[], timeout = 20_000) =>
    spawnSync("scripts/retry.sh", args, {
      cwd: root,
      encoding: "utf8",
      timeout,
      env: { ...process.env, RETRY_BACKOFF_SECONDS: "0" },
    });

  it("C2 retry.sh kills a stalled attempt at its timeout and succeeds on the retry", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "retry-"));
    const mark = path.join(dir, "first");
    // first attempt stalls (sleeps past the 1 s per-attempt timeout), second succeeds at once
    const cmd = `if [ -e ${mark} ]; then echo ok; else touch ${mark}; sleep 30; fi`;
    const t0 = Date.now();
    const r = run(["2", "1", "bash", "-c", cmd]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("ok");
    expect(r.stderr).toMatch(/attempt 1\/2/);
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 20_000);

  it("C2 retry.sh fails after the last attempt with the command's failure", () => {
    const r = run(["3", "5", "bash", "-c", "echo try >&2; exit 7"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr.match(/^try$/gm)?.length).toBe(3);
  });

  it("C2 retry.sh rejects a missing attempt count or timeout", () => {
    expect(run(["x", "5", "true"]).status).toBe(2);
    expect(run(["2"]).status).toBe(2);
  });
});

// Card #718 C4: after every push to main, deploy-check polls the public health endpoints until both
// Railway services run what main expects (scripts/deploy-check.ts), or fails after 20 min. It reads
// public URLs from repository variables; it holds no secret and never calls Railway.
describe("deploy-check workflow detects a stale Railway deploy (card #718)", () => {
  type DeployWorkflow = {
    on: Record<string, unknown>;
    permissions: Record<string, string>;
    jobs: Record<string, Job & { "timeout-minutes"?: number }>;
  };
  const file = path.join(root, ".github/workflows/deploy-check.yml");
  const text = readFileSync(file, "utf8");
  const wf = parseYaml(text) as DeployWorkflow;
  const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
  const script = steps.map((s) => s.run ?? "").join("\n");
  const env = Object.assign({}, ...Object.values(wf.jobs).map((j) => j.env ?? {})) as Record<
    string,
    string
  >;

  it("C4 runs on push to main and workflow_dispatch only, with contents: read", () => {
    expect(Object.keys(wf.on).sort()).toEqual(["push", "workflow_dispatch"]);
    expect(wf.on.push).toEqual({ branches: ["main"] });
    expect(wf.permissions).toEqual({ contents: "read" });
  });

  it("C4 checks out the full history (ancestry needs every commit)", () => {
    const checkout = steps.find((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
  });

  it("C4 polls every 30 s for at most 20 min, running scripts/deploy-check.ts after each poll", () => {
    expect(Number(env.POLL_SECONDS)).toBe(30);
    expect(Number(env.TIMEOUT_SECONDS)).toBe(1200);
    expect(script).toMatch(
      /scripts\/deploy-check\.ts --web "\$WEB_PUBLIC_URL" --race "\$RACE_SERVER_PUBLIC_URL"/,
    );
    expect(script).toContain('sleep "$POLL_SECONDS"');
    for (const job of Object.values(wf.jobs))
      expect(job["timeout-minutes"]).toBeLessThanOrEqual(25);
  });

  it("C4 ends green on the first OK and, after the timeout, fails with the last verdict in the job summary", () => {
    expect(script).toMatch(/exit 0/);
    expect(script).toContain("$GITHUB_STEP_SUMMARY");
    expect(script).toMatch(/exit 1/);
  });

  it("C4 reads the public URLs from repository variables and names a missing one", () => {
    expect(env.WEB_PUBLIC_URL).toBe("${{ vars.WEB_PUBLIC_URL }}");
    expect(env.RACE_SERVER_PUBLIC_URL).toBe("${{ vars.RACE_SERVER_PUBLIC_URL }}");
    for (const name of ["WEB_PUBLIC_URL", "RACE_SERVER_PUBLIC_URL"]) {
      const empty = {
        ...process.env,
        WEB_PUBLIC_URL: "https://w",
        RACE_SERVER_PUBLIC_URL: "https://r",
        [name]: "",
      };
      const guard = steps.find((s) => s.id === "vars")!;
      const r = spawnSync("bash", ["-c", guard.run!], { encoding: "utf8", env: empty });
      expect(r.status).toBe(1);
      expect(r.stdout + r.stderr).toContain(name);
    }
  });

  it("C4 holds no secret, no Railway token and no Railway CLI", () => {
    expect(text).not.toMatch(/secrets\.|RAILWAY_TOKEN|railway /);
  });
});

// Card #1010 C2/C4: the uptime workflow's second job `room-health` reads the race server's public
// /health with scripts/room-health.ts on the same schedule as `uptime`, and goes red when load.slow is
// true. Its own job name tells "slow rooms" apart from "site down"; it reads no secret.
describe("uptime workflow has a room-health job (card #1010)", () => {
  type UptimeWorkflow = {
    on: Record<string, unknown>;
    permissions: Record<string, string>;
    jobs: Record<
      string,
      Job & { name?: string; permissions?: unknown; "timeout-minutes"?: number }
    >;
  };
  const file = path.join(root, ".github/workflows/uptime.yml");
  const text = readFileSync(file, "utf8");
  const wf = parseYaml(text) as UptimeWorkflow;
  const job = wf.jobs["room-health"]!;
  const read = job?.steps.find((s) => s.run?.includes("scripts/room-health.ts"));

  let server: ReturnType<typeof createServer>;
  let base = "";
  beforeAll(async () => {
    server = createServer((req, res) => {
      const slow = req.url === "/slow/health";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "race-server",
          rooms: 2,
          draining: false,
          load: {
            sockets: 30,
            spectators: 1,
            tick: { p95Ms: 120, maxMs: 410, late: slow ? 14 : 0 },
            redis: { p95Ms: 2, maxMs: 7 },
            invalid: 0,
            slow,
          },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  // Runs the step's shell in a scratch dir holding the real script, against the local server.
  const runStep = (url: string) =>
    new Promise<{ status: number | null; out: string; summary: string }>((resolve) => {
      const dir = mkdtempSync(path.join(tmpdir(), "room-health-"));
      mkdirSync(path.join(dir, "scripts"));
      copyFileSync(
        path.join(root, "scripts/room-health.ts"),
        path.join(dir, "scripts/room-health.ts"),
      );
      const summary = path.join(dir, "summary.md");
      const child = spawn("bash", ["-e", "-c", read!.run!], {
        cwd: dir,
        env: { ...process.env, RACE_SERVER_PUBLIC_URL: url, GITHUB_STEP_SUMMARY: summary },
      });
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (out += d.toString()));
      child.on("close", (status) => {
        const text = readFileSync(summary, "utf8");
        rmSync(dir, { recursive: true, force: true });
        resolve({ status, out, summary: text });
      });
    });

  it("C2 has a job named room-health next to the unchanged uptime job, on the workflow's one schedule", () => {
    expect(Object.keys(wf.jobs).sort()).toEqual(["room-health", "uptime"]);
    expect(job.name).toBe("room-health");
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(wf.on.schedule).toEqual([{ cron: "*/15 * * * *" }]);
    expect(job["timeout-minutes"]).toBeLessThanOrEqual(10);
  });

  it("C2 runs scripts/room-health.ts on Node 24 against vars.RACE_SERVER_PUBLIC_URL", () => {
    expect(job.env?.RACE_SERVER_PUBLIC_URL).toBe("${{ vars.RACE_SERVER_PUBLIC_URL }}");
    expect(read?.run).toMatch(/node scripts\/room-health\.ts "\$RACE_SERVER_PUBLIC_URL"/);
    const node = job.steps.find((s) => s.uses?.startsWith("actions/setup-node@"));
    expect(Number(node?.with?.["node-version"])).toBeGreaterThanOrEqual(24);
    const guard = job.steps.find((s) => s.id === "vars")!;
    const r = spawnSync("bash", ["-c", guard.run!], {
      encoding: "utf8",
      env: { ...process.env, RACE_SERVER_PUBLIC_URL: "" },
    });
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("RACE_SERVER_PUBLIC_URL");
  });

  it("C2 a slow server ends red with the load numbers and the runbook section in the job summary", async () => {
    const r = await runStep(`${base}/slow`);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/::error::room-health: FAIL/);
    expect(r.summary).toContain("tick.late 14");
    expect(r.summary).toContain("slow true");
    expect(r.summary).toContain('docs/ops/runbook.md, section "Slow rooms"');
  });

  it("C2 a calm server ends green", async () => {
    const r = await runStep(`${base}/calm`);
    expect(r.status).toBe(0);
    expect(r.summary).toContain("room-health: PASS");
    expect(r.summary).not.toContain("Slow rooms");
  });

  it("C4 keeps permissions contents: read, with no job-level override", () => {
    expect(wf.permissions).toEqual({ contents: "read" });
    for (const j of Object.values(wf.jobs)) expect(j.permissions).toBeUndefined();
  });

  it("C4 reads no secret and calls only the public health URL", () => {
    expect(text).not.toMatch(/secrets\.|RAILWAY_TOKEN|railway /);
    const vars = [...text.matchAll(/\$\{\{\s*vars\.(\w+)\s*\}\}/g)].map((m) => m[1]);
    expect(new Set(vars)).toEqual(new Set(["WEB_PUBLIC_URL", "RACE_SERVER_PUBLIC_URL"]));
    const all = job.steps.map((s) => s.run ?? "").join("\n");
    expect(all).not.toMatch(/curl|wget|https?:\/\//);
  });
});
