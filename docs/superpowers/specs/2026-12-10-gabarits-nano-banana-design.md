# Gabarits par Nano Banana 2 — design court

*10/12/2026, validé par Uriel en conversation : une photo maîtresse, puis recoloration.*

## Pourquoi

Un nouveau modèle textile (premier cas : polo Stanley Coaster STPM224, rune DTF sur le cœur) n'a pas de photos
d'atelier. Les photos « non portées » de Stanley/Stella existent dans toutes les couleurs, mais elles sont à plat,
sans volume : Uriel les trouve affreuses. On veut des gabarits IVY sans séance photo.

## Ce qu'on fait

Le geste habituel de l'atelier, automatisé : **on traite une première photo pour avoir le mockup, puis c'est ce
mockup qu'on décline en couleurs.**

1. **Sources** : les photos non portées Stanley/Stella du modèle, une par couleur et par face
   (Cloudinary `TechnicalNames/<VUE>_<RÉF>_<CODE>.jpg` ; la vue non portée reste à identifier).
2. **Maîtresse** : Nano Banana 2 (`gemini-3.1-flash-image`) redonne du volume à la photo d'une couleur
   (mannequin invisible, rendu des gabarits actuels ; une photo de gabarit existante sert de référence de style).
   Plusieurs essais, **Uriel choisit**. Rien ne continue sans son choix.
3. **Déclinaison par script, sans IA** (`teindre`, ajouté le 10/12 à la demande d'Uriel : « on génère juste une
   image, après on la modifie avec un script ») : en Lab, la lumière de la maîtresse (plis, ombres) reçoit la teinte
   mesurée au centre de la photo Stanley/Stella de chaque couleur. Forme identique par construction, gratuit.
   Essai du 10/12 sur les photos à plat : teintes justes (Burgundy, French Navy, Bottle Green, Red, Black) ;
   **la maîtresse doit être une couleur unie et claire à moyenne** (une maîtresse chinée, Heather Grey, transmet
   son chiné à toutes les couleurs) ; les couleurs très sombres perdent un peu de relief.
4. **Secours par IA** (`decliner`) pour une couleur que le script rend mal (chinés) : Nano Banana 2 reçoit la
   maîtresse et la photo de la couleur, ne change que la teinte ; la forme de la maîtresse est imposée et un
   recouvrement des silhouettes sous 97 % fait régénérer.
5. **Contrôle de teinte**, par Uriel : chaque déclinaison à côté de sa photo Stanley/Stella.
6. **Sortie** : PNG détourés nommés `<Modèle> <Couleur>.png` / `<Modèle> <Couleur> Verso.png`, puis `aligner.py`,
   puis dépôt dans IVY (Mockups → Gabarits) comme d'habitude.

## Contraintes

- **La forme ne bouge pas d'une couleur à l'autre** : un seul cadre d'impression et un seul point poitrine par face.
- **La teinte est celle du vrai vêtement** : pas de concession sur le textile, le client achète ce qu'il voit.
- L'IA n'est interdite que sur les illustrations vendues : un gabarit est une photo de support, permis.
- Clé `GEMINI_API_KEY` dans `.env.local` : créée par Uriel.

## Approches

- **Retenue — maîtresse puis recoloration** : une forme unique, un seul réglage IVY, un seul jugement de volume.
  Risque : une teinte ratée (chinés, Anthracite), d'où le contrôle de teinte.
- *Écartée — une génération par couleur* : chaque image aurait ses plis et sa silhouette ; le cadre commun ne tient
  plus, et `aligner.py` ne recale que la position.
- *Écartée — une photo blanche teintée par IVY* : mauvaises couleurs sombres.

## Hors champ

Photos portées, bouton dans IVY (un script d'abord, lancé par Claude), automatisation de la mise en ligne.

## Laissé au constructeur

- Script Python dans `scripts/gabarits/`, à côté de `aligner.py` (PIL et numpy déjà là) ; appel à l'API Gemini
  en HTTP simple, sans nouvelle dépendance si possible.
- Détourage : demander un fond uni à Nano Banana 2 et le retirer ; si ce n'est pas propre, un outil de détourage.
- Les prompts, le nombre d'essais de la maîtresse, la page qui montre les déclinaisons à Uriel.
