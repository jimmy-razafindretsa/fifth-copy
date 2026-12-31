import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { HelpFaqScreen } from "@/features/help";
import { getT } from "@/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t.help.faq.title} · ${t.brand.name}` };
}

/** `/help` (#1034): the help files' index and the FAQ in the viewer's language (ADR 0010). */
export default function HelpPage() {
  return <HelpFaqScreen header={<SiteHeader />} />;
}
