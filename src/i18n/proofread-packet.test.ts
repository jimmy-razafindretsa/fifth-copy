import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { privacyEn } from "@/features/privacy/content/privacy.en";
import {
  at,
  CATALOGS,
  CONTENT_MODULES,
  contentBasesOnDisk,
  copyAreas,
  wordCount,
} from "./testing/copy-areas";

/**
 * The reviewer packet (#382 C1-C3, C9): `docs/i18n/proofread-packet.md`, read by the two human reviewers
 * of #1037. The areas come from the catalog and the content folders, so a new namespace or a new content
 * page without a row fails; every fix is checked against the live catalogs; every question is numbered,
 * quotes both languages and names who answers it.
 */
const PACKET = fileURLToPath(new URL("../../docs/i18n/proofread-packet.md", import.meta.url));
const text = readFileSync(PACKET, "utf8");

const section = (heading: string) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = text.indexOf("\n## ", start + 4);
  return text.slice(start, end === -1 ? undefined : end);
};

/** The body rows of the first Markdown table of a section, as trimmed cells. */
const tableRows = (body: string) =>
  body
    .split("\n")
    .filter((l) => l.startsWith("| ") && !/^\|\s*:?-/.test(l))
    .slice(1)
    .map((l) =>
      l
        .slice(2, -2)
        .split(" | ")
        .map((c) => c.trim()),
    );

const STATUS = ["ok", "fixed", "question"] as const;
const CHECKS = ["accuracy", "tone", "age 12-17", "fr/en meaning"] as const;

const areas = copyAreas();
const rows = tableRows(section("String areas")).map(([area, path, wfr, wen, ...checks]) => ({
  area: area!,
  path: path!,
  words: { fr: wfr!, en: wen! },
  checks,
}));

/** The area a catalog key or a file path belongs to. */
function areaOf(ref: string): string | undefined {
  if (ref.includes("/"))
    return areas.find(
      (a) => a.path === ref.replace(/\.(fr|en)\.ts$/, ".{fr,en}.ts") || a.path === ref,
    )?.area;
  const ns = ref.split(".")[0]!;
  return at(CATALOGS.en, ns) === undefined ? undefined : `catalog: ${ns}`;
}

const fixes = tableRows(section("Fixes applied")).map(([ref, lang, before, after, reason]) => ({
  ref: ref!.replace(/^`|`$/g, ""),
  lang: lang!,
  before: before!.replace(/^`|`$/g, ""),
  after: after!.replace(/^`|`$/g, ""),
  reason: reason!,
}));

const questions = section("Questions for the reviewers")
  .split("\n### ")
  .slice(1)
  .map((block) => {
    const field = (name: string) =>
      new RegExp(`^- ${name}: (.+)$`, "m").exec(block)?.[1]?.trim() ?? "";
    return {
      id: block.slice(0, 4),
      title: block.split("\n")[0]!,
      reviewer: field("Reviewer"),
      where: [...field("Where").matchAll(/`([^`]+)`/g)].map((m) => m[1]!),
      en: field("EN"),
      fr: field("FR"),
      choice: field("Choice"),
    };
  });

describe("proofread packet (#382)", () => {
  it("C1 has one row per string area, derived from the catalog and the content folders", () => {
    expect(rows.map((r) => r.area)).toEqual(areas.map((a) => a.area));
    for (const area of areas) {
      expect(rows.find((r) => r.area === area.area)?.path, area.area).toBe(area.path);
    }
  });

  it("C1 every help and privacy content page on disk is an area", () => {
    for (const [folder, docs] of Object.entries(CONTENT_MODULES)) {
      expect(contentBasesOnDisk(folder), folder).toEqual(Object.keys(docs).sort());
    }
  });

  it("C1 each row carries its fr and en word counts, close to the live text", () => {
    for (const row of rows) {
      const area = areas.find((a) => a.area === row.area)!;
      for (const lang of ["fr", "en"] as const) {
        expect(row.words[lang], `${row.area} ${lang}`).toMatch(/^\d+$/);
        const live = wordCount(area.strings[lang]);
        const tolerance = Math.max(10, live * 0.2);
        expect(Math.abs(Number(row.words[lang]) - live), `${row.area} ${lang}`).toBeLessThanOrEqual(
          tolerance,
        );
      }
    }
  });

  it("C1 each row has a status ok, fixed or question for the four checks", () => {
    const header = section("String areas")
      .split("\n")
      .find((l) => l.startsWith("| Area"))!
      .toLowerCase();
    for (const check of CHECKS) expect(header).toContain(check);
    for (const row of rows) {
      expect(row.checks, row.area).toHaveLength(4);
      for (const status of row.checks) expect(STATUS, row.area).toContain(status);
    }
  });

  it("C2 every fix names its key or path, language, before, after and a clear-error reason", () => {
    expect(fixes.length).toBeGreaterThan(0);
    for (const fix of fixes) {
      expect(areaOf(fix.ref), fix.ref).toBeDefined();
      expect(["fr", "en"]).toContain(fix.lang);
      expect(fix.before, fix.ref).not.toBe(fix.after);
      expect(fix.reason, fix.ref).toMatch(
        /^(spelling|grammar|agreement|term|vous|meaning): .{20,}/,
      );
    }
  });

  it("C2 each fix is live: the catalog holds the after text, no longer the before", () => {
    for (const fix of fixes) {
      if (fix.ref.includes("/")) {
        const file = fileURLToPath(new URL(`../../${fix.ref}`, import.meta.url));
        expect(readFileSync(file, "utf8"), fix.ref).toContain(fix.after);
        continue;
      }
      const live = at(CATALOGS[fix.lang as "fr" | "en"], fix.ref);
      expect(live, fix.ref).toBe(fix.after);
    }
  });

  it("C2 an area marked fixed has a fix, and a fix's area is marked fixed", () => {
    const fixedAreas = new Set(fixes.map((f) => areaOf(f.ref)));
    for (const row of rows) {
      expect(row.checks.includes("fixed"), row.area).toBe(fixedAreas.has(row.area));
    }
  });

  it("C3 questions are numbered Q-01, Q-02, ... in order, each with a title", () => {
    expect(questions.length).toBeGreaterThan(0);
    questions.forEach((q, i) => {
      expect(q.id).toBe(`Q-${String(i + 1).padStart(2, "0")}`);
      expect(q.title).toMatch(/^Q-\d\d · \S/);
    });
  });

  it("C3 each question names its keys or paths, quotes both languages, asks a choice and names who answers", () => {
    for (const q of questions) {
      expect(["French", "English", "both"], q.id).toContain(q.reviewer);
      expect(q.where.length, q.id).toBeGreaterThan(0);
      for (const ref of q.where) expect(areaOf(ref), `${q.id} ${ref}`).toBeDefined();
      expect(q.en, q.id).toMatch(/^".+"$/);
      expect(q.fr, q.id).toMatch(/^".+"$/);
      expect(q.choice, q.id).toMatch(/\?/);
    }
  });

  it("C3 a question that quotes a catalog key quotes its live text", () => {
    for (const q of questions) {
      const first = q.where[0]!;
      if (first.includes("/")) continue;
      expect(q.en.slice(1, -1), q.id).toBe(at(CATALOGS.en, first));
      expect(q.fr.slice(1, -1), q.id).toBe(at(CATALOGS.fr, first));
    }
  });

  it("C3 an area marked question is touched by a question, and each question touches such an area", () => {
    const touched = (q: (typeof questions)[number]) => new Set(q.where.map(areaOf));
    for (const row of rows.filter((r) => r.checks.includes("question"))) {
      expect(
        questions.some((q) => touched(q).has(row.area)),
        row.area,
      ).toBe(true);
    }
    const open = new Set(rows.filter((r) => r.checks.includes("question")).map((r) => r.area));
    for (const q of questions) {
      expect(
        [...touched(q)].some((a) => a !== undefined && open.has(a)),
        q.id,
      ).toBe(true);
    }
  });

  it("C9 holds no personal data and names no reviewer", () => {
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(text).not.toMatch(/\+?\d[\d ().-]{8,}\d/);
    expect(text).not.toMatch(/https?:\/\//);
    for (const line of text
      .split("\n")
      .filter((l) => /reviewer/i.test(l) && l.startsWith("- Reviewer"))) {
      expect(line).toMatch(/^- Reviewer: (French|English|both)$/);
    }
    // the name of the person in charge on the privacy page never reaches the packet
    const responsible = privacyEn.find((s) => s.id === "responsible")!.paragraphs.join(" ");
    const names = (responsible.match(/\b[A-Z][a-z]+ [A-Z][a-z]+\b/g) ?? []).filter(
      (n) => n !== "Fifth Copy",
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(text).not.toContain(name);
  });
});
