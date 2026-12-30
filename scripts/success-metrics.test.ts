import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_RACE_MS } from "@fifth-copy/protocol";
import {
  LATE_WARN_MS,
  METRICS_LOG_MS,
  METRICS_WINDOW_MS,
  SLOW_LATE_TICKS,
} from "../services/race-server/src/metrics";
import { TICK_LATE_MS, TICK_MS } from "../services/race-server/src/rooms/tick";
import { COUNTED_RACE } from "../src/features/results/queries/counted-races";
import { VOID_AFTER_MS } from "../src/features/results/jobs/void-stale-races";
import { COUNTED_STATUSES } from "../src/features/stats/counted";

// #431: docs/spec/success-metrics.md is the pilot's measurement plan (#432). This test reads the doc
// and the code it quotes, so a renamed path, a changed constant or a query that starts to output a
// person cannot slip in silently.

const ROOT = path.resolve(__dirname, "..");
const DOC_PATH = "docs/spec/success-metrics.md";
const doc = existsSync(path.join(ROOT, DOC_PATH))
  ? readFileSync(path.join(ROOT, DOC_PATH), "utf8")
  : "";

const TARGETS = [
  "## 1. Time to race",
  "## 2. Lag-free races of 30",
  "## 3. Results after every race",
  "## 4. Visible progress after two weeks",
] as const;
const FIELDS = [
  "Definition",
  "Proposed threshold",
  "Measured by",
  "Source",
  "Who records it and when",
  "Privacy",
] as const;

/** The constants the doc may quote as `` `NAME` = <number> ``, with the value the code has. */
const CONSTANTS: Record<string, number> = {
  TICK_MS,
  TICK_LATE_MS,
  SLOW_LATE_TICKS,
  METRICS_WINDOW_MS,
  METRICS_LOG_MS,
  LATE_WARN_MS,
  MAX_RACE_MS,
  VOID_AFTER_MS,
};
const REQUIRED_CONSTANTS = ["TICK_LATE_MS", "SLOW_LATE_TICKS", "METRICS_WINDOW_MS"];

/** Text of the `## ` section that starts with `heading`, up to the next `## `. */
function section(heading: string): string {
  const start = doc.indexOf(`\n${heading}`);
  if (start < 0) return "";
  const rest = doc.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next < 0 ? rest : rest.slice(0, next);
}

/** The body of one `- **Label:**` field in a section, up to the next field. */
function field(text: string, label: string): string {
  const marker = `- **${label}:**`;
  const start = text.indexOf(marker);
  if (start < 0) return "";
  const rest = text.slice(start + marker.length);
  const next = rest.search(/\n- \*\*[^*]+:\*\*/);
  return next < 0 ? rest : rest.slice(0, next);
}

const sqlBlocks = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]!);

describe("success metrics doc (#431)", () => {
  it("C1 has the four targets in order, each with the six labelled fields", () => {
    expect(doc, `${DOC_PATH} is missing`).not.toBe("");
    const positions = TARGETS.map((h) => doc.indexOf(`\n${h}\n`));
    for (const [i, p] of positions.entries()) expect(p, TARGETS[i]).toBeGreaterThan(0);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    for (const heading of TARGETS) {
      const text = section(heading);
      for (const label of FIELDS) {
        expect(field(text, label).trim(), `${heading}: ${label}`).not.toBe("");
      }
    }
  });

  it("C2 every threshold is a number with a unit and a pass rule over a stated sample", () => {
    for (const heading of TARGETS) {
      const threshold = field(section(heading), "Proposed threshold");
      expect(threshold, heading).toMatch(/\d+(\.\d+)?\s?((s|ms|WPM)\b|%)/);
      expect(threshold, `${heading}: sample`).toMatch(/\bsample\b/i);
      expect(threshold, `${heading}: pass rule`).toMatch(/\bpass(es)?\b/i);
      // A threshold is a number, not an adjective.
      expect(threshold, `${heading}: adjective`).not.toMatch(
        /\b(fast|quick|smooth|good|clearly|easily|reasonable)\b/i,
      );
    }
    const one = field(section(TARGETS[0]), "Proposed threshold");
    expect(one).toMatch(/\b60 s\b/);
    expect(one).toContain("`START`");
    expect(one).toMatch(/open/i);
    expect(field(section(TARGETS[1]), "Proposed threshold")).toMatch(/\b30 (typists|desks)\b/);
  });

  it("C3 every cited path exists and every quoted constant has the code's value", () => {
    const paths = [...doc.matchAll(/`([\w@.-]+(?:\/[\w@.[\]-]+)+)`/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(10);
    for (const p of paths) expect(existsSync(path.join(ROOT, p)), p).toBe(true);
    for (const heading of TARGETS) {
      expect(field(section(heading), "Source"), `${heading}: Source cites a path`).toMatch(
        /`[\w.-]+\/[\w./[\]-]+`/,
      );
    }
    const quoted = [...doc.matchAll(/`([A-Z][A-Z0-9_]+)` = ([\d_]+)/g)];
    for (const [, name, value] of quoted) {
      expect(Object.keys(CONSTANTS), `unknown constant ${name}`).toContain(name);
      expect(Number(value!.replaceAll("_", "")), name).toBe(CONSTANTS[name!]);
    }
    for (const name of REQUIRED_CONSTANTS) {
      expect(
        quoted.map((q) => q[1]),
        name,
      ).toContain(name);
    }
    // The SQL mirrors the counted rule of the code (ADR 0008, #931, #613).
    const statuses = `(${COUNTED_STATUSES.map((s) => `'${s}'`).join(", ")})`;
    const reasons = `(${COUNTED_RACE.endReason.in.map((s) => `'${s}'`).join(", ")})`;
    for (const sql of sqlBlocks) {
      if (/"status" IN/.test(sql)) expect(sql).toContain(`"status" IN ${statuses}`);
      if (/"endReason" IN/.test(sql)) expect(sql).toContain(`"endReason" IN ${reasons}`);
    }
  });

  it("C4 each procedure has at most 5 steps of a runnable kind; manual targets say so", () => {
    for (const heading of TARGETS) {
      const measured = field(section(heading), "Measured by");
      const steps = measured.match(/^\s+\d+\.\s/gm) ?? [];
      expect(steps.length, `${heading}: steps`).toBeGreaterThan(0);
      expect(steps.length, `${heading}: steps`).toBeLessThanOrEqual(5);
      expect(measured, heading).toMatch(/query|`\/health`|log|timed observation|stopwatch/i);
    }
    // The product cannot measure these alone: the doc says so and names what #432 uses.
    for (const heading of [TARGETS[0], TARGETS[1], TARGETS[3]]) {
      const text = section(heading);
      expect(text, heading).toMatch(/product cannot measure/i);
      expect(text, heading).toMatch(/(survey question|observation)/i);
      expect(text, heading).toContain("#432");
    }
  });

  it("C5 aggregates only: a privacy section, no query outputs a person, small shares hidden", () => {
    const privacy = section("## Privacy");
    for (const ref of ["ADR 0008", "ADR 0023", "ADR 0028", "`docs/privacy/inventory.md`"]) {
      expect(privacy, ref).toContain(ref);
    }
    expect(privacy).toMatch(/fewer than 5/);
    // The owner's floor of 5 never stands in for ADR 0023's: product statistics keep 30 typists.
    expect(privacy).toMatch(/30-typist floor/);
    expect(privacy).not.toMatch(/follows ADR 0023/i);
    expect(privacy).toMatch(/nothing new is collected/i);
    expect(sqlBlocks.length).toBeGreaterThan(2);
    for (const sql of sqlBlocks) {
      // Read-only, and never the raw keystrokes or per-person daily stats (ADR 0008).
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i);
      expect(sql).not.toMatch(/RaceKeystrokes|CharStatDaily|BigramStatDaily/);
      // The outermost SELECT list (the last one at the start of a line) names no person (a job's
      // `j."name"` in `JobRun` is a registry name, not a person).
      const finals = [...sql.matchAll(/^SELECT\b([\s\S]*?)^FROM\b/gm)];
      expect(finals.length, sql).toBeGreaterThan(0);
      const output = finals.at(-1)![1]!;
      expect(output, sql).not.toMatch(/"userId"|"hostUserId"|(?<!j\.)"name"|"desk"|"id"|"code"/);
      if (/"RaceResult"/.test(sql)) expect(sql, sql).toContain("'fewer than 5'");
    }
  });

  it("C6 lists every gap as a proposed card with its area, and at most one discovered card", () => {
    const gaps = section("## Not measured yet");
    const items = gaps.split(/\n(?=- \*\*)/).filter((s) => s.startsWith("- **"));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item, item).toMatch(/^- \*\*[^*]+\*\* \(area:[a-z0-9-]+\)/);
      expect(item, item).toMatch(/Why:/);
      expect(item, item).toMatch(/Smallest change:/);
    }
    const filed = [...gaps.matchAll(/discovered card #(\d+)/g)];
    expect(filed.length).toBeLessThanOrEqual(1);
    expect(gaps).toMatch(/nothing is built here/i);
  });

  it("C8 the header carries the review status", () => {
    expect(doc).toMatch(/^Status: (proposed|approved \d{4}-\d{2}-\d{2})$/m);
  });
});
