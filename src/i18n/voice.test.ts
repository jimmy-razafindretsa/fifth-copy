import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { en, type Messages } from "./en";
import { fill } from "./format";
import { fr } from "./fr";
import { type CopyString, copyAreas } from "./testing/copy-areas";

/**
 * The French voice of bible 2 (#382 C4-C6): "tu" for the reader, Québec terms (`courriel`,
 * `clavardage`), French typography (a space before `?` `!` `:` `;`, inside `« »`), and the canonical
 * strings table pinned by catalog key. Scope: every French string of the card's string areas (the `fr`
 * catalog, the French content modules, the French word lists). A string that breaks a rule on purpose
 * sits in `ALLOWLIST` with its reason; an entry that no longer matches its rule fails, so the list stays
 * true.
 */
type Rule = "tu" | "terms" | "typography";

const ALLOWLIST: readonly { where: string; rule: Rule; reason: string }[] = [
  {
    where: "fr:auth.recovery.reveal.warning.other",
    rule: "terms",
    reason:
      "The recovery warning repeated in the other language (`otherLang`): English on purpose.",
  },
  {
    where: "fr:auth.recovery.reveal.warning.other",
    rule: "typography",
    reason:
      "The recovery warning repeated in the other language (`otherLang`): English typography.",
  },
  {
    where: "fr:race.stamps.overtake.ru",
    rule: "typography",
    reason: "The Russian overtake stamp (set dressing): Russian text, not French.",
  },
  {
    where: "fr:race.countdown.go",
    rule: "tu",
    reason:
      "PARTEZ is the race start called to the whole room (plural), not the reader addressed as vous. Asked of the French reviewer (packet Q-03).",
  },
];

const french = (): CopyString[] => copyAreas().flatMap((a) => a.strings.fr);

/** Without placeholders, label and number tokens, and URLs: what the rules read. */
const bare = (text: string) =>
  text
    .replace(/\{(label|n):[\w.-]+\}/g, "X")
    .replace(/\{\w+\}/g, "X")
    .replace(/https?:\/\/\S+/g, "URL");

const RULES: Record<Rule, (text: string) => string[]> = {
  /** vous / votre / vos, and an imperative in -ez (`Entrez`, `collez`). */
  tu: (text) => {
    const words = bare(text).match(/\p{L}+/gu) ?? [];
    return words.filter(
      (w) =>
        /^(vous|votre|vos)$/i.test(w) || (/ez$/i.test(w) && !/^(chez|assez|nez|rez)$/i.test(w)),
    );
  },
  /** courriel, never email / e-mail / mail; clavardage, never chat. */
  terms: (text) =>
    bare(text).match(/(?<![\p{L}\p{N}_-])(e-mail|email|mail|chat)(?![\p{L}\p{N}_-])/giu) ?? [],
  /** A space (plain, no-break or narrow no-break) before ? ! : ; and inside « »; times (00:12) excepted. */
  typography: (text) => {
    const t = bare(text);
    const found: string[] = [];
    for (const m of t.matchAll(/[^\s\u00a0\u202f]([?!:;])/gu)) {
      const i = m.index;
      if (m[1] === ":" && /\d/.test(t[i] ?? "") && /\d/.test(t[i + 2] ?? "")) continue;
      found.push(t.slice(Math.max(0, i - 8), i + 2));
    }
    for (const m of t.matchAll(/«[^\s\u00a0\u202f]|[^\s\u00a0\u202f]»/gu)) found.push(m[0]);
    return found;
  },
};

const allowed = (where: string, rule: Rule) =>
  ALLOWLIST.some((a) => a.where === where && a.rule === rule);

function breaches(rule: Rule): string[] {
  return french()
    .filter((s) => !allowed(s.where, rule))
    .flatMap((s) => RULES[rule](s.text).map((hit) => `${s.where}: «${hit}» in "${s.text}"`));
}

describe("French voice (bible 2, #382)", () => {
  it("reads every French string area", () => {
    expect(french().length).toBeGreaterThan(1500);
  });

  it("C4 addresses the reader as tu: no vous, votre, vos or -ez imperative", () => {
    expect(breaches("tu")).toEqual([]);
  });

  it("C5 says courriel and clavardage: no email, e-mail, mail or chat", () => {
    expect(breaches("terms")).toEqual([]);
  });

  it("C5 French typography: a space before ? ! : ; and inside « »", () => {
    expect(breaches("typography")).toEqual([]);
  });

  it("C4 C5 every allowlist entry names a real string that still needs it, with a reason", () => {
    const strings = new Map(french().map((s) => [s.where, s.text]));
    for (const entry of ALLOWLIST) {
      const text = strings.get(entry.where);
      expect(text, entry.where).toBeDefined();
      expect(RULES[entry.rule](text!), `${entry.where} ${entry.rule}`).not.toEqual([]);
      expect(entry.reason.length, entry.where).toBeGreaterThan(20);
    }
  });

  it("C4 the rules catch what they are for", () => {
    expect(RULES.tu("Entrez votre code")).toEqual(["Entrez", "votre"]);
    expect(RULES.tu("Entre ton code chez toi")).toEqual([]);
    expect(RULES.terms("Pas de chat ni d'e-mail")).toEqual(["chat", "e-mail"]);
    expect(RULES.terms("Pas de clavardage ni de courriel")).toEqual([]);
    expect(RULES.typography("Prêt? «Oui»")).toHaveLength(3);
    expect(RULES.typography("Prêt ? « Oui » SALLE {n} · 00:12:03 {label:a.b} : fin")).toEqual([]);
  });
});

/**
 * C6: bible 2's canonical strings table, read from the bible itself. Each row is rebuilt from the catalog
 * keys that show it, in the bible's own cell format, so a changed catalog string or a changed bible row
 * fails here. A row the map does not know fails too.
 */
const BIBLE = fileURLToPath(
  new URL("../../docs/design/bible/FIFTH_COPY_DESIGN_BIBLE.md", import.meta.url),
);

type Lang = "en" | "fr";
const CANONICAL: Record<string, (c: Messages, lang: Lang) => string> = {
  "Primary CTA": (c) => c.landing.quick.cta,
  "CTA searching": (c) => c.landing.quick.searching,
  Secondary: (c) => c.landing.actions.createPrivateRace,
  "Practice entry (#367)": (c) =>
    `${c.landing.entries.practise} · pending ${c.landing.entries.practising}`,
  Join: (c) => `${c.landing.actions.joinWithCode} / ${c.landing.actions.join}`,
  "Code placeholder": (c) => c.landing.actions.codePlaceholder,
  Theme: (c) => c.header.nightShift,
  "Guest tag": (c) => c.settings.account.guestTag,
  "Sign in": (c) => c.auth.account.signIn,
  "Typing ok stamp": (c) => fill(c.landing.tape.accepted, { wpm: 48 }),
  "Typing errors stamp": (c) => fill(c.landing.tape.returned, { n: 2 }),
  "Story headline": (c) => c.landing.story.title,
  "Pull quote": (c) => c.landing.story.quote,
  "Final CTA": (c) => c.landing.final.title,
  "Live badge": (c) => c.landing.rooms.live,
  Save: (c, lang) => `${c.locker.sign} → ${lang === "en" ? "stamp " : ""}${c.locker.filed}`,
  Equipped: (c) => c.locker.issued,
  Locked: (c) => c.profile.medals.locked,
  New: (c) => c.locker.new,
  Ranks: (c) => c.landing.clerk.ranks.join(" · "),
  "Ticker EN": (c, lang) => (lang === "en" ? c.landing.ticker.join(" ★ ") : "—"),
  "Ticker FR": (c, lang) => (lang === "fr" ? c.landing.ticker.join(" ★ ") : "—"),
};

function canonicalRows(): { key: string; en: string; fr: string }[] {
  const text = readFileSync(BIBLE, "utf8");
  const start = text.indexOf("**Canonical strings**");
  const table = text.slice(start, text.indexOf("\n---", start));
  return table
    .split("\n")
    .filter((line) => line.startsWith("| ") && !/^\| (Key|---)/.test(line))
    .map((line) => {
      const [key, enCell, frCell] = line
        .slice(2, -2)
        .split(" | ")
        .map((c) => c.trim());
      return { key: key!, en: enCell!, fr: frCell! };
    });
}

describe("C6 canonical strings (bible 2) are unchanged", () => {
  const rows = canonicalRows();

  it("reads the whole table", () => {
    expect(rows.map((r) => r.key).sort()).toEqual(Object.keys(CANONICAL).sort());
  });

  for (const row of rows) {
    it(`${row.key}: EN and FR as the bible writes them`, () => {
      const rebuild = CANONICAL[row.key]!;
      expect(rebuild(en, "en")).toBe(row.en);
      expect(rebuild(fr, "fr")).toBe(row.fr);
    });
  }

  it("the other catalog places of a canonical string carry it too", () => {
    for (const c of [en, fr]) {
      expect(c.auth.account.guestTag).toBe(c.settings.account.guestTag);
      expect(c.home.docket.guest).toBe(c.settings.account.guestTag);
      expect(c.landing.feed.live).toBe(c.landing.rooms.live);
      expect(c.settings.avatar.dialog.save).toBe(c.locker.sign);
      expect(c.profile.medals.new).toBe(c.locker.new);
      expect(c.lobby.heading).toBe(c.landing.final.title.replace(/\.$/, ""));
      expect(c.invite.refused.home).toBe(c.landing.final.title.replace(/\.$/, ""));
      expect(c.system.notFound.home).toBe(c.landing.final.title.replace(/\.$/, ""));
    }
  });
});
