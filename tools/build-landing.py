#!/usr/bin/env python3
"""
Génère toutes les pages publiques statiques à partir d'un seul contenu, en anglais et en français :
accueil, une page par jeu, mentions légales, conditions d'utilisation, confidentialité,
plus sitemap.xml et llms.txt.

    python3 tools/build-landing.py

__SITE_URL__ et __CONTACT_EMAIL__ sont remplacés au déploiement (voir .github/workflows/deploy.yml).
L'identité de l'éditeur vient de tools/legal.json ; les jeux, de tools/games.py.
"""
import html, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = '__SITE_URL__'
MAIL = '__CONTACT_EMAIL__'
LANGS = ('en', 'fr')
LEGAL = json.load(open(os.path.join(ROOT, 'tools', 'legal.json'), encoding='utf-8'))
UPDATED = LEGAL['updated']
e = html.escape

# ── Jeux : même catalogue que l'application ─────────────────────────
_src = open(os.path.join(ROOT, 'tools', 'games.py'), encoding='utf-8').read().split("if __name__")[0]
_ns = {'__file__': os.path.join(ROOT, 'tools', 'games.py')}
exec(_src, _ns)
GAMES = sorted(_ns['GAMES'], key=lambda g: g['sort'])
NO_COMP = {'counter-strike-2', 'rocket-league'}
USECASES = json.load(open(os.path.join(ROOT, 'tools', 'game_usecases.json'), encoding='utf-8'))

# ── Chemins ──────────────────────────────────────────────────────────
# Chaque page a une clé ; PATHS[clé][langue] = chemin depuis la racine du site.
PATHS = {
    'home':    {'en': '', 'fr': 'fr/'},
    'privacy': {'en': 'privacy.html', 'fr': 'fr/confidentialite.html'},
    'legal':   {'en': 'legal.html', 'fr': 'fr/mentions-legales.html'},
    'terms':   {'en': 'terms.html', 'fr': 'fr/cgu.html'},
}
for g in GAMES:
    PATHS['game:' + g['slug']] = {'en': f"games/{g['slug']}/", 'fr': f"fr/jeux/{g['slug']}/"}


def depth(path):
    return path.count('/')


def link(frm, key, lang, anchor=''):
    """Lien relatif de la page `frm` vers la page `key` dans la langue `lang`."""
    return (('../' * depth(frm) + PATHS[key][lang]) or './') + anchor


def asset(frm, path):
    return '../' * depth(frm) + path


LOGO = '<svg class="brand__mark" viewBox="0 0 32 32" aria-hidden="true">' + ''.join(
    f'<rect x="{x}" y="{y}" width="4.8" height="4.8" rx="1.2" fill="currentColor"{"" if on else " fill-opacity=\".2\""}/>'
    for y, row in zip((1.6, 7.6, 13.6, 19.6, 25.6), ('111', '100', '110', '100', '111'))
    for x, on in zip((7.6, 13.6, 19.6), (c == '1' for c in row))) + '</svg>'

ICON = {
    'yes': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
    'own': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/></svg>',
    'partial': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
    'no': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    'arrow': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    'shield': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.5 7-10V6z"/></svg>',
    'key': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/></svg>',
    'link': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    'eye': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
}

# ════════════════════════════════════════════════════════════════════
#  Textes
# ════════════════════════════════════════════════════════════════════
COPY = {
 'en': {
  'title': 'Esports team manager, free for organizations — E-Team Manager',
  'desc': 'Free esports team manager: one roster per game, scrim schedule, availability, compositions, match stats, coaching and Discord reminders.',
  'nav': [('features', 'Features'), ('games', 'Games'), ('discord', 'Discord'), ('pricing', 'Pricing'), ('faq', 'FAQ')],
  'login': 'Log in', 'cta': 'Create your organization', 'cta_short': 'Get started',
  'h1': 'The esports team manager for every roster you run.',
  'lead': 'One organization, one team per game. Schedule scrims, collect availability, build compositions, record results and coach your players, from a single place your whole staff shares.',
  'form_label': 'Organization name', 'form_ph': 'e.g. Nova Esport', 'form_btn': 'Create it for free',
  'proof': ['Free during early access', 'No payment card', 'English and French'],
  'games_title': 'Seven games, each with its own rules',
  'games_lead': 'Positions, maps, characters, ranks and compositions follow the way each game is actually played.',
  'game_more': 'See {name} features',
  'steps_title': 'From sign-up to first scrim',
  'steps': [('Create the organization', 'Pick a name, your colors and the games you compete in. One team is created per game.'),
            ('Invite players and staff', 'Share a link for a role and specific teams, or reserve it for one email address.'),
            ('Plan, play, review', 'Schedule scrims and matches, collect answers, record results and follow each player.')],
  'features_title': 'Everything a roster needs between two matches',
  'features': [
   ('planning', 'Planning and call-ups', 'Scrims, official matches and practice on one calendar. Players answer going, maybe or can\'t go, staff records attendance.'),
   ('availability', 'Availability and best slot', 'Players paint their week hour by hour. The staff sees the roster heat map and the slots where the full lineup can play.'),
   ('compositions', 'Compositions per game', 'Champions, agents, heroes, operators or legends slot by slot, with alternatives, bans and notes per map.'),
   ('stats', 'Stats and coaching', 'Win rate by map, side and composition, VOD reviews, and goals each player marks as done.'),
   ('overview', 'Admin panel for the staff', 'Every team at a glance, what needs attention, members, invitations, roles and the activity log.'),
  ],
  'discord_title': 'Your players get the reminder in Discord',
  'discord_lead': 'Add the E-Team Manager bot to your server. Players are told about new events and reminded before they start, without opening the site.',
  'discord_items': ['Announcement of every new match or practice, with call-ups mentioned', 'Reminders the day before, 3 h, 1 h or 15 min before', 'Weekly nudge to players who have not filled in their availability', '/planning, /dispos and /lier commands in Discord'],
  'dc': {'time': 'Today at 19:00', 'title': 'Scrim vs Team Vortex', 'line': 'In 1 hour · 20:00 · Nova Esport VAL', 'who': 'Going: @Kaze @Rook @Nyx · Maybe: @Vex', 'bot': 'BOT'},
  'roles_title': 'Who can do what',
  'roles_lead': 'Permissions are checked by the database on every request, not just hidden in the interface. Owners can also create custom roles limited to some teams.',
  'roles_cols': ['', 'Owner', 'Admin', 'Team manager', 'Coach / analyst', 'Player'],
  'roles_rows': [('Edit organization, plan, deletion', 'yes', 'partial', 'no', 'no', 'no'),
                 ('Invite members and change roles', 'yes', 'yes', 'no', 'no', 'no'),
                 ('Manage the team roster', 'yes', 'yes', 'own', 'no', 'no'),
                 ('Schedule events and record attendance', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Compositions and match results', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Team space and call-up answers', 'yes', 'yes', 'own', 'own', 'own')],
  'roles_legend': {'yes': 'All teams', 'own': 'Own teams', 'partial': 'All but plan and deletion', 'no': 'No'},
  'security_title': 'Each organization only sees its own data',
  'security': [('shield', 'Isolated in the database', 'Row-level security policies on every table: one organization can never read or change another\'s data, even through the API.'),
               ('key', 'Two-factor authentication', 'Members protect their account with an authenticator app. Owners can require it for everyone who manages the organization.'),
               ('link', 'Invitations you can\'t guess', 'Random tokens stored only as hashes, automatic expiry, limited uses, revocable at any time.'),
               ('eye', 'No trackers, no ads', 'No analytics, no advertising, no third-party script. Data hosted in the European Union.')],
  'pricing_title': 'Pricing',
  'pricing_lead': 'Free during early access, with every feature and no limit on teams or members. Paid plans for larger organizations will come later, and existing organizations will be told before anything changes.',
  'pricing_items': ['Unlimited teams and members', 'Planning, availability, compositions, stats', 'Custom roles and Discord bot', 'Two-factor authentication and activity log'],
  'price_note': 'per month, during early access',
  'faq_title': 'Questions',
  'faq': [
   ('What is an esports team manager?', 'It is a tool that gathers what an esports organization needs to run its rosters: who plays in which team, the scrim and match schedule, player availability, compositions, results and staff permissions. E-Team Manager does it for every game of the organization in one shared space.'),
   ('Is E-Team Manager free?', 'Yes. During early access every feature is free, with no limit on teams or members and no payment card required.'),
   ('Which games are supported?', 'League of Legends, Valorant, Counter-Strike 2, Overwatch 2, Rainbow Six Siege, Apex Legends and Rocket League, each with its own positions, maps, characters and ranks.'),
   ('Is it suited to a small amateur team?', 'Yes. You can start with a single team and a handful of players, then add games and teams when the organization grows.'),
   ('Does it work with Discord?', 'Yes. The bot announces events in your server, reminds players before they start and asks for missing availability. Players can link their Discord account to be mentioned.'),
   ('Can a player see the other teams of the organization?', 'No. A player only sees the teams they belong to and their teammates. The admin panel is reserved to the roles that have permissions.'),
   ('How does the best slot finder work?', 'Each player fills their week hour by hour. For a team, E-Team Manager counts available players for every hour and lists the ranges where the full lineup, or most of it, can play.'),
   ('Is my data secure?', 'Data is isolated per organization by database policies and hosted in the European Union. Accounts can use two-factor authentication, and every member can export their data or ask for deletion.'),
  ],
  'final_title': 'Give your rosters one home.', 'final_text': 'Your organization is ready in two minutes.',
  'foot': {'product': 'Product', 'games': 'Games', 'legal': 'Legal', 'privacy': 'Privacy', 'legal_page': 'Legal notice', 'terms': 'Terms of use', 'lang': 'Français', 'updated': 'Updated', 'disclaimer': 'E-Team Manager is not affiliated with or endorsed by the publishers of the games it supports. Game names and logos belong to their owners.'},
  'skip': 'Skip to content', 'menu': 'Main',
  'alt': {'planning': 'Weekly planning with scrims and official matches for two teams', 'availability': 'Team availability heat map with the best slots of the week',
          'stats': 'Match history and win rate by map and side for a Valorant team', 'dashboard': 'Team home with pinned announcement, call-ups and roster',
          'compositions': 'Valorant composition editor with agents, alternatives and notes', 'overview': 'Admin overview with every team and the points to handle'},
 },
 'fr': {
  'title': 'Manager d\'équipe esport gratuit pour structures — E-Team Manager',
  'desc': 'Manager d\'équipe esport gratuit : un roster par jeu, planning des scrims, disponibilités, compositions, stats, coaching et rappels Discord.',
  'nav': [('fonctionnalites', 'Fonctionnalités'), ('jeux', 'Jeux'), ('discord', 'Discord'), ('tarifs', 'Tarifs'), ('faq', 'FAQ')],
  'login': 'Se connecter', 'cta': 'Créer ma structure', 'cta_short': 'Commencer',
  'h1': 'Le manager d\'équipe esport de tous vos rosters.',
  'lead': 'Une structure, une équipe par jeu. Planifiez les scrims, récoltez les disponibilités, préparez les compositions, saisissez les résultats et suivez vos joueurs, au même endroit pour tout le staff.',
  'form_label': 'Nom de la structure', 'form_ph': 'ex. Nova Esport', 'form_btn': 'La créer gratuitement',
  'proof': ['Gratuit pendant l\'accès anticipé', 'Sans carte bancaire', 'Français et anglais'],
  'games_title': 'Sept jeux, chacun avec ses règles',
  'games_lead': 'Postes, maps, personnages, rangs et compositions suivent la façon dont chaque jeu se joue vraiment.',
  'game_more': 'Voir les fonctionnalités {name}',
  'steps_title': 'De l\'inscription au premier scrim',
  'steps': [('Créez la structure', 'Un nom, vos couleurs et les jeux où vous êtes présents. Une équipe est créée par jeu.'),
            ('Invitez joueurs et staff', 'Partagez un lien pour un rôle et des équipes précises, ou réservez-le à une adresse e-mail.'),
            ('Planifiez, jouez, analysez', 'Planifiez scrims et matchs, recueillez les réponses, saisissez les résultats et suivez chaque joueur.')],
  'features_title': 'Tout ce dont un roster a besoin entre deux matchs',
  'features': [
   ('planning', 'Planning et convocations', 'Scrims, matchs officiels et entraînements sur un seul calendrier. Les joueurs répondent présent, peut-être ou absent, le staff pointe les présences.'),
   ('availability', 'Disponibilités et meilleur créneau', 'Les joueurs peignent leur semaine heure par heure. Le staff voit la carte de chaleur du roster et les créneaux où tout le lineup peut jouer.'),
   ('compositions', 'Compositions par jeu', 'Champions, agents, héros, opérateurs ou légendes poste par poste, avec alternatives, bans et notes par map.'),
   ('stats', 'Statistiques et coaching', 'Taux de victoire par map, par côté et par composition, reviews de VOD et axes de travail que chaque joueur valide.'),
   ('overview', 'Panel admin pour le staff', 'Toutes les équipes d\'un coup d\'œil, ce qui est à traiter, les membres, invitations, rôles et le journal d\'activité.'),
  ],
  'discord_title': 'Vos joueurs reçoivent le rappel sur Discord',
  'discord_lead': 'Ajoutez le bot E-Team Manager à votre serveur. Les joueurs sont prévenus des nouveaux événements et relancés avant le début, sans ouvrir le site.',
  'discord_items': ['Annonce de chaque nouveau match ou entraînement, convoqués mentionnés', 'Rappels la veille, 3 h, 1 h ou 15 min avant', 'Relance hebdomadaire des joueurs sans disponibilités', 'Commandes /planning, /dispos et /lier dans Discord'],
  'dc': {'time': 'Aujourd\'hui à 19:00', 'title': 'Scrim vs Team Vortex', 'line': 'Dans 1 h · 20:00 · Nova Esport VAL', 'who': 'Présents : @Kaze @Rook @Nyx · Peut-être : @Vex', 'bot': 'BOT'},
  'roles_title': 'Qui peut faire quoi',
  'roles_lead': 'Les droits sont vérifiés par la base de données à chaque requête, pas seulement masqués dans l\'interface. Le propriétaire peut aussi créer des rôles limités à certaines équipes.',
  'roles_cols': ['', 'Propriétaire', 'Admin', 'Manager d\'équipe', 'Coach / analyste', 'Joueur'],
  'roles_rows': [('Modifier la structure, l\'offre, la supprimer', 'yes', 'partial', 'no', 'no', 'no'),
                 ('Inviter des membres et changer les rôles', 'yes', 'yes', 'no', 'no', 'no'),
                 ('Gérer le roster de l\'équipe', 'yes', 'yes', 'own', 'no', 'no'),
                 ('Planifier et pointer les présences', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Compositions et résultats de matchs', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Espace d\'équipe et réponses aux convocations', 'yes', 'yes', 'own', 'own', 'own')],
  'roles_legend': {'yes': 'Toutes les équipes', 'own': 'Ses équipes', 'partial': 'Tout sauf l\'offre et la suppression', 'no': 'Non'},
  'security_title': 'Chaque structure ne voit que ses données',
  'security': [('shield', 'Isolées dans la base de données', 'Des règles de sécurité sur chaque table : une structure ne peut jamais lire ni modifier les données d\'une autre, même via l\'API.'),
               ('key', 'Double authentification', 'Chaque membre protège son compte avec une application d\'authentification. Le propriétaire peut l\'exiger pour tout le staff.'),
               ('link', 'Invitations impossibles à deviner', 'Jetons aléatoires stockés sous forme d\'empreinte, expiration automatique, nombre d\'utilisations limité, révocables à tout moment.'),
               ('eye', 'Ni traqueur, ni publicité', 'Aucune mesure d\'audience, aucune publicité, aucun script tiers. Données hébergées dans l\'Union européenne.')],
  'pricing_title': 'Tarifs',
  'pricing_lead': 'Gratuit pendant l\'accès anticipé, avec toutes les fonctionnalités et sans limite d\'équipes ni de membres. Des offres payantes pour les grosses structures viendront plus tard ; les structures existantes seront prévenues avant tout changement.',
  'pricing_items': ['Équipes et membres illimités', 'Planning, disponibilités, compositions, statistiques', 'Rôles personnalisés et bot Discord', 'Double authentification et journal d\'activité'],
  'price_note': 'par mois, pendant l\'accès anticipé',
  'faq_title': 'Questions fréquentes',
  'faq': [
   ('Qu\'est-ce qu\'un manager d\'équipe esport ?', 'C\'est un outil qui réunit ce dont une structure esport a besoin pour gérer ses rosters : qui joue dans quelle équipe, le planning des scrims et des matchs, les disponibilités, les compositions, les résultats et les droits du staff. E-Team Manager le fait pour tous les jeux de la structure, dans un même espace.'),
   ('E-Team Manager est-il gratuit ?', 'Oui. Pendant l\'accès anticipé, toutes les fonctionnalités sont gratuites, sans limite d\'équipes ni de membres et sans carte bancaire.'),
   ('Quels jeux sont pris en charge ?', 'League of Legends, Valorant, Counter-Strike 2, Overwatch 2, Rainbow Six Siege, Apex Legends et Rocket League, chacun avec ses postes, ses maps, ses personnages et ses rangs.'),
   ('Est-ce adapté à une petite équipe amateur ?', 'Oui. Vous pouvez commencer avec une seule équipe et quelques joueurs, puis ajouter des jeux et des équipes quand la structure grandit.'),
   ('Est-ce que ça fonctionne avec Discord ?', 'Oui. Le bot annonce les événements sur votre serveur, relance les joueurs avant le début et réclame les disponibilités manquantes. Les joueurs peuvent relier leur compte Discord pour être mentionnés.'),
   ('Un joueur peut-il voir les autres équipes de la structure ?', 'Non. Un joueur ne voit que les équipes dont il fait partie et ses coéquipiers. Le panel admin est réservé aux rôles qui en ont le droit.'),
   ('Comment fonctionne la recherche du meilleur créneau ?', 'Chaque joueur renseigne sa semaine heure par heure. Pour une équipe, E-Team Manager compte les joueurs disponibles à chaque heure et liste les plages où tout le lineup, ou presque, peut jouer.'),
   ('Mes données sont-elles sécurisées ?', 'Les données sont isolées par structure grâce aux règles de la base de données et hébergées dans l\'Union européenne. Les comptes peuvent utiliser la double authentification, et chaque membre peut exporter ses données ou demander leur suppression.'),
  ],
  'final_title': 'Donnez une maison à vos rosters.', 'final_text': 'Votre structure est prête en deux minutes.',
  'foot': {'product': 'Produit', 'games': 'Jeux', 'legal': 'Légal', 'privacy': 'Confidentialité', 'legal_page': 'Mentions légales', 'terms': 'Conditions d\'utilisation', 'lang': 'English', 'updated': 'Mis à jour le', 'disclaimer': 'E-Team Manager n\'est ni affilié aux éditeurs des jeux pris en charge, ni approuvé par eux. Les noms et logos des jeux appartiennent à leurs propriétaires.'},
  'skip': 'Aller au contenu', 'menu': 'Navigation principale',
  'alt': {'planning': 'Planning de la semaine avec scrims et matchs officiels de deux équipes', 'availability': 'Carte de chaleur des disponibilités d\'une équipe et meilleurs créneaux',
          'stats': 'Historique des matchs et taux de victoire par map et par côté d\'une équipe Valorant', 'dashboard': 'Accueil d\'équipe avec annonce épinglée, convocations et effectif',
          'compositions': 'Éditeur de composition Valorant avec agents, alternatives et notes', 'overview': 'Vue d\'ensemble admin avec toutes les équipes et les points à traiter'},
 },
}

# ── Pages par jeu ───────────────────────────────────────────────────
GAMECOPY = {
 'league-of-legends': {
  'en': ('Prepare your drafts on blue and red side, follow each position\'s champion pool and keep the history of your scrims, from top lane to support.',
         'Draft on blue or red side with 5 bans per team, up to 3 alternatives per position, and notes for game plan, win conditions, objectives, matchups, early game and teamfights.'),
  'fr': ('Préparez vos drafts côté bleu et rouge, suivez le pool de champions de chaque poste et gardez l\'historique de vos scrims, du top au support.',
         'Draft côté bleu ou rouge avec 5 bans par équipe, jusqu\'à 3 alternatives par poste, et des notes pour le plan de jeu, les conditions de victoire, les objectifs, les matchups, l\'early game et les teamfights.')},
 'valorant': {
  'en': ('Build agent compositions map by map, split the duelist, initiator, controller and sentinel roles, and read your results on attack and defense.',
         'One composition per map with up to 3 alternative agents per slot, and notes for attack, defense, game plan and utility.'),
  'fr': ('Construisez vos compositions d\'agents map par map, répartissez les rôles duelliste, initiateur, contrôleur et sentinelle, et lisez vos résultats en attaque et en défense.',
         'Une composition par map avec jusqu\'à 3 agents alternatifs par poste, et des notes pour l\'attaque, la défense, le plan de jeu et les utilitaires.')},
 'counter-strike-2': {
  'en': ('Organize your CS2 roster around IGL, AWPer, entry, lurker and support, schedule your practice and follow results by map and by T and CT side.',
         None),
  'fr': ('Organisez votre roster CS2 autour de l\'IGL, de l\'AWPer, de l\'entry, du lurker et du support, planifiez vos practices et suivez vos résultats par map et par côté T et CT.',
         None)},
 'overwatch-2': {
  'en': ('Build tank, DPS and support lineups hero by hero, prepare your bans and follow your results map by map.',
         'Slots by role (tank, hitscan and flex DPS, main and flex support) with up to 3 alternative heroes, 2 bans per team, and notes for game plan, engages and ultimates.'),
  'fr': ('Composez vos lineups tank, DPS et support héros par héros, préparez vos bans et suivez vos résultats map par map.',
         'Des postes par rôle (tank, DPS hitscan et flex, main et flex support) avec jusqu\'à 3 héros alternatifs, 2 bans par équipe, et des notes pour le plan de jeu, les engages et les ultimes.')},
 'rainbow-six-siege': {
  'en': ('Prepare an attack lineup and a defense lineup per map, your operator bans and setups, and follow your results on each side.',
         'Separate attack and defense lineups with up to 2 alternative operators per slot, 2 bans per team, and notes for attack, defense and setups.'),
  'fr': ('Préparez une lineup d\'attaque et une lineup de défense par map, vos bans d\'opérateurs et vos setups, et suivez vos résultats de chaque côté.',
         'Des lineups d\'attaque et de défense séparées avec jusqu\'à 2 opérateurs alternatifs par poste, 2 bans par équipe, et des notes pour l\'attaque, la défense et les setups.')},
 'apex-legends': {
  'en': ('Run your trios, each player\'s legends, your drops and rotations map by map, and follow placement and kills of every game.',
         'One trio of legends per map with up to 2 alternatives per slot, and notes for the drop, rotations and endgame.'),
  'fr': ('Gérez vos trios, les légendes de chacun, vos drops et rotations map par map, et suivez le placement et les kills de chaque partie.',
         'Un trio de légendes par map avec jusqu\'à 2 alternatives par poste, et des notes pour le drop, les rotations et l\'endgame.')},
 'rocket-league': {
  'en': ('Run your 3v3 teams, the striker, playmaker and defender roles, your training sessions and your match results.',
         None),
  'fr': ('Gérez vos équipes 3v3, les rôles striker, playmaker et défenseur, vos sessions d\'entraînement et vos résultats de matchs.',
         None)},
}
CHAR_WORD = {'champion': ('champions', 'champions'), 'agent': ('agents', 'agents'), 'hero': ('heroes', 'héros'),
             'operator': ('operators', 'opérateurs'), 'legend': ('legends', 'légendes')}
SIDES = {'blue': ('blue', 'bleu'), 'red': ('red', 'rouge'), 'attack': ('attack', 'attaque'), 'defense': ('defense', 'défense'), 't': ('T', 'T'), 'ct': ('CT', 'CT')}
GT = {
 'en': {'title': '{name} team manager', 'h1': '{name} team management',
        'desc': 'Free {name} team manager: scrim schedule, player availability, {extra}stats by map and coaching for your roster and staff.',
        'comp_desc': 'compositions, ', 'specific': 'Built for {short}', 'positions': 'Positions', 'roster': 'Lineup', 'roster_v': '{n} starters',
        'maps': 'Maps', 'maps_v': '{n} maps in the pool', 'chars': 'Characters', 'chars_v': '{n} {word} sorted by role, with S / A / B / C pools for every player',
        'comp': 'Compositions', 'nocomp': 'No composition editor: in {short}, your plans live in the team notes, documents and match reviews.',
        'stats': 'Match stats', 'stats_sides': 'Results by map and by side ({sides})', 'stats_place': 'Placement and kills for every game', 'stats_plain': 'Results, scores and opponents',
        'account': 'Game account', 'account_v': 'Each player adds their {label} to the roster', 'ranks': 'Ranks', 'ranks_v': '{n} rank tiers, from {first} to {last}',
        'common_title': 'And everything else the organization needs', 'common': ['Planning with call-ups and attendance', 'Availability heat map and best slot finder', 'Coaching: VOD reviews and player goals', 'Discord announcements and reminders', 'Team tasks and documents', 'Roles and permissions per team'],
        'cta_title': 'Set up your {short} team', 'others': 'Other games', 'bc_home': 'Home', 'bc_games': 'Games',
        'use_title': 'How a {name} team uses E-Team Manager', 'week_title': 'A typical week',
        'faq': [('Is E-Team Manager made for {name} teams?', 'Yes. A {name} team in E-Team Manager uses the game\'s own positions ({pos}){chars_part}, and the planning, availability, stats and coaching tools shared by every team of the organization.'),
                ('How much does it cost for a {name} team?', 'Nothing during early access: every feature is free, with no limit on teams or players and no payment card.'),
                ('Can I run several {name} teams in the same organization?', 'Yes. An organization can have as many teams as it needs, for example a main roster and an academy, each with its own planning, players and staff.'),
                ('Do {name} players need to install anything?', 'No. E-Team Manager runs in the browser, on computer and phone. Players can sign in with Discord in one click and receive reminders in your Discord server.')],
        'chars_part': ', its {n} {word}'},
 'fr': {'title': 'Gestion d\'équipe {name}', 'h1': 'Gestion d\'équipe {name}',
        'desc': 'Gestion d\'équipe {name} gratuite : planning des scrims, disponibilités, {extra}stats par map et coaching pour votre roster.',
        'comp_desc': 'compositions, ', 'specific': 'Pensé pour {short}', 'positions': 'Postes', 'roster': 'Lineup', 'roster_v': '{n} titulaires',
        'maps': 'Maps', 'maps_v': '{n} maps dans le pool', 'chars': 'Personnages', 'chars_v': '{n} {word} classés par rôle, avec des pools S / A / B / C pour chaque joueur',
        'comp': 'Compositions', 'nocomp': 'Pas d\'éditeur de composition : sur {short}, vos plans vivent dans les notes d\'équipe, les documents et les reviews de matchs.',
        'stats': 'Statistiques', 'stats_sides': 'Résultats par map et par côté ({sides})', 'stats_place': 'Placement et kills de chaque partie', 'stats_plain': 'Résultats, scores et adversaires',
        'account': 'Compte de jeu', 'account_v': 'Chaque joueur ajoute son {label} à l\'effectif', 'ranks': 'Rangs', 'ranks_v': '{n} paliers de rang, de {first} à {last}',
        'common_title': 'Et tout ce dont la structure a besoin', 'common': ['Planning avec convocations et présences', 'Carte des disponibilités et meilleur créneau', 'Coaching : reviews de VOD et axes de travail', 'Annonces et rappels sur Discord', 'Tâches et documents d\'équipe', 'Rôles et droits par équipe'],
        'cta_title': 'Montez votre équipe {short}', 'others': 'Autres jeux', 'bc_home': 'Accueil', 'bc_games': 'Jeux',
        'use_title': 'Comment une équipe {name} utilise E-Team Manager', 'week_title': 'Une semaine type',
        'faq': [('E-Team Manager est-il fait pour les équipes {name} ?', 'Oui. Une équipe {name} dans E-Team Manager utilise les postes du jeu ({pos}){chars_part}, ainsi que le planning, les disponibilités, les statistiques et le coaching communs à toutes les équipes de la structure.'),
                ('Combien coûte E-Team Manager pour une équipe {name} ?', 'Rien pendant l\'accès anticipé : toutes les fonctionnalités sont gratuites, sans limite d\'équipes ni de joueurs et sans carte bancaire.'),
                ('Peut-on gérer plusieurs équipes {name} dans la même structure ?', 'Oui. Une structure peut avoir autant d\'équipes que nécessaire, par exemple un roster principal et une académie, chacune avec son planning, ses joueurs et son staff.'),
                ('Les joueurs {name} doivent-ils installer quelque chose ?', 'Non. E-Team Manager fonctionne dans le navigateur, sur ordinateur comme sur téléphone. Les joueurs se connectent avec Discord en un clic et reçoivent les rappels sur votre serveur Discord.')],
        'chars_part': ', ses {n} {word}'},
}

# ════════════════════════════════════════════════════════════════════
#  Gabarit commun
# ════════════════════════════════════════════════════════════════════
def head(lang, key, title, desc, ld, robots=None):
    path = PATHS[key][lang]
    alts = ''.join(f'<link rel="alternate" hreflang="{l}" href="{SITE}/{PATHS[key][l]}">' for l in LANGS)
    alts += f'<link rel="alternate" hreflang="x-default" href="{SITE}/{PATHS[key]["en"]}">'
    og = 'fr_FR' if lang == 'fr' else 'en_US'
    return f'''<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
{f'<meta name="robots" content="{robots}">' if robots else ''}
<link rel="canonical" href="{SITE}/{path}">
{alts}
<meta property="og:type" content="website">
<meta property="og:site_name" content="E-Team Manager">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{SITE}/{path}">
<meta property="og:image" content="{SITE}/assets/og-{lang}.png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:locale" content="{og}"><meta property="og:locale:alternate" content="{'en_US' if lang == 'fr' else 'fr_FR'}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#07070A">
<meta name="google-site-verification" content="__GOOGLE_SITE_VERIFICATION__">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'">
<link rel="icon" href="{asset(path, 'assets/favicon.svg')}" type="image/svg+xml">
<link rel="apple-touch-icon" href="{asset(path, 'assets/icon-192.png')}">
<link rel="manifest" href="{asset(path, 'site.webmanifest')}">
<link rel="preload" href="{asset(path, 'assets/fonts/inter-latin-wght-normal.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="{asset(path, 'assets/fonts/barlow-condensed-latin-800-normal.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="{asset(path, 'css/site.css')}">
<script src="{asset(path, 'js/site.js')}" defer></script>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
</head>'''


def header(lang, key):
    c = COPY[lang]
    path = PATHS[key][lang]
    other = 'fr' if lang == 'en' else 'en'
    home = link(path, 'home', lang)
    links = ''.join(f'<a href="{home if key != "home" else ""}#{a}">{e(l)}</a>' for a, l in c['nav'])
    return f'''<body>
<a class="skip" href="#main">{e(c['skip'])}</a>
<header class="top"><div class="wrap top__in">
  <a class="brand" href="{home}" aria-label="E-Team Manager">{LOGO}<span>E-Team Manager</span></a>
  <nav class="top__nav" aria-label="{e(c['menu'])}">{links}</nav>
  <div class="top__act">
    <a class="lang" href="{link(path, key, other)}" hreflang="{other}" lang="{other}">{other.upper()}</a>
    <a class="btn btn--ghost top__login" href="{asset(path, 'app/#/login')}">{e(c['login'])}</a>
    <a class="btn btn--primary" href="{asset(path, 'app/#/signup')}">{e(c['cta_short'])}</a>
  </div>
</div></header>'''


def footer(lang, key):
    c, f = COPY[lang], COPY[lang]['foot']
    path = PATHS[key][lang]
    other = 'fr' if lang == 'en' else 'en'
    home = link(path, 'home', lang)
    prod = ''.join(f'<li><a href="{home if key != "home" else ""}#{a}">{e(l)}</a></li>' for a, l in c['nav'] if a not in ('jeux', 'games'))
    games = ''.join(f'<li><a href="{link(path, "game:" + g["slug"], lang)}">{e(g["name"])}</a></li>' for g in GAMES)
    legal = (f'<li><a href="{link(path, "legal", lang)}">{e(f["legal_page"])}</a></li><li><a href="{link(path, "terms", lang)}">{e(f["terms"])}</a></li>'
             f'<li><a href="{link(path, "privacy", lang)}">{e(f["privacy"])}</a></li><li><a href="{link(path, key, other)}" hreflang="{other}" lang="{other}">{e(f["lang"])}</a></li>')
    return f'''<footer class="foot"><div class="wrap">
  <div class="foot__grid">
    <div class="foot__brand"><a class="brand" href="{home}">{LOGO}<span>E-Team Manager</span></a><p>{e(c['desc'].split('.')[0])}.</p></div>
    <nav aria-label="{e(f['product'])}"><h2>{e(f['product'])}</h2><ul>{prod}<li><a href="{asset(path, 'app/#/login')}">{e(c['login'])}</a></li></ul></nav>
    <nav aria-label="{e(f['games'])}"><h2>{e(f['games'])}</h2><ul>{games}</ul></nav>
    <nav aria-label="{e(f['legal'])}"><h2>{e(f['legal'])}</h2><ul>{legal}</ul></nav>
  </div>
  <p class="foot__meta">© 2026 {e(LEGAL['editor'])} · {e(f['updated'])} <time datetime="{UPDATED}">{UPDATED}</time></p>
  <p class="foot__meta">{e(f['disclaimer'])}</p>
</div></footer>
</body>
</html>
'''


def picture(path, lang, name, alt, eager=False, sizes='(max-width: 900px) 100vw, 60vw'):
    a = lambda w: asset(path, f'assets/shots/{lang}-{name}-{w}.webp')
    return (f'<img src="{a(1600)}" srcset="{a(800)} 800w, {a(1600)} 1600w" sizes="{sizes}" width="1600" height="1000" alt="{e(alt)}"'
            + (' fetchpriority="high"' if eager else ' loading="lazy" decoding="async"') + '>')


def game_logo(path, g, cls='glogo'):
    return f'<span class="{cls} g-{g["slug"]}"><img src="{asset(path, "assets/games/logos/" + g["slug"] + ".svg")}" alt="" width="40" height="40"></span>'


def signup_form(path, c, cls=''):
    return f'''<form class="signup {cls}" action="{asset(path, 'app/')}" method="get">
        <label class="sr" for="org-{cls or 'hero'}">{e(c['form_label'])}</label>
        <input id="org-{cls or 'hero'}" name="org" maxlength="60" autocomplete="organization" placeholder="{e(c['form_ph'])}">
        <button class="btn btn--primary btn--lg" type="submit">{e(c['form_btn'])}{ICON['arrow']}</button>
      </form>'''


def org_ld(lang):
    o = {'@type': 'Organization', '@id': f'{SITE}/#org', 'name': 'E-Team Manager', 'url': f'{SITE}/', 'logo': f'{SITE}/assets/icon-512.png',
         'email': MAIL}
    return o


# ════════════════════════════════════════════════════════════════════
#  Accueil
# ════════════════════════════════════════════════════════════════════
def landing(lang):
    c = COPY[lang]
    key, path = 'home', PATHS['home'][lang]
    ids = [a for a, _ in c['nav']]
    ld = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'WebSite', '@id': f'{SITE}/#website', 'name': 'E-Team Manager', 'url': f'{SITE}/', 'inLanguage': ['en', 'fr'], 'publisher': {'@id': f'{SITE}/#org'}},
        org_ld(lang),
        {'@type': 'SoftwareApplication', '@id': f'{SITE}/#app', 'name': 'E-Team Manager', 'url': f'{SITE}/{path}',
         'applicationCategory': 'BusinessApplication', 'applicationSubCategory': 'Esports team management', 'operatingSystem': 'Web',
         'description': c['desc'], 'inLanguage': lang, 'image': f'{SITE}/assets/og-{lang}.png',
         'screenshot': f'{SITE}/assets/shots/{lang}-planning-1600.webp', 'publisher': {'@id': f'{SITE}/#org'},
         'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'EUR', 'availability': 'https://schema.org/InStock'},
         'featureList': [f[1] for f in c['features']] + [s[1] for s in c['security']]},
        {'@type': 'FAQPage', 'inLanguage': lang, 'mainEntity': [
            {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in c['faq']]},
    ]}
    proof = ''.join(f'<li>{ICON["yes"]}{e(p)}</li>' for p in c['proof'])
    games = ''.join(f'''<li><a class="gcard g-{g['slug']}" href="{link(path, 'game:' + g['slug'], lang)}">
        {game_logo(path, g)}<span class="gcard__name">{e(g['name'])}</span>
        <span class="gcard__meta">{e(' · '.join(p['label'] for p in g['positions']))}</span>
        <span class="sr">{e(c['game_more'].format(name=g['name']))}</span></a></li>''' for g in GAMES)
    steps = ''.join(f'<li><h3>{e(t)}</h3><p>{e(d)}</p></li>' for t, d in c['steps'])
    tabs = ''.join(f'<li role="presentation"><button type="button" role="tab" id="tab-{k}" aria-controls="panel-{k}" aria-selected="{"true" if i == 0 else "false"}"{"" if i == 0 else " tabindex=\"-1\""}><strong>{e(t)}</strong><span>{e(d)}</span></button></li>'
                   for i, (k, t, d) in enumerate(c['features']))
    panels = ''.join(f'<div class="show__panel" role="tabpanel" id="panel-{k}" aria-labelledby="tab-{k}"{"" if i == 0 else " data-hidden"}><figure>'
                     f'<figcaption class="show__cap"><strong>{e(t)}</strong> {e(d)}</figcaption>{picture(path, lang, k, c["alt"][k], sizes="(max-width: 900px) 100vw, 64vw")}</figure></div>'
                     for i, (k, t, d) in enumerate(c['features']))
    head_row = ''.join(f'<th scope="col">{e(x)}</th>' for x in c['roles_cols'][1:])
    rows = ''.join('<tr><th scope="row">' + e(r[0]) + '</th>' + ''.join(
        f'<td class="r r--{v}">{ICON[v]}<span class="sr">{e(c["roles_legend"][v])}</span></td>' for v in r[1:]) + '</tr>' for r in c['roles_rows'])
    legend = ''.join(f'<li class="r--{k}">{ICON[k]}{e(v)}</li>' for k, v in c['roles_legend'].items())
    sec = ''.join(f'<li><span class="sec__ic">{ICON[i]}</span><div><h3>{e(t)}</h3><p>{e(d)}</p></div></li>' for i, t, d in c['security'])
    faq = ''.join(f'<details><summary><h3>{e(q)}</h3></summary><p>{e(a)}</p></details>' for q, a in c['faq'])
    pricing = ''.join(f'<li>{ICON["yes"]}{e(x)}</li>' for x in c['pricing_items'])
    dc = c['dc']
    dcitems = ''.join(f'<li>{ICON["yes"]}{e(x)}</li>' for x in c['discord_items'])
    out = head(lang, key, c['title'], c['desc'], ld) + header(lang, key) + f'''
<main id="main">
  <section class="hero" aria-labelledby="h-hero"><div class="wrap hero__in">
    <div class="hero__txt">
      <h1 id="h-hero">{e(c['h1'])}</h1>
      <p class="lead">{e(c['lead'])}</p>
      {signup_form(path, c)}
      <ul class="proof">{proof}</ul>
    </div>
    <figure class="hero__shot">{picture(path, lang, 'planning', c['alt']['planning'], eager=True, sizes='(max-width: 900px) 100vw, 58vw')}</figure>
  </div></section>

  <section id="{ids[1]}" class="games" aria-labelledby="h-games"><div class="wrap">
    <div class="sec-head"><h2 id="h-games">{e(c['games_title'])}</h2><p class="lead">{e(c['games_lead'])}</p></div>
    <ul class="games__grid">{games}</ul></div></section>

  <section class="band steps-band" aria-labelledby="h-steps"><div class="wrap">
    <h2 id="h-steps">{e(c['steps_title'])}</h2><ol class="steps">{steps}</ol></div></section>

  <section id="{ids[0]}" aria-labelledby="h-feat"><div class="wrap">
    <h2 id="h-feat">{e(c['features_title'])}</h2>
    <div class="show" data-tabs>
      <ul class="show__tabs" role="tablist" aria-labelledby="h-feat">{tabs}</ul>
      <div class="show__stage">{panels}</div>
    </div></div></section>

  <section id="{ids[2]}" class="band discord" aria-labelledby="h-dc"><div class="wrap discord__in">
    <div><h2 id="h-dc">{e(c['discord_title'])}</h2><p class="lead">{e(c['discord_lead'])}</p><ul class="ticks">{dcitems}</ul></div>
    <div class="dc" aria-hidden="true">
      <div class="dc__msg"><span class="dc__av">{LOGO}</span><div class="dc__body">
        <p class="dc__who"><b>E-Team Manager</b><span class="dc__bot">{e(dc['bot'])}</span><time>{e(dc['time'])}</time></p>
        <div class="dc__embed"><p class="dc__title">{e(dc['title'])}</p><p>{e(dc['line'])}</p><p class="dc__ment">{e(dc['who'])}</p></div>
      </div></div>
    </div></div></section>

  <section aria-labelledby="h-roles"><div class="wrap">
    <h2 id="h-roles">{e(c['roles_title'])}</h2><p class="lead lead--gap">{e(c['roles_lead'])}</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="{e(c['roles_title'])} ({e(c['roles_cols'][1])}, {e(c['roles_cols'][2])}…)"><table class="roles"><thead><tr><td></td>{head_row}</tr></thead><tbody>{rows}</tbody></table></div>
    <ul class="legend">{legend}</ul></div></section>

  <section class="band" aria-labelledby="h-sec"><div class="wrap">
    <h2 id="h-sec">{e(c['security_title'])}</h2><ul class="sec">{sec}</ul></div></section>

  <section id="{ids[3]}" aria-labelledby="h-price"><div class="wrap price">
    <div><h2 id="h-price">{e(c['pricing_title'])}</h2><p class="lead">{e(c['pricing_lead'])}</p></div>
    <div class="price__card"><p class="price__amount">0 €<small>{e(c['price_note'])}</small></p><ul class="ticks">{pricing}</ul>
      <a class="btn btn--primary btn--lg btn--block" href="{asset(path, 'app/#/signup')}">{e(c['cta'])}</a></div></div></section>

  <section id="{ids[4]}" class="band" aria-labelledby="h-faq"><div class="wrap wrap--narrow">
    <h2 id="h-faq">{e(c['faq_title'])}</h2><div class="faq">{faq}</div></div></section>

  <section class="final" aria-labelledby="h-final"><div class="wrap final__in">
    <h2 id="h-final">{e(c['final_title'])}</h2><p>{e(c['final_text'])}</p>
    {signup_form(path, c, 'final')}</div></section>
</main>
''' + footer(lang, key)
    return out


# ════════════════════════════════════════════════════════════════════
#  Pages par jeu
# ════════════════════════════════════════════════════════════════════
def game_page(lang, g):
    c, t = COPY[lang], GT[lang]
    key = 'game:' + g['slug']
    path = PATHS[key][lang]
    li = 0 if lang == 'en' else 1
    cfg = g.get('config', {})
    short = g['short']
    pos = ', '.join(p['label'] for p in g['positions'])
    clabel = cfg.get('character_label')
    word = CHAR_WORD[clabel][li] if clabel else ''
    nchars = len(g['characters'])
    intro, comp = GAMECOPY[g['slug']][lang]
    has_comp = g['slug'] not in NO_COMP
    rows = [(t['roster'], t['roster_v'].format(n=g['size'])), (t['positions'], pos)]
    if g['maps']:
        rows.append((t['maps'], t['maps_v'].format(n=len(g['maps'])) + ' : ' * (lang == 'fr') + ': ' * (lang == 'en') + ', '.join(m if isinstance(m, str) else m.get('name', '') for m in g['maps'])))
    if nchars:
        rows.append((t['chars'], t['chars_v'].format(n=nchars, word=word)))
    rows.append((t['comp'], comp if has_comp else t['nocomp'].format(short=short)))
    sides = cfg.get('match_sides') or []
    if sides:
        stats = t['stats_sides'].format(sides=' / '.join(SIDES[s][li] for s in sides))
    elif cfg.get('placement'):
        stats = t['stats_place']
    else:
        stats = t['stats_plain']
    rows.append((t['stats'], stats))
    if cfg.get('account_label'):
        rows.append((t['account'], t['account_v'].format(label=cfg['account_label'])))
    ranks = g.get('ranks') or []
    if ranks:
        nm = lambda r: r if isinstance(r, str) else (r.get('label') or r.get('name') or '')
        rows.append((t['ranks'], t['ranks_v'].format(n=len(ranks), first=nm(ranks[0]), last=nm(ranks[-1]))))
    spec = ''.join(f'<div><dt>{e(a)}</dt><dd>{e(b)}</dd></div>' for a, b in rows)
    extra = t['comp_desc'] if has_comp else ''
    title = t['title'].format(name=g['name'])
    desc = t['desc'].format(name=g['name'], pos=pos, extra=extra)
    chars_part = t['chars_part'].format(n=nchars, word=word) if nchars else ''
    faq = [(q.format(name=g['name']), a.format(name=g['name'], pos=pos, chars_part=chars_part)) for q, a in t['faq']]
    ld = {'@context': 'https://schema.org', '@graph': [
        org_ld(lang),
        {'@type': 'WebPage', '@id': f'{SITE}/{path}#page', 'url': f'{SITE}/{path}', 'name': title, 'description': desc, 'inLanguage': lang,
         'about': {'@type': 'VideoGame', 'name': g['name']}, 'isPartOf': {'@id': f'{SITE}/#website'}, 'dateModified': UPDATED,
         'mainEntity': {'@id': f'{SITE}/#app'}},
        {'@type': 'BreadcrumbList', 'itemListElement': [
            {'@type': 'ListItem', 'position': 1, 'name': t['bc_home'], 'item': f'{SITE}/{PATHS["home"][lang]}'},
            {'@type': 'ListItem', 'position': 2, 'name': t['bc_games'], 'item': f'{SITE}/{PATHS["home"][lang]}#{c["nav"][1][0]}'},
            {'@type': 'ListItem', 'position': 3, 'name': g['name'], 'item': f'{SITE}/{path}'}]},
        {'@type': 'FAQPage', 'inLanguage': lang, 'mainEntity': [
            {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in faq]},
    ]}
    common = ''.join(f'<li>{ICON["yes"]}{e(x)}</li>' for x in t['common'])
    others = ''.join(f'<li><a class="gchip" href="{link(path, "game:" + o["slug"], lang)}">{game_logo(path, o, "glogo glogo--sm")}{e(o["name"])}</a></li>' for o in GAMES if o is not g)
    faqh = ''.join(f'<details><summary><h3>{e(q)}</h3></summary><p>{e(a)}</p></details>' for q, a in faq)
    home = link(path, 'home', lang)
    shot = 'compositions' if has_comp else 'stats'
    return head(lang, key, f'{title} | E-Team Manager', desc, ld) + header(lang, key) + f'''
<main id="main">
  <section class="ghero g-{g['slug']}" aria-labelledby="h-game"><div class="wrap">
    <nav class="crumbs" aria-label="breadcrumb"><a href="{home}">{e(t['bc_home'])}</a><span aria-hidden="true">/</span><a href="{home}#{c['nav'][1][0]}">{e(t['bc_games'])}</a><span aria-hidden="true">/</span><span aria-current="page">{e(g['name'])}</span></nav>
    <div class="ghero__in">
      {game_logo(path, g, 'glogo glogo--xl')}
      <div><h1 id="h-game">{e(t['h1'].format(name=g['name']))}</h1><p class="lead">{e(intro)}</p>
      {signup_form(path, c)}</div>
    </div></div></section>

  <section aria-labelledby="h-spec"><div class="wrap gspec">
    <div><h2 id="h-spec">{e(t['specific'].format(short=g['name']))}</h2><dl class="spec">{spec}</dl></div>
    <figure class="gspec__shot">{picture(path, lang, shot, c['alt'][shot], sizes='(max-width: 900px) 100vw, 50vw')}</figure>
  </div></section>

  <section class="band" aria-labelledby="h-use"><div class="wrap gspec">
    <div><h2 id="h-use">{e(t['use_title'].format(name=g['name']))}</h2>{''.join(f'<p class="lead">{e(x)}</p>' for x in USECASES[g['slug']][lang])}</div>
    <div><h3 class="h-week">{e(t['week_title'])}</h3><ul class="ticks">{''.join(f'<li>{ICON["yes"]}{e(x)}</li>' for x in USECASES[g['slug']]['week'][lang])}</ul></div>
  </div></section>

  <section aria-labelledby="h-common"><div class="wrap">
    <h2 id="h-common">{e(t['common_title'])}</h2><ul class="ticks ticks--cols">{common}</ul></div></section>

  <section aria-labelledby="h-gfaq"><div class="wrap wrap--narrow">
    <h2 id="h-gfaq">{e(c['faq_title'])}</h2><div class="faq">{faqh}</div></div></section>

  <section class="final" aria-labelledby="h-gfinal"><div class="wrap final__in">
    <h2 id="h-gfinal">{e(t['cta_title'].format(short=g['name']))}</h2><p>{e(c['final_text'])}</p>
    <a class="btn btn--primary btn--lg" href="{asset(path, 'app/#/signup')}">{e(c['cta'])}</a></div></section>

  <section class="others" aria-labelledby="h-others"><div class="wrap">
    <h2 id="h-others" class="h-small">{e(t['others'])}</h2><ul class="gchips">{others}</ul></div></section>
</main>
''' + footer(lang, key)


# ════════════════════════════════════════════════════════════════════
#  Pages légales
# ════════════════════════════════════════════════════════════════════
def editor_lines(lang):
    L = LEGAL
    fr = lang == 'fr'
    status = L.get('status_fr' if fr else 'status_en') or ''
    out = [f'<strong>{e(L["editor"])}</strong>' + (f', {e(status)}' if status else '')]
    if L.get('siren'): out.append(('SIREN : ' if fr else 'Company number (SIREN): ') + e(L['siren']))
    if L.get('vat'): out.append(('TVA intracommunautaire : ' if fr else 'EU VAT number: ') + e(L['vat']))
    if L.get('address'): out.append(e(L['address']))
    out.append(('Contact : ' if fr else 'Contact: ') + f'<a href="mailto:{MAIL}">{MAIL}</a>')
    return '<br>'.join(out)


TRADEMARKS = {
 'en': 'League of Legends and Valorant are trademarks of Riot Games, Inc. Counter-Strike 2 is a trademark of Valve Corporation. Overwatch 2 is a trademark of Blizzard Entertainment, Inc. Rainbow Six Siege is a trademark of Ubisoft Entertainment. Apex Legends is a trademark of Electronic Arts Inc. Rocket League is a trademark of Psyonix LLC. Game names, logos and character art are used only to identify the games and belong to their owners. E-Team Manager is not affiliated with, endorsed or sponsored by any of these publishers. E-Team Manager isn\'t endorsed by Riot Games and doesn\'t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.',
 'fr': 'League of Legends et Valorant sont des marques de Riot Games, Inc. Counter-Strike 2 est une marque de Valve Corporation. Overwatch 2 est une marque de Blizzard Entertainment, Inc. Rainbow Six Siege est une marque d\'Ubisoft Entertainment. Apex Legends est une marque d\'Electronic Arts Inc. Rocket League est une marque de Psyonix LLC. Les noms, logos et visuels de personnages des jeux servent uniquement à identifier les jeux et appartiennent à leurs propriétaires. E-Team Manager n\'est ni affilié à ces éditeurs, ni approuvé, ni sponsorisé par eux. E-Team Manager isn\'t endorsed by Riot Games and doesn\'t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.',
}


def legal_sections(lang, kind):
    fr = lang == 'fr'
    age = LEGAL.get('min_age') or 13
    cage = LEGAL.get('consent_age') or 15
    director = LEGAL.get('director') or LEGAL['editor']
    if kind == 'legal':
        return [
         ('Éditeur du site' if fr else 'Publisher', editor_lines(lang)),
         ('Directeur de la publication' if fr else 'Publication director', e(director)),
         ('Hébergement du site' if fr else 'Website hosting',
          'GitHub, Inc. (GitHub Pages), 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, ' + ('États-Unis' if fr else 'United States') + ' — <a href="https://github.com">github.com</a>'),
         ('Hébergement des données' if fr else 'Data hosting',
          ('Supabase, Inc. — base de données et authentification, serveurs situés dans l\'Union européenne (Irlande) — <a href="https://supabase.com">supabase.com</a>' if fr else
           'Supabase, Inc. — database and authentication, servers located in the European Union (Ireland) — <a href="https://supabase.com">supabase.com</a>')),
         ('Propriété intellectuelle' if fr else 'Intellectual property',
          ('Le site, son code, son logo et ses textes sont la propriété de l\'éditeur, sauf mention contraire. Les contenus créés par les structures et leurs membres restent leur propriété.' if fr else
           'The website, its code, logo and texts belong to the publisher unless stated otherwise. Content created by organizations and their members remains theirs.')),
         ('Marques des jeux' if fr else 'Game trademarks', e(TRADEMARKS[lang])),
         ('Données personnelles' if fr else 'Personal data',
          (f'Voir la <a href="{link(PATHS["legal"][lang], "privacy", lang)}">politique de confidentialité</a>.' if fr else
           f'See the <a href="{link(PATHS["legal"][lang], "privacy", lang)}">privacy policy</a>.')),
        ]
    if kind == 'terms':
        P = PATHS['terms'][lang]
        priv = link(P, 'privacy', lang)
        if fr:
            return [
             ('1. Objet', f'Les présentes conditions encadrent l\'utilisation d\'E-Team Manager, service en ligne de gestion de structures esport édité par {e(LEGAL["editor"])} (« nous »). Créer un compte ou utiliser le service vaut acceptation de ces conditions et de la <a href="{priv}">politique de confidentialité</a>.'),
             ('2. Le service', 'E-Team Manager permet à une structure de créer des équipes par jeu, d\'inviter des membres et de gérer planning, disponibilités, compositions, statistiques, coaching, tâches et documents. Le service est en accès anticipé : il est fourni gratuitement, peut évoluer, et sa disponibilité n\'est pas garantie. Nous faisons nos meilleurs efforts pour le maintenir accessible et sauvegardé.'),
             ('3. Compte', f'Il faut avoir au moins {age} ans pour créer un compte ; entre {age} et {cage} ans, l\'accord d\'un parent ou tuteur est nécessaire. Vous fournissez une adresse e-mail valide, gardez votre mot de passe secret et êtes responsable de ce qui est fait depuis votre compte. Nous recommandons d\'activer la double authentification.'),
             ('4. Structures et rôles', 'Le propriétaire d\'une structure en est responsable : il choisit qui il invite, les rôles et droits qu\'il accorde, et le contenu publié dans sa structure. Un membre peut quitter une structure à tout moment. Le propriétaire peut retirer un membre ou supprimer sa structure et toutes ses données.'),
             ('5. Règles d\'usage', 'Il est interdit d\'utiliser le service pour publier des contenus illicites, haineux, harcelants ou portant atteinte aux droits d\'autrui, d\'usurper l\'identité d\'une personne ou d\'une structure, de tenter d\'accéder aux données d\'une autre structure, de perturber le service ou de l\'utiliser pour envoyer des messages non sollicités.'),
             ('6. Vos contenus', 'Vous restez propriétaire des contenus que vous créez (notes, compositions, documents…). Vous nous autorisez uniquement à les héberger, les afficher aux membres concernés et les sauvegarder, le temps nécessaire au fonctionnement du service.'),
             ('7. Services tiers', 'L\'intégration Discord est facultative et soumise aussi aux conditions de Discord. Les visuels et données des jeux proviennent de leurs éditeurs ou de services communautaires ; ils peuvent être incomplets ou changer avec les saisons.'),
             ('8. Responsabilité', 'Le service est fourni en l\'état. Dans les limites permises par la loi, nous ne sommes pas responsables des dommages indirects, des pertes de données dues à une mauvaise utilisation, ni des décisions prises par les structures à partir des informations du service. Rien dans ces conditions ne limite les droits que la loi garantit aux consommateurs.'),
             ('9. Suspension et fin', 'Vous pouvez arrêter d\'utiliser le service et demander la suppression de votre compte à tout moment depuis Mon compte. Nous pouvons suspendre un compte ou une structure qui enfreint ces conditions, après avertissement sauf urgence.'),
             ('10. Tarifs', 'Le service est gratuit pendant l\'accès anticipé. Si des offres payantes sont proposées, elles seront présentées avant toute souscription et aucune structure existante ne sera facturée sans son accord explicite.'),
             ('11. Modifications', 'Nous pouvons modifier ces conditions pour suivre l\'évolution du service ou de la loi. En cas de changement important, les utilisateurs sont prévenus à l\'avance dans l\'application ou par e-mail.'),
             ('12. Droit applicable', f'Ces conditions sont soumises au droit français. En cas de litige, contactez-nous d\'abord à <a href="mailto:{MAIL}">{MAIL}</a> pour chercher une solution amiable ; à défaut, les tribunaux français sont compétents, sous réserve des règles protégeant les consommateurs.'),
            ]
        return [
         ('1. Purpose', f'These terms govern the use of E-Team Manager, an online service for managing esports organizations published by {e(LEGAL["editor"])} ("we"). Creating an account or using the service means you accept these terms and the <a href="{priv}">privacy policy</a>.'),
         ('2. The service', 'E-Team Manager lets an organization create teams per game, invite members and manage planning, availability, compositions, stats, coaching, tasks and documents. The service is in early access: it is free, may change, and its availability is not guaranteed. We do our best to keep it online and backed up.'),
         ('3. Account', f'You must be at least {age} years old to create an account; between {age} and {cage}, the consent of a parent or guardian is required. You provide a valid email address, keep your password secret and are responsible for what is done with your account. We recommend enabling two-factor authentication.'),
         ('4. Organizations and roles', 'The owner of an organization is responsible for it: who they invite, the roles and permissions they grant, and the content published in the organization. A member can leave an organization at any time. The owner can remove a member or delete the organization and all its data.'),
         ('5. Acceptable use', 'You may not use the service to publish illegal, hateful, harassing or infringing content, impersonate a person or organization, try to access another organization\'s data, disrupt the service or send unsolicited messages.'),
         ('6. Your content', 'You keep ownership of the content you create (notes, compositions, documents…). You only allow us to host it, show it to the relevant members and back it up, for as long as the service needs it.'),
         ('7. Third-party services', 'The Discord integration is optional and also subject to Discord\'s terms. Game art and data come from their publishers or community services; they may be incomplete or change with seasons.'),
         ('8. Liability', 'The service is provided as is. To the extent permitted by law, we are not liable for indirect damages, data loss caused by misuse, or decisions organizations make based on the service. Nothing in these terms limits the rights the law grants consumers.'),
         ('9. Suspension and termination', 'You can stop using the service and request deletion of your account at any time from My account. We may suspend an account or organization that breaches these terms, after a warning except in urgent cases.'),
         ('10. Pricing', 'The service is free during early access. If paid plans are offered, they will be presented before any subscription, and no existing organization will be charged without its explicit consent.'),
         ('11. Changes', 'We may change these terms as the service or the law evolves. Users are notified in advance, in the app or by email, of any significant change.'),
         ('12. Governing law', f'These terms are governed by French law. In case of dispute, contact us first at <a href="mailto:{MAIL}">{MAIL}</a> to find an amicable solution; otherwise the French courts have jurisdiction, subject to the rules protecting consumers.'),
        ]
    # privacy
    if fr:
        return [
         ('Responsable du traitement', editor_lines(lang)),
         ('Données collectées', '<ul><li><strong>Compte</strong> : adresse e-mail, mot de passe (stocké chiffré par notre prestataire d\'authentification, jamais lisible par nous), pseudo, avatar, langue.</li><li><strong>Profil de joueur</strong> (facultatif) : identifiants de jeu, rangs, pseudo Discord, et identifiant Discord si vous reliez votre compte.</li><li><strong>Contenu des structures</strong> : équipes, rôles, invitations, événements et réponses, disponibilités, compositions, matchs, notes de coaching, tâches, documents.</li><li><strong>Données techniques</strong> : journaux de connexion et de sécurité, journal d\'activité de la structure, demandes envoyées au support.</li></ul>'),
         ('Finalités et bases légales', '<ul><li>Fournir le service, vous connecter et afficher à vos équipes ce que vous partagez avec elles : exécution du contrat (art. 6.1.b du RGPD).</li><li>Sécuriser les comptes, prévenir les abus et répondre au support : intérêt légitime (art. 6.1.f).</li><li>Envoyer les e-mails liés au compte (confirmation, réinitialisation, invitations) et, si votre structure l\'active, les rappels Discord : exécution du contrat.</li></ul>Nous ne vendons aucune donnée, n\'affichons pas de publicité et n\'utilisons aucun outil de mesure d\'audience.'),
         ('Qui y a accès', 'Les membres d\'une structure voient votre pseudo, votre avatar et ce qui concerne leurs équipes. Votre e-mail n\'est visible que des personnes qui gèrent les membres de la structure. Les données de chaque structure sont isolées de toutes les autres par des règles de sécurité dans la base de données.'),
         ('Sous-traitants', '<ul><li><strong>Supabase</strong> : base de données, authentification et fonctions serveur, hébergées dans l\'Union européenne (Irlande).</li><li><strong>GitHub Pages</strong> (GitHub, Inc., États-Unis) : diffusion du site ; reçoit les données techniques de connexion (adresse IP).</li><li><strong>Resend</strong> : envoi des e-mails d\'invitation, lorsque cet envoi est activé.</li><li><strong>Discord</strong> : uniquement si votre structure ajoute le bot ou si vous reliez votre compte.</li><li><strong>Services d\'images des jeux</strong> (Riot Games Data Dragon, valorant-api.com, Community Dragon, OverFast API, Apex Legends Wiki…) : votre navigateur y charge les visuels des personnages, ce qui leur transmet votre adresse IP.</li></ul>Les transferts hors de l\'Union européenne sont encadrés par le Data Privacy Framework UE–États-Unis ou par les clauses contractuelles types de la Commission européenne.'),
         ('Durées de conservation', '<ul><li>Compte et profil : tant que le compte existe ; supprimés dans les 30 jours suivant une demande de suppression.</li><li>Contenu d\'une structure : tant que la structure existe ; supprimé avec elle.</li><li>Invitations : jusqu\'à leur expiration ou révocation.</li><li>Journaux techniques et de sécurité : 12 mois au plus.</li></ul>'),
         ('Vos droits', f'Vous disposez des droits d\'accès, de rectification, d\'effacement, de limitation, de portabilité et d\'opposition, ainsi que du droit de définir des directives sur le sort de vos données après votre décès. Depuis <strong>Mon compte</strong>, vous pouvez modifier votre profil, <strong>exporter vos données</strong> au format JSON et <strong>demander la suppression de votre compte</strong>. Pour toute autre demande : <a href="mailto:{MAIL}">{MAIL}</a>. Vous pouvez aussi introduire une réclamation auprès de la CNIL (<a href="https://www.cnil.fr">cnil.fr</a>).'),
         ('Mineurs', f'Le service est ouvert dès {age} ans. Entre {age} et {cage} ans, l\'inscription nécessite l\'accord d\'un parent ou tuteur, qui peut exercer les droits ci-dessus au nom de l\'enfant. Un compte créé par un enfant de moins de {age} ans est supprimé dès que nous en avons connaissance.'),
         ('Cookies et stockage local', 'E-Team Manager ne dépose aucun cookie publicitaire ni de mesure d\'audience. L\'application utilise le stockage local du navigateur uniquement pour ce qui est strictement nécessaire : garder votre session ouverte et retenir vos préférences d\'affichage (langue, filtres, vue du calendrier). Ces éléments sont exemptés de consentement ; ils disparaissent à la déconnexion ou en vidant les données du site.'),
         ('Sécurité', 'Connexions chiffrées (HTTPS), isolation des données par structure dans la base, double authentification disponible pour chaque compte, jetons d\'invitation stockés sous forme d\'empreinte, et journal d\'activité des actions sensibles.'),
         ('Modifications', 'Cette politique peut évoluer avec le service. La date de mise à jour figure en bas de page ; en cas de changement important, les utilisateurs sont prévenus.'),
        ]
    return [
     ('Data controller', editor_lines(lang)),
     ('Data we collect', '<ul><li><strong>Account</strong>: email address, password (stored hashed by our authentication provider, never readable by us), display name, avatar, language.</li><li><strong>Player profile</strong> (optional): game IDs, ranks, Discord handle, and Discord ID if you link your account.</li><li><strong>Organization content</strong>: teams, roles, invitations, events and answers, availability, compositions, matches, coaching notes, tasks, documents.</li><li><strong>Technical data</strong>: connection and security logs, the organization\'s activity log, requests sent to support.</li></ul>'),
     ('Purposes and legal bases', '<ul><li>Providing the service, logging you in and showing your teams what you share with them: performance of a contract (GDPR art. 6.1.b).</li><li>Securing accounts, preventing abuse and answering support: legitimate interest (art. 6.1.f).</li><li>Sending account emails (confirmation, password reset, invitations) and, when your organization enables them, Discord reminders: performance of a contract.</li></ul>We sell no data, show no ads and use no analytics.'),
     ('Who can see it', 'Members of an organization see your display name, avatar and what concerns their teams. Your email is visible only to the people who manage the organization\'s members. Each organization\'s data is isolated from every other by database security rules.'),
     ('Processors', '<ul><li><strong>Supabase</strong>: database, authentication and server functions, hosted in the European Union (Ireland).</li><li><strong>GitHub Pages</strong> (GitHub, Inc., United States): serves the website; receives technical connection data (IP address).</li><li><strong>Resend</strong>: sends invitation emails, when enabled.</li><li><strong>Discord</strong>: only if your organization adds the bot or you link your account.</li><li><strong>Game image services</strong> (Riot Games Data Dragon, valorant-api.com, Community Dragon, OverFast API, Apex Legends Wiki…): your browser loads character art from them, which shares your IP address with them.</li></ul>Transfers outside the European Union rely on the EU–US Data Privacy Framework or the European Commission\'s standard contractual clauses.'),
     ('Retention', '<ul><li>Account and profile: as long as the account exists; deleted within 30 days of a deletion request.</li><li>Organization content: as long as the organization exists; deleted with it.</li><li>Invitations: until they expire or are revoked.</li><li>Technical and security logs: 12 months at most.</li></ul>'),
     ('Your rights', f'You have the rights of access, rectification, erasure, restriction, portability and objection, and in France the right to set instructions for your data after death. From <strong>My account</strong> you can edit your profile, <strong>export your data</strong> as JSON and <strong>request account deletion</strong>. For anything else: <a href="mailto:{MAIL}">{MAIL}</a>. You can also lodge a complaint with your data protection authority (in France, the CNIL: <a href="https://www.cnil.fr">cnil.fr</a>).'),
     ('Children', f'The service is open from age {age}. Between {age} and {cage}, sign-up requires the consent of a parent or guardian, who can exercise the rights above on the child\'s behalf. An account created by a child under {age} is deleted as soon as we become aware of it.'),
     ('Cookies and local storage', 'E-Team Manager sets no advertising or analytics cookies. The app uses the browser\'s local storage only for what is strictly necessary: keeping you logged in and remembering display preferences (language, filters, calendar view). These are exempt from consent; they are cleared when you log out or clear the site\'s data.'),
     ('Security', 'Encrypted connections (HTTPS), per-organization data isolation in the database, two-factor authentication for every account, invitation tokens stored as hashes, and an activity log of sensitive actions.'),
     ('Changes', 'This policy may change with the service. The update date is shown at the bottom of the page; users are notified of significant changes.'),
    ]


LEGAL_META = {
 'legal': {'en': ('Legal notice', 'Who publishes and hosts E-Team Manager.'), 'fr': ('Mentions légales', 'Qui édite et héberge E-Team Manager.')},
 'terms': {'en': ('Terms of use', 'The rules for using E-Team Manager.'), 'fr': ('Conditions générales d\'utilisation', 'Les règles d\'utilisation d\'E-Team Manager.')},
 'privacy': {'en': ('Privacy policy', 'What E-Team Manager stores about you, why, and your rights.'), 'fr': ('Politique de confidentialité', 'Ce qu\'E-Team Manager conserve à votre sujet, pourquoi, et vos droits.')},
}


def legal_page(lang, kind):
    title, desc = LEGAL_META[kind][lang]
    path = PATHS[kind][lang]
    ld = {'@context': 'https://schema.org', '@type': 'WebPage', 'name': title, 'url': f'{SITE}/{path}', 'inLanguage': lang, 'dateModified': UPDATED,
          'isPartOf': {'@id': f'{SITE}/#website'}}
    upd = ('Dernière mise à jour : ' if lang == 'fr' else 'Last updated: ') + f'<time datetime="{UPDATED}">{UPDATED}</time>'
    toc = ''.join(f'<li><a href="#s{i}">{e(re.sub(r"^[0-9]+. ", "", t))}</a></li>' for i, (t, _) in enumerate(legal_sections(lang, kind)))
    body = ''.join(f'<section id="s{i}"><h2>{e(t)}</h2>{d if d.startswith("<ul>") else "<p>" + d + "</p>"}</section>'
                   for i, (t, d) in enumerate(legal_sections(lang, kind)))
    return head(lang, kind, f'{title} — E-Team Manager', desc, ld) + header(lang, kind) + f'''
<main id="main"><div class="wrap legal">
  <aside class="legal__toc"><nav aria-label="{e(title)}"><ol>{toc}</ol></nav></aside>
  <article class="prose"><h1>{e(title)}</h1><p class="lead">{e(desc)}</p><p class="muted small">{upd}</p>{body}</article>
</div></main>
''' + footer(lang, kind)


def redirect(to):
    return f'''<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="robots" content="noindex"><link rel="canonical" href="{SITE}/{to}">
<meta http-equiv="refresh" content="0; url=confidentialite.html"><title>E-Team Manager</title></head>
<body><p><a href="confidentialite.html">Politique de confidentialité</a></p></body></html>
'''


# ════════════════════════════════════════════════════════════════════
#  sitemap.xml et llms.txt
# ════════════════════════════════════════════════════════════════════
def sitemap():
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for key, paths in PATHS.items():
        for l in LANGS:
            out.append(f'  <url><loc>{SITE}/{paths[l]}</loc><lastmod>{UPDATED}</lastmod>')
            out += [f'    <xhtml:link rel="alternate" hreflang="{x}" href="{SITE}/{paths[x]}"/>' for x in LANGS]
            out.append(f'    <xhtml:link rel="alternate" hreflang="x-default" href="{SITE}/{paths["en"]}"/>')
            out.append('  </url>')
    out.append('</urlset>')
    return '\n'.join(out) + '\n'


def llms():
    g = '\n'.join(f'- [{x["name"]} team management]({SITE}/{PATHS["game:" + x["slug"]]["en"]}): positions {", ".join(p["label"] for p in x["positions"])}'
                  + ('' if x['slug'] in NO_COMP else '; composition editor') for x in GAMES)
    return f'''# E-Team Manager

> E-Team Manager is a free web-based esports team manager for organizations. An owner creates the organization, adds one team per game, invites players and staff with role-specific links, and runs schedules, call-ups, availability, compositions, match statistics, coaching, tasks and documents for every roster. Interface in English and French. Data hosted in the European Union.

## What it does
- One organization with one team per game. Each game has its own positions, maps, characters, ranks and, for most games, a composition editor.
- Admin panel for the staff: overview, teams, members, invitations, roles and permissions, global planning, availability, events, compared stats, tasks, documents, settings, Discord integration, activity log.
- Team space: home with pinned announcement, planning with call-ups (going / maybe / can't go) and attendance, availability with best-slot finder, compositions (picks, alternatives, bans, notes; LoL blue/red draft, R6 attack and defense lineups), character pools S/A/B/C, match stats by map and side (placement and kills for Apex), coaching (VOD reviews, player goals, staff notes), roster with game IDs and ranks, team tasks and documents with a rich text editor.
- Discord bot: announcements of new events, reminders before they start, weekly availability reminders, /planning, /dispos and /lier commands; players can link their Discord account to be mentioned.
- Security: per-organization data isolation enforced by database row-level security, optional two-factor authentication that owners can require for staff, hashed invitation tokens, no trackers or ads.

## Games
{g}

## Pricing
- Free during early access: every feature, unlimited teams and members, no payment card. Details: [pricing]({SITE}/pricing.md)

## Pages
- [Home (English)]({SITE}/)
- [Accueil (français)]({SITE}/fr/)
- [Terms of use]({SITE}/terms.html)
- [Privacy policy]({SITE}/privacy.html)
- [Legal notice]({SITE}/legal.html)
- [Sign up]({SITE}/app/#/signup)
'''


def game_css():
    """Couleur de chaque jeu en classe CSS (la CSP interdit les attributs style)."""
    p = os.path.join(ROOT, 'css', 'site.css')
    css = open(p, encoding='utf-8').read()
    block = '/* jeux:début (généré par tools/build-landing.py) */\n' + ''.join(f'.g-{g["slug"]} {{ --g: {g["color"]}; }}\n' for g in GAMES) + '/* jeux:fin */'
    css = re.sub(r'/\* jeux:début.*?/\* jeux:fin \*/', lambda m: block, css, flags=re.S) if 'jeux:début' in css else css.rstrip() + '\n\n' + block + '\n'
    open(p, 'w', encoding='utf-8').write(css)


def write(rel_path, content):
    full = os.path.join(ROOT, rel_path)
    if rel_path.endswith('/') or rel_path == '':
        full = os.path.join(full, 'index.html')
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, 'w', encoding='utf-8') as f:
        f.write(content)


if __name__ == '__main__':
    for lang in LANGS:
        write(PATHS['home'][lang], landing(lang))
        for kind in ('privacy', 'legal', 'terms'):
            write(PATHS[kind][lang], legal_page(lang, kind))
        for g in GAMES:
            write(PATHS['game:' + g['slug']][lang], game_page(lang, g))
    write('fr/privacy.html', redirect('fr/confidentialite.html'))
    write('sitemap.xml', sitemap())
    write('llms.txt', llms())
    game_css()
    print('OK :', sum(len(PATHS) for _ in LANGS), 'pages, sitemap.xml, llms.txt')
