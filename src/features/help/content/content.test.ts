import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { MAX_BOTS, MIN_TYPISTS_TO_START } from "@fifth-copy/protocol";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { allText, LEGALESE, sentences, words } from "@/lib/plain-language";
import { teachersHelpFor } from "./index";
import { HELP_NUMBERS } from "./numbers";
import { plainHelpText, resolveHelpText, TOKEN } from "./resolve";
import { teachersEn } from "./teachers.en";
import { teachersFr } from "./teachers.fr";
import type { HelpDoc, HelpSection } from "./types";

// The identity index (numbers.ts reads the reset code constants through it) reaches src/env.ts.
vi.mock("@/env", () => ({ env: { NODE_ENV: "test" } }));

// Card #395 C2-C7: the teacher host quick-start (/help/teachers). Every fact is pinned to the shipped
// code: quoted UI labels are catalog references, numbers the code's constants.

const SECTION_IDS = [
  "one-minute",
  "projector",
  "invite",
  "settings",
  "bots",
  "remove",
  "handover",
  "reset",
];
const MAX_STEPS = 6;
const MAX_SENTENCES_PER_STEP = 2;
const MAX_AVERAGE_WORDS_PER_SENTENCE = 18;
const MAX_WORDS_PER_SENTENCE = 30;
const MAX_SENTENCES_PER_PARAGRAPH = 3;

const docs = [
  ["fr", teachersFr, fr],
  ["en", teachersEn, en],
] as const;

const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

/** Every raw string of a section: heading, paragraphs, steps, list items. */
const rawOf = (s: HelpSection) => [
  s.heading,
  ...s.paragraphs,
  ...(s.steps ?? []),
  ...(s.list ?? []),
];

/** The section's text as the reader sees it, in the language of `catalog`. */
function rendered(doc: HelpDoc, id: string, catalog: unknown): string {
  const section = doc.find((s) => s.id === id);
  if (!section) throw new Error(`no section ${id}`);
  return rawOf(section)
    .map((t) => plainHelpText(t, catalog, HELP_NUMBERS))
    .join(" ");
}

/** The catalog keys a section quotes. */
function labelsOf(doc: HelpDoc, id: string): string[] {
  const section = doc.find((s) => s.id === id)!;
  return rawOf(section).flatMap((t) =>
    resolveHelpText(t, en, HELP_NUMBERS).flatMap((p) => (p.kind === "label" ? [p.key] : [])),
  );
}

/** The doc resolved into the plain-language helpers' shape (steps read as paragraphs). */
const plainDoc = (doc: HelpDoc, catalog: unknown) =>
  doc.map((s) => ({
    heading: plainHelpText(s.heading, catalog, HELP_NUMBERS),
    paragraphs: [...s.paragraphs, ...(s.steps ?? [])].map((p) =>
      plainHelpText(p, catalog, HELP_NUMBERS),
    ),
    list: (s.list ?? []).map((p) => plainHelpText(p, catalog, HELP_NUMBERS)),
  }));

describe("teacher help: the one-minute path (C2)", () => {
  it.each(docs)(
    "%s: at most 6 steps of at most 2 sentences, from the front desk to START",
    (_, doc, t) => {
      const first = doc[0]!;
      expect(first.id).toBe("one-minute");
      const steps = first.steps ?? [];
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.length).toBeLessThanOrEqual(MAX_STEPS);
      for (const step of steps) {
        expect(sentences(plainHelpText(step, t, HELP_NUMBERS)).length, step).toBeLessThanOrEqual(
          MAX_SENTENCES_PER_STEP,
        );
      }
      // opens the site and creates the room first, presses START last
      expect(steps[0]).toContain("{label:landing.actions.createPrivateRace}");
      expect(steps.at(-1)).toContain("{label:lobby.start.button}");
      expect(first.link).toBe("welcome");
      // the intro says the rest can be skipped
      expect(first.paragraphs.join(" ")).toMatch(t === fr ? /sauter/ : /skip/);
    },
  );

  it("only the one-minute section and the reset procedure carry steps", () => {
    for (const doc of [teachersFr, teachersEn]) {
      expect(doc.filter((s) => s.steps).map((s) => s.id)).toEqual(["one-minute", "reset"]);
    }
  });
});

describe("teacher help: fr and en parity (C3)", () => {
  it("both languages export the section ids in the same order", () => {
    expect(teachersFr.map((s) => s.id)).toEqual(SECTION_IDS);
    expect(teachersEn.map((s) => s.id)).toEqual(SECTION_IDS);
  });

  it("each section has the same steps, paragraphs, list items and link", () => {
    teachersFr.forEach((f, i) => {
      const e = teachersEn[i]!;
      expect(f.paragraphs.length, f.id).toBe(e.paragraphs.length);
      expect(f.steps?.length ?? 0, f.id).toBe(e.steps?.length ?? 0);
      expect(f.list?.length ?? 0, f.id).toBe(e.list?.length ?? 0);
      expect(f.link, f.id).toBe(e.link);
    });
  });

  it("each paragraph, step and item quotes the same labels and numbers in both languages", () => {
    const tokens = (t: string) => [...t.matchAll(TOKEN)].map((m) => m[0]).sort();
    teachersFr.forEach((f, i) => {
      const e = teachersEn[i]!;
      rawOf(f).forEach((text, j) =>
        expect(tokens(text), `${f.id} ${j}`).toEqual(tokens(rawOf(e)[j]!)),
      );
    });
  });

  it("selects the text of the viewer's language", () => {
    expect(teachersHelpFor("fr")).toBe(teachersFr);
    expect(teachersHelpFor("en")).toBe(teachersEn);
  });
});

describe("teacher help: UI labels are catalog references (C4)", () => {
  it.each(docs)("%s: every reference resolves in the catalog of the same language", (_, doc, t) => {
    for (const s of doc) {
      for (const text of rawOf(s)) {
        for (const part of resolveHelpText(text, t, HELP_NUMBERS)) {
          if (part.kind === "label") {
            expect(part.value.length, part.key).toBeGreaterThan(0);
            expect(part.value, part.key).toBe(part.value.toLocaleUpperCase(_));
          }
        }
      }
    }
  });

  it("a reference no catalog holds fails", () => {
    expect(() => resolveHelpText("Press {label:lobby.start.nope}.", en, HELP_NUMBERS)).toThrow(
      /no catalog label/,
    );
    expect(() => resolveHelpText("Press {label:lobby.start}.", en, HELP_NUMBERS)).toThrow();
    // a label with a placeholder would print it raw
    expect(() => resolveHelpText("{label:lobby.newHost.stamp}", en, HELP_NUMBERS)).toThrow();
  });

  it.each(docs)("%s: no quoted label is retyped in the raw text", (_, doc, t) => {
    const quoted = [
      t.landing.actions.createPrivateRace,
      t.lobby.watchLinks.newLink,
      t.lobby.settings.form.addBot,
      t.lobby.remove.button,
      t.lobby.remove.confirm,
      t.lobby.start.button,
      t.lobby.start.needTwo,
      t.lobby.reset.issue,
      t.lobby.links.newLink,
    ];
    for (const s of doc) {
      for (const text of rawOf(s)) {
        const bare = text.replace(TOKEN, "");
        for (const label of quoted) expect(bare, label).not.toContain(label);
      }
    }
  });
});

describe("teacher help: numbers come from the code (C5)", () => {
  it.each(docs)("%s: the raw text holds no digit", (_, doc) => {
    for (const text of doc.flatMap(rawOf)) expect(text, text).not.toMatch(/\d/);
  });

  it("the number table reads the constants", () => {
    const code = source("src/features/identity/password-reset/code.ts");
    const length = Number(/RESET_CODE_LENGTH = (\d+);/.exec(code)?.[1]);
    const ttl = /RESET_CODE_TTL_MS = (\d+) \* 60_000;/.exec(code)?.[1];
    expect(HELP_NUMBERS.maxBots).toBe(MAX_BOTS);
    expect(HELP_NUMBERS.resetCodeLength).toBe(length);
    expect(HELP_NUMBERS.resetCodeMinutes).toBe(Number(ttl));
  });

  it.each(docs)(
    "%s: the rendered text states the bot limit and the reset code's length and lifetime",
    (_, doc, t) => {
      expect(rendered(doc, "bots", t)).toContain(` ${MAX_BOTS} bots`);
      const reset = rendered(doc, "reset", t);
      const chars = t === fr ? "caractères" : "characters";
      expect(reset).toContain(`${HELP_NUMBERS.resetCodeLength} ${chars}`);
      expect(reset).toContain(`${HELP_NUMBERS.resetCodeMinutes} minutes`);
    },
  );

  it("the start rule states MIN_TYPISTS_TO_START, the number the race server and the lobby read", () => {
    expect(HELP_NUMBERS.minTypists).toBe(MIN_TYPISTS_TO_START);
    // the race server's START guard and the lobby's START button read the same constant
    expect(source("services/race-server/src/rooms/lifecycle.ts")).toMatch(
      /if \(room\.seated\.length < MIN_TYPISTS_TO_START\) return \{ ok: false, error: "too-few" \}/,
    );
    expect(source("src/features/lobby/components/start-control.tsx")).toMatch(
      /MIN_TYPISTS = MIN_TYPISTS_TO_START/,
    );
    expect(rendered(teachersEn, "one-minute", en)).toContain(
      `fewer than ${MIN_TYPISTS_TO_START} typists`,
    );
    expect(rendered(teachersFr, "one-minute", fr)).toContain(
      `moins de ${MIN_TYPISTS_TO_START} dactylos`,
    );
    // the refusal label it quotes, from the catalog of the same language
    for (const doc of [teachersFr, teachersEn]) {
      expect(labelsOf(doc, "one-minute")).toContain("lobby.start.needTwo");
    }
    expect(rendered(teachersEn, "one-minute", en)).toContain(en.lobby.start.needTwo);
    expect(rendered(teachersFr, "one-minute", fr)).toContain(fr.lobby.start.needTwo);
  });
});

describe("teacher help: shipped behaviour (C6)", () => {
  it("projector: through the watch link, which never shows the room code", () => {
    for (const doc of [teachersFr, teachersEn]) {
      expect(labelsOf(doc, "projector")).toContain("lobby.watchLinks.newLink");
    }
    expect(rendered(teachersEn, "projector", en)).toMatch(/never shows the room code/);
    expect(rendered(teachersFr, "projector", fr)).toMatch(/ne montre jamais le code de la salle/);
    expect(rendered(teachersEn, "projector", en)).toMatch(/phone spectator screen/);
    // the watch page never holds the code; a phone gets the phone screen
    const watch = source("src/app/watch/[token]/page.tsx");
    expect(watch).toContain("const seat = { lobbyId: link.lobbyId, code: null };");
    expect(watch).toMatch(/PhoneSwitch/);
  });

  it("invite: the code, the single-use link, no account and no email", () => {
    expect(labelsOf(teachersEn, "invite")).toEqual(
      expect.arrayContaining(["landing.actions.joinWithCode", "lobby.links.newLink"]),
    );
    expect(rendered(teachersEn, "invite", en)).toMatch(/works only once/);
    expect(rendered(teachersFr, "invite", fr)).toMatch(/ne sert qu'une fois/);
    expect(rendered(teachersEn, "invite", en)).toMatch(/no account and no email/);
    expect(rendered(teachersFr, "invite", fr)).toMatch(/ni d'un compte ni d'un courriel/);
    expect(rendered(teachersEn, "invite", en)).toMatch(/Phones only watch/);
  });

  it("settings: the error modes Continue and Block, backspace only with Continue", () => {
    for (const doc of [teachersFr, teachersEn]) {
      expect(labelsOf(doc, "settings")).toEqual(
        expect.arrayContaining([
          "lobby.settings.name",
          "lobby.settings.errorMode.continue",
          "lobby.settings.errorMode.block",
          "lobby.settings.labels.backspace",
        ]),
      );
    }
    const text = rendered(teachersEn, "settings", en);
    expect(text).toMatch(/CONTINUE, a wrong key counts as an error and the typist moves on/);
    expect(text).toMatch(/BLOCK, the cursor waits on the letter until the right key/);
    expect(text).toMatch(/BACKSPACE: .* only matters with CONTINUE/);
    // the engine's rules
    expect(source("packages/engine/src/reducers/block.ts")).toMatch(
      /cursor stays on the letter until the correct key/,
    );
    expect(source("packages/engine/src/types.ts")).toMatch(
      /Backspace allowed \(host may disable it in continue mode\)/,
    );
  });

  it("bots: added one by one in the settings, each with its level, and they leave through the settings", () => {
    for (const doc of [teachersFr, teachersEn]) {
      expect(labelsOf(doc, "bots")).toEqual(
        expect.arrayContaining([
          "lobby.settings.form.addBot",
          "lobby.settings.form.remove",
          "lobby.bot",
          "lobby.settings.botLevel.recruit",
          "lobby.settings.botLevel.major",
        ]),
      );
    }
    expect(rendered(teachersEn, "bots", en)).toMatch(/A bot leaves through the race settings/);
    expect(rendered(teachersFr, "bots", fr)).toMatch(/Un bot part par les réglages de la course/);
    expect(en.lobby.remove.errors["is-bot"]).toBe("A bot leaves through the race settings.");
  });

  it("remove: REMOVE then CONFIRM, only between races, never a bot", () => {
    for (const doc of [teachersFr, teachersEn]) {
      expect(labelsOf(doc, "remove")).toEqual(["lobby.remove.button", "lobby.remove.confirm"]);
    }
    expect(rendered(teachersEn, "remove", en)).toMatch(/only between races/);
    expect(rendered(teachersFr, "remove", fr)).toMatch(/seulement entre les courses/);
    expect(rendered(teachersEn, "remove", en)).toMatch(/no remove button for a bot/);
    expect(en.lobby.remove.errors["not-waiting"]).toMatch(/only be removed between races/);
  });

  it("handover: the earliest-joined human, never a bot; a reload keeps the role", () => {
    const text = rendered(teachersEn, "handover", en);
    expect(text).toMatch(
      /passes to the human who joined the room first\. It never goes to a bot\./,
    );
    expect(text).toMatch(/A reload.* keeps you host/);
    const fr_ = rendered(teachersFr, "handover", fr);
    expect(fr_).toMatch(/passe à l'humain entré le premier.*jamais à un bot/);
    const spec = source("e2e/lobby-host-transfer.spec.ts");
    expect(spec).toMatch(/the role passes to the\s+\/\/ earliest-joined human/);
    expect(source("services/race-server/src/players/last-leave.ts")).toMatch(
      /a reload or a reconnect keeps the room/,
    );
  });

  it("reset: the FORM 5-R docket only for a teacher account, for a student of yours", () => {
    for (const doc of [teachersFr, teachersEn]) {
      expect(labelsOf(doc, "reset")).toEqual(
        expect.arrayContaining(["lobby.reset.name", "lobby.reset.issue", "lobby.reset.student"]),
      );
      expect(doc.find((s) => s.id === "reset")!.link).toBe("reset");
    }
    const text = rendered(teachersEn, "reset", en);
    expect(text).toMatch(
      /A teacher account has an extra docket.*Only the Fifth Copy team can mark an account as a teacher/,
    );
    expect(text).toMatch(/raced in one of your rooms/);
    expect(rendered(teachersFr, "reset", fr)).toMatch(
      /compte d'enseignant.*Seule l'équipe de Fifth Copy/,
    );
    const eligibility = source("src/features/identity/queries/reset-eligibility.ts");
    expect(eligibility).toContain("isTeacher: true");
    expect(eligibility).toContain(
      "raceResults: { some: { race: { lobby: { hostUserId: hostId } } } }",
    );
  });
});

describe.each(docs)("teacher help: voice and plain language (%s, C7)", (locale, doc, t) => {
  const plain = plainDoc(doc, t);
  const units = plain.flatMap((s) => [...s.paragraphs, ...s.list].flatMap(sentences));

  it(`averages at most ${MAX_AVERAGE_WORDS_PER_SENTENCE} words a sentence, none over ${MAX_WORDS_PER_SENTENCE}`, () => {
    const average = units.reduce((n, s) => n + words(s).length, 0) / units.length;
    expect(average).toBeLessThanOrEqual(MAX_AVERAGE_WORDS_PER_SENTENCE);
    for (const s of units) expect(words(s).length, s).toBeLessThanOrEqual(MAX_WORDS_PER_SENTENCE);
  });

  it(`keeps paragraphs to ${MAX_SENTENCES_PER_PARAGRAPH} sentences`, () => {
    for (const s of plain) {
      for (const p of s.paragraphs) {
        expect(sentences(p).length, p).toBeLessThanOrEqual(MAX_SENTENCES_PER_PARAGRAPH);
      }
    }
  });

  it("speaks to the reader as tu / you, never vous, and says courriel, never email", () => {
    const text = allText(plain).join("\n");
    if (locale === "fr") {
      expect(text).toMatch(/\btu\b/);
      expect(text).not.toMatch(/\bvous\b|\bvotre\b|\bvos\b/i);
      expect(text).toMatch(/courriel/);
      expect(text).not.toMatch(/e-?mail/i);
    } else {
      expect(text).toMatch(/\byou\b/i);
    }
  });

  it("uses no legalese and no stray whitespace", () => {
    for (const text of allText(plain)) {
      for (const pattern of LEGALESE) expect(text, String(pattern)).not.toMatch(pattern);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/ {2}/);
    }
  });
});
