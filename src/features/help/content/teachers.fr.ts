import type { HelpDoc } from "./types";

/**
 * Guide de l'hôte pour l'enseignant, en français (#395). Premier dans les fichiers, mêmes ids, étapes,
 * paragraphes et éléments de liste que `teachers.en.ts` (content.test.ts). Français du Québec, au « tu »
 * (bible 2), aussi pour l'enseignant. Chaque fait vient du code livré ; une étiquette d'interface citée
 * est une référence `{label:}` au catalogue et un nombre une constante `{n:}` : aucun chiffre tapé ici.
 */
export const teachersFr: HelpDoc = [
  {
    id: "one-minute",
    heading: "La course en une minute",
    paragraphs: [
      "Lis cette partie et tu peux lancer une course. Les sections suivantes sont des détails que tu peux sauter.",
    ],
    steps: [
      "À un ordinateur, ouvre l'accueil et appuie sur {label:landing.actions.createPrivateRace}. Te voilà l'hôte d'une nouvelle salle d'attente.",
      "Le code de la salle est en tête de la fiche de la salle, comme {label:landing.actions.codePlaceholder}. Écris-le au tableau, ou appuie sur {label:lobby.invite.copy} dans la rangée {label:lobby.invite.label}.",
      "Les élèves ouvrent l'accueil à leur propre ordinateur. Ils tapent le code sous {label:landing.actions.joinWithCode} et appuient sur {label:landing.actions.join}.",
      "Pour le grand écran, appuie sur {label:lobby.watchLinks.newLink} et ouvre ce lien sur l'ordinateur du projecteur. Il montre la course, jamais le code de la salle.",
      "Vérifie les rangées du {label:lobby.settings.name}, ou garde-les telles quelles. Appuie sur {label:lobby.settings.form.addBot} si tu veux des bots dans la course.",
      "Quand la classe est sur la liste, appuie sur {label:lobby.start.button}. Tant que la salle a moins de {n:minTypists} dactylos, le bouton affiche {label:lobby.start.needTwo}.",
    ],
    links: ["welcome", "firstRace"],
  },
  {
    id: "projector",
    heading: "Le projecteur",
    paragraphs: [
      "Dans la rangée {label:lobby.watchLinks.label}, appuie sur {label:lobby.watchLinks.newLink}, puis sur {label:lobby.watchLinks.copy}. Ouvre le lien dans le navigateur de l'ordinateur branché au grand écran.",
      "Le lien ouvre la vue projecteur : la salle en anneau vue d'en haut et le classement {label:race.projector.top}. Elle ne montre jamais le code de la salle, alors personne ne peut entrer à partir du mur.",
      "Le même lien sert encore pour la même salle. Un téléphone qui l'ouvre reçoit plutôt l'écran spectateur du téléphone.",
      "Règle {label:lobby.settings.labels.hostWatches} sur {label:lobby.settings.hostWatches.watches} si tu ne tapes pas. Tu suis alors la course sans bureau, et chaque bureau va à un élève.",
    ],
  },
  {
    id: "invite",
    heading: "Inviter la classe",
    paragraphs: [
      "Les élèves entrent avec le code de la salle. À l'accueil, ils le tapent sous {label:landing.actions.joinWithCode} et appuient sur {label:landing.actions.join}.",
      "Pour un seul élève, appuie sur {label:lobby.links.newLink} dans la rangée {label:lobby.links.label} et envoie-lui le lien. Chaque lien donne un seul bureau et ne sert qu'une fois.",
      "Les élèves n'ont besoin ni d'un compte ni d'un courriel. Un élève sans compte joue comme invité, avec un nom tiré au hasard.",
      "Les téléphones regardent seulement. Sur un téléphone, le code ou un lien spectateur ouvre l'écran spectateur, pas un bureau.",
    ],
  },
  {
    id: "settings",
    heading: "Les réglages de la course",
    paragraphs: [
      "La fiche {label:lobby.settings.name} contient les réglages. Comme hôte, tu modifies chaque rangée sur place pendant que la salle attend. Une course garde les réglages de son départ.",
    ],
    list: [
      "{label:lobby.settings.labels.language} : la langue du texte à taper. Elle ne change pas la langue du site.",
      "{label:lobby.settings.labels.textType} : {label:lobby.settings.textType.sentences}, {label:lobby.settings.textType.words} ou {label:lobby.settings.textType.special-characters}.",
      "{label:lobby.settings.labels.wordCount} et {label:lobby.settings.labels.timerS} : la longueur du texte, et une limite de temps si tu en veux une.",
      "{label:lobby.settings.labels.difficulty} : {label:lobby.settings.difficulty.easy}, {label:lobby.settings.difficulty.normal}, {label:lobby.settings.difficulty.hard}, ou {label:lobby.settings.difficulty.custom} pour choisir toi-même la longueur des mots, les lettres rares et la ponctuation.",
      "{label:lobby.settings.labels.practiceLetters} : les lettres que tu veux faire pratiquer à la classe.",
      "{label:lobby.settings.labels.errorMode} : avec {label:lobby.settings.errorMode.continue}, une mauvaise touche compte comme une faute et le dactylo avance. Avec {label:lobby.settings.errorMode.block}, le curseur attend sur la lettre jusqu'à la bonne touche.",
      "{label:lobby.settings.labels.backspace} : si les dactylos peuvent effacer. Ce réglage compte seulement avec {label:lobby.settings.errorMode.continue}.",
      "{label:lobby.settings.labels.bonuses} : les cartes de sabotage. Elles vont aux dactylos derrière le premier.",
      "{label:lobby.settings.labels.lobbyType} : garde {label:lobby.settings.lobbyType.private} pour une classe. Une salle {label:lobby.settings.lobbyType.public} paraît sous {label:landing.rooms.title} pour tout le monde, et démarre toute seule.",
    ],
  },
  {
    id: "bots",
    heading: "Les bots",
    paragraphs: [
      "Les bots prennent les bureaux vides et tapent à une vitesse fixe. Dans la rangée {label:lobby.settings.labels.bots}, appuie sur {label:lobby.settings.form.addBot}, puis choisis le niveau du bot.",
      "Chaque bot a son propre niveau, de {label:lobby.settings.botLevel.recruit} à {label:lobby.settings.botLevel.major}. La rangée montre la vitesse de chaque bot en mots par minute.",
      "Une salle accueille jusqu'à {n:maxBots} bots. Sur la liste, un bot porte l'étiquette {label:lobby.bot}.",
      "Les bots comptent comme dactylos pour {label:lobby.start.button}, alors une course d'essai n'a besoin d'aucun élève.",
      "Un bot part par les réglages de la course : appuie sur {label:lobby.settings.form.remove} sur sa ligne dans la rangée {label:lobby.settings.labels.bots}.",
    ],
  },
  {
    id: "remove",
    heading: "Retirer un dactylo",
    paragraphs: [
      "Sur la ligne d'un élève dans la liste, appuie sur {label:lobby.remove.button}, puis sur {label:lobby.remove.confirm}. L'élève quitte la salle, et son dossier reste intact.",
      "Tu peux retirer un dactylo seulement entre les courses, jamais pendant une course. Tu ne peux pas te retirer toi-même.",
      "La liste n'a pas de bouton pour retirer un bot. Un bot part par les réglages de la course.",
    ],
  },
  {
    id: "handover",
    heading: "Quand l'hôte s'en va",
    paragraphs: [
      "Un rechargement, ou une courte coupure de la ligne, te garde hôte.",
      "Si tu fermes la page sans revenir, le rôle d'hôte passe à l'humain entré le premier dans la salle. Il ne va jamais à un bot.",
      "Tout le monde voit un tampon avec le nom du nouvel hôte. Le nouvel hôte peut changer les réglages et appuyer sur {label:lobby.start.button}.",
    ],
  },
  {
    id: "reset",
    heading: "Un élève a oublié son mot de passe",
    paragraphs: [
      "Fifth Copy ne demande jamais de courriel, alors il ne peut pas envoyer de nouveau mot de passe. Les invités n'ont pas de mot de passe, alors ils n'ont rien à réinitialiser.",
      "Un compte d'enseignant a une fiche de plus dans sa salle d'attente : {label:lobby.reset.name}, {label:lobby.reset.tag}. Seule l'équipe de Fifth Copy peut marquer un compte comme enseignant.",
      "Tu peux émettre un code seulement pour un élève qui a couru dans une de tes salles.",
    ],
    steps: [
      "Tape le nom d'utilisateur de l'élève sous {label:lobby.reset.student} et appuie sur {label:lobby.reset.issue}.",
      "Le code a {n:resetCodeLength} caractères et sert une fois, pendant {n:resetCodeMinutes} minutes. Remets-le en privé, jamais au tableau.",
      "L'élève le tape sur la page de réinitialisation, avec son nom d'utilisateur et un nouveau mot de passe.",
    ],
    links: ["reset"],
  },
];
