// The help pages (#395, bible 14.3 "Help pages"): static documents and their renderers. The FAQ and the
// `/help` index (#1034); the student first-race page (#1036) adds a `HelpDoc` per language and a route.
export type { HelpDoc, HelpSection, HelpText } from "./content/types";
export { faqHelpFor, teachersHelpFor } from "./content";
export { HELP_FILES, shippedHelpFiles, type HelpFileKey } from "./content/files";
export { HELP_NUMBERS } from "./content/numbers";
export { HelpScreen, HELP_LINKS, type HelpHead } from "./components/help-screen";
export { HelpFaqScreen } from "./components/help-faq";
