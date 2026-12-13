import { env } from "@/env";
// The delete action (#81) runs every feature's deletion step or refuses (fail closed): this route graph
// imports the features that register them (the same file the (auth) routes import for the merge steps).
import "../(auth)/merge-steps";
import {
  deleteMyData,
  getAvatarUser,
  getDeletionConfirmation,
  getPreferences,
  getViewer,
  layouts,
  type MachineSpecimens,
  SettingsScreen,
  updatePreferences,
  uploadAvatar,
} from "@/features/identity";
import { SiteHeader } from "@/app/_components/site-header";
import { machineSkinIds, TypingMachine } from "@/features/race";

/** The MACHINE section's specimens (#638): every registered skin, static, on the US QWERTY letter rows. */
const machineSpecimens: MachineSpecimens = Object.fromEntries(
  machineSkinIds.map((skin) => [
    skin,
    <TypingMachine key={skin} rows={layouts.US_QWERTY} skin={skin} />,
  ]),
);

/**
 * `/settings` (#66, ADR 0009): the site header and the settings screen for the current viewer. proxy.ts
 * lets a session or a guest through; a visitor whose guest cookie no longer resolves reads the defaults
 * and gets a new guest on the first save (`updatePreferences`). A viewer on file gets the picture
 * dialog (#60); `?dialog=avatar` opens it on arrival outside production (eyes, #60 C9). A viewer on file
 * also gets the delete dialog (#81), told which word to type. The race feature
 * draws the MACHINE section's specimens (#638), so identity never imports its components.
 */
export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const [viewer, query] = await Promise.all([getViewer(), searchParams]);
  const [preferences, avatarUser, word] = await Promise.all([
    getPreferences(viewer),
    viewer ? getAvatarUser(viewer) : null,
    viewer ? getDeletionConfirmation(viewer) : null,
  ]);
  const open = env.NODE_ENV !== "production" && query.dialog === "avatar";
  return (
    <>
      <SiteHeader />
      <main className="flex flex-1 flex-col">
        <SettingsScreen
          viewer={viewer}
          preferences={preferences}
          action={updatePreferences}
          avatar={avatarUser ? { user: avatarUser, action: uploadAvatar, open } : undefined}
          deletion={word ? { action: deleteMyData, word } : undefined}
          machineSpecimens={machineSpecimens}
        />
      </main>
    </>
  );
}
