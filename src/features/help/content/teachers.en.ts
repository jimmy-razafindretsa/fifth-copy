import type { HelpDoc } from "./types";

/**
 * Teacher host quick-start, English (#395). Second in the files after `teachers.fr.ts`, same ids, steps,
 * paragraphs and list items (content.test.ts). Every fact comes from the shipped code (sources in the
 * card's Context); a quoted UI label is a `{label:}` catalog reference and a number a `{n:}` constant,
 * so no digit is ever typed here.
 */
export const teachersEn: HelpDoc = [
  {
    id: "one-minute",
    heading: "The race in a minute",
    paragraphs: [
      "Read this part and you can run a race. Every section after it is detail you can skip.",
    ],
    steps: [
      "At a computer, open the front desk and press {label:landing.actions.createPrivateRace}. You are now the host of a new waiting room.",
      "The room code heads the room docket, like {label:landing.actions.codePlaceholder}. Write it on the board, or press {label:lobby.invite.copy} in the {label:lobby.invite.label} row.",
      "Students open the front desk at their own computer. They type the code under {label:landing.actions.joinWithCode} and press {label:landing.actions.join}.",
      "For the big screen, press {label:lobby.watchLinks.newLink} and open that link on the projector's computer. It shows the race, never the room code.",
      "Check the rows of {label:lobby.settings.name}, or keep them as they are. Press {label:lobby.settings.form.addBot} if you want bots in the race.",
      "When the class is on the roll, press {label:lobby.start.button}. While the room has fewer than {n:minTypists} typists, the button reads {label:lobby.start.needTwo}.",
    ],
    links: ["welcome", "firstRace"],
  },
  {
    id: "projector",
    heading: "The projector",
    paragraphs: [
      "In the {label:lobby.watchLinks.label} row, press {label:lobby.watchLinks.newLink}, then {label:lobby.watchLinks.copy}. Open the link in the browser of the computer on the big screen.",
      "The link opens the projector view: the ring room from above and the {label:race.projector.top} standings. It never shows the room code, so nobody can join from the wall.",
      "The same link works again for the same room. A phone that opens it gets the phone spectator screen instead.",
      "Set {label:lobby.settings.labels.hostWatches} to {label:lobby.settings.hostWatches.watches} if you will not type. You then follow the race without a desk, and every desk goes to a student.",
    ],
  },
  {
    id: "invite",
    heading: "Inviting the class",
    paragraphs: [
      "Students join with the room code. At the front desk, they type it under {label:landing.actions.joinWithCode} and press {label:landing.actions.join}.",
      "For a single student, press {label:lobby.links.newLink} in the {label:lobby.links.label} row and send them the link. Each link seats a single student and works only once.",
      "Students need no account and no email. A student without an account plays as a guest, with a name drawn at random.",
      "Phones only watch. On a phone, the code or a watch link opens the spectator screen, not a desk.",
    ],
  },
  {
    id: "settings",
    heading: "The race settings",
    paragraphs: [
      "The {label:lobby.settings.name} docket holds the settings. As host, you change each row in place while the room waits. A race keeps the settings it started with.",
    ],
    list: [
      "{label:lobby.settings.labels.language}: the language of the text to type. It does not change the language of the site.",
      "{label:lobby.settings.labels.textType}: {label:lobby.settings.textType.sentences}, {label:lobby.settings.textType.words} or {label:lobby.settings.textType.special-characters}.",
      "{label:lobby.settings.labels.wordCount} and {label:lobby.settings.labels.timerS}: the length of the text, and a time limit if you want one.",
      "{label:lobby.settings.labels.difficulty}: {label:lobby.settings.difficulty.easy}, {label:lobby.settings.difficulty.normal}, {label:lobby.settings.difficulty.hard}, or {label:lobby.settings.difficulty.custom} to set word length, rare letters and punctuation yourself.",
      "{label:lobby.settings.labels.practiceLetters}: the letters you want the class to practise.",
      "{label:lobby.settings.labels.errorMode}: with {label:lobby.settings.errorMode.continue}, a wrong key counts as an error and the typist moves on. With {label:lobby.settings.errorMode.block}, the cursor waits on the letter until the right key.",
      "{label:lobby.settings.labels.backspace}: whether typists may erase. It only matters with {label:lobby.settings.errorMode.continue}.",
      "{label:lobby.settings.labels.bonuses}: the sabotage cards. They go to the typists behind the leader.",
      "{label:lobby.settings.labels.lobbyType}: keep {label:lobby.settings.lobbyType.private} for a class. A {label:lobby.settings.lobbyType.public} room is listed under {label:landing.rooms.title} for anyone, and starts by itself.",
    ],
  },
  {
    id: "bots",
    heading: "Bots",
    paragraphs: [
      "Bots take empty desks and type at a set speed. In the {label:lobby.settings.labels.bots} row, press {label:lobby.settings.form.addBot}, then pick the bot's level.",
      "Each bot has its own level, from {label:lobby.settings.botLevel.recruit} to {label:lobby.settings.botLevel.major}. The row shows the speed of each bot in words per minute.",
      "A room seats up to {n:maxBots} bots. On the roll, a bot carries the {label:lobby.bot} tag.",
      "Bots count as typists for {label:lobby.start.button}, so a test race needs no student.",
      "A bot leaves through the race settings: press {label:lobby.settings.form.remove} on its line in the {label:lobby.settings.labels.bots} row.",
    ],
  },
  {
    id: "remove",
    heading: "Removing a typist",
    paragraphs: [
      "On a student's line of the roll, press {label:lobby.remove.button}, then {label:lobby.remove.confirm}. The student leaves the room, and their file stays intact.",
      "You can remove a typist only between races, never during one. You cannot remove yourself.",
      "The roll has no remove button for a bot. A bot leaves through the race settings.",
    ],
  },
  {
    id: "handover",
    heading: "When the host leaves",
    paragraphs: [
      "A reload, or a short cut in the line, keeps you host.",
      "If you close the page and do not come back, the host role passes to the human who joined the room first. It never goes to a bot.",
      "Everyone sees a stamp with the new host's name. The new host can change the settings and press {label:lobby.start.button}.",
    ],
  },
  {
    id: "reset",
    heading: "A student forgot a password",
    paragraphs: [
      "Fifth Copy never asks for an email, so it cannot send a new password. Guests have no password, so they have nothing to reset.",
      "A teacher account has an extra docket in its waiting room: {label:lobby.reset.name}, {label:lobby.reset.tag}. Only the Fifth Copy team can mark an account as a teacher.",
      "You can issue a code only for a student who raced in one of your rooms.",
    ],
    steps: [
      "Type the student's username under {label:lobby.reset.student} and press {label:lobby.reset.issue}.",
      "The code has {n:resetCodeLength} characters and works once, for {n:resetCodeMinutes} minutes. Hand it over in private, never on the board.",
      "The student types it on the reset page, with their username and a new password.",
    ],
    links: ["reset"],
  },
];
