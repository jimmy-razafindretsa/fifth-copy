import { DeletedNotice } from "../_components/deleted-notice";
import { LandingView } from "../_components/landing-view";

/**
 * `/welcome` (#943 C5): the landing at one stable URL, for a viewer whose `/` is the Home menu. The proxy
 * also serves a cookieless `/` from here (ADR 0026), so `/?deleted=1`, where "Delete my data" lands once
 * the viewer is signed out (#81), shows the final notice over it.
 */
export default async function WelcomePage({ searchParams }: PageProps<"/welcome">) {
  const { deleted } = await searchParams;
  return (
    <>
      <LandingView />
      {deleted === "1" && <DeletedNotice />}
    </>
  );
}
