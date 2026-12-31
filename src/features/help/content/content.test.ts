import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BOT_LEVEL_WPM, MAX_BOTS, MIN_TYPISTS_TO_START } from "@fifth-copy/protocol";
import { LINKS } from "@/features/landing";
import { PHONE_MAX_WIDTH_PX } from "@/lib/phone";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { allText, LEGALESE, sentences, words } from "@/lib/plain-language";
import { faqEn } from "./faq.en";
import { faqFr } from "./faq.fr";
import { firstRaceEn } from "./first-race.en";
import { firstRaceFr } from "./first-race.fr";
import { HELP_FILES, shippedHelpFiles } from "./files";
import { faqHelpFor, firstRaceHelpFor, teachersHelpFor } from "./index";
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
      // the front desk, and the student first-race page to put on the big screen (#1036 C6)
      expect(first.links).toEqual(["welcome", "firstRace"]);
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
      expect(f.links, f.id).toEqual(e.links);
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
      expect(doc.find((s) => s.id === "reset")!.links).toEqual(["reset"]);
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

// Card #1034 C2-C6: the help front page, `/help`: the index of the help files and the FAQ. The same
// helpers as the teacher page: labels are catalog references, numbers the code's constants.

const FAQ_IDS = [
  "no-forgot-password",
  "recovery-code",
  "under-13",
  "guest-merge",
  "phones",
  "bots",
];
const faqs = [
  ["fr", faqFr, fr],
  ["en", faqEn, en],
] as const;
/** Words that talk down to the reader (bible 2: never mocking), matched as whole words. */
const MOCKING = {
  en: /\b(obviously|simply|just)\b/i,
  fr: /\b(évidemment|simplement|il suffit)\b/i,
} as const;

describe("help index (#1034 C2)", () => {
  it("lists the teacher quick-start, linked to /help/teachers", () => {
    expect(HELP_FILES).toEqual(["teachers", "firstRace"]);
    expect(shippedHelpFiles()).toContainEqual({ key: "teachers", href: "/help/teachers" });
    expect(shippedHelpFiles()[0]).toEqual({ key: "teachers", href: LINKS.teachers });
  });

  it("lists a help file only once its link is set: the first-race page since #1036", () => {
    // LINKS holds only served paths (links.test.ts walks src/app), so an unset key is an unserved page
    expect(LINKS.firstRace).toBe("/help/first-race");
    expect(shippedHelpFiles().map((f) => f.key)).toEqual(["teachers", "firstRace"]);
    expect(shippedHelpFiles({ teachers: "/help/teachers" }).map((f) => f.key)).toEqual([
      "teachers",
    ]);
    expect(shippedHelpFiles({ teachers: "/help/teachers", firstRace: "/help/first-race" })).toEqual(
      [
        { key: "teachers", href: "/help/teachers" },
        { key: "firstRace", href: "/help/first-race" },
      ],
    );
    expect(shippedHelpFiles({})).toEqual([]);
  });

  it.each(faqs)("%s: every help file has a name and a line in the catalog", (_, __, t) => {
    for (const key of HELP_FILES) {
      expect(t.help.fileNames[key].name.length).toBeGreaterThan(0);
      expect(t.help.fileNames[key].line.length).toBeGreaterThan(0);
    }
  });
});

describe("help FAQ: fr and en parity (#1034 C3)", () => {
  it("both languages export the question ids in the contract's order", () => {
    expect(faqFr.map((s) => s.id)).toEqual(FAQ_IDS);
    expect(faqEn.map((s) => s.id)).toEqual(FAQ_IDS);
  });

  it("each question has the same paragraphs, list items and links in both languages", () => {
    faqFr.forEach((f, i) => {
      const e = faqEn[i]!;
      expect(f.paragraphs.length, f.id).toBe(e.paragraphs.length);
      expect(f.list?.length ?? 0, f.id).toBe(e.list?.length ?? 0);
      expect(f.steps, f.id).toBeUndefined();
      expect(e.steps, f.id).toBeUndefined();
      expect(f.links, f.id).toEqual(e.links);
    });
  });

  it("each paragraph and item quotes the same labels and numbers in both languages", () => {
    const tokens = (t: string) => [...t.matchAll(TOKEN)].map((m) => m[0]).sort();
    faqFr.forEach((f, i) => {
      const e = faqEn[i]!;
      rawOf(f).forEach((text, j) =>
        expect(tokens(text), `${f.id} ${j}`).toEqual(tokens(rawOf(e)[j]!)),
      );
    });
  });

  it("selects the text of the viewer's language", () => {
    expect(faqHelpFor("fr")).toBe(faqFr);
    expect(faqHelpFor("en")).toBe(faqEn);
  });
});

describe("help FAQ: labels and numbers from the code (#1034 C4)", () => {
  it.each(faqs)("%s: every label resolves in the catalog of the same language", (_, doc, t) => {
    for (const text of doc.flatMap(rawOf)) {
      for (const part of resolveHelpText(text, t, HELP_NUMBERS)) {
        if (part.kind === "label") {
          expect(part.value.length, part.key).toBeGreaterThan(0);
          expect(part.value, part.key).toBe(part.value.toLocaleUpperCase(_));
        }
      }
    }
  });

  it.each(faqs)("%s: the raw text holds no digit and retypes no quoted label", (_, doc, t) => {
    const quoted = [
      t.auth.recovery.reveal.warning.title,
      t.auth.signUp.submit,
      t.auth.guest.cta,
      t.auth.merge.stamp,
      t.lobby.phonesWatch,
      t.landing.watch.label,
      t.landing.entries.practise,
      t.lobby.settings.botLevel.recruit,
      t.lobby.settings.botLevel.major,
    ];
    for (const text of doc.flatMap(rawOf)) {
      expect(text, text).not.toMatch(/\d/);
      const bare = text.replace(TOKEN, "");
      for (const label of quoted) expect(bare, label).not.toContain(label);
    }
  });

  it("the number table reads the constants the answers quote", () => {
    const generate = source("src/features/identity/recovery/generate.ts");
    expect(HELP_NUMBERS.recoveryWords).toBe(
      Number(/export const RECOVERY_CODE_WORDS = (\d+);/.exec(generate)?.[1]),
    );
    expect(HELP_NUMBERS.phoneMaxWidth).toBe(PHONE_MAX_WIDTH_PX);
    // recruit and major are the slowest and the fastest levels
    expect(HELP_NUMBERS.botSlowestWpm).toBe(Math.min(...Object.values(BOT_LEVEL_WPM)));
    expect(HELP_NUMBERS.botFastestWpm).toBe(Math.max(...Object.values(BOT_LEVEL_WPM)));
    expect(HELP_NUMBERS.maxBots).toBe(MAX_BOTS);
    // the auth screen's age line states the same age in both languages
    for (const t of [en, fr]) {
      expect(t.auth.providers.age).toContain(`${HELP_NUMBERS.oauthMinAge} `);
    }
    // the recovery screens state the same word count
    expect(en.auth.recovery.reveal.lede).toContain(`${HELP_NUMBERS.recoveryWords} words`);
    expect(en.auth.recovery.fields.codeHint).toMatch(/in any order/);
  });
});

describe("help FAQ: shipped behaviour (#1034 C4, C5)", () => {
  it("C5 no-forgot-password: both ways back, the file lost without them, no email promised", () => {
    for (const doc of [faqFr, faqEn]) {
      expect(doc.find((s) => s.id === "no-forgot-password")!.links).toEqual(["recover", "reset"]);
    }
    const text = rendered(faqEn, "no-forgot-password", en);
    expect(text).toMatch(/never asks for your email/);
    expect(text).toMatch(/recovery code opens it on the recovery page/);
    expect(text).toMatch(/teacher can also give you a reset code.*reset page/);
    expect(text).toMatch(/your file is lost/);
    expect(text).not.toMatch(/(send|sends|sent|receive) (you )?an? (email|link)/i);
    const fr_ = rendered(faqFr, "no-forgot-password", fr);
    expect(fr_).toMatch(/ne te demande jamais ton courriel/);
    expect(fr_).toMatch(/code de récupération l'ouvre sur la page de récupération/);
    expect(fr_).toMatch(/enseignant peut aussi te donner un code de réinitialisation/);
    expect(fr_).toMatch(/ton dossier est perdu/);
    // the two pages exist and are where the links go
    expect(source("src/app/(auth)/recover/page.tsx").length).toBeGreaterThan(0);
    expect(source("src/app/(auth)/reset/page.tsx").length).toBeGreaterThan(0);
  });

  it("recovery-code: the word count, shown once, any order, a new code after a recovery", () => {
    const text = rendered(faqEn, "recovery-code", en);
    expect(text).toContain(`${HELP_NUMBERS.recoveryWords} words, once`);
    expect(text).toMatch(/in any order/);
    expect(text).toMatch(/old code stops working and the site shows you a new one/);
    expect(text).toContain(en.auth.recovery.reveal.warning.title);
    expect(rendered(faqFr, "recovery-code", fr)).toContain(`${HELP_NUMBERS.recoveryWords} mots`);
    // the shipped rules: shown once, sorted before hashing, a new code issued by the redeem
    expect(en.auth.recovery.reveal.tag).toBe("SHOWN ONCE");
    expect(source("src/features/identity/recovery/generate.ts")).toMatch(
      /words\.sort\(\)\.join\(" "\)/,
    );
    expect(source("src/features/identity/actions/redeem-recovery-code.ts")).toMatch(
      /return issueRecoveryCode\(target\.id, tx\)/,
    );
  });

  it("under-13: OAuth is for the age on the auth screen; a username or a guest otherwise", () => {
    const text = rendered(faqEn, "under-13", en);
    expect(text).toContain(`ages ${HELP_NUMBERS.oauthMinAge} and up`);
    expect(text).toContain(en.auth.signUp.submit);
    expect(text).toContain(en.auth.guest.cta);
    expect(rendered(faqFr, "under-13", fr)).toContain(`${HELP_NUMBERS.oauthMinAge} ans et plus`);
    for (const doc of [faqFr, faqEn]) {
      expect(labelsOf(doc, "under-13")).toEqual(["auth.signUp.submit", "auth.guest.cta"]);
      expect(doc.find((s) => s.id === "under-13")!.links).toEqual(["signUp"]);
    }
  });

  it("guest-merge: races and stats carried into the new file on this browser, then the stamp", () => {
    const text = rendered(faqEn, "guest-merge", en);
    expect(text).toMatch(/races and your stats stay with this browser/);
    expect(text).toMatch(/open a file or sign in on the same browser, they move into your file/);
    expect(text).toContain(en.auth.merge.stamp);
    expect(rendered(faqFr, "guest-merge", fr)).toMatch(/elles passent dans ton dossier/);
    // privacy is linked, never restated
    for (const doc of [faqFr, faqEn]) {
      expect(doc.find((s) => s.id === "guest-merge")!.links).toEqual(["privacy"]);
    }
    // sign-up, sign-in and OAuth all merge the guest of the request's cookie (#36, #49)
    expect(source("src/features/identity/merge/flash.ts")).toMatch(
      /sign-up and sign-in #36, OAuth #49/,
    );
    expect(source("src/server/auth/oauth-signin.ts")).toMatch(/mergeGuest\(user\.id\)/);
  });

  it("phones: the phone rule's width, the spectator view, and a phone host keeps the controls", () => {
    const text = rendered(faqEn, "phones", en);
    expect(text).toContain(`${PHONE_MAX_WIDTH_PX} pixels wide or less gets the spectator view`);
    expect(text).toContain(en.lobby.phonesWatch);
    expect(text).toContain(en.landing.watch.label);
    expect(text).toMatch(/host on a phone keeps the room's controls/);
    expect(rendered(faqFr, "phones", fr)).toMatch(/cellulaire/);
    expect(source("src/features/lobby/components/lobby-live.tsx")).toMatch(
      /const watcher = phone\.current && !host;/,
    );
  });

  it("bots: the BOT tag, the level speeds, quick races and practice, the room limit, never host", () => {
    const text = rendered(faqEn, "bots", en);
    expect(text).toContain(en.lobby.bot);
    expect(text).toContain(
      `${en.lobby.settings.botLevel.recruit} at ${BOT_LEVEL_WPM.recruit} words`,
    );
    expect(text).toContain(`${en.lobby.settings.botLevel.major} at ${BOT_LEVEL_WPM.major} words`);
    expect(text).toContain(en.landing.entries.practise);
    expect(text).toContain(`up to ${MAX_BOTS} a room`);
    expect(text).toMatch(/A bot never becomes the host/);
    expect(text).toMatch(/bots take the empty seats/);
    expect(en.landing.quick.note).toMatch(/Bots take the empty seats/);
    expect(rendered(faqFr, "bots", fr)).toMatch(/Un bot ne devient jamais l'hôte/);
    // the race server's host hand-over skips bots (#137)
    expect(source("services/race-server/src/rooms/registry.ts")).toMatch(/never a bot/);
  });
});

describe.each(faqs)("help FAQ: voice and plain language (%s, #1034 C6)", (locale, doc, t) => {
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

  it("speaks as tu / you, never vous, and says courriel, never email, in French", () => {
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

  it("never mocks the reader", () => {
    for (const text of allText(plain)) expect(text, text).not.toMatch(MOCKING[locale]);
    // the guard catches the words it lists
    expect("You simply type.").toMatch(MOCKING.en);
    expect("Il suffit de taper.").toMatch(MOCKING.fr);
  });

  it("uses no legalese and no stray whitespace", () => {
    for (const text of allText(plain)) {
      for (const pattern of LEGALESE) expect(text, String(pattern)).not.toMatch(pattern);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/ {2}/);
    }
  });
});

// Card #1036 C2-C5: the student's first race, `/help/first-race`, projected in class for typists aged
// 12-17. The same helpers: labels are catalog references, numbers the code's constants.

const FIRST_RACE_IDS = ["join", "countdown", "results", "phones"];
const FIRST_RACE_MAX_WORDS = 220;
const FIRST_RACE_MAX_STEPS = 4;
const FIRST_RACE_MAX_SENTENCES = 3;
const FIRST_RACE_MAX_AVERAGE_WORDS = 14;
const FIRST_RACE_MAX_WORDS_PER_SENTENCE = 22;
const firstRaces = [
  ["fr", firstRaceFr, fr],
  ["en", firstRaceEn, en],
] as const;
/** Period set dressing (bible 2): never in copy for students. */
const SET_DRESSING = {
  en: /\b(smok\w*|vodka|cigarettes?|papirosa|ashtrays?)\b/i,
  fr: /\b(fum\w*|vodka|cigarettes?|papirosa|cendriers?)\b/i,
} as const;

describe("first-race help: short (#1036 C2)", () => {
  it.each(firstRaces)(
    `%s: at most ${FIRST_RACE_MAX_WORDS} words on the whole page`,
    (_, doc, t) => {
      const head = t.help.firstRace;
      const text = [head.heading, head.intro, ...allText(plainDoc(doc, t))].join(" ");
      expect(words(text).length).toBeLessThanOrEqual(FIRST_RACE_MAX_WORDS);
    },
  );

  it.each(firstRaces)(
    `%s: each section has at most ${FIRST_RACE_MAX_STEPS} steps or ${FIRST_RACE_MAX_SENTENCES} sentences`,
    (_, doc, t) => {
      for (const s of doc) {
        const steps = s.steps ?? [];
        const prose = [...s.paragraphs, ...(s.list ?? [])].flatMap((p) =>
          sentences(plainHelpText(p, t, HELP_NUMBERS)),
        );
        if (steps.length > 0) {
          expect(steps.length, s.id).toBeLessThanOrEqual(FIRST_RACE_MAX_STEPS);
          expect(prose, s.id).toEqual([]);
        } else {
          expect(prose.length, s.id).toBeGreaterThan(0);
          expect(prose.length, s.id).toBeLessThanOrEqual(FIRST_RACE_MAX_SENTENCES);
        }
      }
    },
  );
});

describe("first-race help: fr and en parity (#1036 C3)", () => {
  it("both languages export the section ids in the contract's order", () => {
    expect(firstRaceFr.map((s) => s.id)).toEqual(FIRST_RACE_IDS);
    expect(firstRaceEn.map((s) => s.id)).toEqual(FIRST_RACE_IDS);
  });

  it("each section has the same steps, paragraphs, list items and links in both languages", () => {
    firstRaceFr.forEach((f, i) => {
      const e = firstRaceEn[i]!;
      expect(f.paragraphs.length, f.id).toBe(e.paragraphs.length);
      expect(f.steps?.length ?? 0, f.id).toBe(e.steps?.length ?? 0);
      expect(f.list?.length ?? 0, f.id).toBe(e.list?.length ?? 0);
      expect(f.links, f.id).toEqual(e.links);
    });
  });

  it("each paragraph and step quotes the same labels and numbers in both languages", () => {
    const tokens = (t: string) => [...t.matchAll(TOKEN)].map((m) => m[0]).sort();
    firstRaceFr.forEach((f, i) => {
      const e = firstRaceEn[i]!;
      rawOf(f).forEach((text, j) =>
        expect(tokens(text), `${f.id} ${j}`).toEqual(tokens(rawOf(e)[j]!)),
      );
    });
  });

  it("selects the text of the viewer's language", () => {
    expect(firstRaceHelpFor("fr")).toBe(firstRaceFr);
    expect(firstRaceHelpFor("en")).toBe(firstRaceEn);
  });
});

describe("first-race help: labels from the catalog (#1036 C4)", () => {
  it.each(firstRaces)(
    "%s: every label resolves in the catalog of the same language",
    (_, doc, t) => {
      for (const text of doc.flatMap(rawOf)) {
        for (const part of resolveHelpText(text, t, HELP_NUMBERS)) {
          if (part.kind === "label") {
            expect(part.value.length, part.key).toBeGreaterThan(0);
            expect(part.value, part.key).toBe(part.value.toLocaleUpperCase(_));
          }
        }
      }
    },
  );

  it("an unknown label fails instead of printing a token", () => {
    expect(() => resolveHelpText("Press {label:race.countdown.nope}.", en, HELP_NUMBERS)).toThrow(
      /no catalog label/,
    );
  });

  it.each(firstRaces)(
    "%s: the raw text holds no digit and retypes no quoted label",
    (_, doc, t) => {
      const quoted = [
        t.landing.actions.joinWithCode,
        t.landing.actions.codePlaceholder,
        t.landing.actions.join,
        t.lobby.waitingForHost,
        t.lobby.start.button,
        t.race.countdown.go,
        t.results.podium.wpm,
        t.results.podium.accuracy,
        t.results.personal.tip.tag,
        t.lobby.phonesWatch,
      ];
      for (const text of doc.flatMap(rawOf)) {
        expect(text, text).not.toMatch(/\d/);
        const bare = text.replace(TOKEN, "");
        for (const label of quoted) expect(bare, label).not.toContain(label);
      }
    },
  );
});

describe("first-race help: the facts, pinned to the code (#1036 C4)", () => {
  it("joining needs only the room code and no account", () => {
    for (const doc of [firstRaceFr, firstRaceEn]) {
      expect(labelsOf(doc, "join")).toEqual(
        expect.arrayContaining([
          "landing.actions.joinWithCode",
          "landing.actions.codePlaceholder",
          "landing.actions.join",
        ]),
      );
    }
    const text = rendered(firstRaceEn, "join", en);
    expect(text).toContain(`room code from the board under ${en.landing.actions.joinWithCode}`);
    expect(text).toMatch(/You need no account and no email\. Without one, you race as a guest/);
    expect(rendered(firstRaceFr, "join", fr)).toMatch(
      /ni d'un compte ni d'un courriel\. Sans compte, tu cours en invité/,
    );
    // the code is the secret: the lookup creates no guest, the first token mint makes one
    expect(source("src/features/lobby/actions/join-by-code.ts")).toMatch(
      /Read-only: creates no guest/,
    );
    const mint = source("src/features/lobby/actions/mint-race-token.ts");
    expect(mint).toMatch(/the code is the secret: anyone holding it may join/);
    expect(mint).toMatch(/ensureGuest/);
    expect(en.auth.guest.body).toMatch(/^Race right away/);
  });

  it("typing counts only after GO", () => {
    for (const doc of [firstRaceFr, firstRaceEn]) {
      expect(labelsOf(doc, "countdown")).toEqual([
        "lobby.start.button",
        "race.countdown.go",
        "race.countdown.go",
      ]);
    }
    expect(rendered(firstRaceEn, "countdown", en)).toContain(
      `Keys you press before ${en.race.countdown.go} do not count.`,
    );
    expect(rendered(firstRaceFr, "countdown", fr)).toContain(
      `Les touches tapées avant ${fr.race.countdown.go} ne comptent pas.`,
    );
    // the race server refuses every key until the race runs; the seat shows GO with the running phase
    expect(source("services/race-server/src/rooms/ingest.ts")).toMatch(
      /if \(runtime\.phase !== "running" \|\| runtime\.ending\) \{\s*return \{ rejected: "not-running"/,
    );
    expect(source("src/features/race/components/countdown.tsx")).toMatch(
      /`go` waits for `running`/,
    );
  });

  it("the results show place, WPM, accuracy and one thing to improve", () => {
    for (const doc of [firstRaceFr, firstRaceEn]) {
      expect(labelsOf(doc, "results")).toEqual(
        expect.arrayContaining([
          "results.podium.wpm",
          "results.podium.accuracy",
          "results.personal.tip.tag",
        ]),
      );
    }
    const text = rendered(firstRaceEn, "results", en);
    expect(text).toContain(
      `shows your place, your ${en.results.podium.wpm} and your ${en.results.podium.accuracy}`,
    );
    expect(text).toMatch(/words per minute/);
    expect(text).toContain(`Under ${en.results.personal.tip.tag}, you get one thing to work on`);
    expect(rendered(firstRaceFr, "results", fr)).toMatch(/ta place.*une chose à travailler/);
    // the Dawn report's personal card: place, WPM, accuracy; then one tip under its tag
    const card = source("src/features/results/components/personal-card.tsx");
    for (const field of ["place", "wpm", "accuracy"])
      expect(card).toContain(`data-field="${field}"`);
    const coaching = source("src/features/results/components/coaching.tsx");
    expect(coaching).toContain("{labels.tip.tag}");
    expect(coaching).toContain('data-field="tip"');
  });

  it("a phone watches and never types", () => {
    for (const doc of [firstRaceFr, firstRaceEn]) {
      expect(labelsOf(doc, "phones")).toEqual(["lobby.phonesWatch"]);
    }
    expect(rendered(firstRaceEn, "phones", en)).toMatch(
      /On a phone, you follow the race and the standings, but you never type\./,
    );
    expect(rendered(firstRaceFr, "phones", fr)).toMatch(/Sur un cellulaire.*tu ne tapes jamais\./);
    expect(rendered(firstRaceEn, "phones", en)).toContain(en.lobby.phonesWatch);
    // the phone rule: a phone never keeps a desk on the race page
    expect(source("src/app/race/[raceId]/page.tsx")).toMatch(
      /a phone \(480px and under\) never keeps a desk/,
    );
    expect(PHONE_MAX_WIDTH_PX).toBe(480);
  });
});

describe.each(firstRaces)(
  "first-race help: voice for ages 12-17 (%s, #1036 C5)",
  (locale, doc, t) => {
    const plain = plainDoc(doc, t);
    const units = plain.flatMap((s) => [...s.paragraphs, ...s.list].flatMap(sentences));

    it(`averages at most ${FIRST_RACE_MAX_AVERAGE_WORDS} words a sentence, none over ${FIRST_RACE_MAX_WORDS_PER_SENTENCE}`, () => {
      const average = units.reduce((n, s) => n + words(s).length, 0) / units.length;
      expect(average).toBeLessThanOrEqual(FIRST_RACE_MAX_AVERAGE_WORDS);
      for (const s of units) {
        expect(words(s).length, s).toBeLessThanOrEqual(FIRST_RACE_MAX_WORDS_PER_SENTENCE);
      }
    });

    it("speaks as tu / you, never vous, and says courriel and cellulaire in French", () => {
      const text = allText(plain).join("\n");
      if (locale === "fr") {
        expect(text).toMatch(/\btu\b/);
        expect(text).not.toMatch(/\bvous\b|\bvotre\b|\bvos\b/i);
        expect(text).toMatch(/courriel/);
        expect(text).toMatch(/cellulaire/);
        expect(text).not.toMatch(/e-?mail|téléphone intelligent|portable/i);
      } else {
        expect(text).toMatch(/\byou\b/i);
      }
    });

    it("never mocks the reader", () => {
      for (const text of allText(plain)) expect(text, text).not.toMatch(MOCKING[locale]);
    });

    it("never mentions the period set dressing", () => {
      const head = t.help.firstRace;
      for (const text of [head.heading, head.intro, ...allText(plain)]) {
        expect(text, text).not.toMatch(SET_DRESSING[locale]);
      }
      expect("A glass of vodka.").toMatch(SET_DRESSING.en);
      expect("La fumée monte.").toMatch(SET_DRESSING.fr);
    });

    it("uses no legalese and no stray whitespace", () => {
      for (const text of allText(plain)) {
        for (const pattern of LEGALESE) expect(text, String(pattern)).not.toMatch(pattern);
        expect(text).toBe(text.trim());
        expect(text).not.toMatch(/ {2}/);
      }
    });
  },
);
