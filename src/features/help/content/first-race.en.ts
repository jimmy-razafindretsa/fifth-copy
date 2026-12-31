import type { HelpDoc } from "./types";

/**
 * The student's first race, English (#1036, `/help/first-race`): what a typist aged 12-17 needs before a
 * first race, short enough to read on the class projector in under a minute. Second in the files after
 * `first-race.fr.ts`, same ids, steps and paragraphs (content.test.ts). Every fact comes from the shipped
 * code (sources in the card's Context and in content.test.ts); a quoted UI label is a `{label:}` catalog
 * reference, so no label and no digit is ever typed here.
 */
export const firstRaceEn: HelpDoc = [
  {
    id: "join",
    heading: "Join the race",
    paragraphs: [],
    steps: [
      "At a computer, open the front desk of Fifth Copy.",
      "Type the room code from the board under {label:landing.actions.joinWithCode}, like {label:landing.actions.codePlaceholder}. Then press {label:landing.actions.join}.",
      "You need no account and no email. Without one, you race as a guest with a random name.",
      "Your desk waits in the room. It reads {label:lobby.waitingForHost} until the host starts.",
    ],
  },
  {
    id: "countdown",
    heading: "The countdown",
    paragraphs: [
      "When the host presses {label:lobby.start.button}, every screen counts down to {label:race.countdown.go}.",
      "Keys you press before {label:race.countdown.go} do not count. Wait for it, then type the text with care.",
    ],
  },
  {
    id: "results",
    heading: "Your results",
    paragraphs: [
      "After the race, the Dawn report shows your place, your {label:results.podium.wpm} and your {label:results.podium.accuracy}.",
      "{label:results.podium.wpm} is your speed in words per minute. Under {label:results.personal.tip.tag}, you get one thing to work on next race.",
    ],
  },
  {
    id: "phones",
    heading: "Phones watch",
    paragraphs: [
      "On a phone, you follow the race and the standings, but you never type. Type at a computer with a real keyboard.",
      "The waiting room says it too: {label:lobby.phonesWatch}.",
    ],
  },
];
