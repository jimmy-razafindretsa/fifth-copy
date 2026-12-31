import type { HelpDoc } from "./types";

/**
 * La FAQ de l'aide, en français (#1034). Premier des deux fichiers, mêmes identifiants, paragraphes et
 * éléments de liste que `faq.en.ts` (content.test.ts). Chaque réponse dit ce que le code livré fait (sources
 * dans le Contexte de la carte) : une étiquette citée est une référence `{label:}` au catalogue, un nombre
 * une constante `{n:}`, donc aucun chiffre n'est tapé ici. Les réponses sur la vie privée renvoient à
 * `/privacy`, sans la redire.
 */
export const faqFr: HelpDoc = [
  {
    id: "no-forgot-password",
    heading: "Pourquoi n'y a-t-il pas de lien « mot de passe oublié » ?",
    paragraphs: [
      "Fifth Copy ne te demande jamais ton courriel. Le site n'a donc aucune adresse où envoyer un nouveau mot de passe.",
      "Il y a deux façons de rentrer dans ton dossier. Ton code de récupération l'ouvre sur la page de récupération. Un enseignant peut aussi te donner un code de réinitialisation, que tu tapes sur la page de réinitialisation.",
      "Sans ton mot de passe, ton code de récupération ou un code de réinitialisation, ton dossier est perdu. Garde ton code de récupération sur papier, en lieu sûr.",
    ],
    links: ["recover", "reset"],
  },
  {
    id: "recovery-code",
    heading: "Comment fonctionne le code de récupération ?",
    paragraphs: [
      "Quand tu ouvres un dossier avec un nom d'utilisateur, le site te montre {n:recoveryWords} mots, une seule fois. Écris-les sur papier et garde-les en lieu sûr.",
      "Si tu oublies ton mot de passe, ouvre la page de récupération. Tape ton nom d'utilisateur et les {n:recoveryWords} mots, dans n'importe quel ordre, puis choisis un nouveau mot de passe.",
      "Après une récupération, ton ancien code ne marche plus et le site t'en montre un nouveau. Écris aussi le nouveau.",
      "La page qui montre le code le dit clairement : {label:auth.recovery.reveal.warning.title}. Personne d'autre n'en garde une copie.",
    ],
    links: ["recover"],
  },
  {
    id: "under-13",
    heading: "J'ai moins de {n:oauthMinAge} ans. Comment je me connecte ?",
    paragraphs: [
      "GitHub, Discord et Google sont pour les {n:oauthMinAge} ans et plus. Avant {n:oauthMinAge} ans, tu as deux autres façons d'entrer.",
      "Aucune des deux ne demande de courriel.",
    ],
    list: [
      "Un nom d'utilisateur : sur la page d'inscription, choisis un nom d'utilisateur et un mot de passe, puis appuie sur {label:auth.signUp.submit}. Tu reçois aussi un code de récupération.",
      "Un invité : appuie sur {label:auth.guest.cta} et cours tout de suite. Tes courses restent dans ce navigateur.",
    ],
    links: ["signUp"],
  },
  {
    id: "guest-merge",
    heading: "J'ai joué en invité. Qu'arrive-t-il à mes courses quand j'ouvre un dossier ?",
    paragraphs: [
      "En invité, tes courses et tes statistiques restent dans ce navigateur.",
      "Quand tu ouvres un dossier ou que tu te connectes dans le même navigateur, elles passent dans ton dossier. Un tampon montre alors combien de courses ont été reportées : {label:auth.merge.stamp}.",
      "Fais-le dans le navigateur où tu as couru. Un autre navigateur n'a aucune trace de tes courses d'invité.",
    ],
    links: ["privacy"],
  },
  {
    id: "phones",
    heading: "Pourquoi mon cellulaire peut-il seulement regarder ?",
    paragraphs: [
      "Une course se tape à un bureau, sur un vrai clavier. Un écran de {n:phoneMaxWidth} pixels de large ou moins reçoit la vue spectateur et jamais un bureau.",
      "Dans une salle d'attente, un cellulaire voit la ligne {label:lobby.phonesWatch}. Pour taper, entre depuis un ordinateur ou une tablette.",
      "À l'accueil, {label:landing.watch.label} ouvre une course à regarder avec son code de salle ou un lien de spectateur. Un hôte sur cellulaire garde les commandes de la salle et regarde la course.",
    ],
  },
  {
    id: "bots",
    heading: "C'est quoi, les bots ?",
    paragraphs: [
      "Les bots sont des dactylos que le site fait taper lui-même. Sur la liste, chacun porte l'étiquette {label:lobby.bot}.",
      "Chaque bot a un niveau, de {label:lobby.settings.botLevel.recruit} à {n:botSlowestWpm} mots par minute jusqu'à {label:lobby.settings.botLevel.major} à {n:botFastestWpm} mots par minute.",
      "Dans une course rapide, les bots prennent les places vides, donc la salle n'est jamais vide. {label:landing.entries.practise} ouvre une course privée déjà garnie de bots.",
      "Un hôte ajoute des bots dans les réglages de la course, jusqu'à {n:maxBots} par salle. Un bot ne devient jamais l'hôte.",
    ],
    links: ["welcome"],
  },
];
