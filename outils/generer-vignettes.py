#!/usr/bin/env python3
# =========================================================================
#  LES VIGNETTES DES IMAGES DE TALENTS ET DE HÉROS
#
#  Les icônes de BUILDS font 128 px de côté et les portraits 180 x 212 ;
#  l'extension les affiche entre 24 et 38 px. Un viewer téléchargeait ainsi
#  2,3 Mo d'images par partie — trente fois le poids du tableau lui-même.
#
#  Ce script en tire des vignettes de 96 px en WebP : 0,24 Mo par partie,
#  et 96 px restent nets sur un téléphone à écran très dense. Elles sont
#  publiées par GitHub Pages depuis le dossier vignettes/ de ce dépôt, à
#  l'adresse donnée dans extension/reglages.js. L'extension retombe sur
#  l'original de BUILDS si une vignette manque, ou si le navigateur ne lit
#  pas le WebP (iPhone avant iOS 14) : oublier de relancer ce script ne casse
#  donc rien, ça coûte seulement du poids.
#
#      python outils/generer-vignettes.py
#
#  À relancer après outils/generer-talents.js, avant de pousser. Il ne
#  refait que les vignettes dont l'original a changé, et retire celles que
#  la table ne cite plus.
#
#  Outil d'atelier, comme npx pour l'exécutable : il demande Python et
#  Pillow (pip install pillow), mais rien de lui ne part dans l'extension.
# =========================================================================

import json
import os
import sys

from PIL import Image

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TABLE = os.path.join(RACINE, 'extension', 'talents.json')
SORTIE = os.path.join(RACINE, 'vignettes')
BUILDS = os.path.join(os.path.expanduser('~'), 'Documents', 'GitHub', 'builds')

COTE = 96        # le plus grand côté, en pixels
QUALITE = 85     # mesuré : sans perte visible à cette taille


def vers_webp(chemin):
    base, _ = os.path.splitext(chemin)
    return base + '.webp'


def fabriquer(source, cible):
    """Refait la vignette si elle manque ou si l'original est plus récent."""
    if os.path.isfile(cible) and os.path.getmtime(cible) >= os.path.getmtime(source):
        return False
    image = Image.open(source).convert('RGBA')   # les portraits sont des hexagones transparents
    rapport = COTE / max(image.size)
    if rapport < 1:
        image = image.resize((round(image.width * rapport), round(image.height * rapport)),
                             Image.LANCZOS)
    os.makedirs(os.path.dirname(cible), exist_ok=True)
    image.save(cible, 'WEBP', quality=QUALITE, method=6)
    return True


def main():
    if not os.path.isdir(BUILDS):
        sys.exit(f'Dépôt BUILDS introuvable : {BUILDS}')
    table = json.load(open(TABLE, encoding='utf-8'))

    # Les chemins de la table sont en barres obliques, ceux du disque en
    # antislashs sous Windows : sans normpath, aucune vignette ne se
    # reconnaîtrait au moment de chercher les orphelines.
    def chemin(*morceaux):
        return os.path.normpath(os.path.join(*morceaux))

    attendues = {}   # vignette -> original
    for hero in table['heros'].values():
        if hero.get('portrait'):
            attendues[chemin(SORTIE, 'portraits', vers_webp(hero['portrait']))] = \
                chemin(BUILDS, table['prefixePortrait'] + hero['portrait'])
        for talent in hero['talents']:
            if talent.get('icone'):
                attendues[chemin(SORTIE, 'icones', vers_webp(talent['icone']))] = \
                    chemin(BUILDS, table['prefixeIcone'] + talent['icone'])

    faites = gardees = 0
    manquantes = []
    for cible, source in attendues.items():
        if not os.path.isfile(source):
            manquantes.append(os.path.relpath(source, BUILDS))
            continue
        if fabriquer(source, cible):
            faites += 1
        else:
            gardees += 1

    # Une vignette que la table ne cite plus ne sert à personne.
    retirees = 0
    for dossier, _, fichiers in os.walk(SORTIE):
        for nom in fichiers:
            fichier = chemin(dossier, nom)
            if fichier not in attendues:
                os.remove(fichier)
                retirees += 1

    poids = sum(os.path.getsize(c) for c in attendues if os.path.isfile(c))
    print(f'{faites} vignettes faites, {gardees} déjà à jour, {retirees} retirées')
    print(f'{len(attendues) - len(manquantes)} vignettes, {poids / 1024 / 1024:.1f} Mo en tout')
    if manquantes:
        print(f'{len(manquantes)} originaux absents de BUILDS — l\'extension montrera la case sans image :')
        for m in manquantes[:10]:
            print('   ', m)


if __name__ == '__main__':
    main()
