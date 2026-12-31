import type { HelpDoc } from "./types";

/**
 * Ta première course, en français (#1036, `/help/first-race`) : ce qu'un dactylo de 12 à 17 ans doit savoir
 * avant sa première course, assez court pour se lire au projecteur en moins d'une minute. Premier fichier,
 * avant `first-race.en.ts` : mêmes ids, étapes et paragraphes (content.test.ts). Chaque fait vient du code
 * livré ; une étiquette de l'interface est une référence `{label:}` au catalogue, jamais retapée, et le
 * texte ne contient aucun chiffre.
 */
export const firstRaceFr: HelpDoc = [
  {
    id: "join",
    heading: "Entre dans la course",
    paragraphs: [],
    steps: [
      "À un ordinateur, ouvre l'accueil de Fifth Copy.",
      "Sous {label:landing.actions.joinWithCode}, tape le code de la salle écrit au tableau, comme {label:landing.actions.codePlaceholder}. Puis appuie sur {label:landing.actions.join}.",
      "Tu n'as besoin ni d'un compte ni d'un courriel. Sans compte, tu cours en invité, avec un nom tiré au hasard.",
      "Ton bureau t'attend dans la salle. Il affiche {label:lobby.waitingForHost} jusqu'au départ.",
    ],
  },
  {
    id: "countdown",
    heading: "Le compte à rebours",
    paragraphs: [
      "Quand l'hôte appuie sur {label:lobby.start.button}, chaque écran compte à rebours jusqu'au signal {label:race.countdown.go}.",
      "Les touches tapées avant {label:race.countdown.go} ne comptent pas. Attends le signal, puis tape le texte avec soin.",
    ],
  },
  {
    id: "results",
    heading: "Tes résultats",
    paragraphs: [
      "Après la course, le rapport de l'aube montre ta place, tes {label:results.podium.wpm} et ta {label:results.podium.accuracy}.",
      "Les {label:results.podium.wpm}, c'est ta vitesse en mots par minute. Sous {label:results.personal.tip.tag}, tu reçois une chose à travailler à la prochaine course.",
    ],
  },
  {
    id: "phones",
    heading: "Les cellulaires regardent",
    paragraphs: [
      "Sur un cellulaire, tu suis la course et le classement, mais tu ne tapes jamais. Tape à un ordinateur, avec un vrai clavier.",
      "La salle d'attente le dit aussi : {label:lobby.phonesWatch}.",
    ],
  },
];
