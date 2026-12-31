// The help pages (#395, bible 14.3 "Help pages"): static documents and their one renderer. The FAQ
// (#1034) and the student first-race page (#1036) add a `HelpDoc` per language and a route.
export type { HelpDoc, HelpSection, HelpText } from "./content/types";
export { teachersHelpFor } from "./content";
export { HELP_NUMBERS } from "./content/numbers";
export { HelpScreen, HELP_LINKS, type HelpHead } from "./components/help-screen";
