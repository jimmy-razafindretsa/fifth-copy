import { getViewer } from "@/features/identity";
import { DeletedNotice } from "./_components/deleted-notice";
import { HomeView } from "./_components/home-view";
import { LandingView } from "./_components/landing-view";

/**
 * `/` (#943 C1, ADR 0009): a viewer (an account, or a guest whose cookie resolves) gets the Home menu;
 * a stale cookie that resolves to nobody, the landing. Reading creates nothing. A first-time visitor (no
 * session or guest cookie) never reaches this module: the proxy serves it `/welcome` (#999, ADR 0026).
 * `?deleted=1` (#81) shows the deletion notice over the landing when a leftover cookie brought it here.
 */
export default async function Home({ searchParams }: PageProps<"/">) {
  const [viewer, { deleted }] = await Promise.all([getViewer(), searchParams]);
  if (viewer) return <HomeView viewer={viewer} />;
  return (
    <>
      <LandingView />
      {deleted === "1" && <DeletedNotice />}
    </>
  );
}
