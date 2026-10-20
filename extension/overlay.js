/* =========================================================================
   OVERLAY TALENTS — logique

   Deux sources possibles, choisies automatiquement :
   - dans le lecteur Twitch, les messages PubSub relayés par l'EBS ;
   - hors Twitch (test local), le serveur local, interrogé toutes les secondes.

   Le message transporte des identifiants bruts ("WizardAetherWalker") parce
   que le PubSub de Twitch plafonne à 5 Ko. C'est ici qu'on les traduit, avec
   extension/talents.json, généré depuis EOWEA BUILDS.

   Le retard est la pièce délicate : le flux Twitch a 10 à 20 secondes de
   décalage sur la partie. Sans tampon, le viewer verrait un talent apparaître
   dans le tableau avant que le joueur ne le prenne à l'écran.
   ========================================================================= */
'use strict';

const LARGEUR_LARGE = 1010; // Les deux équipes côte à côte.
const LARGEUR_ETROITE = 560; // Une seule équipe, sur un petit lecteur.
const SEUIL_ETROIT = 0.62; // En deçà, les icônes deviennent illisibles.
const PALIERS = [1, 4, 7, 10, 13, 16, 20];

const $ = (sel) => document.querySelector(sel);

/* NFD sépare la lettre de son accent, qu'on retire ensuite : sans ça
   « Rejuvenescência » devenait « rejuvenescncia » — les lettres accentuées
   n'étant pas dans [a-z] — et ne correspondait plus à l'identifiant du jeu,
   « LucioAmpItUpRejuvenescencia ». */
const aplatir = (s) => String(s || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]/gi, '').toLowerCase();

/* talents.json porte les deux langues pour chaque héros et chaque talent.
   LANGUE et texteDe() viennent de langue.js, chargé juste avant ce script.
   Le repli sur l'anglais est écrit ici aussi : une entrée incomplète dans la
   table doit laisser un nom lisible, pas une case vide. */
const enLangue = (entree) => (entree && (entree[LANGUE] || entree.en)) || '';

/* Le panneau et la superposition partagent tout sauf leur cadre : l'un est
   toujours visible dans 318 px imposes par Twitch, l'autre s'ouvre au clic
   par-dessus la video et se met a l'echelle du lecteur. */
const MODE_PANNEAU = document.body.dataset.mode === 'panneau';

const cadre = $('.cadre');
const tableau = $('#tableau');
const boutonOuvrir = $('#ouvrir');

let table = null; // talents.json
let indexHeros = new Map(); // alias -> identifiant BUILDS
let equipeAffichee = 1; // Sur petit lecteur, l'équipe visible.

/* =========================================================================
   LA TABLE DES TALENTS
   ========================================================================= */

/* D'où vient la table.

   Depuis la 0.0.2, la table vit sur GitHub Pages (REGLAGES.donnees), pour
   qu'une correction de BUILDS ou un patch du jeu arrive chez les viewers en
   un commit, au lieu d'attendre un examen de Twitch. Ce ne sont que des
   données — noms, paliers, icônes, descriptions — jamais du code.

   Une table qui pilote une extension en ligne peut aussi la casser pour tout
   le monde d'un coup. D'où trois garde-fous : un délai court, une
   vérification de forme avant tout usage, et la copie embarquée dans
   l'archive, celle que Twitch a examinée, comme repli permanent. */

/* À incrémenter avec FORMAT dans outils/generer-talents.js si la forme des
   fichiers change : les versions déjà publiées refuseront alors la table
   distante, et liront leur copie embarquée plutôt qu'un fichier inconnu. */
const FORMAT_DONNEES = 1;

/* La table distante doit arriver vite : passé ce délai, la copie embarquée
   sert, et le viewer n'attend pas GitHub. */
const DELAI_DISTANT = 2500;

/* En production, Twitch sert l'extension depuis <client-id>.ext-twitch.tv.
   Ailleurs — serveur local, page ouverte à la main — on lit la copie
   embarquée : c'est celle qu'on est en train de modifier, alors que la table
   publiée est celle du dernier commit. ?donnees=distantes force le chemin de
   production, pour l'éprouver hors de Twitch ; Twitch ne passe jamais ce
   paramètre. */
const DONNEES_DISTANTES = window.location.hostname.endsWith('.ext-twitch.tv')
  || new URLSearchParams(window.location.search).get('donnees') === 'distantes';

let sourceDonnees = 'embarquee';

async function lireJson(url, delai) {
  const arret = new AbortController();
  const minuterie = delai ? setTimeout(() => arret.abort(), delai) : null;
  try {
    const reponse = await fetch(url, { signal: arret.signal });
    if (!reponse.ok) throw new Error(`${url} : HTTP ${reponse.status}`);
    return await reponse.json();
  } finally {
    if (minuterie) clearTimeout(minuterie);
  }
}

/* Tout ce que le code lit dans la table, vérifié avant d'y toucher. Un
   fichier distant mal formé doit renvoyer à la copie embarquée, pas faire
   planter le tableau. La base des images est imposée : elle doit rester le
   domaine déclaré à Twitch pour cette version. */
function tableValide(t) {
  if (!t || t.format !== FORMAT_DONNEES || typeof t.empreinte !== 'string') return false;
  if (t.base !== window.REGLAGES.images) return false;
  if (typeof t.prefixeIcone !== 'string' || typeof t.prefixePortrait !== 'string') return false;
  if (!t.heros || typeof t.heros !== 'object') return false;
  const heros = Object.values(t.heros);
  return heros.length > 0 && heros.every((h) => (
    h && h.nom && Array.isArray(h.alias) && Array.isArray(h.talents)
    && h.talents.every((x) => x && typeof x.en === 'string' && Number.isInteger(x.niveau))
  ));
}

async function chargerTable() {
  let distante = null;
  if (DONNEES_DISTANTES) {
    try {
      distante = await lireJson(window.REGLAGES.donnees + 'talents.json', DELAI_DISTANT);
      if (!tableValide(distante)) {
        console.warn('remote talent table rejected: unexpected shape, using the bundled copy');
        distante = null;
      }
    } catch (erreur) {
      console.warn(`remote talent table unavailable (${erreur.message}): using the bundled copy`);
    }
  }
  table = distante || await lireJson('talents.json');
  sourceDonnees = distante ? 'distante' : 'embarquee';

  /* Le nom propre d'un héros l'emporte sur l'alias d'un autre. « gall » est
     l'identifiant de Gall, et aussi un alias de Cho'Gall : le premier inscrit
     gagnait, donc les talents de Gall étaient cherchés dans l'arbre de Cho,
     où l'on finissait par trouver une icône — fausse. */
  for (const id of Object.keys(table.heros)) indexHeros.set(id, id);
  for (const [id, hero] of Object.entries(table.heros)) {
    for (const alias of hero.alias) if (!indexHeros.has(alias)) indexHeros.set(alias, id);
  }

  /* Chaque talent retient son héros et son rang : c'est par là qu'on ira
     chercher sa description dans l'autre fichier, sans l'y répéter. Posé en
     mémoire au chargement, jamais transmis. */
  for (const [id, hero] of Object.entries(table.heros)) {
    hero.talents.forEach((talent, rang) => {
      talent.h = id;
      talent.rang = rang;
    });
  }
}

/* =========================================================================
   LES DESCRIPTIONS

   Elles pèsent les deux tiers de la table et ne servent qu'à l'infobulle.
   Les charger d'entrée mettait la page mobile à 3,3 s sur un téléphone à
   500 Kb/s, au-dessus des 3 s que Twitch demande (règle 3.3). Elles sont donc
   dans descriptions.json, qu'on ne va chercher qu'au premier survol — un
   viewer qui ne survole rien ne le télécharge jamais.

   descriptions[heros][rang] suit l'ordre de talents.json, que generer-talents
   écrit d'une seule passe : pas de clé répétée, pas d'identifiant à inventer.
   ========================================================================= */

let descriptions = null;
let chargementDescriptions = null;

function chargerDescriptions() {
  if (chargementDescriptions) return chargementDescriptions;

  /* Les descriptions viennent d'où vient la table, et ne valent que pour
     elle : rangées par rang de talent, celles d'un autre commit seraient
     décalées d'un talent sur l'autre. L'empreinte le vérifie ; en cas de
     doute, pas de texte plutôt qu'un texte faux. */
  const depuis = sourceDonnees === 'distante' ? window.REGLAGES.donnees : '';
  chargementDescriptions = lireJson(depuis + 'descriptions.json')
    .then((recu) => {
      if (!recu || recu.format !== FORMAT_DONNEES || recu.empreinte !== table.empreinte
        || !recu.heros || typeof recu.heros !== 'object') {
        throw new Error('descriptions.json does not match the loaded talent table');
      }
      descriptions = recu.heros;
    })
    /* Une description absente n'est pas une panne : le nom et le palier
       suffisent à lire le tableau. On note, et le tableau continue. */
    .catch((erreur) => { console.warn(erreur.message); });

  return chargementDescriptions;
}

const descriptionDe = (talent) => {
  const liste = descriptions && descriptions[talent.h];
  return liste ? enLangue(liste[talent.rang]) : '';
};

const trouverHeros = (id) => table.heros[indexHeros.get(aplatir(id))] || null;

/* =========================================================================
   APPARIER UN IDENTIFIANT À UN TALENT

   Le tracker écrit <Héros><NomAnglaisDuTalent><CapacitéConcernée>, mais ce
   nom anglais est le nom *interne* de Blizzard, qui a dérivé de celui qu'on
   affiche : « Indestructable » pour Indestructible, « NanaBoost » pour Nano
   Boost, « ArchlichArmor » pour Armor of the Archlich.

   Deux choses rendent l'appariement sûr malgré cette dérive :

   - Le palier. Les talents d'un joueur arrivent dans l'ordre des paliers, donc
     l'indice de la case donne le sien. Cela ramène le choix à trois ou quatre
     candidats au lieu de vingt — et supprime au passage une erreur qu'on ne
     voyait pas : au palier 20, l'identifiant d'une amélioration d'héroïque
     cite le nom de l'héroïque, et le tableau affichait donc le talent du
     palier 10. Mesuré à 170 cases fausses sur 12 000.
   - La marge. On n'accepte un appariement approximatif que s'il domine
     nettement le suivant. Une icône fausse est pire qu'une case vide.
   ========================================================================= */

/* Les noms internes que rien ne rattache au nom affiché.

   « DetachableBoxMagazine » pour Active Reload, « POTG » pour Play of the
   Game : aucun appariement, même tolérant, ne peut deviner ça. Chacune de ces
   lignes a été établie par élimination sur 600 parties — dans un palier, un
   identifiant jamais résolu face à un talent jamais choisi, c'est le même. */
const NOMS_INTERNES = {
  TyraelHeroicAbilityJudgement: 'Judgment', // Judgement / Judgment
  MuradinExtraCharges: 'Mountain King',
  AnaDetachableBoxMagazine: 'Active Reload',
  KelThuzadFrozenTomb: 'Frost Blast',
  ZagaraHeroicAbilityNydusAssault: 'Nydus Network',
  MonkElevenSidedStrikeSevenSidedStrike: 'Transgression', // 7 coups -> 11
  JainaFrigidTransmission: 'Ice Blink',
  HanzoPOTG: 'Play of the Game',
  XalatathFrozenMark: 'Cold Feet',
  /* Confirmés dans les fichiers du jeu (Button/Name du mod de Xal'atath) : le
     nom interne ne ressemble en rien au nom affiché. */
  XalatathOrbitalEruption: "Harbinger's Consumption",
  XalatathPummelingStep: 'Relentless Whispers',
};

// Mots que Blizzard colle dans ses identifiants sans qu'ils nomment le talent.
const BRUIT = new Set(['mastery', 'heroic', 'ability', 'talent', 'the', 'of', 'and']);

const SEUIL = 0.55; // En deçà, le nom ne décrit pas cet identifiant.
const MARGE = 0.15; // Et il doit devancer le deuxième d'autant.

const motsDuNom = (nom) => String(nom)
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-zA-Z0-9]+/)
  .map((mot) => mot.toLowerCase())
  .filter((mot) => mot.length >= 4 && !BRUIT.has(mot));

/* Longueur de la plus longue sous-chaîne commune — ce qui rattrape les fautes
   de frappe de Blizzard, « Indestructable » partageant « indestruct » avec
   « Indestructible ». */
function communLePlusLong(mot, cle) {
  let max = 0;
  for (let i = 0; i < mot.length; i++) {
    for (let j = i + max + 1; j <= mot.length; j++) {
      if (!cle.includes(mot.slice(i, j))) break;
      max = j - i;
    }
  }
  return max;
}

/* À quel point ce nom de talent décrit-il cet identifiant ? De 0 à 1. */
function pertinence(nom, cle) {
  const mots = motsDuNom(nom);
  if (!mots.length) return 0;

  let obtenus = 0;
  let possibles = 0;
  for (const mot of mots) {
    possibles += mot.length;
    const singulier = mot.endsWith('s') ? mot.slice(0, -1) : mot;

    if (cle.includes(mot)) obtenus += mot.length;
    else if (singulier.length >= 4 && cle.includes(singulier)) obtenus += singulier.length;
    else {
      const commun = communLePlusLong(mot, cle);
      // Sous cinq lettres, une coïncidence ne prouve rien.
      if (commun >= 5) obtenus += commun * 0.9;
    }
  }
  return obtenus / possibles;
}

function trouverTalent(hero, identifiant, palier) {
  if (!hero) return null;
  const cle = aplatir(identifiant);

  // Un nom interne connu tranche avant tout le reste.
  const connu = NOMS_INTERNES[identifiant];
  if (connu) {
    const vise = hero.talents.find((t) => t.en === connu);
    if (vise) return vise;
  }

  const candidats = palier
    ? hero.talents.filter((talent) => talent.niveau === palier)
    : hero.talents;
  if (!candidats.length) return null;

  /* La règle d'origine règle 98 % des cas : le nom affiché est contenu dans
     l'identifiant. Le plus long gagne, pour que « Chaos Reigns » ne prenne
     pas la place de « Chaos Reigns Supreme ». */
  let exact = null;
  let meilleureLongueur = 0;
  for (const talent of candidats) {
    const en = aplatir(talent.en);
    if (en.length >= 4 && cle.includes(en) && en.length > meilleureLongueur) {
      exact = talent;
      meilleureLongueur = en.length;
    }
  }
  if (exact) return exact;

  // Sinon le mieux noté du palier, s'il se détache assez.
  const notes = candidats
    .map((talent) => ({ talent, note: pertinence(talent.en, cle) }))
    .sort((a, b) => b.note - a.note);

  const [premier, second] = notes;
  if (premier.note >= SEUIL && (!second || premier.note - second.note >= MARGE)) {
    return premier.talent;
  }
  return null;
}

const urlIcone = (fichier) => table.base + table.prefixeIcone + fichier;
const urlPortrait = (fichier) => table.base + table.prefixePortrait + fichier;

/* =========================================================================
   RENDU
   ========================================================================= */

/* Ce que chaque élément survolable décrit — une case de talent, un portrait de
   joueur, un ban. Une table faible plutôt que des attributs dans le DOM :
   soixante-dix descriptions de cent caractères n'ont rien à faire dans le
   document. */
const infoDeLElement = new WeakMap();

function creerCase(hero, identifiant, palier) {
  const talent = trouverTalent(hero, identifiant, palier);

  if (!talent) {
    // Talent inconnu de la table : son identifiant brut reste lisible dans
    // l'infobulle, faute de mieux.
    const vide = document.createElement('div');
    vide.className = 'case';
    vide.tabIndex = 0;
    infoDeLElement.set(vide, { brut: identifiant });
    return vide;
  }

  if (!talent.icone) {
    /* Connu, mais sans image dans BUILDS. Une case vide serait prise pour un
       palier non atteint : on y met donc les initiales du talent, et
       l'infobulle dit son nom comme pour les autres. */
    const sansImage = document.createElement('div');
    sansImage.className = 'case case-nom';
    sansImage.tabIndex = 0;
    sansImage.textContent = enLangue(talent)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .slice(0, 2)
      .map((mot) => mot[0].toUpperCase())
      .join('');
    infoDeLElement.set(sansImage, talent);
    return sansImage;
  }

  const img = document.createElement('img');
  img.className = 'case';
  img.src = urlIcone(talent.icone);
  img.alt = enLangue(talent);
  img.tabIndex = 0;
  infoDeLElement.set(img, talent);
  return img;
}

/* Un portrait de héros, survolable. Sert aux lignes de joueur comme aux bans :
   dans les deux cas l'infobulle doit dire le nom du héros et son rôle. */
function creerPortrait(hero, classe, banni = false) {
  const img = document.createElement('img');
  img.className = classe;
  img.alt = hero ? enLangue(hero.nom) : '';
  if (hero && hero.portrait) img.src = urlPortrait(hero.portrait);
  if (hero) {
    img.tabIndex = 0;
    infoDeLElement.set(img, { hero, banni });
  }
  return img;
}

function creerLigne(joueur) {
  const hero = trouverHeros(joueur.h);
  const ligne = document.createElement('div');
  ligne.className = 'ligne';
  ligne.dataset.equipe = joueur.e;

  ligne.append(creerPortrait(hero, 'portrait'));

  const identite = document.createElement('div');
  identite.className = 'identite';
  const nom = document.createElement('div');
  nom.className = 'heros';
  nom.textContent = hero ? enLangue(hero.nom) : joueur.h;
  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.textContent = joueur.n || '';
  identite.append(nom, tag);
  ligne.append(identite);

  const talents = document.createElement('div');
  talents.className = 'talents';
  for (let i = 0; i < PALIERS.length; i++) {
    const identifiant = joueur.t[i];
    if (identifiant) {
      // L'indice donne le palier : les prises arrivent dans l'ordre.
      talents.append(creerCase(hero, identifiant, PALIERS[i]));
    } else {
      const vide = document.createElement('div');
      vide.className = 'case';
      talents.append(vide); // Palier pas encore atteint.
    }
  }
  ligne.append(talents);
  return ligne;
}

function afficher(etat) {
  const enPartie = Boolean(etat && etat.j && etat.j.length);
  cadre.classList.toggle('partie', enPartie);
  if (!enPartie) return;

  /* Le jeu montre toujours au joueur sa propre équipe en bleu, à gauche,
     quelle que soit l'équipe 1 ou 2 du fichier. Sans ce réordonnancement, une
     partie sur deux, le viewer aurait vu les couleurs inversées par rapport à
     l'image qu'il a sous les yeux. `m` porte l'équipe du diffuseur ; quand le
     lecteur n'a pas su le reconnaître, on retombe sur bleue et rouge. */
  const reconnu = etat.m === 1 || etat.m === 2;
  const aGauche = etat.m === 2 ? 2 : 1;

  const colonnes = [
    { rang: 1, equipe: aGauche, titre: reconnu ? 'equipeAlliee' : 'equipeBleue' },
    { rang: 2, equipe: aGauche === 1 ? 2 : 1, titre: reconnu ? 'equipeAdverse' : 'equipeRouge' },
  ];

  for (const { rang, equipe, titre } of colonnes) {
    const colonne = document.querySelector(`.colonne[data-equipe="${rang}"]`);
    colonne.querySelector('h2').textContent = texteDe(titre);
    const joueurs = etat.j.filter((j) => j.e === equipe);

    /* Le niveau est commun a toute l'equipe : le repeter sur chaque ligne
       repeterait la meme information cinq fois, et volerait une colonne aux
       icones. On prend le plus haut vu, au cas ou un evenement de montee de
       niveau manquerait pour un joueur. */
    const niveau = joueurs.reduce((max, j) => Math.max(max, j.l || 0), 0);
    let cartouche = colonne.querySelector('.niveau-equipe');
    if (!cartouche) {
      cartouche = document.createElement('span');
      cartouche.className = 'niveau-equipe';
      colonne.querySelector('.bandeau').append(cartouche);
    }
    cartouche.textContent = niveau ? texteDe('niveau', { n: niveau }) : '';

    /* Les bans en face de l'équipe qui les a posés, plutôt qu'en tas dans
       l'en-tête : on voit d'un coup d'œil qui a banni quoi. */
    const bans = colonne.querySelector('.bans');
    bans.replaceChildren();
    for (const ban of etat.bans || []) {
      if (ban.e !== equipe) continue;
      const hero = trouverHeros(ban.h);
      if (!hero || !hero.portrait) continue;
      bans.append(creerPortrait(hero, 'ban', true));
    }

    /* Le libellé ne paraît que s'il a quelque chose à annoncer : l'ARAM n'a
       pas de draft, et un « BANS : » suivi de rien ferait croire à une panne. */
    colonne.querySelector('.bans-libelle').hidden = !bans.childElementCount;

    const paliers = colonne.querySelector('.paliers');
    if (!paliers.childElementCount) {
      for (const n of PALIERS) {
        const span = document.createElement('span');
        span.textContent = n;
        paliers.append(span);
      }
    }
    const lignes = colonne.querySelector('.lignes');
    lignes.replaceChildren(...joueurs.map(creerLigne));
  }

  ajuster();
}


/* =========================================================================
   INFOBULLE

   Le survol d'une case doit dire ce que fait le talent. Un seul element,
   reutilise, plutot qu'un par case : soixante-dix infobulles dans le document
   pour une seule visible n'auraient aucun sens.

   On ecoute au niveau du cadre plutot que sur chaque icone — les lignes sont
   reconstruites a chaque mise a jour, et des ecouteurs poses sur elles
   disparaitraient avec.
   ========================================================================= */

let infobulle = null;

function creerInfobulle() {
  const element = document.createElement('div');
  element.className = 'infobulle';
  element.setAttribute('role', 'tooltip');
  element.hidden = true;
  document.body.append(element);
  return element;
}

/* Le portrait d'un héros : son nom, son rôle, et la mention « banni » quand
   c'est un ban. Le rôle vient de BUILDS sous forme d'identifiant — langue.js
   lui rend son nom dans la langue du viewer. */
function remplirInfobulleHeros({ hero, banni }) {
  const entete = document.createElement('div');
  entete.className = 'infobulle-entete';

  if (hero.portrait) {
    const portrait = document.createElement('img');
    portrait.className = 'infobulle-portrait';
    portrait.src = urlPortrait(hero.portrait);
    portrait.alt = '';
    entete.append(portrait);
  }

  const titres = document.createElement('div');
  const nom = document.createElement('div');
  nom.className = 'infobulle-nom';
  nom.textContent = enLangue(hero.nom);

  const dessous = document.createElement('div');
  dessous.className = 'infobulle-palier';
  const role = hero.role ? texteDe(hero.role) : '';
  dessous.textContent = banni && role ? `${role} · ${texteDe('banni')}`
    : (role || (banni ? texteDe('banni') : ''));

  titres.append(nom, dessous);
  entete.append(titres);
  infobulle.append(entete);
}

function remplirInfobulle(talent) {
  infobulle.replaceChildren();

  if (talent.hero) {
    remplirInfobulleHeros(talent);
    return;
  }

  if (talent.brut) {
    const brut = document.createElement('div');
    brut.className = 'infobulle-brut';
    brut.textContent = talent.brut;
    infobulle.append(brut);
    return;
  }

  const entete = document.createElement('div');
  entete.className = 'infobulle-entete';

  if (talent.icone) {
    const icone = document.createElement('img');
    icone.className = 'infobulle-icone';
    icone.src = urlIcone(talent.icone);
    icone.alt = '';
    entete.append(icone);
  }

  const titres = document.createElement('div');
  const nom = document.createElement('div');
  nom.className = 'infobulle-nom';
  nom.textContent = enLangue(talent);
  const palier = document.createElement('div');
  palier.className = 'infobulle-palier';
  palier.textContent = texteDe('palier', { n: talent.niveau });
  titres.append(nom, palier);
  entete.append(titres);
  infobulle.append(entete);

  const texte = document.createElement('div');
  texte.className = 'infobulle-texte';
  // textContent, jamais innerHTML : ces textes viennent d'un fichier de
  // donnees, et rien ne justifie de leur laisser injecter du balisage.
  texte.textContent = descriptionDe(talent);
  if (texte.textContent) infobulle.append(texte);

  /* Premier survol : le fichier n'est pas encore arrivé. On le demande, et on
     complète l'infobulle si elle montre toujours ce talent quand il arrive.
     Sinon le viewer est déjà passé ailleurs, et il n'y a rien à corriger. */
  if (!descriptions) {
    chargerDescriptions().then(() => {
      if (talentAffiche !== talent || !infobulle || infobulle.hidden) return;
      const tardive = descriptionDe(talent);
      if (!tardive) return;
      texte.textContent = tardive;
      if (!texte.isConnected) infobulle.append(texte);
      if (caseAffichee) placerInfobulle(caseAffichee); // sa taille a changé
    });
  }
}

/* Au-dessus de la case si la place le permet, en dessous sinon, et toujours
   ramenee dans la fenetre — sans quoi elle sortirait du panneau de 318 px. */
function placerInfobulle(case_) {
  const c = case_.getBoundingClientRect();
  const b = infobulle.getBoundingClientRect();
  const MARGE = 8;

  let y = c.top - b.height - MARGE;
  if (y < MARGE) y = c.bottom + MARGE;

  let x = c.left + (c.width - b.width) / 2;
  x = Math.max(MARGE, Math.min(x, document.documentElement.clientWidth - b.width - MARGE));

  infobulle.style.left = `${Math.round(x)}px`;
  infobulle.style.top = `${Math.round(y)}px`;
}

/* Ce que l'infobulle montre en ce moment, et l'élément qu'elle désigne. Une
   description qui arrive en retard ne doit compléter que l'infobulle qui
   l'attend encore. */
let talentAffiche = null;
let caseAffichee = null;

function montrerInfobulle(case_) {
  const talent = infoDeLElement.get(case_);
  if (!talent) return;

  if (!infobulle) infobulle = creerInfobulle();
  talentAffiche = talent;
  caseAffichee = case_;
  remplirInfobulle(talent);
  infobulle.hidden = false;
  placerInfobulle(case_); // Apres l'affichage : sa taille depend du texte.
}

function cacherInfobulle() {
  talentAffiche = null;
  if (infobulle) infobulle.hidden = true;
}

function brancherInfobulle() {
  /* Un appui n'est pas un survol. Le navigateur fabrique quand même un
     mouseover après le doigt : il rouvrirait l'infobulle que l'appui vient
     de refermer. On coupe donc le chemin souris dès le premier doigt. */
  let tactile = false;
  let ouverte = null;

  const viser = (evenement) => evenement.target.closest('.case, .portrait, .ban');

  const surCase = (evenement) => {
    if (tactile) return;
    const cible = viser(evenement);
    if (cible) montrerInfobulle(cible);
  };

  const surSortie = () => {
    if (!tactile) cacherInfobulle();
  };

  cadre.addEventListener('mouseover', surCase);
  cadre.addEventListener('focusin', surCase);
  cadre.addEventListener('mouseout', surSortie);
  cadre.addEventListener('focusout', surSortie);

  /* Tactile : un appui montre, un second appui sur la même case referme, un
     appui ailleurs referme aussi. Posé sur le document et non sur le cadre,
     pour attraper l'appui donné hors du tableau. */
  document.addEventListener('pointerdown', (evenement) => {
    if (evenement.pointerType !== 'touch') return;
    tactile = true;

    const cible = viser(evenement);
    if (!cible || cible === ouverte) {
      ouverte = null;
      cacherInfobulle();
      return;
    }
    ouverte = cible;
    montrerInfobulle(cible);
  });

  // Le tableau bouge sous le curseur a chaque mise a jour : une infobulle
  // laissee en place designerait alors la mauvaise case.
  window.addEventListener('scroll', () => {
    ouverte = null;
    cacherInfobulle();
  }, true);
}

/* =========================================================================
   MISE A L'ECHELLE
   L'overlay occupe la surface du lecteur, qui va du plein écran à une petite
   fenêtre. Le tableau est dessiné à taille fixe puis réduit ; sous un certain
   seuil, on n'en montre plus qu'une équipe.
   ========================================================================= */

function ajuster() {
  if (MODE_PANNEAU) return; // Largeur imposee : rien a calculer.

  const dispoLargeur = document.documentElement.clientWidth - 40;
  const dispoHauteur = document.documentElement.clientHeight - 40;
  const etroit = dispoLargeur / LARGEUR_LARGE < SEUIL_ETROIT;
  const largeur = etroit ? LARGEUR_ETROITE : LARGEUR_LARGE;

  cadre.classList.toggle('etroit', etroit);
  cadre.style.width = `${largeur}px`;
  appliquerEtroit();

  // offsetHeight ignore la transformation : on mesure donc la hauteur réelle
  // du contenu, quelle que soit l'échelle déjà appliquée. Sans ce second
  // rapport, un lecteur court laisse le bas du tableau hors de l'image.
  const hauteur = cadre.offsetHeight || 1;
  const echelle = Math.min(1, dispoLargeur / largeur, dispoHauteur / hauteur);
  cadre.style.setProperty('--echelle', echelle.toFixed(3));
}

function appliquerEtroit() {
  if (MODE_PANNEAU) return; // Les deux equipes restent affichees.

  const etroit = cadre.classList.contains('etroit');
  for (const equipe of [1, 2]) {
    const colonne = document.querySelector(`.colonne[data-equipe="${equipe}"]`);
    colonne.hidden = etroit && equipe !== equipeAffichee;
  }
  const bascule = $('#bascule');
  if (bascule) {
    bascule.textContent = texteDe(equipeAffichee === 1 ? 'voirRouge' : 'voirBleue');
  }
}

/* =========================================================================
   LE TAMPON DE RETARD
   On retarde l'affichage du décalage du flux, mesuré depuis l'arrivée du
   message : comparer des horloges de deux machines serait moins sûr.
   ========================================================================= */

let retardSecondes = 0;

function recevoir(etat) {
  if (retardSecondes <= 0) { afficher(etat); return; }
  setTimeout(() => afficher(etat), retardSecondes * 1000);
}

/* =========================================================================
   LES SOURCES
   ========================================================================= */

let sourceChoisie = null;

/* Le PubSub ne rejoue pas ce qui est déjà passé. Plutôt que de faire garder un
   historique au serveur, c'est le lecteur du streamer qui republie son état
   toutes les dix secondes : un viewer qui ouvre le tableau entre deux prises
   de talents attend ce délai au pire, et le service reste sans mémoire. */
function brancherTwitch() {
  // onAuthorized se déclenche aussi au renouvellement du jeton : on ne
  // s'abonne qu'une fois.
  if (sourceChoisie === 'twitch') return;
  sourceChoisie = 'twitch';
  brancherEcoutes();
}

function brancherEcoutes() {
  window.Twitch.ext.onContext((contexte) => {
    if (typeof contexte.hlsLatencyBroadcaster === 'number') {
      retardSecondes = contexte.hlsLatencyBroadcaster;
    }
  });

  window.Twitch.ext.listen('broadcast', (cible, type, message) => {
    try {
      recevoir(JSON.parse(message));
    } catch (err) {
      console.warn('message illisible', err);
    }
  });
}

/* Le script d'aide de Twitch définit window.Twitch même hors du lecteur, et en
   test local l'extension est servie par le même serveur que /etat : ni l'un ni
   l'autre ne distingue donc le test du direct. Seul onAuthorized le fait — il
   ne se déclenche que dans le lecteur Twitch. */
async function serveurLocalPresent() {
  try {
    const reponse = await fetch('/etat', { cache: 'no-store' });
    return reponse.ok;
  } catch {
    return false;
  }
}

function brancherServeurLocal() {
  // En test local il n'y a pas de flux, donc pas de retard à compenser.
  const tirer = async () => {
    try {
      const reponse = await fetch('/etat', { cache: 'no-store' });
      if (!reponse.ok) return;
      afficher(await reponse.json());
    } catch {
      // Serveur arrêté : on garde le dernier état affiché.
    }
  };
  tirer();
  setInterval(tirer, 1000);
}

/* =========================================================================
   DEMARRAGE
   ========================================================================= */

/* En mode panneau, le tableau est toujours là : ni bouton d'ouverture, ni
   fermeture, ni bascule d'équipe — Twitch impose la largeur, et la feuille de
   style s'en charge. */
if (!MODE_PANNEAU) {
  boutonOuvrir.addEventListener('click', () => {
    tableau.hidden = false;
    boutonOuvrir.hidden = true;
    boutonOuvrir.setAttribute('aria-expanded', 'true');
    ajuster();
  });

  $('#fermer').addEventListener('click', () => {
    tableau.hidden = true;
    boutonOuvrir.hidden = false;
    boutonOuvrir.setAttribute('aria-expanded', 'false');
    boutonOuvrir.focus();
  });

  window.addEventListener('resize', ajuster);
}

chargerTable().then(() => {
  if (!MODE_PANNEAU) {
    const bascule = document.createElement('button');
    bascule.id = 'bascule';
    bascule.className = 'bascule';
    bascule.type = 'button';
    bascule.addEventListener('click', () => {
      equipeAffichee = equipeAffichee === 1 ? 2 : 1;
      ajuster();
    });
    cadre.append(bascule);
  }

  brancherInfobulle();
  ajuster();

  if (window.Twitch && window.Twitch.ext) {
    window.Twitch.ext.onAuthorized(() => brancherTwitch());
  }

  /* Si onAuthorized ne s'est pas déclenché, c'est qu'on n'est pas dans le
     lecteur : on se rabat alors sur le serveur local, s'il répond. */
  setTimeout(() => {
    if (sourceChoisie) return;
    serveurLocalPresent().then((present) => {
      if (present && !sourceChoisie) {
        sourceChoisie = 'local';
        brancherServeurLocal();
      }
    });
  }, 1500);
}).catch((err) => {
  console.error(err);
  $('#attente').textContent = texteDe('tableIntrouvable');
});
