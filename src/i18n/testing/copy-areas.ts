import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BOT_NAMES } from "@fifth-copy/engine";
import { faqEn } from "@/features/help/content/faq.en";
import { faqFr } from "@/features/help/content/faq.fr";
import { firstRaceEn } from "@/features/help/content/first-race.en";
import { firstRaceFr } from "@/features/help/content/first-race.fr";
import { teachersEn } from "@/features/help/content/teachers.en";
import { teachersFr } from "@/features/help/content/teachers.fr";
import { EN_WORDS, FR_WORDS } from "@/features/identity/guest/words";
import { privacyEn } from "@/features/privacy/content/privacy.en";
import { privacyFr } from "@/features/privacy/content/privacy.fr";
import { termsEn } from "@/features/privacy/content/terms.en";
import { termsFr } from "@/features/privacy/content/terms.fr";
import { en } from "../en";
import { fr } from "../fr";

/**
 * Test support for the proofreading card (#382): every user-facing string area of bible 2's copy, as
 * the card's Context lists them. A catalog area is one top-level namespace of `en` (derived, so a new
 * namespace is a new area); a content area is one bilingual content module (the `*.{fr,en}.ts` files of
 * the help and privacy content folders are globbed, so a new page is a new area); a list area is a word
 * list shown to players. Imported only by `voice.test.ts` and `proofread-packet.test.ts`.
 */
export type Lang = "en" | "fr";

/** One string with where it lives: `fr:landing.pitch`, `src/features/help/content/faq.fr.ts#0.heading`. */
export type CopyString = { readonly where: string; readonly text: string };

export type CopyArea = {
  /** The packet's Area cell: `catalog: landing`, `content: help/faq`, `list: guest words`. */
  readonly area: string;
  /** The packet's Path cell. */
  readonly path: string;
  readonly strings: Readonly<Record<Lang, readonly CopyString[]>>;
};

/** Every string leaf of a value with its dotted path (`landing.ticker.0`). */
export function leaves(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  if (Array.isArray(value))
    return value.flatMap((v, i) => leaves(v, prefix ? `${prefix}.${i}` : `${i}`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
  return [];
}

/** The value at a dotted catalog path, or undefined. */
export function at(catalog: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined),
      catalog,
    );
}

export const CATALOGS = { en, fr } as const;

const catalogAreas = (): CopyArea[] =>
  Object.keys(en).map((ns) => ({
    area: `catalog: ${ns}`,
    path: "src/i18n/{en,fr}.ts",
    strings: {
      en: leaves(en[ns as keyof typeof en], ns).map(([p, text]) => ({ where: `en:${p}`, text })),
      fr: leaves(fr[ns as keyof typeof fr], ns).map(([p, text]) => ({ where: `fr:${p}`, text })),
    },
  }));

/** Shown text only: the anchors (`id`) and link keys (`links`) are not copy. */
const moduleStrings = (file: string, doc: unknown): CopyString[] =>
  leaves(doc)
    .filter(([p]) => !/(^|\.)id$/.test(p) && !/(^|\.)links\./.test(p))
    .map(([p, text]) => ({ where: `${file}#${p}`, text }));

const HELP = "src/features/help/content";
const PRIVACY = "src/features/privacy/content";

/** The bilingual content modules this helper reads, by folder and base name. */
export const CONTENT_MODULES = {
  [HELP]: {
    faq: { en: faqEn, fr: faqFr },
    teachers: { en: teachersEn, fr: teachersFr },
    "first-race": { en: firstRaceEn, fr: firstRaceFr },
  },
  [PRIVACY]: {
    privacy: { en: privacyEn, fr: privacyFr },
    terms: { en: termsEn, fr: termsFr },
  },
} as const;

/** The `<base>.fr.ts` / `<base>.en.ts` base names on disk in a content folder. */
export function contentBasesOnDisk(folder: string): string[] {
  const dir = fileURLToPath(new URL(`../../../${folder}/`, import.meta.url));
  const bases = readdirSync(dir)
    .map((f) => /^(.+)\.(fr|en)\.ts$/.exec(f)?.[1])
    .filter((b): b is string => b !== undefined);
  return [...new Set(bases)].sort();
}

const contentAreas = (): CopyArea[] =>
  Object.entries(CONTENT_MODULES).flatMap(([folder, docs]) =>
    Object.entries(docs).map(([base, doc]) => {
      const name = folder === HELP ? `help/${base}` : base;
      return {
        area: `content: ${name}`,
        path: `${folder}/${base}.{fr,en}.ts`,
        strings: {
          en: moduleStrings(`${folder}/${base}.en.ts`, doc.en),
          fr: moduleStrings(`${folder}/${base}.fr.ts`, doc.fr),
        },
      };
    }),
  );

/**
 * The guide's content module is key data (strokes like `option+e, e`) and source URLs: no prose, and the
 * same in both languages. Its words are the guide's labels, which live in the `guide` catalog namespace.
 */
const GUIDE_AREA: CopyArea = {
  area: "content: guide",
  path: "src/features/guide/content.ts",
  strings: { en: [], fr: [] },
};

const listAreas = (): CopyArea[] => [
  {
    area: "list: guest words",
    path: "src/features/identity/guest/words.ts",
    strings: {
      en: EN_WORDS.map((text, i) => ({ where: `EN_WORDS.${i}`, text })),
      fr: FR_WORDS.map((text, i) => ({ where: `FR_WORDS.${i}`, text })),
    },
  },
  {
    area: "list: bot names",
    path: "packages/engine/src/bots/names.ts",
    strings: {
      en: BOT_NAMES.en.map((text, i) => ({ where: `BOT_NAMES.en.${i}`, text })),
      fr: BOT_NAMES.fr.map((text, i) => ({ where: `BOT_NAMES.fr.${i}`, text })),
    },
  },
];

/** Every string area of the card, in the packet's order. */
export function copyAreas(): CopyArea[] {
  return [...catalogAreas(), ...contentAreas(), GUIDE_AREA, ...listAreas()];
}

/**
 * The text a reader sees, without the machinery: a quoted label (`{label:lobby.start.button}`) stands for
 * one word, a code number (`{n:maxBots}`) for one number, and a fill placeholder (`{name}`) for nothing.
 */
export function shown(text: string): string {
  return text
    .replace(/\{label:[\w.-]+\}/g, "LABEL")
    .replace(/\{n:[\w.-]+\}/g, "0")
    .replace(/\{\w+\}/g, "");
}

/** Words a reader reads: whitespace-separated tokens holding a letter or a digit. */
export function wordCount(strings: readonly CopyString[]): number {
  return strings
    .flatMap((s) => shown(s.text).split(/\s+/))
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}
