import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { HelpScreen, teachersHelpFor } from "@/features/help";
import { getT } from "@/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t.help.teachers.title} · ${t.brand.name}` };
}

/** `/help/teachers` (#395): the teacher host quick-start in the viewer's language (ADR 0010). */
export default function TeachersHelpPage() {
  return <HelpScreen header={<SiteHeader />} doc={teachersHelpFor} head={(t) => t.help.teachers} />;
}
