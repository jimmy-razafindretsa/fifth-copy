import type { Locale } from "@/i18n";
import { teachersEn } from "./teachers.en";
import { teachersFr } from "./teachers.fr";
import type { HelpDoc } from "./types";

const TEACHERS: Record<Locale, HelpDoc> = { fr: teachersFr, en: teachersEn };

/** The teacher quick-start of a language (#395). A new language = one content file + one entry here. */
export const teachersHelpFor = (locale: Locale): HelpDoc => TEACHERS[locale];
