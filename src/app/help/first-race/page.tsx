import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { firstRaceHelpFor, HelpScreen } from "@/features/help";
import { getT } from "@/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t.help.firstRace.title} · ${t.brand.name}` };
}

/**
 * `/help/first-race` (#1036): the student's first race in the viewer's language (ADR 0010), laid out to
 * fit one projected screen (`projected`, bible 14.3 "Help pages").
 */
export default function FirstRaceHelpPage() {
  return (
    <HelpScreen
      header={<SiteHeader />}
      doc={firstRaceHelpFor}
      head={(t) => t.help.firstRace}
      projected
    />
  );
}
