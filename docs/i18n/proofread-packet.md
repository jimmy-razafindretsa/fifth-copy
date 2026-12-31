# Proofread packet: Fifth Copy copy, fr and en

Card #382 made the agent first pass. Card #1037 is the human sign-off: one Quebec French reviewer and one English reviewer read this packet, answer the questions and approve the copy.

- **Voice** comes from design bible section 2 (`docs/design/bible/FIFTH_COPY_DESIGN_BIBLE.md`). It is deadpan ministry paperwork, never sarcastic toward the player, never edgy, never violent. Labels and buttons are in ALL CAPS; body text is in sentence case. French is Québec French and says "tu" to the player.
- **Canonical strings** are the strings in the bible's section 2 table. They are fixed and out of review. `src/i18n/voice.test.ts` pins them.
- **What the agent fixed:** only clear errors. These are spelling, grammar, agreement, a wrong or non-Quebec term, a "vous" that addresses the player, and a meaning that differs between fr and en. Each fix is listed in "Fixes applied". A matter of taste was not changed; it became a question.
- **What this packet does not cover:** the race texts corpus (`docs/texts/`, `src/features/texts/`), code comments and docs.
- **How to answer:** reply on #1037 with the question number and your choice, for example `Q-04: s'exercer`. The "Reviewer" line under each question says who answers it. "both" means the two reviewers agree on one answer.
- **Where the strings are:** catalog keys (`landing.pitch`) are in `src/i18n/en.ts` and `src/i18n/fr.ts`. Content paths are the files named in the table.

## String areas

The word counts are what a reader reads. A quoted UI label counts as one word, a number as one, and a fill placeholder (`{name}`) as none. The counts were taken when this packet was written and drift as copy changes.

Each of the four checks has a status:

- `ok`: no change and no question.
- `fixed`: at least one clear error was fixed, see "Fixes applied".
- `question`: an open question remains, see "Questions for the reviewers".

The four checks are:

- **Accuracy:** spelling, grammar, terms.
- **Tone:** the bible 2 voice, "tu".
- **Age 12-17:** suitable for students aged 12 to 17.
- **FR/EN meaning:** both languages say the same thing.

| Area | Path | Words FR | Words EN | Accuracy | Tone | Age 12-17 | FR/EN meaning |
|---|---|---|---|---|---|---|---|
| catalog: brand | src/i18n/{en,fr}.ts | 8 | 8 | ok | ok | ok | ok |
| catalog: meta | src/i18n/{en,fr}.ts | 33 | 25 | ok | ok | ok | ok |
| catalog: header | src/i18n/{en,fr}.ts | 16 | 18 | ok | ok | ok | ok |
| catalog: landing | src/i18n/{en,fr}.ts | 821 | 753 | question | fixed | question | fixed |
| catalog: system | src/i18n/{en,fr}.ts | 75 | 72 | ok | question | question | ok |
| catalog: privacy | src/i18n/{en,fr}.ts | 59 | 55 | ok | ok | ok | ok |
| catalog: help | src/i18n/{en,fr}.ts | 197 | 188 | ok | question | ok | ok |
| catalog: guide | src/i18n/{en,fr}.ts | 267 | 245 | ok | ok | ok | ok |
| catalog: invite | src/i18n/{en,fr}.ts | 36 | 36 | question | ok | ok | fixed |
| catalog: lobby | src/i18n/{en,fr}.ts | 501 | 483 | question | question | ok | ok |
| catalog: race | src/i18n/{en,fr}.ts | 818 | 778 | fixed | question | question | fixed |
| catalog: results | src/i18n/{en,fr}.ts | 362 | 341 | ok | ok | ok | ok |
| catalog: settings | src/i18n/{en,fr}.ts | 484 | 451 | fixed | ok | ok | ok |
| catalog: auth | src/i18n/{en,fr}.ts | 829 | 752 | question | question | ok | ok |
| catalog: profile | src/i18n/{en,fr}.ts | 1043 | 964 | ok | ok | ok | question |
| catalog: home | src/i18n/{en,fr}.ts | 130 | 124 | question | ok | ok | ok |
| catalog: locker | src/i18n/{en,fr}.ts | 129 | 128 | question | ok | ok | ok |
| content: help/faq | src/features/help/content/faq.{fr,en}.ts | 518 | 472 | ok | ok | ok | ok |
| content: help/teachers | src/features/help/content/teachers.{fr,en}.ts | 871 | 807 | question | question | ok | ok |
| content: help/first-race | src/features/help/content/first-race.{fr,en}.ts | 166 | 154 | question | ok | ok | ok |
| content: privacy | src/features/privacy/content/privacy.{fr,en}.ts | 1025 | 958 | question | ok | ok | ok |
| content: terms | src/features/privacy/content/terms.{fr,en}.ts | 724 | 640 | question | ok | ok | ok |
| content: guide | src/features/guide/content.ts | 0 | 0 | ok | ok | ok | ok |
| list: guest words | src/features/identity/guest/words.ts | 68 | 68 | ok | ok | question | ok |
| list: bot names | packages/engine/src/bots/names.ts | 64 | 64 | ok | ok | ok | ok |

`content: guide` holds key data and source URLs only. It has no prose, and the data is the same in both languages. The guide's words are in the `catalog: guide` row.

## Fixes applied

The reason starts with its kind of error: spelling, grammar, agreement, term, vous or meaning.

| Key or path | Language | Before | After | Reason |
|---|---|---|---|---|
| `landing.pitch` | fr | `Trente bureaux. Un seul message. Tout le monde tape la même copie, et la plus rapide et la plus propre remporte la médaille.` | `Trente bureaux. Un seul message. Tout le monde tape la même copie, et la copie la plus rapide et sans faute remporte la médaille.` | meaning: EN says "the fastest clean copy", the fastest among the clean ones. "La plus rapide et la plus propre" asks for the cleanest too. The new wording matches `meta.description`. |
| `landing.watch.invalid` | fr | `Entrez un code comme KGB-4821 ou collez un lien de spectateur` | `Entre un code comme KGB-4821 ou colle un lien de spectateur` | vous: the imperative addressed the player as "vous". The rest of the site, including `landing.errors.invalidFormat`, says "tu". |
| `invite.refused.home` | fr | `AU RAPPORT À TON BUREAU` | `PRÉSENTE-TOI À TON BUREAU` | meaning: the EN is "REPORT TO YOUR DESK", which is the canonical Final CTA (bible 2: PRÉSENTE-TOI À TON BUREAU). Every other place uses that French. "Au rapport" reads as "report in". |
| `race.didYouKnow.2` | fr | `Pose tes doigts sur la rangée de repos : A S D F et J K L M.` | `Pose tes doigts sur la rangée de repos : A S D F et J K L ;.` | term: M is the home row of the France AZERTY keyboard. On Québec keyboards (Canadian Multilingual Standard, Canadian French), and in the EN line, the key is ;. |
| `race.presence.backToLobby` | fr | `RETOUR AU VESTIAIRE` | `RETOUR À LA SALLE D'ATTENTE` | meaning: the link opens the waiting room (`/lobby/<code>`, EN "BACK TO THE LOBBY"). "Vestiaire" is the clerk's locker. |
| `settings.layoutPrompt.body` | fr | `Choisis celui sur lequel tu tapes, pour que ta carte de chaleur marque les bonnes touches. Tu pourras le changer dans les Réglages.` | `Choisis celui sur lequel tu tapes, pour que ta carte des fautes marque les bonnes touches. Tu pourras le changer dans les Réglages.` | term: the results page labels the heatmap CARTE DES FAUTES (`results.personal.heatmap.title`). "Carte de chaleur" names nothing on screen. |

There are no English fixes: the English pass found no clear error, only the questions below.

## Questions for the reviewers

### Q-01 · "Kid" on the 404 page
- Reviewer: both
- Where: `system.notFound.title`
- EN: "ARE YOU LOST, KID?"
- FR: "T'ES PERDU, LE JEUNE ?"
- Choice: Keep it, or soften it? "Kid" and "le jeune" may read as talking down to a 17-year-old. The French also takes the masculine "perdu". Suggestion: "ARE YOU LOST, COMRADE?" / "TU T'ES PERDU, CAMARADE ?".

### Q-02 · Masculine agreement for the player
- Reviewer: French
- Where: `lobby.raceInProgress`, `race.waiting.briefing.rules.5`, `race.stuckHint.stuck`, `auth.errors.alreadySignedIn`, `src/features/help/content/teachers.fr.ts` ("le dactylo")
- EN: "RACE IN PROGRESS · YOU ARE SEATED WHEN IT ENDS"
- FR: "COURSE EN COURS · TU SERAS PLACÉ À LA FIN"
- Choice: Keep the masculine generic (PLACÉ, renvoyé, BLOQUÉ, connecté, le dactylo)? Or reword where it is cheap so it does not agree with the reader (for example "TA PLACE T'ATTEND À LA FIN")? Or use a double form ("l'enseignant ou l'enseignante", as `terms` already does)?

### Q-03 · PARTEZ addresses the room as "vous"
- Reviewer: French
- Where: `race.countdown.go`
- EN: "GO"
- FR: "PARTEZ"
- Choice: Keep "PARTEZ", the classic start call to every racer at once? Or use a "tu" form or no verb ("GO", "C'EST PARTI")? The voice test allows it by name until you answer.

### Q-04 · "Pratiquer" in the sense of "practise"
- Reviewer: French
- Where: `lobby.settings.labels.practiceLetters`, `lobby.settings.form.errors.too-many-letters`, `lobby.settings.form.errors.letters`, `landing.how.steps.2.body`, `src/features/help/content/teachers.fr.ts`
- EN: "PRACTICE LETTERS"
- FR: "LETTRES À PRATIQUER"
- Choice: Keep "pratiquer", which is common in Québec but is a criticized anglicism in this sense? Or use "s'exercer", "travailler" or "LETTRES À TRAVAILLER"?

### Q-05 · Anglicisms on the landing page
- Reviewer: French
- Where: `landing.history.cards.0.title`, `landing.how.steps.2.body`
- EN: "THE TYPING POOL"
- FR: "LE POOL DE DACTYLOS"
- Choice: Keep "pool" and "Le top 3" as period and game flavour? Or use "LE SERVICE DE DACTYLOGRAPHIE" and "Les trois premiers montent sur le podium"?

### Q-06 · The ministry's name
- Reviewer: French
- Where: `invite.kicker`, `race.codeGate.kicker`
- EN: "MINISTRY OF TYPING · INVITATION"
- FR: "MINISTÈRE DE LA DACTYLOGRAPHIE · INVITATION"
- Choice: These two kickers say DACTYLOGRAPHIE; every other kicker says "MINISTÈRE DE LA DACTYLO". Should all of them say one name, and which one?

### Q-07 · "Salon" for the waiting room
- Reviewer: French
- Where: `src/features/privacy/content/privacy.fr.ts`, `src/features/privacy/content/terms.fr.ts`
- EN: "Your typist name helps players tell each other apart in a lobby."
- FR: "Ton nom de dactylo aide les joueurs à se reconnaître dans un salon."
- Choice: The screens call the lobby "SALLE D'ATTENTE"; the privacy and terms text says "salon". Should the legal text use the screen's word?

### Q-08 · "Téléphone" or "cellulaire"
- Reviewer: French
- Where: `src/features/help/content/teachers.fr.ts`
- EN: "Phones only watch. On a phone, the code or a watch link opens the spectator screen, not a desk."
- FR: "Les téléphones regardent seulement. Sur un téléphone, le code ou un lien spectateur ouvre l'écran spectateur, pas un bureau."
- Choice: The catalog, the FAQ and the first-race page say "cellulaire"; the teachers' page says "téléphone". Should it be one word everywhere?

### Q-09 · "En révision" or "en vérification"
- Reviewer: French
- Where: `src/features/privacy/content/terms.fr.ts`, `results.podium.underReview`
- EN: "Type every key yourself. The server checks speed and rhythm, and a race that looks automated is marked as under review."
- FR: "Tape chaque touche toi-même. Le serveur vérifie la vitesse et le rythme, et une course qui semble automatisée est mise en révision."
- Choice: The results screen stamps a flagged race "EN VÉRIFICATION"; the rules say "mise en révision". Should both use one term?

### Q-10 · "Tu" for teachers
- Reviewer: French
- Where: `help.fileNames.teachers.line`, `src/features/help/content/teachers.fr.ts`
- EN: "How to host a typing race for your class."
- FR: "Comment tenir une course de dactylo pour ta classe."
- Choice: The teachers' help page says "tu" to the teacher, as the whole site does (the voice test forbids "vous"). Is that acceptable for teachers in Québec schools, or should the teachers' page alone get an exception for "vous"?

### Q-11 · The Smoke Break card and the Major's smoking
- Reviewer: both
- Where: `race.sabotageTray.cards.smoke-break.name`, `race.didYouKnow.3`, `landing.story.p3`
- EN: "SMOKE BREAK"
- FR: "PAUSE CIGARETTE"
- Choice: Bible 2 says period details such as papirosa smoke are set dressing only, never a reward or an instruction to students. A sabotage card named for a cigarette break is something students earn and play. The bible itself names the card (section 7, Sabotage tray: "set dressing wording, never a joke"). Keep the name, since the card blurs the text and its 3D effect is a paper ball, with no one shown smoking? Or ask for a rename (for example "COFFEE BREAK" / "PAUSE CAFÉ")? A rename changes the bible, so it needs its own card.

### Q-12 · The word DELETE in French
- Reviewer: French
- Where: `settings.delete.confirmGuest`, `src/features/privacy/content/privacy.fr.ts`
- EN: "TYPE DELETE TO CONFIRM"
- FR: "TAPE DELETE POUR CONFIRMER"
- Choice: A French guest must type the English word DELETE to delete their data. Keep it, or ask for a French word (SUPPRIMER)? The word is a code constant, so a change needs its own card.

### Q-13 · Guest word "Noyer"
- Reviewer: French
- Where: `src/features/identity/guest/words.ts`
- EN: "Walnut"
- FR: "Noyer"
- Choice: "Noyer" is the walnut tree, but it is also the verb "to drown", so a name like "Camarade Noyer-482" can read badly. Keep it, or replace it (for example "Noisetier")?

### Q-14 · "Union des artistes"
- Reviewer: French
- Where: `locker.subs.hat.beret`
- EN: "ARTIST UNION"
- FR: "UNION DES ARTISTES"
- Choice: In Québec, "Union des artistes" is the name of a real union. Keep the nod, or use a neutral line (for example "SYNDICAT DES ARTISTES" or "ATELIER D'ARTISTE")?

### Q-15 · Round glasses: wire or brass
- Reviewer: both
- Where: `landing.clerk.items.glasses.round`, `locker.subs.glasses.round`
- EN: "Round wire"
- FR: "Rondes en laiton"
- Choice: EN says "wire" and FR says brass ("laiton"); the locker line says "BRASS FRAME" / "MONTURE LAITON". Should EN become "Round brass", or FR become "Rondes en fil métallique"?

### Q-16 · Two words each for "unassigned" and "locker"
- Reviewer: French
- Where: `landing.clerk.unassigned`, `locker.unassigned`, `home.entries.clerk.description`, `locker.crumb`
- EN: "UNASSIGNED"
- FR: "NON ASSIGNÉ"
- Choice: The landing page says "NON ASSIGNÉ" and the locker says "NON AFFECTÉ". The locker is "LE VESTIAIRE" in the crumb and footer, but the home menu says "Ouvre ton casier". Should each be one word, and which?

### Q-17 · "Robots" or "bots"
- Reviewer: French
- Where: `home.entries.practice.description`
- EN: "A private room against the bots, at your own pace."
- FR: "Une salle privée contre les robots, à ton rythme."
- Choice: Every other French string says "bots", including the BOT tag. Should this line say "les bots" too?

### Q-18 · "Images a second"
- Reviewer: English
- Where: `race.sceneDrop.benchmark-low`, `race.sceneDrop.frame-budget`
- EN: "Your computer drew {fps} images a second in the room test, too few even at the lowest quality."
- FR: "Ton ordinateur a dessiné {fps} images par seconde au test de la salle, trop peu même en qualité minimale."
- Choice: Keep "images a second" (plain words for students), or use the usual "frames per second"?

### Q-19 · Capital letters on "Personnel file" and "Dawn report"
- Reviewer: English
- Where: `race.didYouKnow.8`, `auth.merge.sentence.other`, `home.entries.file.description`, `src/features/help/content/first-race.en.ts`
- EN: "Your best and average speeds are filed in your Personnel file after each race."
- FR: "Tes meilleures vitesses et ta moyenne sont classées dans ton dossier après chaque course."
- Choice: Inside sentences, EN writes "Personnel file" and "Dawn report" with a capital letter, as names of screens; FR writes them in lower case. Keep the capitals as screen names, or use lower case?

### Q-20 · "Québec" in English
- Reviewer: English
- Where: `landing.footer.copyright`, `src/features/privacy/content/privacy.en.ts`
- EN: "© 2026 Fifth Copy · Built by Aegis Corp. · Made in Québec"
- FR: "© 2026 Fifth Copy · Conçu par Aegis Corp. · Fait au Québec"
- Choice: Keep the accent in English ("Québec", the official form), or write "Quebec", the usual English spelling?

### Q-21 · "Plus lentes qu'elles en ont l'air"
- Reviewer: French
- Where: `race.didYouKnow.6`
- EN: "Type in a steady rhythm. Bursts followed by stops are slower than they feel."
- FR: "Tape à un rythme régulier. Les rafales suivies d'arrêts sont plus lentes qu'elles en ont l'air."
- Choice: Keep it, or use the written form "qu'elles n'en ont l'air", or "qu'on le croit"?

### Q-22 · "TOUT" for "ALL TIME"
- Reviewer: French
- Where: `profile.service.kicker`
- EN: "GENERAL REPORT · ALL TIME"
- FR: "RAPPORT GÉNÉRAL · TOUT"
- Choice: Bible 14.3 writes this kicker as "RAPPORT GÉNÉRAL · TOUT", the period label of the Personnel file. Keep "TOUT", which reads as a filter label, or ask for "DEPUIS LE DÉBUT" or "DE TOUS LES TEMPS"? A change also changes the bible text.
