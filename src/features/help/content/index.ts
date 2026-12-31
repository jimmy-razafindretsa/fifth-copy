import type { Locale } from "@/i18n";
import { faqEn } from "./faq.en";
import { faqFr } from "./faq.fr";
import { teachersEn } from "./teachers.en";
import { teachersFr } from "./teachers.fr";
import type { HelpDoc } from "./types";

const TEACHERS: Record<Locale, HelpDoc> = { fr: teachersFr, en: teachersEn };
const FAQ: Record<Locale, HelpDoc> = { fr: faqFr, en: faqEn };

/** The teacher quick-start of a language (#395). A new language = one content file + one entry here. */
export const teachersHelpFor = (locale: Locale): HelpDoc => TEACHERS[locale];

/** The help FAQ of a language (#1034, `/help`). */
export const faqHelpFor = (locale: Locale): HelpDoc => FAQ[locale];
