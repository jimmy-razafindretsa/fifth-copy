import { getViewer } from "@/features/identity";
import { DeletedNotice } from "../_components/deleted-notice";
import { LandingView } from "../_components/landing-view";

/**
 * `/welcome` (#943 C5): the landing at one stable URL, for a viewer whose `/` is the Home menu. The proxy
 * also serves a cookieless `/` from here (ADR 0026), so `/?deleted=1`, where "Delete my data" lands once
 * the viewer is signed out (#81), shows the final notice over it. The notice shows only when nobody is
 * signed in: a viewer who still resolves never sees "file deleted" from a crafted link.
 */
export default async function WelcomePage({ searchParams }: PageProps<"/welcome">) {
  const { deleted } = await searchParams;
  const showNotice = deleted === "1" && (await getViewer()) === null;
  return (
    <>
      <LandingView />
      {showNotice && <DeletedNotice />}
    </>
  );
}
