import type { HelpDoc } from "./types";

/**
 * The help FAQ, English (#1034). Second in the files after `faq.fr.ts`, same question ids, paragraphs and
 * list items (content.test.ts). Every answer states the shipped behaviour (sources in the card's Context):
 * a quoted UI label is a `{label:}` catalog reference and a number a `{n:}` constant, so no digit is ever
 * typed here. Privacy answers link to `/privacy`, never restate it.
 */
export const faqEn: HelpDoc = [
  {
    id: "no-forgot-password",
    heading: "Why is there no forgot-password link?",
    paragraphs: [
      "Fifth Copy never asks for your email. It has no address to send a new password to.",
      "There are two ways back into your file. Your recovery code opens it on the recovery page. A teacher can also give you a reset code, which you type on the reset page.",
      "Without your password, your recovery code or a reset code, your file is lost. Keep your recovery code on paper, somewhere safe.",
    ],
    links: ["recover", "reset"],
  },
  {
    id: "recovery-code",
    heading: "How does the recovery code work?",
    paragraphs: [
      "When you open a file with a username, the site shows you {n:recoveryWords} words, once. Write them on paper and keep them somewhere safe.",
      "If you forget your password, open the recovery page. Type your username and the {n:recoveryWords} words, in any order, then pick a new password.",
      "After a recovery, your old code stops working and the site shows you a new one. Write the new one down too.",
      "The page that shows the code says it plainly: {label:auth.recovery.reveal.warning.title}. Nobody else holds a copy.",
    ],
    links: ["recover"],
  },
  {
    id: "under-13",
    heading: "I am under {n:oauthMinAge}. How do I sign in?",
    paragraphs: [
      "GitHub, Discord and Google are for ages {n:oauthMinAge} and up. Under {n:oauthMinAge}, you have two other ways in.",
      "Neither way asks for an email.",
    ],
    list: [
      "A username: on the sign-up page, pick a username and a password, then press {label:auth.signUp.submit}. You get a recovery code too.",
      "A guest: press {label:auth.guest.cta} and race right away. Your races stay with this browser.",
    ],
    links: ["signUp"],
  },
  {
    id: "guest-merge",
    heading: "I played as a guest. What happens to my races when I open a file?",
    paragraphs: [
      "As a guest, your races and your stats stay with this browser.",
      "When you open a file or sign in on the same browser, they move into your file. A stamp then shows how many races were carried: {label:auth.merge.stamp}.",
      "Do it on the browser you raced on. Another browser has no trace of your guest races.",
    ],
    links: ["privacy"],
  },
  {
    id: "phones",
    heading: "Why can my phone only watch?",
    paragraphs: [
      "A race is typed at a desk, on a real keyboard. A screen {n:phoneMaxWidth} pixels wide or less gets the spectator view and never a desk.",
      "In a waiting room, a phone sees the row {label:lobby.phonesWatch}. To type, join from a computer or a tablet.",
      "On the front desk, {label:landing.watch.label} opens a race to watch with its room code or a watch link. A host on a phone keeps the room's controls and watches the race.",
    ],
  },
  {
    id: "bots",
    heading: "What are the bots?",
    paragraphs: [
      "Bots are typists the site runs itself. On the roll, each one carries the {label:lobby.bot} tag.",
      "Each bot has a level, from {label:lobby.settings.botLevel.recruit} at {n:botSlowestWpm} words per minute to {label:lobby.settings.botLevel.major} at {n:botFastestWpm} words per minute.",
      "In a quick race, bots take the empty seats, so the room is never empty. {label:landing.entries.practise} opens a private race already seated with bots.",
      "A host adds bots in the race settings, up to {n:maxBots} a room. A bot never becomes the host.",
    ],
    links: ["welcome"],
  },
];
